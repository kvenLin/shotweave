import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
const bundle = await build({ entryPoints: ['studio/motion.ts'], write: false, bundle: true, format: 'esm' })
const { diagnose, split, bytes, routeFor, sourceAt, indexAt } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
)
const solid = (n) => Buffer.alloc(bytes, n)
const timing = await build({
  entryPoints: ['studio/action-timing.ts'],
  write: false,
  bundle: true,
  format: 'esm',
})
const { findWipes, beatPlan, actionPrompt, actionAdvice, fightBlocking } = await import(
  'data:text/javascript;base64,' + Buffer.from(timing.outputFiles[0].contents).toString('base64')
)
const ramp = Array.from({ length: 56 }, (_, i) => solid(i * 4))
test('Simple fight descriptions distinguish misses, impact and supported landings', () => {
  assert.match(fightBlocking('扫腿被对方闪过，翻身落地'), /clear gap.*supporting limbs/)
  assert.match(fightBlocking('支撑脚踩稳后挥拳'), /after visible contact/)
  assert.doesNotMatch(fightBlocking('翻身落地再站起'), /strike/)
  assert.equal(fightBlocking('女主角抬手指向远处的灯光'), '')
})
const m = { start: 300, end: 322, frames: 56, keyframes: [300, 309, 321], people: [] }
test('Short covered transition has one balanced seam and a missing or early wipe prompts review', () => {
  const dip = (at, n, value = 94) =>
    Array.from({ length: 42 }, (_, i) => solid(i >= at && i < at + n ? 10 : value))
  const ref = dip(14, 5),
    wipes = findWipes(ref, 100)
  assert.deepEqual(wipes, [{ start: 114, end: 119, split: 117 }])
  assert.deepEqual(
    split(ref, 100).map((s) => [s.start, s.end]),
    [
      [100, 117],
      [117, 142],
    ],
  )
  for (const clip of [dip(14, 1), dip(14, 14), dip(14, 5, 28), dip(0, 4), dip(39, 3)])
    assert.deepEqual(findWipes(clip, 100), [])
  const motion = { ...m, start: 100, end: 142, wipes }
  const risk = (v) => diagnose(motion, ref, v).flags.find((x) => x.code === 'wipe')
  assert.equal(risk(ref), undefined)
  assert.equal(risk(dip(14, 0)).sourceFrame, 117)
  assert.equal(risk(dip(3, 5)).frame, 17)
  assert.match(actionAdvice({ motion, prompt: '', english: '' })[0], /\[100, 117\).*\[117, 142\)/)
})
test('Beats use normalized guide time, preserve the original clock and distinguish a dodge from contact', () => {
  const beats = [
    { frame: 300, phase: 'evade', english: 'S1 ducks' },
    { frame: 321, phase: 'land', english: 'S1 lands' },
  ]
  const motion = { ...m, beats, foreground: 'right', source: 'film' }
  assert.deepEqual(
    beatPlan(motion, 22).map((b) => [b.frame, b.guideFrame, b.seconds, b.takeFrame]),
    [
      [300, 0, 0, 0],
      [321, 55, 2.29, 21],
    ],
  )
  assert.match(actionPrompt(motion), /visible gap/)
  assert.match(actionPrompt(motion), /support taking weight/)
  assert.equal(actionPrompt(m), '')
  const shot = { motion, prompt: 'handwritten', english: '' }
  const prior = { motion: { source: 'film', end: 300, foreground: 'left' } }
  assert.match(actionAdvice(shot, prior).join(' '), /反转.*手写/)
  assert.equal(actionAdvice(shot, { motion: { ...prior.motion, source: 'other' } }).length, 1)
  assert.equal(routeFor({ mode: 'auto', people: [], beats }, false).mode, 'reference')
})
test('One-frame flashes do not create a cut. Motion and portraits choose multi-reference.', () => {
  const f = Array.from({ length: 36 }, () => solid(0))
  f[10] = solid(255)
  assert.equal(split(f, 0).length, 1)
  assert.equal(routeFor({ mode: 'auto', people: [] }, false).mode, 'frames')
  assert.equal(routeFor({ mode: 'auto', people: [{}] }, false).mode, 'reference')
  assert.equal(routeFor({ mode: 'auto', people: [] }, true).anchors, true)
  for (let i = 300; i < 322; i++) assert.equal(sourceAt(m, indexAt(m, i)), i)
})
test('Reversal, pause and small subject flags never represent a pass', () => {
  const codes = (v) => diagnose(m, ramp, v).flags.map((f) => f.code)
  assert.deepEqual(codes(ramp), [])
  assert(codes([...ramp].reverse()).includes('reverse'))
  assert(codes(ramp.map(() => solid(0))).includes('hold'))
  const mark = { frame: 300, x: 0, y: 0, w: 0.1, h: 0.2 }
  const small = diagnose({ ...m, people: [{ role: '甲', marks: [mark] }] }, ramp, ramp)
  assert.deepEqual(
    small.flags.map((f) => f.code),
    ['unbound', 'wide'],
  )
})
test('Two marked costumes crossing: report a possible swap only when both areas change', () => {
  const a = solid(0)
  for (let i = 0; i < 54; i++) a.fill(240, (i * 96 + 48) * 3, (i + 1) * 96 * 3)
  const b = a.map((n) => 240 - n)
  const people = ['甲', '乙'].map((role, i) => ({
    role,
    portrait: 'ref' + i,
    marks: [{ frame: 309, x: 0.5 * i, y: 0.2, w: 0.5, h: 0.4 }],
  }))
  const risks = diagnose(
    { ...m, people },
    ramp.map(() => a),
    ramp.map(() => b),
  ).flags
  assert.equal(risks.length, 1)
  assert.equal(risks[0].code, 'swap')
  assert.equal(risks[0].sourceFrame, 309)
})
