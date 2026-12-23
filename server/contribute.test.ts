import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import type { PluginServerContext } from '@getpaseo/plugin/server'

import plugin from '../index.server.ts'
import { FakeDaemon, FakePlugin, LIMIT_MESSAGE, settle } from './fake_paseo.ts'

const KEY = 'tokenmaxxing.wait'
const SECOND = 1000
const MINUTE = 60 * SECOND
// LIMIT_MESSAGE announces 12:50pm (UTC)
const START = Date.parse('2026-10-14T10:00:00Z')
const RESET = Date.parse('2026-10-14T12:50:00Z')

let daemon: FakeDaemon
let running: FakePlugin[]
let logs: string[]

beforeEach(() => {
  mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: START })
  logs = []
  for (const method of ['log', 'warn', 'error'] as const) {
    mock.method(console, method, (text: string) => logs.push(text))
  }
  daemon = new FakeDaemon()
  running = []
})

afterEach(() => {
  for (const loaded of running) loaded.unload()
  mock.timers.reset()
  mock.restoreAll()
})

function load_plugin(open_local?: ConstructorParameters<typeof FakePlugin>[1]): FakePlugin {
  const loaded = new FakePlugin(daemon, open_local)
  running.push(loaded)
  return loaded
}

/** Moves the clock, letting the plugin work at every check on the way. */
async function advance_to(time: number): Promise<void> {
  while (Date.now() < time) {
    mock.timers.tick(Math.min(10 * SECOND, time - Date.now()))
    await settle()
  }
}

const advance = (duration: number) => advance_to(Date.now() + duration)
const sent_to = () => daemon.sent.map(({ id }) => id)
const stored_wait = (id: string) => daemon.agents.get(id)?.metadata[KEY]

function usage_with(...windows: [id: string, resetsAt: number][]) {
  return async () => ({
    providers: [
      {
        providerId: 'claude',
        windows: windows.map(([id, reset]) => ({
          id,
          usedPct: 100,
          resetsAt: new Date(reset).toISOString(),
        })),
      },
    ],
  })
}

test('the entry point loads and gives Paseo a cleanup', () => {
  process.env.PASEO_HOME = '/nonexistent' // never the real daemon
  const hooks = new Set<string>()
  const server = {
    addHook: (name: string) => {
      hooks.add(name)
      return () => hooks.delete(name)
    },
  } as unknown as PluginServerContext
  const cleanup = plugin(server)
  assert.equal(hooks.size, 4)
  cleanup()
  assert.equal(hooks.size, 0)
})

test('a stopped session gets "continue" within 2 minutes after the reset', async () => {
  daemon.add_agent('a')
  const paseo = load_plugin()
  await paseo.hit_limit('a')
  assert.deepEqual(stored_wait('a'), {
    resume_at: '2026-10-14T12:51:00.000Z',
    since: '2026-10-14T10:00:00.000Z',
    attempts: 0,
  })

  await advance_to(RESET)
  assert.deepEqual(daemon.sent, [])
  await advance(2 * MINUTE)
  assert.deepEqual(sent_to(), ['a'])
  assert.equal(stored_wait('a'), undefined)
  await advance(60 * MINUTE)
  assert.equal(daemon.sent.length, 1)
})

test('only the fixed text is sent, and neither mode nor permissions', async () => {
  const agent = daemon.add_agent('a')
  await load_plugin().hit_limit('a', `${LIMIT_MESSAGE} then run rm -rf`)
  await advance_to(RESET + 2 * MINUTE)
  // The fake daemon has no other method: any other call on the agent would have thrown
  assert.deepEqual(daemon.sent[0].args, ['continue', { activeTurnBehavior: 'steer' }])
  assert.equal(agent.currentModeId, 'bypassPermissions')
  assert.ok(daemon.metadata_writes.every(({ patch }) => Object.keys(patch).join() === KEY))
})

// The clock is checked every 30 s from the loading of the plugin
for (const phase of [0, 10, 20]) {
  test(`a minute rounded down is not resumed too early, nor late (loaded at ${phase} s)`, async () => {
    // Claude Code writes 3:38pm for a reset at any second of that minute
    const announced = Date.parse('2026-10-14T15:38:00Z')
    daemon.add_agent('a')
    await advance(phase * SECOND)
    await load_plugin().hit_limit('a', "You've hit your 5-hour limit · resets 3:38pm (UTC)")
    await advance_to(announced + 59 * SECOND)
    assert.deepEqual(daemon.sent, [])
    await advance_to(announced + 2 * MINUTE)
    assert.deepEqual(sent_to(), ['a'])
  })
}

test('a weekly limit waits for its own date', async () => {
  daemon.add_agent('a')
  const weekly = Date.parse('2026-10-16T15:00:00Z')
  await load_plugin().hit_limit('a', "You've hit your weekly limit · resets Oct 16, 3pm (UTC)")
  await advance_to(weekly)
  assert.deepEqual(daemon.sent, [])
  await advance(2 * MINUTE)
  assert.deepEqual(sent_to(), ['a'])
})

test('with both limits reached, the latest reset of the usage wins over the text', async () => {
  daemon.add_agent('a')
  const weekly = RESET + 180 * MINUTE
  daemon.usage = usage_with(['five_hour', RESET], ['weekly', weekly])
  await load_plugin().hit_limit('a')
  await advance_to(weekly)
  assert.deepEqual(daemon.sent, [])
  await advance(2 * MINUTE)
  assert.deepEqual(sent_to(), ['a'])
})

test('a usage that fails or stays silent for 20 s leaves the text', async () => {
  daemon.add_agent('failing')
  daemon.add_agent('silent')
  const paseo = load_plugin()
  daemon.usage = () => Promise.reject(new Error('Usage is off on this host.'))
  await paseo.hit_limit('failing')
  assert.ok(stored_wait('failing'))
  daemon.usage = () => new Promise(() => {})
  await paseo.hit_limit('silent')
  await advance(10 * SECOND)
  assert.ok(stored_wait('silent'), 'the text is stored without waiting for the usage')
  await advance(10 * SECOND)
  assert.ok(stored_wait('silent'))
})

test('all the waiting sessions leave together, even when one of them fails or hangs', async () => {
  const paseo = load_plugin()
  for (const id of ['hanging', 'refused', 'c', 'd']) {
    daemon.add_agent(id)
    await paseo.hit_limit(id)
  }
  daemon.on_send = (id) => {
    if (id === 'hanging') return new Promise(() => {})
    if (id === 'refused') throw new Error('refused')
  }
  await advance_to(RESET + 2 * MINUTE)
  assert.deepEqual(sent_to(), ['hanging', 'refused', 'c', 'd'])
  assert.equal(new Set(daemon.sent.map(({ at }) => at)).size, 1)
})

test('after a restart, the waits are read back through the local connection', async () => {
  daemon.page_size = 2
  for (const id of ['a', 'b', 'c', 'd', 'e']) daemon.add_agent(id)
  const before = load_plugin()
  await before.hit_limit('a')
  await before.hit_limit('e')
  before.unload()
  for (const agent of daemon.agents.values()) agent.status = 'closed'
  await advance_to(RESET - 60 * MINUTE)
  daemon.list_pages = []

  const { client } = daemon.open_local()
  load_plugin(async () => client)
  await settle()
  assert.equal(daemon.list_pages.length, 3)
  await advance_to(RESET)
  assert.deepEqual(daemon.sent, [])
  await advance(2 * MINUTE)
  assert.deepEqual(sent_to(), ['a', 'e'])
  assert.ok(daemon.sent.every(({ via }) => via === 'local'))
})

test('a reset passed while the daemon was stopped resumes at once', async () => {
  daemon.add_agent('a')
  const before = load_plugin()
  await before.hit_limit('a')
  before.unload()
  await advance_to(RESET + 300 * MINUTE)
  assert.deepEqual(daemon.sent, [])
  load_plugin(async () => daemon.open_local().client)
  await settle()
  assert.deepEqual(sent_to(), ['a'])
})

test('the local connection is tried 10 times, then the first hook gives another', async () => {
  daemon.add_agent('a', {
    metadata: {
      [KEY]: { resume_at: '2026-10-14T09:00:00Z', since: '2026-10-14T10:00:00Z', attempts: 0 },
    },
  })
  daemon.add_agent('b')
  let tries = 0
  const paseo = load_plugin(async () => {
    tries += 1
    throw new Error('Password required')
  })
  await advance(30 * MINUTE)
  assert.equal(tries, 10)
  assert.deepEqual(daemon.sent, [])
  assert.equal(logs.filter((text) => text.includes('Password required')).length, 1)

  paseo.end_turn('b', { kind: 'completed' })
  await advance(30 * SECOND)
  assert.deepEqual(sent_to(), ['a'])
})

test('a session of a workspace without a project is resumed, restart or not', async () => {
  daemon.add_agent('live', { projectless: true })
  daemon.add_agent('restarted', { projectless: true })
  const open_local = async () => daemon.open_local().client
  const before = load_plugin(open_local)
  await before.hit_limit('restarted')
  before.unload()
  const after = load_plugin(open_local)
  await after.hit_limit('live')
  await advance_to(RESET + 2 * MINUTE)
  assert.deepEqual(sent_to().sort(), ['live', 'restarted'])
})

test('our own connection lost at the reset does not drop a session without a project', async () => {
  daemon.add_agent('a', { projectless: true })
  let is_down = false
  const opened: { status: string }[] = []
  const paseo = load_plugin(async () => {
    if (is_down) throw new Error('connection refused')
    const { client, state } = daemon.open_local()
    opened.push(state)
    return client
  })
  await paseo.hit_limit('a')
  await advance_to(RESET + 30 * SECOND)
  is_down = true
  opened[0].status = 'disconnected'
  await advance(MINUTE)
  // The connection of the hooks does not see this agent: that does not mean it was deleted
  assert.deepEqual(daemon.sent, [])
  is_down = false
  await advance(MINUTE)
  assert.deepEqual(sent_to(), ['a'])
})

test('a daemon stopped while the usage is read does not lose the session', async () => {
  daemon.add_agent('a')
  daemon.usage = () => new Promise(() => {})
  const before = load_plugin()
  await before.hit_limit('a')
  before.unload()
  load_plugin(async () => daemon.open_local().client)
  await advance_to(RESET + 2 * MINUTE)
  assert.deepEqual(sent_to(), ['a'])
})

test('given up then resumed by hand, a session gets all its attempts again', async () => {
  daemon.add_agent('a', {
    metadata: {
      [KEY]: { resume_at: '2026-10-14T10:00:00Z', since: '2026-10-14T10:00:00Z', attempts: 12 },
    },
  })
  const paseo = load_plugin(async () => daemon.open_local().client)
  await settle()
  paseo.start_turn('a')
  await paseo.hit_limit('a', "You've hit your 5-hour limit")
  assert.equal(stored_wait('a'), undefined)
  paseo.start_turn('a')
  await paseo.hit_limit('a', "You've hit your 5-hour limit")
  assert.equal((stored_wait('a') as { attempts: number }).attempts, 1)
})

test('a lost local connection is opened again', async () => {
  daemon.add_agent('a')
  const before = load_plugin()
  await before.hit_limit('a')
  before.unload()
  const opened: { status: string }[] = []
  load_plugin(async () => {
    const { client, state } = daemon.open_local()
    opened.push(state)
    return client
  })
  await settle()
  opened[0].status = 'disconnected'
  await advance_to(RESET + 2 * MINUTE)
  assert.equal(opened.length, 2)
  assert.deepEqual(sent_to(), ['a'])
})

test('an unreadable wait is ignored and erased', async () => {
  const wait = { resume_at: '2026-10-14T09:00:00Z', since: '2026-10-14T08:00:00Z', attempts: 0 }
  daemon.add_agent('text', { metadata: { [KEY]: 'soon', 'other.plugin': 1 } })
  daemon.add_agent('date', { metadata: { [KEY]: { ...wait, resume_at: 'soon' } } })
  daemon.add_agent('count', { metadata: { [KEY]: { ...wait, attempts: 99 } } })
  load_plugin(async () => daemon.open_local().client)
  await advance(MINUTE)
  assert.deepEqual(daemon.sent, [])
  assert.deepEqual(daemon.agents.get('text')?.metadata, { 'other.plugin': 1 })
  assert.equal(stored_wait('date'), undefined)
  assert.equal(stored_wait('count'), undefined)
})

test('a session resumed by hand is left alone', async () => {
  daemon.add_agent('a')
  const paseo = load_plugin()
  await paseo.hit_limit('a')
  await advance(5 * MINUTE)
  paseo.start_turn('a')
  await settle()
  assert.equal(stored_wait('a'), undefined)
  paseo.end_turn('a', { kind: 'completed' })
  await advance_to(RESET + 60 * MINUTE)
  assert.deepEqual(daemon.sent, [])
})

test('a session resumed by hand while the plugin was not running is left alone', async () => {
  const agent = daemon.add_agent('a')
  const before = load_plugin()
  await before.hit_limit('a')
  before.unload()
  await advance(5 * MINUTE)
  agent.lastUserMessageAt = new Date().toISOString()
  agent.status = 'idle'
  await advance_to(RESET + 5 * MINUTE)
  load_plugin(async () => daemon.open_local().client)
  await settle()
  assert.deepEqual(daemon.sent, [])
  assert.equal(stored_wait('a'), undefined)
})

test('an archived session is left alone, whether the hook ran or not', async () => {
  const paseo = load_plugin()
  for (const id of ['told', 'untold']) {
    const agent = daemon.add_agent(id)
    await paseo.hit_limit(id)
    agent.archivedAt = new Date().toISOString()
  }
  paseo.emit('agent.archive.after', 'told', { archivedAt: '' })
  await settle()
  assert.equal(stored_wait('told'), undefined)
  await advance_to(RESET + 60 * MINUTE)
  assert.deepEqual(daemon.sent, [])
})

test('a session closed by someone is left alone', async () => {
  const agent = daemon.add_agent('a')
  const paseo = load_plugin()
  await paseo.hit_limit('a')
  await advance(10 * MINUTE)
  agent.status = 'closed'
  paseo.emit('agent.close.after', 'a')
  await advance(20 * SECOND)
  assert.ok(stored_wait('a'), 'the daemon may be stopping')
  await advance(MINUTE)
  assert.equal(stored_wait('a'), undefined)
  await advance_to(RESET + 60 * MINUTE)
  assert.deepEqual(daemon.sent, [])
})

test('a close before the first list of agents survives loading the stored waits', async () => {
  const agent = daemon.add_agent('a')
  const before = load_plugin()
  await before.hit_limit('a')
  before.unload()

  const after = load_plugin()
  agent.status = 'closed'
  after.emit('agent.close.after', 'a')
  await settle()
  assert.ok(stored_wait('a'), 'the daemon may be stopping')
  await advance(MINUTE)
  assert.equal(stored_wait('a'), undefined)
  await advance_to(RESET + 2 * MINUTE)
  assert.deepEqual(daemon.sent, [])
})

test('a session closed then reopened still waits', async () => {
  const agent = daemon.add_agent('a')
  const paseo = load_plugin()
  await paseo.hit_limit('a')
  paseo.emit('agent.close.after', 'a')
  agent.status = 'initializing'
  await advance(5 * MINUTE)
  agent.status = 'idle'
  await advance_to(RESET + 2 * MINUTE)
  assert.deepEqual(sent_to(), ['a'])
})

test('a session closed by the stop of the daemon still waits after it', async () => {
  const agent = daemon.add_agent('a')
  const before = load_plugin()
  await before.hit_limit('a')
  agent.status = 'closed'
  before.emit('agent.close.after', 'a')
  await advance(10 * SECOND)
  before.unload()
  load_plugin(async () => daemon.open_local().client)
  await advance_to(RESET + 2 * MINUTE)
  assert.deepEqual(sent_to(), ['a'])
})

test('a session Paseo closed by itself after an idle hour is resumed', async () => {
  const agent = daemon.add_agent('a')
  const paseo = load_plugin()
  await paseo.hit_limit('a')
  await advance(60 * MINUTE)
  agent.status = 'closed'
  paseo.emit('agent.close.after', 'a')
  await advance_to(RESET + 2 * MINUTE)
  assert.deepEqual(sent_to(), ['a'])
})

test('a deleted agent disappears with its wait', async () => {
  daemon.add_agent('a')
  await load_plugin().hit_limit('a')
  daemon.agents.delete('a')
  const writes = daemon.metadata_writes.length
  await advance_to(RESET + 60 * MINUTE)
  assert.deepEqual(daemon.sent, [])
  assert.equal(daemon.metadata_writes.length, writes)
})

test('nothing is sent to an agent at work or waiting for a permission', async () => {
  const paseo = load_plugin()
  for (const [id, fields] of Object.entries({
    running: { status: 'running' as const },
    starting: { status: 'initializing' as const },
    asking: { pendingPermissions: [{}] },
  })) {
    const agent = daemon.add_agent(id)
    await paseo.hit_limit(id)
    Object.assign(agent, fields)
  }
  await advance_to(RESET + 60 * MINUTE)
  assert.deepEqual(daemon.sent, [])
  for (const id of daemon.agents.keys()) assert.equal(stored_wait(id), undefined)
})

test('a session failed for another reason is not touched', async () => {
  const paseo = load_plugin()
  daemon.add_agent('network')
  daemon.add_agent('overloaded')
  daemon.add_agent('too_fast')
  daemon.add_agent('canceled')
  daemon.add_agent('codex', { provider: 'codex' })
  daemon.add_agent('hidden', { background: true })
  await paseo.hit_limit('network', 'fetch failed', 'unknown')
  await paseo.hit_limit('overloaded', 'API Error: 529 overloaded', 'overloaded')
  await paseo.hit_limit('too_fast', 'Too many requests', 'rate_limit')
  paseo.end_turn('canceled', { kind: 'canceled', reason: 'user' })
  await paseo.hit_limit('codex')
  await paseo.hit_limit('hidden')
  await advance(24 * 60 * MINUTE)
  assert.deepEqual(daemon.sent, [])
  assert.deepEqual(daemon.metadata_writes, [])
})

test('a stored wait is not enough to resume another provider or a background agent', async () => {
  const metadata = {
    [KEY]: { resume_at: '2026-10-14T09:00:00Z', since: '2026-10-14T10:00:00Z', attempts: 0 },
  }
  daemon.add_agent('codex', { provider: 'codex', metadata })
  daemon.add_agent('hidden', { background: true, metadata: { ...metadata } })
  load_plugin(async () => daemon.open_local().client)
  await advance(5 * MINUTE)
  assert.deepEqual(daemon.sent, [])
})

test('resumed, archived or closed during the search of the reset, nothing is sent', async () => {
  const paseo = load_plugin()
  let answer = () => {}
  const slow = new Promise<void>((done) => (answer = done))
  daemon.usage = () => slow.then(() => ({ providers: [] }))
  for (const id of ['resumed', 'archived', 'closed', 'waiting']) {
    daemon.add_agent(id)
    await paseo.hit_limit(id)
  }
  paseo.start_turn('resumed')
  paseo.emit('agent.archive.after', 'archived', { archivedAt: '' })
  daemon.agents.get('closed')!.status = 'closed'
  paseo.emit('agent.close.after', 'closed')
  answer()
  await advance_to(RESET + 2 * MINUTE)
  assert.deepEqual(sent_to(), ['waiting'])
  for (const id of ['resumed', 'archived', 'closed']) assert.equal(stored_wait(id), undefined)
})

test('resumed or closed by hand while the agent is read, nothing is sent', async () => {
  const paseo = load_plugin()
  for (const id of ['resumed', 'closed']) {
    daemon.add_agent(id)
    await paseo.hit_limit(id)
  }
  daemon.agents.get('closed')!.status = 'idle'
  await advance_to(RESET - 10 * MINUTE)
  // The hook comes after the daemon answered, with what was true before
  await paseo.hit_limit('closed')
  let done = false
  daemon.on_refresh = (id) => {
    if (done) return
    if (id === 'resumed') paseo.emit('agent.turn.before', 'resumed', { turnId: null })
    if (id === 'closed') {
      done = true
      paseo.emit('agent.close.after', 'closed')
    }
  }
  await advance_to(RESET + 80 * SECOND)
  daemon.agents.get('closed')!.status = 'closed'
  await advance_to(RESET + 60 * MINUTE)
  assert.deepEqual(daemon.sent, [])
})

test('without credit after the resume, the session waits for the next reset', async () => {
  daemon.add_agent('a')
  const paseo = load_plugin()
  daemon.on_send = (id) => paseo.start_turn(id)
  await paseo.hit_limit('a')
  await advance_to(RESET + 2 * MINUTE)
  await paseo.hit_limit('a', "You've hit your 5-hour limit · resets 5:50pm (UTC)")
  assert.deepEqual(stored_wait('a'), {
    resume_at: '2026-10-14T17:51:00.000Z',
    since: '2026-10-14T12:52:00.000Z',
    attempts: 0,
  })
  await advance_to(Date.parse('2026-10-14T17:52:00Z'))
  assert.equal(daemon.sent.length, 2)
})

test('resumed by hand while the quota is still exhausted, the session waits again', async () => {
  daemon.add_agent('a')
  const paseo = load_plugin()
  await paseo.hit_limit('a')
  await advance(30 * MINUTE)
  paseo.start_turn('a')
  await advance(10 * SECOND)
  await paseo.hit_limit('a')
  await advance_to(RESET + 60 * MINUTE)
  assert.deepEqual(sent_to(), ['a'])
})

test('stopped twice while the first reset is still searched, only the last one counts', async () => {
  daemon.add_agent('a')
  const paseo = load_plugin()
  let answer = () => {}
  const slow = new Promise<void>((done) => (answer = done))
  daemon.usage = () => slow.then(usage_with(['five_hour', RESET]))
  await paseo.hit_limit('a')
  const weekly = RESET + 180 * MINUTE
  daemon.usage = usage_with(['weekly', weekly])
  await paseo.hit_limit('a')
  answer()
  await advance_to(weekly)
  assert.deepEqual(daemon.sent, [])
  await advance(2 * MINUTE)
  assert.deepEqual(sent_to(), ['a'])
})

test('the count of attempts goes on after a restart', async () => {
  daemon.add_agent('a', {
    metadata: {
      [KEY]: { resume_at: '2026-10-14T09:59:00Z', since: '2026-10-14T10:00:00Z', attempts: 12 },
    },
  })
  const paseo = load_plugin(async () => daemon.open_local().client)
  daemon.on_send = (id) => {
    paseo.start_turn(id)
    setImmediate(() => void paseo.hit_limit(id, "You've hit your 5-hour limit"))
  }
  await advance(120 * MINUTE)
  assert.equal(daemon.sent.length, 1)
  assert.equal(stored_wait('a'), undefined)
})

test('without a known reset, 12 attempts are made 30 minutes apart, then no more', async () => {
  daemon.add_agent('a')
  const paseo = load_plugin()
  const message = "You've hit your 5-hour limit"
  daemon.on_send = (id) => {
    paseo.start_turn(id)
    // The turn fails after the message was accepted
    setImmediate(() => void paseo.hit_limit(id, message))
  }
  await paseo.hit_limit('a', message)
  await advance(24 * 60 * MINUTE)
  assert.equal(daemon.sent.length, 12)
  const gaps = daemon.sent.slice(1).map(({ at }, index) => at - daemon.sent[index].at)
  assert.ok(gaps.every((gap) => gap >= 30 * MINUTE && gap <= 31 * MINUTE), String(gaps))
  assert.equal(stored_wait('a'), undefined)

  // A turn that ends otherwise starts the count over
  paseo.start_turn('a')
  paseo.end_turn('a', { kind: 'completed' })
  await paseo.hit_limit('a', message)
  await advance(31 * MINUTE)
  assert.equal(daemon.sent.length, 13)
})

test('a reset always announced as near cannot loop', async () => {
  daemon.add_agent('a')
  const paseo = load_plugin()
  daemon.usage = async () => usage_with(['five_hour', Date.now() + 1])()
  daemon.on_send = (id) => {
    paseo.start_turn(id)
    setImmediate(() => void paseo.hit_limit(id))
  }
  await paseo.hit_limit('a')
  await advance(24 * 60 * MINUTE)
  assert.equal(daemon.sent.length, 12)
})

test('a message refused by Paseo is sent again every 30 minutes, 12 times at most', async () => {
  const agent = daemon.add_agent('a')
  daemon.on_send = () => {
    // Paseo may have recorded the message before failing
    agent.lastUserMessageAt = new Date().toISOString()
    throw new Error('refused')
  }
  await load_plugin().hit_limit('a')
  await advance_to(RESET + 2 * MINUTE)
  assert.equal(daemon.sent.length, 1)
  await advance(24 * 60 * MINUTE)
  assert.equal(daemon.sent.length, 13, 'the reset, then 12 attempts')
  assert.equal(stored_wait('a'), undefined)
})

for (const order of ['before', 'after']) {
  test(`a turn Paseo could not start is tried again, the failed turn told ${order} the refusal`, async () => {
    daemon.add_agent('a')
    const paseo = load_plugin()
    await paseo.hit_limit('a')
    // What Paseo 0.22.4 does when a turn cannot start: a failed turn for the hooks, and the refusal
    const error = { message: 'Claude session is closed' }
    daemon.on_send = async (id) => {
      daemon.on_send = () => {}
      if (order === 'before') paseo.end_turn(id, { kind: 'failed', error })
      else setImmediate(() => setImmediate(() => paseo.end_turn(id, { kind: 'failed', error })))
      if (order === 'before') await settle()
      throw new Error(error.message)
    }
    await advance_to(RESET + 2 * MINUTE)
    assert.equal(daemon.sent.length, 1)
    await advance(31 * MINUTE)
    assert.equal(daemon.sent.length, 2)
  })
}

test('an agent that cannot be read is tried again at the next check', async () => {
  daemon.add_agent('a')
  await load_plugin().hit_limit('a')
  let failures = 2
  daemon.on_refresh = () => {
    if (failures-- > 0) throw new Error('connection lost')
  }
  await advance_to(RESET + 3 * MINUTE)
  assert.deepEqual(sent_to(), ['a'])
})

test('once unloaded, the plugin sends nothing, not even what it was preparing', async () => {
  daemon.add_agent('a')
  const paseo = load_plugin()
  await paseo.hit_limit('a')
  daemon.on_refresh = () => paseo.unload()
  await advance_to(RESET + 60 * MINUTE)
  assert.deepEqual(daemon.sent, [])
})

test('the logs and the metadata hold neither the error message nor the request', async () => {
  daemon.add_agent('a')
  const message = `${LIMIT_MESSAGE} for someone@example.com`
  daemon.on_send = () => {
    throw new Error('refused for someone@example.com')
  }
  await load_plugin().hit_limit('a', message)
  await advance_to(RESET + 2 * MINUTE)
  assert.ok(logs.length > 0)
  assert.doesNotMatch(logs.join() + JSON.stringify(daemon.metadata_writes), /example|req_|hit your/)
})
