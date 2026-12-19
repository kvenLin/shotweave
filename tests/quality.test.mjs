import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
const { outputFiles } = await build({
  stdin: {
    contents:
      "export * from './studio/quality'; export {newShot} from './studio/types'; export {compose} from './studio/prompts';export {telaProgress} from './studio/progress'",
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  loader: { '.md': 'text' },
  write: false,
})
const { framesFor, sampling, controlPlan, compose, newShot, telaProgress } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
)
const assets = ['a', 'b', 'c']
  .map((id) => ({ id, kind: 'image' }))
  .concat([
    { id: 'voice', kind: 'audio' },
    { id: 'clip', kind: 'video', duration: 4 },
  ])
const p = { assets, cast: [], script: '', look: '', shots: [] }
const s = {
  ...newShot,
  seconds: 4,
  mode: 'reference',
  english: 'The lead hand recoils.',
  refs: ['a', 'voice', 'b'],
  steps: 8,
}
test('Sampler policy preserves custom steps, with opt-in historical Euler and full Pika schedule', () => {
  const ref = sampling(s, 'ref_nv')
  assert.equal(ref.sampler, 'lcm')
  assert.equal(ref.steps, 6)
  assert.equal(ref.knots, '1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0')
  assert.equal(ref.shift, '12/3')
  assert.equal(sampling({ ...s, tuning: { preset: 'legacy' } }, 'ref_nv').sampler, 'euler')
  assert.equal(sampling({ ...s, steps: 13 }, 'ref_nv').steps, 13)
  assert.equal(sampling({ ...s, mode: 'text' }, 'nv').adapter, 'turbo')
  assert.equal(sampling({ ...s, tuning: { preset: 'base' } }, 'ref_int8').adapter, undefined)
  assert.equal(sampling({ ...s, mode: 'frames' }, 'int8').steps, 25)
  assert.throws(() => sampling({ ...s, tuning: { preset: 'turbo' } }, 'ref_nv'))
  assert.throws(() => sampling({ ...s, mode: 'text', tuning: { preset: 'pika' } }, 'nv'))
})
test('Prompts use effective H3 frames, shot-specific headings and pinned image indices excluding audio', () => {
  assert.equal(framesFor(s), 90)
  assert.equal(framesFor({ ...s, tuning: { timing: 'cover' } }), 107)
  const pins = [
    { image: 'c', frame: 36 },
    { image: 'b', frame: 52 },
  ]
  const shot = { ...s, tuning: { pins, cues: [{ frame: 43, english: 'Both palms separate' }] } }
  const plan = controlPlan(p, shot, 90, false)
  assert.deepEqual(plan.extras, ['c'])
  assert.equal(plan.csv, 'none,52,36')
  const raw = compose(p, shot).prompt
  assert.match(raw, /subject_definitions:/)
  assert.match(raw, /0.0-3.75s/)
  assert.match(raw, /1.50s match the full composition of <Picture 3>/)
  assert.match(raw, /1.79s, Both palms separate/)
  const base = { ...s, mode: 'frames', refs: ['a', 'b'], tuning: { timing: 'cover' } }
  const fromImages = compose(p, base).prompt
  assert.match(fromImages, /Picture 2.*4.46 seconds/)
  assert.match(fromImages, /integrated_multimodal_description:/)
  assert.doesNotMatch(fromImages, /subject_definitions:/)
  assert.equal(compose(p, { ...base, prompt: raw }).prompt, raw)
  assert.ok(compose(p, { ...s, prompt: fromImages }).warn.some((t) => t.includes('手写提示词')))
})
test('Invalid pose, conflicting controls, duplicate/out-of-range times and stale assets cannot be sent', () => {
  const check = (tuning, blocked = false) => controlPlan(p, { ...s, tuning }, 90, blocked)
  const control = { asset: 'clip', kind: 'pose', extract: 'pair', start: 0, end: 0.75, strength: 1 }
  assert.equal(check({ control }).control.kind, 'pose')
  assert.throws(() => check({ control }, true))
  assert.throws(() => check({ control: { ...control, kind: 'depth' } }))
  assert.throws(() => check({ control: { ...control, asset: 'a' } }))
  assert.throws(() => check({ control: { ...control, start: 1 } }))
  assert.throws(() =>
    check({
      pins: [
        { image: 'a', frame: 4 },
        { image: 'c', frame: 4 },
      ],
    }),
  )
  assert.throws(() => check({ pins: [{ image: 'a', frame: 90 }] }))
  assert.throws(() => check({ pins: [{ image: 'missing', frame: 60 }] }))
  assert.throws(() =>
    check({
      cues: [
        { frame: 12, english: 'A' },
        { frame: 9, english: 'B' },
      ],
    }),
  )
  assert.throws(() => check({ cues: [{ frame: 3, english: ' ' }] }))
})
test('Engine peak is reported even across pipe boundaries', () => {
  const changes = []
  const progress = telaProgress({ report() {}, video: (v) => changes.push(v) }, 6, () => {})
  progress('[tela:perf] peak_vra')
  progress('m=15.09GiB vram_plan=resident=31/50\n')
  assert.equal(changes[0].peakGiB, 15.09)
})
