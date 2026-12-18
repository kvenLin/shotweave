import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import path from 'node:path'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
const home = process.env.SHOTWEAVE_HOME
assert(home && path.basename(home).startsWith('.test-') && process.env.SHOTWEAVE_PORT)
const url = 'http://127.0.0.1:' + process.env.SHOTWEAVE_PORT
const rpc = async (name, args) => {
  const r = await fetch(url + '/api', {
    method: 'POST',
    headers: { 'X-ShotWeave': '1' },
    body: JSON.stringify({ name, args }),
  })
  const val = await r.json()
  if (!r.ok) throw Error(val.error)
  return val
}
async function wait(job) {
  for (let i = 0; i < 160; i++) {
    const [j] = await rpc('list_jobs', { job })
    if (j.state === 'done') return j.result
    if (j.state === 'failed' || j.state === 'cancelled') throw Error(j.message)
    await delay(1200)
  }
  throw Error('job timed out')
}
const state = await (await fetch(url + '/state')).json()
assert.equal(path.resolve(state.config.data), path.join(path.resolve(home), 'projects'))
const videoJob = state.jobs.find((j) => j.action === 'video' && j.state === 'done')
const { project, shot } = videoJob
await rpc('switch_project', { project })
let p = await rpc('get_project', { project })
assert(p.title.endsWith('测试'))
const up = await wait(
  (await rpc('generate_shot', { project, shot, kind: 'enhance', quality: 'draft', strength: 0.42 })).job,
)
p = await rpc('get_project', { project })
const sr = p.assets.find((a) => a.id === up)
console.log('x2plus', sr.width, sr.height, sr.duration)
assert.equal(sr.width, 1024)
assert.equal(p.shots[0].take, videoJob.result)
await rpc('edit_cut', { project, shot, trimIn: 6 / 24, trimOut: 42 / 24 })
const tail = (await rpc('add_shot', { project, values: { title: '尾镜' } })).shot
await rpc('edit_cut', { project, shot: tail, take: up, trimIn: 1, trimOut: 2.5 })
const music = path.join(p.inbox, 'sine.wav')
execFileSync(state.config.ffmpeg, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=f=330:d=1', music])
const track = await rpc('attach_media', { project, filename: path.basename(music) })
await rpc('edit_project', { project, music: track.id, musicGain: 0.1 })
await assert.rejects(rpc('export_film', { project, confirm: true }), /人工/)
for (const ref of [{}, { asset: track.id }, { shot }, { shot: tail }])
  await rpc('review', { project, ...ref, decision: 'approved' })
await assert.rejects(rpc('export_film', { project }), /confirm/)
const out = await wait((await rpc('export_film', { project, size: 1080, confirm: true })).job)
p = await rpc('get_project', { project })
const film = p.exports.find((e) => e.id === out)
const info = JSON.parse(
  execFileSync(path.join(path.dirname(state.config.ffmpeg), 'ffprobe.exe'), [
    '-v',
    'error',
    '-show_entries',
    'stream=width,height,nb_frames,codec_name,duration',
    '-of',
    'json',
    film.path,
  ]),
)
console.log(info)
assert.equal(info.streams[0].height, 1080)
assert.equal(+info.streams[0].nb_frames, 72)
assert.equal(info.streams[1].codec_name, 'aac')
await rpc('edit_cut', { project, shot, volume: 0.7 })
await assert.rejects(rpc('export_film', { project, confirm: true }), /人工/)
console.log('Pass')
