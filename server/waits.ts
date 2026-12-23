import type { PaseoAgent, PaseoApi, PaseoClient } from '@getpaseo/client'
import type { PluginHookAgent } from '@getpaseo/plugin/server'
import { z } from 'zod'

import { reset_from_text, reset_from_usage } from './quota.ts'

const WAIT_KEY = 'tokenmaxxing.wait'

const MINUTE_MS = 60_000
const CHECK_MS = 30_000
const MARGIN_MS = MINUTE_MS
const RETRY_MS = 30 * MINUTE_MS
const MAX_ATTEMPTS = 12
const USAGE_TIMEOUT_MS = 20_000
const MAX_CONNECTIONS = 10
const CLOSE_CHECK_MS = 30_000
// Paseo closes by itself the agents left idle for an hour, counted from a little before our own
// clock: only a close clearly earlier is someone's
const IDLE_CLOSE_MS = 55 * MINUTE_MS

/** What is stored on the agent, so that the wait survives a restart of the daemon. */
const stored_wait_schema = z.object({
  resume_at: z.iso.datetime(),
  since: z.iso.datetime(),
  attempts: z.int().min(0).max(MAX_ATTEMPTS),
})

interface Wait {
  resume_at: number
  since: number
  attempts: number
  /** When the agent was last closed too early for Paseo to have done it by itself. */
  closed_at: number | null
  /** Being read or sent to: the next clock check leaves it alone. */
  busy: boolean
}

type HookAgent = Pick<PluginHookAgent, 'id' | 'metadata'>

/**
 * The sessions waiting for their quota, and the clock check that resumes them.
 *
 * The table in memory is the truth: hooks overlap once they await, so each of them changes it
 * before its first await, and whoever awaited checks that its wait is still the one in the table.
 */
export function create_waits(open_local: () => Promise<PaseoClient>) {
  const waits = new Map<string, Wait>()
  // Attempts outlive the wait, which our own "continue" removes before the turn can fail again
  const attempts = new Map<string, number>()
  const searches = new Map<string, symbol>()
  const writes = new Map<string, Promise<void>>()
  const pending = new Set<Promise<unknown>>()
  // Agents a hook spoke of before the stored waits were read: what is stored there is outdated
  const seen = new Set<string>()
  const warned = new Set<string>()

  let paseo: PaseoApi | null = null
  let local: PaseoClient | null = null
  let connections = 0
  let connecting = false
  let loading = false
  let loaded = false
  let stopped = false
  let timer: NodeJS.Timeout | undefined

  function start(): void {
    timer = setInterval(() => void track(check_all()), CHECK_MS)
    void track(check_all())
  }

  function stop(): void {
    stopped = true
    clearInterval(timer)
    void local?.close().catch(() => {})
  }

  /** Takes the connection a hook gives, instead of the one opened after a restart. */
  function use(hook_paseo: PaseoApi): void {
    if (paseo === hook_paseo) return
    paseo = hook_paseo
    const replaced = local
    local = null
    // A session it is resuming right now must not lose its connection
    if (replaced) {
      void Promise.allSettled([...pending])
        .then(() => replaced.close())
        .catch(() => {})
    }
  }

  /** A turn was stopped by the quota: looks for the reset, then writes the wait down. */
  async function add(agent: HookAgent, message: string): Promise<void> {
    const since = Date.now()
    const search = Symbol()
    if (!loaded) seen.add(agent.id)
    waits.delete(agent.id)
    searches.set(agent.id, search)
    const reset = (await usage_reset(since)) ?? reset_from_text(message, since)
    // Resumed, archived or closed in the meantime
    if (stopped || searches.get(agent.id) !== search) return
    searches.delete(agent.id)
    await plan(agent.id, reset, since)
  }

  /** The agent works again or is archived: nothing to resume any more. */
  async function remove(agent: HookAgent): Promise<void> {
    if (!loaded) seen.add(agent.id)
    searches.delete(agent.id)
    if (waits.delete(agent.id) || WAIT_KEY in agent.metadata) await write(agent.id, null)
  }

  /** A turn ended without the quota: the count of attempts starts over. */
  async function reset_attempts(agent: HookAgent): Promise<void> {
    attempts.delete(agent.id)
    await remove(agent)
  }

  /** The daemon closes its agents when it stops, so the wait is only dropped later, if we live. */
  function closed(agent: HookAgent): void {
    searches.delete(agent.id)
    // The close can be the first hook after startup, before even the first page of agents.
    if (!loaded && !seen.has(agent.id)) {
      restore(agent)
      seen.add(agent.id)
    }
    const wait = waits.get(agent.id)
    if (wait && Date.now() < wait.since + IDLE_CLOSE_MS) wait.closed_at = Date.now()
  }

  async function plan(id: string, reset: number | null, since: number): Promise<void> {
    const now = Date.now()
    // Everything that could loop quickly shares the same count
    const is_near = reset === null || reset < now + RETRY_MS
    const count = is_near ? (attempts.get(id) ?? 0) + 1 : 0
    if (count > MAX_ATTEMPTS) {
      console.warn(`Agent ${id}: still no credit after ${MAX_ATTEMPTS} attempts, giving up`)
      waits.delete(id)
      await write(id, null)
      return
    }
    attempts.set(id, count)
    const resume_at = reset === null ? now + RETRY_MS : reset + MARGIN_MS
    const wait = { resume_at, since, attempts: count, closed_at: null, busy: false }
    waits.set(id, wait)
    console.log(`Agent ${id}: waiting, "continue" at ${new Date(resume_at).toISOString()}`)
    await write(id, wait)
  }

  async function usage_reset(now: number): Promise<number | null> {
    let timeout: NodeJS.Timeout | undefined
    try {
      const usage = await Promise.race([
        paseo!.providers.listUsage(),
        new Promise<null>((resolve) => {
          timeout = setTimeout(() => resolve(null), USAGE_TIMEOUT_MS)
        }),
      ])
      return usage && reset_from_usage(usage, now)
    } catch {
      return null // usage is off, or its source failed
    } finally {
      clearTimeout(timeout)
    }
  }

  async function check_all(): Promise<void> {
    await connect()
    if (!loaded) await load()
    if (!paseo || stopped) return
    const now = Date.now()
    const ready = [...waits].filter(
      ([, wait]) =>
        !wait.busy &&
        (wait.closed_at === null ? wait.resume_at <= now : wait.closed_at + CLOSE_CHECK_MS <= now),
    )
    await Promise.all(ready.map(([id, wait]) => check(paseo!, id, wait)))
  }

  /** No hook runs by itself when the daemon starts, so nothing else gives a connection then. */
  async function connect(): Promise<void> {
    if (local && local.getConnectionState().status !== 'connected') {
      void local.close().catch(() => {})
      paseo = local = null
    }
    if (paseo || connecting || connections >= MAX_CONNECTIONS) return
    connecting = true
    connections += 1
    try {
      const client = await open_local()
      if (paseo || stopped) {
        await client.close() // a hook was faster
      } else {
        paseo = local = client
        connections = 0
      }
    } catch (error) {
      if (connections === MAX_CONNECTIONS) {
        const reason = error instanceof Error ? error.message : 'unknown error'
        console.warn(
          `Cannot connect to the local daemon (${reason}): ` +
            'sessions stopped before the restart wait for the next activity of an agent',
        )
      }
    } finally {
      connecting = false
    }
  }

  async function load(): Promise<void> {
    if (!paseo || loading) return
    loading = true
    try {
      const agents: PaseoAgent[] = []
      let cursor: string | undefined
      do {
        const { entries, pageInfo } = await paseo.agents.list({ page: { limit: 200, cursor } })
        agents.push(...entries.map(({ agent }) => agent))
        cursor = (pageInfo.hasMore && pageInfo.nextCursor) || undefined
      } while (cursor)
      loaded = true
      for (const agent of agents) {
        if (!seen.has(agent.id)) restore(agent)
      }
      seen.clear()
    } catch {
      warn_once('Cannot list the agents, trying again at every check')
    } finally {
      loading = false
    }
  }

  function restore({ id, metadata = {} }: Pick<PaseoAgent, 'id' | 'metadata'>): void {
    if (!(WAIT_KEY in metadata)) return
    const stored = stored_wait_schema.safeParse(metadata[WAIT_KEY])
    if (!stored.success) {
      void write(id, null)
      return
    }
    attempts.set(id, stored.data.attempts)
    waits.set(id, {
      resume_at: Date.parse(stored.data.resume_at),
      since: Date.parse(stored.data.since),
      attempts: stored.data.attempts,
      closed_at: null,
      busy: false,
    })
  }

  async function check(api: PaseoApi, id: string, wait: Wait): Promise<void> {
    wait.busy = true
    try {
      const { closed_at } = wait
      const handle = api.agents.ref(id)
      let agent: PaseoAgent | null
      try {
        agent = (await handle.refresh())?.agent ?? null
      } catch {
        warn_once(`Agent ${id}: cannot be read, trying again at every check`)
        return
      }
      // Resumed or closed while it was read
      if (stopped || waits.get(id) !== wait || wait.closed_at !== closed_at) return
      const obstacle = find_obstacle(agent, wait)
      if (!agent || obstacle) {
        waits.delete(id)
        attempts.delete(id)
        console.log(`Agent ${id}: not resumed, ${obstacle}`)
        if (agent) await write(id, null)
        return
      }
      wait.closed_at = null
      if (wait.resume_at > Date.now()) return
      await send(handle, id, wait)
    } finally {
      wait.busy = false
    }
  }

  async function send(
    handle: ReturnType<PaseoApi['agents']['ref']>,
    id: string,
    wait: Wait,
  ): Promise<void> {
    try {
      // Fixed text, no option: the session keeps its mode and its permissions
      await handle.send('continue')
      console.log(`Agent ${id}: resumed`)
      if (waits.get(id) === wait) {
        waits.delete(id)
        await write(id, null)
      }
    } catch {
      if (stopped || waits.get(id) !== wait) return
      console.warn(`Agent ${id}: Paseo refused the message`)
      // The refused message may already count as the last one of the user
      await plan(id, null, Date.now())
    }
  }

  /** Stores or erases the wait of an agent, after the writes already asked for this agent. */
  function write(id: string, wait: Wait | null): Promise<void> {
    const stored = wait && {
      resume_at: new Date(wait.resume_at).toISOString(),
      since: new Date(wait.since).toISOString(),
      attempts: wait.attempts,
    }
    const done = (writes.get(id) ?? Promise.resolve())
      .then(() => paseo?.agents.ref(id).setMetadata({ [WAIT_KEY]: stored }))
      .catch(() => console.warn(`Agent ${id}: its wait could not be stored`))
      .then(() => {
        if (writes.get(id) === done) writes.delete(id)
      })
    writes.set(id, done)
    return track(done)
  }

  function track<T>(work: Promise<T>): Promise<T> {
    pending.add(work)
    void work.finally(() => pending.delete(work))
    return work
  }

  function warn_once(text: string): void {
    if (warned.has(text)) return
    warned.add(text)
    console.warn(text)
  }

  return { start, stop, use, add, remove, reset_attempts, closed }
}

/** Why the agent must not get "continue": sending would interrupt it or bring it back. */
function find_obstacle(agent: PaseoAgent | null, wait: Wait): string | null {
  if (!agent) return 'it no longer exists'
  if (agent.archivedAt) return 'it is archived'
  if (agent.provider !== 'claude' || agent.background) return 'it is not a visible Claude agent'
  if (wait.closed_at !== null && agent.status === 'closed') return 'it was closed'
  if (wait.resume_at > Date.now()) return null // not sending yet
  if (agent.status === 'running' || agent.status === 'initializing') return 'it is already working'
  if (agent.pendingPermissions.length > 0) return 'it waits for a permission'
  if (Date.parse(agent.lastUserMessageAt ?? '') > wait.since) return 'it was resumed by hand'
  return null
}
