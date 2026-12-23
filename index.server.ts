import type { PluginServerContext } from '@getpaseo/plugin/server'

import { contribute } from './server/contribute.ts'

// Entry point Paseo loads in the daemon: everything lives in server/
export default function plugin(server: PluginServerContext) {
  return contribute(server)
}
