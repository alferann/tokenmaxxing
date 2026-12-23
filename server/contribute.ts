import type { PluginServerContext } from '@getpaseo/plugin/server'

import { open_local_daemon } from './local_daemon.ts'
import { quota_message } from './quota.ts'
import { create_waits } from './waits.ts'

/** Registers what the plugin adds to the daemon, and returns how to take it back. */
export function contribute(
  server: PluginServerContext,
  open_local: typeof open_local_daemon = open_local_daemon,
): () => void {
  const waits = create_waits(open_local)
  const hooks = [
    server.addHook('agent.turn.before', async ({ agent }, { paseo }) => {
      waits.use(paseo)
      await waits.remove(agent)
    }),
    server.addHook('agent.turn.after', async (turn, { paseo }) => {
      waits.use(paseo)
      const message = quota_message(turn)
      // A background agent is hidden from the lists: nobody would see it spend
      if (message && !turn.agent.background) await waits.add(turn.agent, message)
      else if (turn.outcome.kind === 'failed') await waits.failed(turn.agent)
      else await waits.reset_attempts(turn.agent)
    }),
    server.addHook('agent.archive.after', async ({ agent }, { paseo }) => {
      waits.use(paseo)
      await waits.reset_attempts(agent)
    }),
    server.addHook('agent.close.after', async ({ agent }, { paseo }) => {
      waits.use(paseo)
      waits.closed(agent)
    }),
  ]
  waits.start()
  return () => {
    for (const remove_hook of hooks) remove_hook()
    waits.stop()
  }
}
