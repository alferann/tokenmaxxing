import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { PluginServerContext } from '@getpaseo/plugin/server'

import plugin from '../index.server.ts'

test('the plugin loads and gives Paseo a cleanup', () => {
  const server = {} as PluginServerContext
  const cleanup = plugin(server)
  assert.equal(typeof cleanup, 'function')
  cleanup()
})
