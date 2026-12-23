import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { createPaseoClient, type PaseoClient } from '@getpaseo/client'
import { z } from 'zod'

const HOST_AND_PORT = /^(\[[\da-f:.]+\]|[\w.-]+):\d+$/i
const pid_file_schema = z.object({ listen: z.string().regex(HOST_AND_PORT) })

/**
 * Connects to the daemon this plugin runs in, at the address it wrote in its own folder.
 *
 * No password is ever sent: a daemon protected by one refuses the connection.
 */
export async function open_local_daemon(): Promise<PaseoClient> {
  const client = createPaseoClient({
    url: await daemon_url(),
    // Without it, the daemon hides the agents of the workspaces that have no project
    capabilities: { projectless_workspaces: true },
    // connect() never fails while reconnection is on; the clock check opens a new connection
    reconnect: { enabled: false },
  })
  try {
    await client.connect()
    return client
  } catch (error) {
    await client.close().catch(() => {})
    throw error
  }
}

async function daemon_url(): Promise<string> {
  const home = process.env.PASEO_HOME ?? join(homedir(), '.paseo')
  let listen: string
  try {
    // The address is null until the daemon is ready, and a socket path is not supported
    const pid_file: unknown = JSON.parse(await readFile(join(home, 'paseo.pid'), 'utf8'))
    listen = pid_file_schema.parse(pid_file).listen
  } catch {
    throw new Error('no host and port in paseo.pid')
  }
  const reachable = listen.replace(/^0\.0\.0\.0:/, '127.0.0.1:').replace(/^\[::\]:/, '[::1]:')
  return `ws://${reachable}/ws`
}
