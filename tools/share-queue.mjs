// One-way display on the parent project's queue. Run only for the duration of a linked shoot.
// node tools/share-queue.mjs <shoot home> <shoot project UUID> <viewer home> <viewer project UUID>
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { z } from 'zod'

const [source, sourceId, target, project] = process.argv.slice(2)
for (const id of [sourceId, project]) z.string().uuid().parse(id)
assert(fs.existsSync(path.join(target, 'config.json')))
assert.notEqual(fs.realpathSync(source), fs.realpathSync(target))
const out = path.join(target, 'linked-queue-' + project + '.json')
const tmp = out + '.' + process.pid + '.tmp'
const get = async (url) => {
  const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(4500) })
  assert(r.ok)
  return r.json()
}
let failures = 0
let status = ''
for (;;) {
  try {
    const { url, pid } = JSON.parse(fs.readFileSync(path.join(source, 'bridge.json'), 'utf8'))
    assert(/^http:\/\/127\.0\.0\.1:\d{4,5}$/.test(url))
    const port = Number(new URL(url).port)
    const ping = await get(url + '/ping')
    assert(ping.app === 'shotweave' && ping.pid === pid)
    const state = await get(url + '/state')
    const jobs = state.jobs
      .filter((j) => j.project === sourceId && j.action === 'video')
      .slice(0, 250)
      .map(({ id, title, state, message, progress, position, created, elapsedSeconds, etaSeconds }) => ({
        id,
        title: title.slice(0, 240),
        state,
        message: message.slice(0, 400),
        progress,
        position,
        created,
        elapsedSeconds,
        etaSeconds,
      }))
    if (jobs.length) {
      fs.writeFileSync(tmp, JSON.stringify({ port, jobs, at: Date.now() }))
      fs.renameSync(tmp, out)
      const active = jobs.filter((j) => ['running', 'queued'].includes(j.state))
      const next = [jobs.length, active.length, active[0]?.title].join(' ')
      if (next !== status) console.log(next)
      status = next
      if (!active.length) break
    }
    failures = 0
  } catch (e) {
    if (++failures >= 10) throw e
  }
  await wait(2000)
}
