import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'

import { open_local_daemon } from './local_daemon.ts'

let home: string
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'tokenmaxxing-'))
  process.env.PASEO_HOME = home
})
afterEach(() => rm(home, { recursive: true }))

async function write_pid_file(listen: unknown): Promise<void> {
  await writeFile(join(home, 'paseo.pid'), JSON.stringify({ pid: 1, listen }))
}

test('without a host and port in paseo.pid, nothing is contacted', async () => {
  await assert.rejects(open_local_daemon, /no host and port/)
  for (const listen of [null, '/run/paseo.sock', 'evil.example/x?:80', 'user@host:80', 'host']) {
    await write_pid_file(listen)
    await assert.rejects(open_local_daemon, /no host and port/, String(listen))
  }
})

test('it connects to the address of paseo.pid, without any credential', async (t) => {
  const requests: IncomingMessage[] = []
  const server = createServer()
  // Refused at the door, as a daemon that is not there or does not want us
  server.on('upgrade', (request, socket) => {
    requests.push(request)
    socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => server.close())
  const { port } = server.address() as AddressInfo

  for (const host of ['127.0.0.1', '0.0.0.0']) {
    await write_pid_file(`${host}:${port}`)
    await assert.rejects(open_local_daemon)
    const request = requests.pop()
    assert.equal(request?.url, '/ws')
    assert.equal(request?.headers.host, `127.0.0.1:${port}`)
    assert.equal(request?.headers.authorization, undefined)
    assert.equal(request?.headers['sec-websocket-protocol'], undefined)
  }
})
