import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
const { outputFiles } = await build({
  stdin: {
    contents:
      "export * from './studio/quality'; export * from './studio/video'; export {newShot} from './studio/types'; export {compose} from './studio/prompts';export {telaProgress} from './studio/progress'",
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  loader: { '.md': 'text' },
  write: false,
})
const {
  framesFor,
  sampling,
  controlPlan,
  compose,
  newShot,
  telaProgress,
  splitPlan,
  splitBlock,
  videoSize,
  qualities,
} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
test('Single pass remains the default. Split schedules preserve the chosen output dimensions and step budget', () => {
  assert.equal(splitPlan(undefined, 8, '1920x1088'), undefined)
  assert.equal(splitPlan('single', 6, '512x288'), undefined)
  assert.deepEqual(splitPlan('7+1', 8, '1920x1088'), {
    mode: '7+1',
    firstSize: '960x544',
    finalSize: '1920x1088',
    firstSteps: 7,
    secondSteps: 1,
  })
  for (const ratio of ['16:9', '9:16', '4:3', '3:4', '1:1', '2.39:1'])
    for (const quality of qualities) {
      if (quality === 'wide' && !['16:9', '9:16'].includes(ratio)) continue
      const size = videoSize(ratio, quality)
      for (const [mode, n] of [
        ['6+2', 8],
        ['4+2', 6],
        ['5+1', 6],
        ['24+1', 25],
      ]) {
        const p = splitPlan(mode, n, size)
        assert.equal(p.finalSize, size)
        assert.equal(p.firstSteps + p.secondSteps, n)
        p.firstSize
          .split('x')
          .map(Number)
          .forEach((d, i) => {
            const target = Number(size.split('x')[i])
            assert.ok(d % 32 === 0 && d < target && d * 2 >= target)
          })
      }
    }
})
test('Incompatible split settings fail explicitly before sampling', () => {
  for (const mode of ['5+3', '4+2', '7+1:size=2048x2048', '0+8', '8', ''])
    assert.throws(() => splitPlan(mode, 8, '512x288'), /双采/)
  assert.throws(() => splitPlan('7+1', 6, '512x288'), /6 步/)
  assert.match(splitBlock('mcp', false), /引擎/)
  assert.match(splitBlock('cli', true), /续拍/)
  assert.match(splitBlock('auto', false, true), /重绘/)
  assert.equal(splitBlock('managed', false), '')
})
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
test('Tela split HUD advances into target resolution without restarting cumulative steps', () => {
  for (const mode of ['7+1', '6+2']) {
    const split = { ...splitPlan(mode, 8, '1920x1088'), upscaler: 'test' }
    const steps = [],
      messages = []
    const parse = telaProgress(
      { report: (pct, msg) => messages.push({ pct, msg }), video: (v) => steps.push(v.step) },
      8,
      () => {},
      false,
      split,
    )
    parse('step 1/8\rstep ' + split.firstSteps + '/8\rstep ' + (split.firstSteps + 1) + '/')
    parse('8\rstep 8/8\rstep 7/8\rdecode video\n')
    assert.match(messages[1].msg, /960x544/)
    assert.match(messages[2].msg, /1920x1088 · 1/)
    assert.equal(steps.at(-1), 8)
    assert.equal(steps.length, split.secondSteps + 2)
    assert.ok(messages.every((v, i) => !i || v.pct > messages[i - 1].pct))
  }
})
test('Second-stage restart in Tela 0.5.25 is shown as cumulative progress', () => {
  for (const mode of ['7+1', '6+2']) {
    const split = splitPlan(mode, 8, '1920x1088')
    const steps = []
    const progress = telaProgress(
      { report() {}, video: (v) => steps.push(v.step) },
      8,
      () => {},
      false,
      split,
    )
    progress('step ' + split.firstSteps + '/8\nstep 1/' + split.secondSteps + '\n')
    progress('done ' + split.secondSteps + '/' + split.secondSteps + '\n')
    assert.deepEqual(steps, mode === '7+1' ? [7, 8] : [6, 7, 8])
  }
})
test('Engine peak is reported even across pipe boundaries', () => {
  const changes = []
  const progress = telaProgress({ report() {}, video: (v) => changes.push(v) }, 6, () => {})
  progress('[tela:perf] peak_vra')
  progress('m=15.09GiB vram_plan=resident=31/50\n')
  assert.equal(changes[0].peakGiB, 15.09)
})
