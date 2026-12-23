import type { PaseoAgent, PaseoApi, PaseoClient } from '@getpaseo/client'
import type { PluginHooks, PluginHookPayload, PluginServerContext } from '@getpaseo/plugin/server'

import { contribute } from './contribute.ts'

type Metadata = NonNullable<PaseoAgent['metadata']>
export type FakeAgent = Pick<
  PaseoAgent,
  'id' | 'provider' | 'status' | 'lastUserMessageAt' | 'archivedAt' | 'background' | 'currentModeId'
> & {
  metadata: Metadata
  pendingPermissions: unknown[]
  /** In a workspace without a project: the daemon hides it from the connection of the hooks. */
  projectless?: boolean
}
type Turn = PluginHookPayload<'agent.turn.after'>
type Handler = (payload: unknown, context: { paseo: PaseoApi }) => Promise<unknown>

export const LIMIT_MESSAGE =
  "You've hit your 5-hour limit · resets 12:50pm (UTC) · out of usage credits " +
  '(error type rate_limit, HTTP 429, request id req_test)'

/** Lets everything already resolved run; setImmediate is never mocked. */
export async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((done) => setImmediate(done))
}

/** A daemon in memory: its agents outlive the plugin, and each connection to it says it is used. */
export class FakeDaemon {
  agents = new Map<string, FakeAgent>()
  /** Every message received: the agent, then all the arguments of `send`. */
  sent: { id: string; args: unknown[]; via: string; at: number }[] = []
  metadata_writes: { id: string; patch: Metadata }[] = []
  list_pages: unknown[] = []
  usage: () => Promise<unknown> = async () => ({ providers: [] })
  on_send: (id: string) => Promise<void> | void = () => {}
  on_refresh: (id: string) => Promise<void> | void = () => {}
  page_size = 200

  add_agent(id: string, fields: Partial<FakeAgent> = {}): FakeAgent {
    const agent: FakeAgent = {
      id,
      provider: 'claude',
      status: 'error',
      lastUserMessageAt: new Date(Date.now() - 60_000).toISOString(),
      archivedAt: null,
      background: false,
      currentModeId: 'bypassPermissions',
      metadata: {},
      pendingPermissions: [],
      ...fields,
    }
    this.agents.set(id, agent)
    return agent
  }

  /** Only what the plugin may use exists: calling anything else throws. */
  connect(via: string): PaseoApi {
    const { agents } = this
    const is_hidden = (agent: FakeAgent) => via === 'hook' && agent.projectless
    const api = {
      agents: {
        list: async (options: { page: { limit: number; cursor?: string } }) => {
          this.list_pages.push(options.page)
          const start = Number(options.page.cursor ?? 0)
          const end = start + Math.min(this.page_size, options.page.limit)
          const visible = [...agents.values()].filter(
            (agent) => !agent.archivedAt && !is_hidden(agent),
          )
          return {
            entries: structuredClone(visible.slice(start, end)).map((agent) => ({ agent })),
            pageInfo: {
              hasMore: end < visible.length,
              nextCursor: end < visible.length ? String(end) : null,
            },
          }
        },
        ref: (id: string) => ({
          refresh: async () => {
            await this.on_refresh(id)
            const agent = agents.get(id)
            return agent && !is_hidden(agent) ? { agent: structuredClone(agent), project: null } : null
          },
          send: async (...args: unknown[]) => {
            this.sent.push({ id, args, via, at: Date.now() })
            await this.on_send(id)
          },
          setMetadata: async (patch: Metadata) => {
            this.metadata_writes.push({ id, patch: structuredClone(patch) })
            const agent = agents.get(id)
            if (!agent) throw new Error('Agent not found')
            for (const [key, value] of Object.entries(patch)) {
              if (value === null) delete agent.metadata[key]
              else agent.metadata[key] = structuredClone(value)
            }
          },
        }),
      },
      providers: { listUsage: () => this.usage() },
    }
    return api as unknown as PaseoApi
  }

  /** The connection the plugin opens by itself after a restart. */
  open_local(): { client: PaseoClient; state: { status: string } } {
    const state = { status: 'connected' }
    const client = {
      ...this.connect('local'),
      getConnectionState: () => state,
      close: async () => {
        state.status = 'disposed'
      },
    }
    return { client: client as unknown as PaseoClient, state }
  }
}

/** The plugin loaded in a fake daemon. */
export class FakePlugin {
  daemon: FakeDaemon
  hooks = new Map<string, Handler>()
  hook_paseo: PaseoApi
  unload: () => void

  constructor(
    daemon: FakeDaemon,
    open_local: () => Promise<PaseoClient> = async () => {
      throw new Error('connection refused')
    },
  ) {
    this.daemon = daemon
    this.hook_paseo = daemon.connect('hook')
    const server = {
      addHook: (name: string, handler: Handler) => {
        this.hooks.set(name, handler)
        return () => this.hooks.delete(name)
      },
    }
    this.unload = contribute(server as unknown as PluginServerContext, open_local)
  }

  /** Fires a hook as the daemon does, without waiting for the plugin to be done with it. */
  emit<Name extends keyof PluginHooks>(name: Name, id: string, payload: object = {}): void {
    const agent = structuredClone(this.daemon.agents.get(id))
    void this.hooks.get(name)?.({ agent, ...payload }, { paseo: this.hook_paseo })
  }

  start_turn(id: string): void {
    const agent = this.daemon.agents.get(id)!
    agent.status = 'running'
    agent.lastUserMessageAt = new Date().toISOString()
    this.emit('agent.turn.before', id, { turnId: 'turn' })
  }

  end_turn(id: string, outcome: Turn['outcome']): void {
    this.daemon.agents.get(id)!.status = outcome.kind === 'failed' ? 'error' : 'idle'
    this.emit('agent.turn.after', id, { turnId: 'turn', outcome })
  }

  async hit_limit(id: string, message = LIMIT_MESSAGE, code = 'rate_limit'): Promise<void> {
    this.end_turn(id, { kind: 'failed', error: { message, code } })
    await settle()
  }
}
