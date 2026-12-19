import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'

// Read-only progress for a linked shoot. These records never enter the local scheduler or MCP.
const snapshot = z.object({
  port: z.number().int().min(1024).max(65535),
  at: z.number().int(),
  jobs: z
    .array(
      z.object({
        id: z.string().uuid(),
        title: z.string().max(240),
        progress: z.number().min(0).max(1),
        message: z.string().max(400),
        state: z.enum(['queued', 'running', 'done', 'failed', 'cancelled']),
        position: z.number().int().nonnegative().optional(),
        created: z.string().max(48),
        elapsedSeconds: z.number().nonnegative().optional(),
        etaSeconds: z.number().nonnegative().optional(),
      }),
    )
    .min(1)
    .max(250),
})

export function linkedQueue(home: string, project: string) {
  if (!z.string().uuid().safeParse(project).success) return
  try {
    const file = path.join(home, 'linked-queue-' + project + '.json')
    if (!fs.existsSync(file)) return
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.size > 512 * 1024) return
    const { port, at, jobs } = snapshot.parse(JSON.parse(fs.readFileSync(file, 'utf8')))
    const age = Date.now() - at
    if (age > 86400000 || age < -5000) return
    const live = jobs.some((j) => j.state === 'running' || j.state === 'queued')
    return { port, jobs, stale: live && age > 15000 }
  } catch {
    return
  }
}

export type LinkedQueue = NonNullable<ReturnType<typeof linkedQueue>>
