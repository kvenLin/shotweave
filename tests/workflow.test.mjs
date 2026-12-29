import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { actionFixture } from './action-fixture.mjs'

const A = 'a'.repeat(32),
  B = 'b'.repeat(32)
function client(api, space = A) {
  return (name, args = {}, actor = 'agent') =>
    api.withWorkspace(space, () => api.invoke(actor, name, args, 'codex'))
}
async function projectFixture(t, workflow = {}, count = 3) {
  const a = await actionFixture(t, { agent: true, activeOnly: true })
  const call = client(a)
  const { project, shots } = await call('create_project', {
    title: '灯塔',
    idea: '潮水退去。',
    workflow,
    shots: Array.from({ length: count }, (_, i) => ({
      title: '岸边' + i,
      english: 'A boat arrives at a pier.',
    })),
  })
  const p = () => a.findProject(project)
  const view = () => call('get_workflow', { project })
  const update = (name, args = {}, actor = 'human') =>
    call(name, { project, revision: p().rev, ...args }, actor)
  const review = (keys, decision = 'approved', note = '') =>
    update('review_workflow', { keys, decision, note })
  const queue = (shot) => update('generate_shot', { kind: 'video', shot }, 'agent')
  const take = (i) => {
    const id = randomUUID(),
      item = p()
    a.addMedia(
      item,
      {
        id,
        kind: 'video',
        duration: 2,
        name: '试拍' + i,
        review: 'pending',
        note: '',
        created: new Date().toISOString(),
      },
      item.shots[i],
    )
    a.commit(item)
    return id
  }
  return { a, call, project, shots, p, view, update, review, queue, take }
}
test('Default collaboration parks work without reserving a GPU, then resumes the pilot and remaining shots separately', async (t) => {
  const { a, p, call, view, review, queue, project, shots, take } = await projectFixture(t)
  assert.equal((await view()).mode, 'collaborative')
  assert.equal((await view()).enabled.frames, false)
  const last = await queue(shots[2]),
    pilot = await queue(shots[0])
  const row = (j) => a.jobs.find((x) => x.id === j.job)
  assert.match(last.reviewWait, /剧本/)
  assert.equal((await call('list_jobs', { job: last.job }))[0].position, undefined)
  await assert.rejects(
    call('review_workflow', { project, revision: p().rev, keys: ['script'], decision: 'approved' }),
    /不支持/,
  )
  const rev = p().rev
  const pending = call('get_workflow', { project, afterRevision: rev, waitSeconds: 3 })
  await review(['script', 'board'])
  assert.equal((await pending).revision, rev + 1)
  assert.equal(row(pilot).reviewWait, undefined)
  assert.match(row(last).reviewWait, /等待选片/)
  assert.equal(row(last).state, 'queued')
  await assert.rejects(review(['shot:' + shots[0]]), /未就绪/)
  await call('cancel_job', { job: pilot.job })
  const id = take(0)
  await review(['shot:' + shots[0]], 'changes', '转身太快')
  assert.match(row(last).reviewWait, /退回/)
  assert.equal((await call('pending_work', { project })).workflow.items.find((x) => x.pilot).note, '转身太快')
  await review(['shot:' + shots[0]])
  assert.equal(p().assets.find((x) => x.id === id).review, 'approved')
  assert(!row(last).reviewWait)
  assert.equal((await call('list_jobs', { job: last.job }))[0].position, 1)
  assert.equal(a.jobs.length, 2)
  await assert.rejects(call('export_film', { project, confirm: true }), /缺少有效视频/)
})
test('Review batches are atomic, revision bound and invalidated only by related edits', async (t) => {
  const { a, call, project, p, review, update, view, queue, shots, take } = await projectFixture(t)
  const old = p().rev
  await assert.rejects(review(['script', 'shot:' + shots[2]]), /未就绪/)
  await assert.rejects(review(['script', 'script']), /重复/)
  assert.equal(p().rev, old)
  assert.equal(p().scriptReview, 'pending')
  await review(['script', 'board'])
  await assert.rejects(
    call(
      'review_workflow',
      { project, revision: old, keys: ['board'], decision: 'changes', note: '旧意见' },
      'human',
    ),
    /更新/,
  )
  take(0)
  assert.equal((await view()).items.find((r) => r.key === 'board').state, 'approved')
  const queued = await queue(shots[2])
  await update('edit_shot', { shot: shots[2], values: { description: '走入灯下' } })
  const stale = a.jobs.find((j) => j.id === queued.job)
  assert.equal(stale.state, 'failed')
  assert.match(stale.message, /重新预览/)
  assert.equal((await view()).items.find((r) => r.key === 'board').state, 'pending')
  assert.equal(p().scriptReview, 'pending')
  await assert.rejects(review(['board'], 'changes', '  '), /写明/)
})
test('Director mode accepts a non-first pilot and requires ordered take approvals. AI cannot weaken a live gate', async (t) => {
  const { a, p, view, update, shots, queue, review, take } = await projectFixture(t, { mode: 'director' })
  await update('configure_workflow', { pilots: [shots[1]] })
  assert.equal((await view()).enabled.shots, true)
  const shot3 = await queue(shots[2]),
    shot1 = await queue(shots[0])
  const job = (r) => a.jobs.find((j) => j.id === r.job)
  await review(['script', 'board'])
  assert.match(job(shot1).reviewWait, /镜头 2/)
  take(1)
  await review(['shot:' + shots[1]])
  assert(!job(shot1).reviewWait)
  assert.match(job(shot3).reviewWait, /镜头 1/)
  await update('configure_workflow', { mode: 'auto' }, 'agent')
  assert.equal(p().workflow.proposal.mode, 'auto')
  assert.equal((await view()).mode, 'director')
  assert(job(shot3).reviewWait)
  await assert.rejects(update('decide_workflow', { accept: true }, 'agent'), /不支持/)
  await update('decide_workflow', { accept: true })
  assert.equal((await view()).mode, 'auto')
  assert(!job(shot3).reviewWait)
  assert((await view()).blockers.length)
})
test('Custom milestones block their intended phases, final approval never authorizes export or future takes', async (t) => {
  const { p, update, review, view, queue, call, shots, take, project, a } = await projectFixture(
    t,
    {
      mode: 'auto',
      milestones: [
        { title: '校对字幕', before: 'export' },
        { title: '片头站位', before: 'video' },
      ],
    },
    1,
  )
  const result = await queue(shots[0])
  assert.match(result.reviewWait, /片头站位/)
  await review(['custom:片头站位'])
  assert(!a.jobs[0].reviewWait)
  await call('cancel_job', { job: result.job })
  take(0)
  await review(['script', 'shot:' + shots[0]])
  await assert.rejects(call('export_film', { project, confirm: true }), /校对字幕/)
  await review(['custom:校对字幕'])
  assert.deepEqual((await view()).blockers, [])
  assert.equal(p().exports.length, 0)
  await assert.rejects(call('export_film', { project }), /confirm/)
  await update('edit_cut', { shot: shots[0], trimIn: 0.25 })
  assert.match((await view()).blockers.join(' '), /校对字幕/)
  assert.match((await view()).blockers.join(' '), /人工确认/)
})
test('Reference, cast and audible track checks apply to the exact bound assets', async (t) => {
  const { p, a, view, review, shots } = await projectFixture(t, { mode: 'director' })
  const add = (kind) => {
    const id = randomUUID()
    p().assets.push({ id, kind, review: 'pending', name: '候选', duration: 4, note: '' })
    return id
  }
  const face = add('image'),
    voice = add('audio'),
    bgm = add('audio'),
    ref = add('image')
  p().cast = [{ role: '船长', portrait: face, audio: voice }]
  p().shots[1].refs = [ref]
  p().music = bgm
  a.commit(p())
  await review(['script', 'board', 'cast:船长', 'music:' + bgm, 'frames:' + shots[1]])
  assert(p().cast[0].portraitConfirmed && p().cast[0].voiceConfirmed)
  assert(p().assets.every((x) => x.review === 'approved'))
  p().assets.find((x) => x.id === ref).review = 'pending'
  a.commit(p())
  assert.equal((await view()).items.find((x) => x.gate === 'frames').state, 'pending')
  await review(['frames:' + shots[1]])
  p().shots[1].refs = [add('image')]
  a.commit(p())
  assert.equal((await view()).items.find((x) => x.gate === 'frames').state, 'pending')
  await review(['cast:船长'], 'changes', '换装')
  assert(!p().cast[0].portraitConfirmed)
  assert.equal(p().assets.find((x) => x.id === bgm).review, 'approved')
})
test('Two live consoles retain independent projects and grants across reload, with isolated polls', async (t) => {
  const { a, project, call, p, update, shots } = await projectFixture(t)
  const other = client(a, B)
  const b = await other('create_project', { title: '另一座灯塔' })
  assert.equal((await call('list_projects')).active, project)
  assert.equal((await other('list_projects')).active, b.project)
  assert.equal(
    a.withWorkspace(B, () => a.state().project.id),
    b.project,
  )
  assert.equal(
    a.withWorkspace(A, () => a.state().project.id),
    project,
  )
  assert.equal(
    new URL((await other('open_studio', { show: false, page: 'workflow' })).url).searchParams.get('space'),
    B,
  )
  await assert.rejects(other('open_studio', { show: false, project }), /当前项目/)
  await assert.rejects(call('get_workflow', { project: b.project }), /当前项目/)
  assert.throws(() => a.withWorkspace('../another', () => a.state()), /控制台/)
  const rev = p().rev
  const watching = call('get_workflow', { project, afterRevision: rev, waitSeconds: 2 })
  await other('configure_workflow', { project: b.project, revision: b.revision, brief: '保留静音' })
  await update('configure_workflow', { brief: '静止长镜头', checkpoints: { frames: true } }, 'agent')
  assert.equal((await watching).brief, '静止长镜头')
  const { job } = await call('generate_shot', { project, shot: shots[1], kind: 'video' })
  assert.equal((await other('list_jobs', { job })).length, 0)
  assert(!('workspace' in (await call('list_jobs', { job }))[0]))
  a.switchData()
  assert.equal((await call('get_workflow', { project })).brief, '静止长镜头')
  assert.equal((await other('get_workflow', { project: b.project })).brief, '保留静音')
})
test('ImageGen holds a single cross-project slot; only clicked UI image tasks restart on review', async (t) => {
  const { a, project, shots, call, review, update, p } = await projectFixture(t)
  const b = client(a, B)
  const other = await b('create_project', { title: '港口' })
  const request = { target: 'first', shot: shots[0], note: '路灯' }
  const q = await update('start_imagegen', request)
  assert.match(q.reviewWait, /剧本/)
  const [image] = await call('list_jobs', { job: q.task, includeImages: true })
  assert.equal(image.state, 'queued')
  assert.equal(image.reviewWait, q.reviewWait)
  assert.equal((await call('get_workflow', { project })).images[0].id, q.task)
  const { task } = await call('request_image', { project, target: 'reference', note: '外部任务' })
  await assert.rejects(call('claim_image_task', { project, task }), /剧本/)
  const ticket = await b('request_image', { project: other.project, target: 'reference', note: '第二张' })
  const lease = await b('claim_image_task', { project: other.project, task: ticket.task })
  let rendered = 0
  a.imageWorker.render = async (plan) => {
    rendered++
    assert.equal(a.activeProject(), project)
    assert.equal(plan.task, q.task)
    throw Error('模拟返回')
  }
  await review(['script'])
  await wait(30)
  assert.equal(rendered, 0)
  await assert.rejects(call('claim_image_task', { project, task }), /通道忙/)
  await b('fail_image_task', {
    project: other.project,
    task: ticket.task,
    lease: lease.lease,
    message: '结束',
  })
  await a.imageWorker.tail
  assert.equal(rendered, 1)
  assert.equal(p().imageTasks.find((t) => t.id === task).state, 'pending')
  assert.equal(p().imageTasks.find((t) => t.id === q.task).state, 'failed')
  const claimed = await call('claim_image_task', { project, task })
  assert(claimed.lease)
})
test('Fair scheduling is deterministic, FIFO within a project and independent by resource', async (t) => {
  const { FairLane } = await actionFixture(t)
  const local = new FairLane(),
    cloud = new FairLane()
  const jobs = ['A', 'A', 'A', 'B', 'B', 'C'].map((project, i) => ({ project, i }))
  assert.deepEqual(
    local.preview(jobs).map((j) => j.i),
    [0, 3, 5, 1, 4, 2],
  )
  assert.equal(local.take(jobs).i, 0)
  assert.equal(local.take(jobs.slice(1)).i, 3)
  assert.equal(cloud.take(jobs).i, 0)
})

test('Pre-audio reviews show the submitted copy and never carry over to the next request', async (t) => {
  const { a, project, p, view, review, call, update } = await projectFixture(t, {
    milestones: [{ title: '听前核对', before: 'audio', detail: '核对演唱稿' }],
  })
  await update('rights', { rights: [...p().rights, 'generate_music', 'generate_sound'] })
  const sing = () =>
    call('generate_music', {
      project,
      revision: p().rev,
      duration: 15,
      caption: 'Mandarin vocal',
      lyrics: '望着海面，灯光渐远',
    })
  const first = await sing()
  assert.match(first.reviewWait, /听前核对/)
  const item = (await view()).items.find((r) => r.job === first.job)
  assert.match(item.detail, /灯光渐远/)
  const { job: second } = await call('generate_sound', {
    project,
    revision: p().rev,
    kind: 'effect',
    duration: 2,
    caption: 'Waves',
  })
  await review([item.key])
  assert(!a.jobs.find((j) => j.id === first.job).reviewWait)
  assert(a.jobs.find((j) => j.id === second).reviewWait)
  await call('cancel_job', { job: first.job })
  const fresh = await sing()
  assert.match(fresh.reviewWait, /听前核对/)
  await assert.rejects(review([item.key]), /未就绪/)
})
test('Project pause and preselected review links cannot approve silently or resume a different console', async (t) => {
  const { a, project, p, view, call, update, queue, shots, review } = await projectFixture(t, {
    mode: 'auto',
  })
  const other = client(a, B)
  const b = await other('create_project', {
    title: '并行项目',
    workflow: { mode: 'auto' },
    shots: [{ title: '晨光', english: 'A meadow at sunrise.' }],
  })
  const before = await queue(shots[0])
  await update('configure_workflow', { suspended: true })
  assert.match(a.jobs.find((j) => j.id === before.job).reviewWait, /已暂停/)
  const later = await other('generate_shot', { project: b.project, shot: b.shots[0], kind: 'video' })
  assert(!later.reviewWait)
  const revision = p().rev
  const open = (keys) =>
    call('open_studio', { show: false, page: 'workflow', project, review: { revision, keys } })
  const link = await open(['script'])
  assert(new URL(link.url).searchParams.has('pick'))
  assert.equal((await view()).items[0].state, 'pending')
  await assert.rejects(open(['shot:' + shots[1]]), /就绪/)
  await review(['script'])
  await assert.rejects(open(['script']), /更新/)
  assert.equal(a.jobs.find((j) => j.id === before.job).reviewWait, '本项目已暂停')
  await update('configure_workflow', { suspended: false }, 'agent')
  assert(p().workflow.suspended)
  await update('decide_workflow', { accept: true })
  assert(!a.jobs.find((j) => j.id === before.job).reviewWait)
  assert(!a.jobs.find((j) => j.id === later.job).reviewWait)
})
test('A mode reset removes custom overrides and a changed review requirement cannot reuse an older decision', async (t) => {
  const { a, p, shots, queue, view, update, review } = await projectFixture(t, {
    mode: 'collaborative',
    checkpoints: { board: false },
    milestones: [{ before: 'batch', title: '试拍验收' }],
  })
  assert.equal((await view()).enabled.board, false)
  await update('configure_workflow', { mode: 'collaborative', checkpoints: {} })
  assert.equal((await view()).enabled.board, true)
  await update('configure_workflow', {
    milestones: [{ before: 'images', title: '先核对场景', detail: '海边' }],
  })
  const item = 'custom:先核对场景'
  await review(['script', 'board', item])
  const job = await queue(shots[0])
  assert(!job.reviewWait)
  await update('configure_workflow', {
    milestones: [{ before: 'images', title: '先核对场景', detail: '码头' }],
  })
  assert.equal((await view()).items.find((r) => r.key === item).state, 'pending')
  assert.match(a.jobs.find((j) => j.id === job.job).reviewWait, /先核对场景/)
  assert.equal(p().workflow.brief, '')
})
test('Unbound console on a clean workspace stays empty when a second session creates the first project', async (t) => {
  const a = await actionFixture(t, { agent: true, activeOnly: true })
  const left = client(a, A),
    right = client(a, B)
  const opened = await left('open_studio', { show: false })
  assert.equal(opened.active, '')
  const { project } = await right('create_project', { title: '夜渡' })
  assert.equal((await left('list_projects')).active, '')
  assert.equal((await right('list_projects')).active, project)
  await left('switch_project', { project }, 'human')
  assert.equal((await left('list_projects')).active, project)
})

test('Recovery distinguishes a click waiting for the ImageGen lane from an interrupted account call', async (t) => {
  const { p, a, call, project } = await projectFixture(t)
  const request = async (note) => {
    const { task } = await call('request_image', { project, target: 'reference', note })
    return p().imageTasks.find((t) => t.id === task)
  }
  const one = await request('已发出')
  const two = await request('未发出')
  for (const task of p().imageTasks)
    Object.assign(task, {
      state: 'claimed',
      direct: true,
      provider: 'codex_imagegen',
      workspace: A,
      leaseHash: 'stale',
      expires: Date.now() + 10000,
    })
  two.awaitingRenderer = true
  a.recoverImages()
  const started = p().imageTasks.find((t) => t.id === one.id)
  assert.equal(started.state, 'failed')
  assert.match(started.message, /未自动重试/)
  const queued = p().imageTasks.find((t) => t.id === two.id)
  assert.equal(queued.state, 'pending')
  assert.equal(queued.scheduled, true)
  assert.equal(queued.workspace, A)
  assert.equal(queued.leaseHash, undefined)
  assert.equal(queued.awaitingRenderer, undefined)
})

test('A human approval can advance a held repair revision, but can never change either source cut', async (t) => {
  const { a, p, review, update, shots, take } = await projectFixture(t)
  take(0)
  take(1)
  const repair = async () => {
    const receipt = await update('repair_transition', { shot: shots[1], motion: { frames: 6 } })
    return a.jobs.find((j) => j.id === receipt.job)
  }
  const first = await repair()
  assert.match(first.reviewWait, /剧本/)
  await review(['script', 'board', 'shot:' + shots[0]])
  assert.equal(first.reviewWait, undefined)
  assert.equal(first.recipe.revision, p().rev)
  await review(['script'], 'pending')
  p().shots[0].trimOut -= 0.5
  a.commit(p())
  await review(['script'])
  assert.equal(first.state, 'failed')
  assert.match(first.message, /接点/)
})
