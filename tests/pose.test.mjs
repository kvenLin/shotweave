import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { randomUUID } from 'node:crypto'
const bundle = await build({
  stdin: {
    contents: "export {posePlan,poseBlock} from './studio/pose'; export {tools} from './studio/contracts'",
    resolveDir: process.cwd(),
  },
  platform: 'node',
  write: false,
  bundle: true,
  format: 'esm',
})
const { posePlan, poseBlock, tools } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
)
const take = randomUUID(),
  guide = randomUUID(),
  portrait = randomUUID()
const mark = (frame = 300) => ({ frame, x: 0.2, y: 0.1, w: 0.25, h: 0.8 })
function scene() {
  const motion = {
    mode: 'reference',
    start: 300,
    end: 321,
    frames: 56,
    guide,
    source: randomUUID(),
    people: [{ role: '甲', portrait, marks: [mark(320), mark()] }],
  }
  const s = {
    id: randomUUID(),
    roles: ['甲'],
    seconds: 2,
    mode: 'reference',
    takes: [take],
    binding: {},
    refs: [guide, portrait],
    motion,
  }
  const video = { kind: 'video', duration: 56 / 24, width: 1280, height: 544 }
  const p = {
    id: randomUUID(),
    assets: [
      { id: take, ...video },
      { id: guide, ...video, height: 536 },
    ],
    shots: [s],
  }
  const params = { project: p.id, shot: s.id, pose: { take, role: '甲' } }
  const plan = (v = {}) =>
    posePlan(
      p,
      s,
      tools.inspect_pose.shape.parse({ ...params, pose: { ...params.pose, ...v } }).pose,
      '1280x544',
    )
  return { p, s, plan, params }
}
test('Pose preview, prompt and render have identical strict inputs, defaults and immutable ranges', () => {
  const { s, plan, params } = scene()
  const a = tools.inspect_pose.shape.parse(params)
  const b = tools.inspect_prompt.shape.parse(params)
  const c = tools.generate_shot.shape.parse({ ...params, kind: 'video' })
  assert.deepEqual(a.pose, b.pose)
  assert.deepEqual(a.pose, c.pose)
  assert.equal(a.pose.part, 'body')
  assert.equal(a.pose.mix, 1)
  const p = plan()
  assert.deepEqual(
    p.marks.map((x) => x.frame),
    [300, 320],
  )
  assert.deepEqual(
    s.motion.people[0].marks.map((x) => x.frame),
    [320, 300],
  )
  assert.equal(p.start, 300)
  assert.equal(p.end, 321)
  assert.equal(plan({ marks: [{ ...mark(), angle: 180 }], align: 0 }).marks[0].angle, 180)
  for (const input of [
    { file: 'alternate.mp4' },
    { align: -0.2 },
    { mix: 0 },
    { denoise: 2 },
    { padding: 0 },
    { marks: [{ ...mark(), angle: 2000 }] },
  ])
    assert.throws(() => plan(input))
})
test('Pose plans reject missing guides, cross-shot media, obsolete motion, mismatched grids, proportions and resolution', () => {
  const { s, p, plan } = scene()
  assert.throws(() => plan({ role: '乙' }), /角色/)
  assert.throws(() => plan({ take: randomUUID() }), /本镜/)
  const [media, ref] = p.assets
  for (const patch of [
    { width: 1248 },
    { duration: 73 / 24 },
    { archived: true },
    { motionSource: { guide: 'another' } },
  ]) {
    p.assets[0] = { ...media, ...patch }
    assert.throws(() => plan())
  }
  p.assets[0] = media
  ref.height = 720
  assert.throws(() => plan(), /比例/)
  ref.height = 536
  s.seconds = 4
  assert.throws(() => plan(), /时长/)
  s.seconds = 2
  s.refs = []
  assert.throws(() => plan(), /引导/)
})
test('No wraparound, backward jumps, duplicate or out-of-range markers', () => {
  const { plan } = scene()
  const beat = (frame, takeFrame) => ({ frame, takeFrame })
  const pin = { joint: 'rightElbow', frame: 306, x: 0.45, y: 0.21 }
  for (const bad of [
    { start: 295 },
    { end: 322 },
    { start: 309, end: 310 },
    { marks: [mark(), mark()] },
    { marks: [{ ...mark(), x: 0.9 }] },
    { marks: [mark(321)] },
    { pins: [pin, pin] },
    { pins: [{ ...pin, frame: 321 }] },
    { beats: [beat(309, 25), beat(310, 21)] },
    { beats: [beat(319, 55)] },
    { beats: [beat(305, 42)] },
    { beats: [beat(300, 56)] },
  ])
    assert.throws(() => plan(bad))
  assert.equal(plan({ pins: [pin], beats: [beat(310, 26), beat(320, 53)] }).beats[1].takeFrame, 53)
})
test('Sparse joints need a corrected track and unsafe masks are rejected even after edits', () => {
  const { plan } = scene()
  const ok = { activeFrames: 56, validFrames: 56, weakFrames: [], maxArea: 0.3 }
  assert.equal(poseBlock(plan(), ok), '')
  const weak = { ...ok, weakFrames: Array.from({ length: 16 }, (_, i) => 300 + i) }
  assert.match(poseBlock(plan(), weak), /关节/)
  const explicit = plan({ marks: [mark()] })
  assert.equal(poseBlock(explicit, weak), '')
  assert.match(poseBlock(explicit, { ...ok, validFrames: 3 }), /遮罩不足/)
  assert.match(poseBlock(explicit, { ...ok, maxArea: 0.9 }), /过大/)
})
