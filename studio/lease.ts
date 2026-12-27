import fs from 'node:fs'
import net from 'node:net'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

// A process-owned pipe survives neither a crash nor an unplugged plugin.
// Always key it on the real directory, including when a Windows junction is used.
export function directoryKey(dir: string) {
  const real = fs.realpathSync.native(dir)
  return process.platform === 'win32' ? real.toLowerCase() : real
}
export type Lease = () => void
export async function lease(dir: string, purpose: string, waitMs = 0): Promise<Lease | null> {
  const key = createHash('sha256')
    .update(directoryKey(dir))
    .update('/' + purpose)
    .digest('hex')
    .slice(0, 32)
  return namedLease(key, waitMs)
}
// A second studio may use a different home or model path on the same GPU.
export const gpuLease = () => namedLease('local-generator-v1', 0)
async function namedLease(key: string, waitMs: number): Promise<Lease | null> {
  const address = (process.platform === 'win32' ? '\\\\.\\pipe\\' : '\0') + 'shotweave-' + key
  const until = Date.now() + waitMs
  for (;;) {
    const server = net.createServer((socket) => socket.destroy())
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(address, () => resolve())
      })
      server.unref()
      return () => server.close()
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e
      if (Date.now() >= until) return null
      await delay(90)
    }
  }
}
