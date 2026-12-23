import type { PluginServerContext } from '@getpaseo/plugin/server'

/**
 * Registers what the plugin adds to the daemon, and returns how to take it back.
 *
 * Skeleton for now: claude_resume adds the `agent.turn.after` hook that spots a session stopped
 * by a quota, and the timer that sends it "continue" once credit is back.
 */
export function contribute(_server: PluginServerContext): () => void {
  return () => {}
}
