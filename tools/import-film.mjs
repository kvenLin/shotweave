import fs from 'node:fs'
import path from 'node:path'
const root = path.resolve(process.argv[2] || '.')
const file = (...p) => path.join(root, ...p)
const read = (...p) => fs.readFileSync(file(...p), 'utf8').replace(/^\uFEFF/, '')
const url = 'http://127.0.0.1:' + (Number(process.env.SHOTWEAVE_PORT) || 17873)
async function send(route, body) {
  const res = await fetch(url + route, { method: 'POST', headers: { 'X-ShotWeave': '1' }, body })
  const out = await res.json()
  if (!res.ok) throw Error(out.error)
  return out
}
const call = (name, args) => send('/api', JSON.stringify({ name, args }))
const script = JSON.parse(read('script', 'project.json'))
const cuts = JSON.parse(read('edit.json'))
const fps = 24
const shots = cuts.map(({ src, start, end, dialogue, assessment }, i) => {
  if (!/^[0-9a-z_-]+$/i.test(src) || !fs.existsSync(file('source', src + '.mp4')))
    throw Error('Missing clip ' + src)
  const ref = script.shots[Number.parseInt(src, 10) - 1]
  const name = ref?.notes?.match(/·\s*([^\s]+)/)?.[1] || '镜头 ' + (i + 1)
  const prompt = fs.existsSync(file('prompts', src + '.txt')) ? read('prompts', src + '.txt') : ''
  return {
    title: name + (cuts[i - 1]?.src.slice(0, 2) === src.slice(0, 2) ? ' · 续' : ''),
    description: ref?.visualPrompt || assessment,
    dialogue: dialogue || '',
    notes: assessment || '',
    seconds: Math.max(2, Math.round((end - start) / fps)),
    prompt: prompt.includes('subject_definitions:') ? prompt : '',
  }
})
const target = process.argv[3]
const active = target ? await call('get_project', { project: target }) : null
if (active && (active.title !== script.title || active.shots.length !== shots.length))
  throw Error('Project mismatch')
const { project, shots: ids } = active
  ? { project: target, shots: active.shots.map((s) => s.id) }
  : await call('create_project', {
      title: script.title,
      ratio: script.aspectRatio,
      script: script.scriptDraft,
      shots,
    })
console.log('Project', project)
const upload = (src, shot = '') =>
  send('/upload?' + new URLSearchParams({ project, shot, name: path.basename(src) }), fs.readFileSync(src))
if (!active) {
  for (const [i, { src, offset, start, end }] of cuts.entries()) {
    const a = await upload(file('source', src + '.mp4'), ids[i])
    const trimIn = offset / fps,
      trimOut = (offset + end - start) / fps
    if (trimOut > a.duration + 0.002) console.warn('Tail clamped', src, trimOut, a.duration)
    await call('edit_cut', { project, shot: ids[i], trimIn, trimOut: Math.min(a.duration, trimOut) })
    console.log(i + 1, src, a.width, a.height)
  }
  const music = file('audio', 'music-retimed.wav')
  if (fs.existsSync(music)) {
    const a = await upload(music)
    await call('edit_project', { project, music: a.id, musicGain: 0.16 })
  }
}
if (fs.existsSync(file('shots.json'))) {
  const records = JSON.parse(read('shots.json'))
  const byName = new Map(active?.assets.map((a) => [a.name, a.id]))
  for (const [i, cut] of cuts.entries()) {
    const setup = records[cut.src]
    if (!setup) continue
    const mode = setup.mode === 'fl2va' ? 'frames' : 'reference'
    const names = mode === 'frames' ? [setup.first, setup.last].filter(Boolean) : setup.refs
    const refs = []
    for (const name of names) {
      if (path.basename(name) !== name) throw Error('Invalid reference')
      if (!byName.has(name)) byName.set(name, (await upload(file('assets', name))).id)
      refs.push(byName.get(name))
    }
    await call('edit_shot', {
      project,
      shot: ids[i],
      values: { refs, mode, seconds: setup.length, seed: setup.seed },
    })
  }
  console.log('Reference map restored')
}
console.log('Ready for manual review.')
