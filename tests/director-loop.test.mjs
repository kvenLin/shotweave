import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { actionFixture } from './action-fixture.mjs'

const lesson = { issue: 'expression', keep: '保留关切与侧光', adjust: '说完先别抿嘴，嘴角不抬', at: 0.54 }
async function fixture(t) {
  const api = await actionFixture(t, { shareGlobalByDefault: true })
  const call = (name, args) => api.invoke('agent', name, args)
  const { project, shots } = await call('create_project', {
    title: '观察',
    shots: [
      {
        title: '回答',
        mode: 'text',
        seconds: 3,
        seed: 712,
        description: '她望向窗外',
        english: 'She looks out at the rain.',
      },
      { title: '插镜', mode: 'text', english: 'Rain.' },
      { title: '接话', roles: ['甲'], english: 'She listens.' },
    ],
  })
  const ref = { project, shot: shots[0] }
  const view = await call('inspect_prompt', ref)
  const p = api.findProject(project)
  const s = p.shots[0]
  const a = {
    id: randomUUID(),
    kind: 'video',
    duration: 3,
    review: 'pending',
    name: '首条',
    seed: view.video.seed,
    recipe: view.prompt,
    generation: { ...view.video, references: [], elapsedSeconds: 64 },
  }
  api.addMedia(p, a, s)
  api.commit(p)
  const human = (name, args) => api.invoke('human', name, { project, revision: p.rev, ...args })
  const review = {
    ...ref,
    take: a.id,
    performance: '开口时像在笑',
    sound: '环境音清楚',
    recommendation: 'retake',
    lesson,
  }
  const retry = { ...ref, retake: { take: a.id, goal: lesson.adjust, seed: 817 } }
  const enable = (limit = 1, minutes = 4) => human('director_budget', { limit, minutes })
  const approve = () => call('record_take_review', review)
  return { api, call, human, ref, p, a, review, retry, enable, approve }
}
test('AI can review but cannot activate a budget or share a private lesson. Global recall follows project permission', async (t) => {
  const { api, call, human, ref, p, review, approve } = await fixture(t)
  await assert.rejects(call('director_budget', { ...ref, revision: p.rev, limit: 1, minutes: 10 }))
  await assert.rejects(
    call('director_memory', {
      project: p.id,
      revision: p.rev,
      libraryRevision: api.shelf.rev,
      entry: lesson,
    }),
  )
  await assert.rejects(call('record_take_review', { ...review, lesson: { ...lesson, at: 3 } }), /时间/)
  await approve()
  const get = async () => (await call('get_direction', ref)).shots[0].coach
  assert.equal((await get()).memory[0].status, '避坑')
  assert.equal(p.shots[0].review, 'pending')
  await human('director_memory', { entry: lesson, libraryRevision: api.shelf.rev })
  assert((await get()).memory.some((v) => v.status === '人工收录'))
  assert.equal((await call('pending_work', { project: p.id })).retakeQueue.length, 1)
  p.shareGlobal = false
  api.commit(p)
  assert(!(await get()).memory.some((v) => v.status === '人工收录'))
  await assert.rejects(human('director_memory', { entry: lesson, libraryRevision: api.shelf.rev }), /全局库/)
  p.shareGlobal = true
  api.commit(p)
  await human('director_memory', { remove: api.shelf.playbook[0].id, libraryRevision: api.shelf.rev })
  assert.equal(api.shelf.playbook.length, 0)
  await human('record_take_review', review)
  await assert.rejects(approve(), /人工观察/)
  assert.equal(p.shots[0].takeReviews[review.take].by, 'human')
})
test('Preview locks the original recipe, prevents accidental queueing and preserves the cut', async (t) => {
  const { api, p, a, call, retry, approve, enable } = await fixture(t)
  const view = (r = retry) => call('inspect_prompt', r)
  await assert.rejects(view(), /补拍理由/)
  await approve()
  await assert.rejects(view(), /开启/)
  await enable(1, 1)
  await assert.rejects(view(), /时间/)
  await enable()
  await assert.rejects(view({ ...retry, retake: { ...retry.retake, prompt: a.recipe } }))
  await assert.rejects(view({ ...retry, retake: { ...retry.retake, seed: a.seed } }), /没有变化/)
  await assert.rejects(
    view({ ...retry, retake: { take: a.id, goal: '动作', prompt: a.recipe + '<d>[English] Hello</d>' } }),
    /台词/,
  )
  await assert.rejects(
    view({ ...retry, quality: a.generation.quality === 'large' ? 'standard' : 'large' }),
    /尺寸/,
  )
  const { prompt, revision, video } = await view()
  assert.equal(prompt, a.recipe)
  assert.equal(video.seed, 817)
  const args = { ...retry, revision, kind: 'video', expectedPrompt: prompt }
  await assert.rejects(call('generate_shot', { ...args, revision: revision - 1 }))
  await assert.rejects(call('generate_shot', { ...args, expectedPrompt: 'wrong' }), /原文/)
  await assert.rejects(call('generate_shot', { ...args, seeds: [9, 10] }))
  const before = structuredClone(p.shots[0])
  await call('generate_shot', args)
  const job = api.jobs[0]
  assert.equal(job.retake.base, a.id)
  assert.equal(job.retake.variable, 'seed')
  assert.deepEqual(job.recipe.lockedRefs, [])
  assert.equal(job.video.seed, 817)
  assert.deepEqual(p.shots[0], before)
  await assert.rejects(view(), /次数/)
  await assert.rejects(enable(), /结束/)
  job.state = 'failed'
  await assert.rejects(view(), /次数/)
  await enable()
  p.shots[0].review = 'approved'
  api.commit(p)
  await assert.rejects(view(), /通过审核/)
})
test('Camera memory crosses cutaways. An unreviewed retake supersedes its base. Repeated failure stops.', async (t) => {
  const { api, p, call, approve, a, retry, enable } = await fixture(t)
  await approve()
  await enable(2)
  const [s, , last] = p.shots
  const pic = { id: randomUUID(), kind: 'image' }
  p.assets.push(pic)
  s.refs = [pic.id]
  last.refs = [pic.id]
  s.acting = { scene: '走廊', propOut: '杯子在左手', light: '左' }
  last.acting = { scene: '走廊', propIn: '杯子在右手', light: '右' }
  const hints = api.coaching(p, last)
  assert.equal(hints.previous.id, s.id)
  assert.equal(hints.anchor.id, s.id)
  assert.equal(hints.memory[0].take, a.id)
  assert(hints.risks.some((t) => t.includes('同场道具')))
  assert.equal(hints.route.mode, 'reference')
  const draft = api.retakeDraft(p, s, a.id)
  assert.match(draft.prompt, /lip corners/)
  const b = { ...a, id: randomUUID(), recipe: draft.prompt, retake: { base: a.id } }
  api.addMedia(p, b, s, false)
  api.commit(p)
  assert.equal(api.nextRetake(p, s, []).length, 0)
  await assert.rejects(call('inspect_prompt', retry), /请先复看/)
  assert.deepEqual(api.coaching(p, s).deltas[0].fields, ['原文'])
  await call('record_take_review', {
    project: p.id,
    shot: s.id,
    take: b.id,
    performance: '仍有不合适的笑',
    sound: '正常',
    recommendation: 'retake',
    lesson,
  })
  assert.equal(api.nextRetake(p, p.shots[0], [])[0].stop, true)
  await assert.rejects(
    call('inspect_prompt', { ...retry, retake: { ...retry.retake, take: b.id } }),
    /连续两次/,
  )
})
test('Single speaker repair preserves stage directions, spoken text and language tags. Luma and timing stay advisory', async (t) => {
  const { api, a, p, approve } = await fixture(t)
  await approve()
  const s = p.shots[0],
    v = p.assets.find((x) => x.id === a.id)
  s.dialogue = '甲：Stay. Stay.'
  s.takeReviews[a.id].lesson.issue = 'speaker'
  v.recipe = '<d>[English] Stay.</d> <d>[English] Stay.</d>'
  const draft = () => api.retakeDraft(p, s, a.id).prompt
  assert.equal(api.spokenText(draft()), 'staystay')
  assert(api.sameLines(v.recipe, draft()))
  assert(!api.sameLines(v.recipe, draft().replace('English', 'Chinese')))
  assert(!api.sameLines(v.recipe, v.recipe + '<d>'))
  assert.equal(api.takeDialogue(s, v.recipe).notes.length, 2)
  assert.equal(api.takeDialogue(s, draft()).notes.length, 1)
  assert.equal(api.takeDialogue({ ...s, dialogue: '甲：Stay.' }, draft()).notes.length, 2)
  assert.equal(draft().match(/<d>/g).length, 1)
  v.recipe = v.recipe.replace('</d> <d>', '</d> She stops. <d>')
  assert.match(draft(), /She stops/)
  s.dialogue += '\n乙：真的？'
  assert.equal(draft(), undefined)
  assert.equal(api.spokenText("<d>[English] DON'T—</d><d>[Chinese]真的？</d>"), 'dont真的')
  assert(api.readTime('You know me.') > 1)
  const black = Buffer.alloc(64 * 36 * 7)
  const l = api.sampleLuma(Buffer.concat([black, Buffer.alloc(64 * 36, 122)]))
  assert.equal(l.black.length, 7)
  assert.deepEqual(l.holds, [0])
  assert.equal(l.peaks[0], 1.17)
})

test('Cadence review distinguishes recurring near-repeats in motion from deliberate pauses', async (t) => {
  const { sampleCadence, sampleLuma } = await actionFixture(t)
  const series = (skip) => {
    let n = 0
    return Array.from({ length: 48 }, (_, f) => {
      if (!skip(f)) n++
      const frame = Buffer.alloc(64 * 36, 90)
      frame.fill(120 + (n % 2) * 28 + (f % 2), 0, 256)
      return frame
    })
  }
  const periodic = series((f) => f % 4 === 3)
  const result = sampleCadence(Buffer.concat(periodic))
  assert.equal(result.period, 4)
  assert.equal(result.count, 11)
  assert(result.frames.length === 3 && result.frames.every((f) => f % 4 === 3))
  for (const skip of [() => true, () => false, (f) => f === 19, (f) => f > 7 && f < 28]) {
    assert.equal(sampleCadence(Buffer.concat(series(skip))), null)
  }
  assert.deepEqual(
    sampleLuma(Buffer.concat(periodic), 4),
    sampleLuma(Buffer.concat(periodic.filter((_, i) => i % 4 === 0))),
  )
})
