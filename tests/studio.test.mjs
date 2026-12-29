import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js'
const file = path.resolve('dist/main.cjs')
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shotweave-test-'))
const env = { SHOTWEAVE_HOME: home, SHOTWEAVE_PORT: String(22000 + Math.floor(Math.random() * 32000)) }
const base = 'http://127.0.0.1:' + env.SHOTWEAVE_PORT
let space
async function post(name, args = {}, headers = {}) {
  const r = await fetch(base + '/api', {
    method: 'POST',
    headers: { 'X-ShotWeave': '1', ...headers },
    body: JSON.stringify({ name, args, space }),
  })
  const data = await r.json()
  if (!r.ok) throw Error(data.error)
  return data
}
test('ShotWeave integration', { timeout: 90000 }, async (t) => {
  const child = spawn(process.execPath, ['--import', './tests/absent-ace.mjs', file, 'serve'], {
    env: { ...process.env, ...env },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const client = new Client({ name: 'codex-studio-tests', version: '1.0' })
  t.after(async () => {
    await client.close()
    if (child.exitCode === null) {
      child.kill()
      await once(child, 'exit')
    }
    fs.rmSync(home, { recursive: true, force: true })
  })
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => {
      throw Error('server stopped')
    }),
  ])
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [file, 'mcp'],
      env: { ...getDefaultEnvironment(), ...env },
    }),
  )
  async function ai(name, args = {}) {
    const r = await client.callTool({ name, arguments: args })
    if (r.isError) throw Error(r.content[0].text)
    return JSON.parse(r.content[0].text)
  }
  await t.test('The opt-in list covers only reviewed tools and labels writes accurately', async () => {
    const policy = JSON.parse(fs.readFileSync('plugins/shotweave/tool-policy.json', 'utf8'))
    const { tools } = await client.listTools()
    assert.deepEqual(tools.map((t) => t.name).sort(), Object.keys(policy).sort())
    const reads = new Set([
      'list_docs',
      'read_doc',
      'search_docs',
      'get_art_direction',
      'inspect_art',
      'get_workflow',
      'inspect_environment',
      'setup_plan',
      'list_projects',
      'list_films',
      'get_project',
      'get_direction',
      'inspect_frame',
      'inspect_video',
      'analyze_motion',
      'inspect_motion',
      'inspect_pose',
      'inspect_transition',
      'inspect_voice',
      'inspect_music',
      'inspect_prompt',
      'assess_shots',
      'get_cast',
      'search_global_assets',
      'list_image_tasks',
      'search_assets',
      'pending_work',
      'list_jobs',
    ])
    assert.equal(policy.install_profile, 'install')
    assert.equal(policy.install_relyric, 'install')
    assert.equal(policy.relyric_music, 'add')
    assert.equal(policy.export_film, 'export')
    for (const { name, annotations } of tools) {
      assert.equal(annotations.readOnlyHint, reads.has(name), name)
      assert.equal(annotations.idempotentHint, reads.has(name), name)
      assert.equal(
        annotations.openWorldHint,
        [
          'install_profile',
          'install_relyric',
          'inspect_environment',
          'setup_plan',
          'inspect_music',
          'generate_sound',
          'recover_sound',
        ].includes(name),
        name,
      )
      if (
        !reads.has(name) &&
        ![
          'open_studio',
          'create_project',
          'import_film',
          'request_image',
          'generate_shot',
          'generate_music',
          'relyric_music',
          'generate_sound',
          'recover_sound',
          'create_mv_shots',
          'capture_reference',
          'prepare_motion',
          'repair_transition',
        ].includes(name)
      )
        assert.equal(annotations.destructiveHint, true, name)
    }
    assert(!tools.some((t) => t.name.includes('approval')))
  })
  await t.test('MCP does not expose approval, files, config or admin commands', async () => {
    const result = await client.listTools()
    for (const name of [
      'review',
      'save_characters',
      'publish_global',
      'manage_asset',
      'leave_mv',
      'music_wave',
      'codex_relyric',
      'manage_image_task',
      'config',
      'rights',
      'review_workflow',
      'decide_workflow',
      'switch_project',
      'remove_shot',
      'edit_film',
      'close_note',
      'request_changes',
      'withdraw_assessment',
      'shutdown',
      'pick',
    ])
      assert(!result.tools.find((t) => t.name === name))
    const consoleInfo = await ai('open_studio', { show: false })
    space = consoleInfo.workspace
    assert.match(space, /^[0-9a-f]{32}$/)
    assert.equal(consoleInfo.url, base + '/?space=' + space)
    assert.equal((await ai('list_projects')).projects.length, 0)
    for (const profile of ['cuda128', 'cuda134']) {
      const { items } = await ai('setup_plan', { profile })
      assert.equal(items.length, 1)
      assert.equal(items[0].version, '0.6.1')
      assert.equal(items[0].build, profile)
    }
    const engine = { profile: 'cuda128', engineVersion: '0.5.25' }
    await assert.rejects(ai('install_profile', engine), /confirm/)
    await assert.rejects(ai('install_profile', { ...engine, confirm: true }), /安装权限/)
    await assert.rejects(ai('setup_plan', { ...engine, engineVersion: '../bad' }))
    assert.equal(
      (await ai('open_studio', { show: false, page: 'environment' })).url,
      base + '/?page=environment&space=' + space,
    )
    const preview = await ai('setup_plan', engine)
    assert.equal(preview.items.length, 1)
    assert.equal(preview.items[0].version, engine.engineVersion)
    assert.equal(preview.items[0].build, engine.profile)
    await assert.rejects(ai('install_profile', { profile: 'ref' }), /confirm/)
    await assert.rejects(ai('install_profile', { profile: 'ref', confirm: true }), /安装权限/)
    await assert.rejects(post('list_projects', {}, { Origin: 'https://evil.invalid' }), /本机/)
    await assert.rejects(post('config', { data: '..' }), /绝对路径/)
  })
  const {
    project,
    shots: [shot],
  } = await ai('create_project', { title: '雪夜', idea: '雨中她抬眼，看着远处的灯。' })
  const get = () => ai('get_project', { project })
  await t.test('Linked shoots are local read-only UI progress scoped to the current project', async () => {
    const file = path.join(home, 'linked-queue-' + project + '.json')
    const current = async () => (await (await fetch(base + '/state?space=' + space)).json()).linkedQueue
    const job = {
      id: crypto.randomUUID(),
      title: '补拍测试',
      progress: 0.3,
      message: '采样',
      state: 'running',
      created: new Date().toISOString(),
      recipe: { private: true },
    }
    const publish = (age, port = 29888) => {
      fs.writeFileSync(file, JSON.stringify({ port, jobs: [job], at: Date.now() - age }))
    }
    try {
      publish(0)
      const view = await current()
      assert.equal(view.stale, false)
      assert.equal(view.jobs[0].progress, 0.3)
      assert(!('recipe' in view.jobs[0]))
      assert(!(await ai('list_jobs')).some((j) => j.id === job.id))
      publish(18000)
      assert((await current()).stale)
      publish(87000000)
      assert.equal(await current(), undefined)
      publish(0, 0)
      assert.equal(await current(), undefined)
      fs.writeFileSync(file, 'bad data')
      assert.equal(await current(), undefined)
    } finally {
      fs.unlinkSync(file)
    }
  })
  await t.test('Open the exact preparation page and shot', async () => {
    assert.equal(
      (await ai('open_studio', { show: false, page: 'prepare', shot })).url,
      base + '/?page=prepare&shot=' + shot + '&space=' + space,
    )
  })
  await t.test('Chinese screenplay rules, dialogue order and missing take gate', async () => {
    await ai('edit_shot', {
      project,
      shot,
      values: { dialogue: '甲：在哪里？\n乙：这里。', description: '对视，听完才抬手竖起一根手指' },
    })
    const automatic = await ai('inspect_prompt', { project, shot })
    assert.equal(automatic.video.mode, 'reference')
    assert.match(automatic.prompt, /^subject_definitions:/)
    assert.ok(automatic.checks.errors.some((e) => e.includes('多参考')))
    // There are no reference assets in this fixture. Explicit text mode must still
    // allow the entire text-only generation and queue flow exercised below.
    await ai('edit_shot', { project, shot, values: { mode: 'text' } })
    const { prompt } = await ai('inspect_prompt', { project, shot })
    assert.match(prompt, /^integrated_multimodal_description:/)
    assert.doesNotMatch(prompt, /subject_definitions:/)
    assert.match(prompt, /<d>\[Chinese\] 在哪里？<\/d>/)
    assert.match(prompt, /Only after it ends/)
    assert.match(prompt, /non_diegetic_music:\nN\/A/)
    await assert.rejects(ai('export_film', { project }), /confirm/)
    await assert.rejects(ai('export_film', { project, confirm: true }), /人工/)
    await assert.rejects(post('review', { project, shot, decision: 'approved' }), /选定/)
    await assert.rejects(ai('attach_media', { project, filename: '../config.json' }), /文件名/)
  })
  await t.test('Human review is invalidated, stale writes do not overwrite', async () => {
    await post('review', { project, decision: 'approved' })
    const { rev } = await get()
    await ai('edit_project', { project, revision: rev, script: '新脚本' })
    await assert.rejects(ai('edit_project', { project, revision: rev, script: '旧脚本' }), /更新/)
    assert.equal((await get()).scriptReview, 'pending')
    assert.equal((await get()).script, '新脚本')
    await assert.rejects(ai('arrange_shots', { project, order: [shot, shot] }), /完整/)
  })
  await t.test('Notes are actionable, replies need human closure and assessments expire', async () => {
    const ref = { project, shot }
    await post('request_changes', { ...ref, area: 'first', body: '说完再抬手' })
    const [note] = (await ai('pending_work', { project })).requests
    assert.equal(note.shot, shot)
    assert.equal(note.needsAnswer, true)
    await ai('respond_to_note', { ...ref, request: note.id, answer: '准备补首帧' })
    assert.equal((await ai('pending_work', { project })).requests[0].needsAnswer, false)
    await post('close_note', { ...ref, request: note.id, closed: true })
    assert.equal((await ai('pending_work', { project })).requests.length, 0)
    assert.equal((await ai('list_image_tasks', { project })).tasks.length, 0)
    const readCheck = async () => (await ai('assess_shots', ref)).shots[0]
    const { fingerprint } = await readCheck()
    const comment = { ...ref, first: 'redo', last: 'optional', reason: '动作时机过早', fingerprint }
    await ai('write_assessment', comment)
    assert.equal((await readCheck()).assessment.first, 'redo')
    await ai('edit_shot', { ...ref, values: { seconds: 6 } })
    assert.equal((await readCheck()).stale, true)
    await assert.rejects(ai('write_assessment', comment), /重新评估/)
  })
  await t.test('Separate still prompts and exact H3 text at queue submission', async () => {
    const ref = { project, shot }
    await post('config', { paused: true })
    const first = await ai('inspect_prompt', { ...ref, target: 'first' })
    const last = await ai('inspect_prompt', { ...ref, target: 'last' })
    assert.match(first.prompt, /动作发生之前/)
    assert.match(last.prompt, /动作已经完成/)
    const jobs = []
    await assert.rejects(ai('generate_shot', { ...ref, kind: 'image' }))
    assert.equal((await ai('list_jobs')).length, 0)
    const prompt = (await ai('inspect_prompt', ref)).prompt + '\n'
    await ai('edit_shot', { ...ref, values: { prompt: prompt.replaceAll('\n', '\r\n') } })
    assert.equal((await ai('inspect_prompt', ref)).prompt, prompt)
    await assert.rejects(ai('generate_shot', { ...ref, kind: 'video', expectedPrompt: 'older' }), /原文/)
    const j = await ai('generate_shot', { ...ref, kind: 'video', expectedPrompt: prompt })
    jobs.push(j.job)
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(home, 'jobs.json'))).find((x) => x.id === j.job).recipe.prompt,
      prompt,
    )
    for (const job of jobs) await ai('cancel_job', { job })
    const { revision } = await ai('inspect_prompt', ref)
    const submit = { ...ref, kind: 'video', revision, expectedPrompt: prompt, seeds: [201, 202] }
    await assert.rejects(ai('generate_shot', { ...submit, seeds: [201, 201] }), /重复/)
    await assert.rejects(ai('generate_shot', { ...submit, expectedPrompt: undefined }), /预览/)
    await assert.rejects(ai('generate_shot', { ...submit, upscaler: 'relay' }), /enhance/)
    const group = await ai('generate_shot', submit)
    assert.equal(group.jobs.length, 2)
    assert.equal(group.job, group.jobs[0])
    const candidates = (await ai('list_jobs')).filter((j) => j.batch?.id === group.job)
    assert.deepEqual(
      candidates.map((j) => [j.video.seed, j.batch.index, j.batch.count]),
      [
        [201, 1, 2],
        [202, 2, 2],
      ],
    )
    await assert.rejects(ai('generate_shot', submit), /排队/)
    for (const job of group.jobs) await ai('cancel_job', { job })
    for (const profile of ['relay', 'seedvr', 'control', 'refvsr', 'decoder', 'selflift']) {
      const plan = await ai('setup_plan', { profile })
      assert.ok(plan.items.length)
      if (['control', 'refvsr'].includes(profile))
        assert.equal(plan.items.filter((i) => i.id === 'ref_int8').length, 1)
      if (profile === 'selflift') {
        const item = plan.items.find((i) => i.id === profile)
        assert.equal(item.size, 690592992)
        assert.match(item.sha256, /^[a-f0-9]{64}$/)
        assert.equal(path.basename(path.dirname(item.location)), 'latent_upscale_models')
      }
      await assert.rejects(ai('install_profile', { profile }), /confirm/)
    }
  })
  await t.test(
    'MCP split preview follows shot tuning, refuses incompatible modes or missing weights and restores single sampling',
    async () => {
      const ref = { project, shot }
      const shotBefore = (await ai('get_project', { project })).shots.find((v) => v.id === shot)
      const {
        config: { models },
      } = await (await fetch(base + '/state?space=' + space)).json()
      await post('config', { models: path.join(home, 'empty-models') })
      const set = (split) =>
        ai('edit_shot', { ...ref, values: { mode: 'text', model: 'nv', tuning: { preset: 'turbo', split } } })
      await set('single')
      const { prompt, video } = await ai('inspect_prompt', { ...ref, quality: 'large' })
      assert.equal(video.split, undefined)
      for (const split of ['7+1', '6+2']) {
        await set(split)
        const result = await ai('inspect_prompt', { ...ref, quality: 'large' })
        assert.equal(result.prompt, prompt)
        assert.equal(result.video.split.mode, split)
        assert.equal(result.video.split.firstSize, '544x960')
        assert.equal(result.video.split.finalSize, '1088x1920')
        assert.equal(result.video.size, video.size)
        assert.equal(result.video.steps, 8)
        assert.match(result.video.split.upscaler, /3d_conv_v1_bf16/)
        await assert.rejects(
          ai('generate_shot', {
            ...ref,
            kind: 'video',
            quality: 'large',
            expectedPrompt: prompt,
            revision: result.revision,
          }),
          /selflift/,
        )
        await assert.rejects(ai('inspect_prompt', { ...ref, continuity: { mode: 'long' } }), /单采/)
      }
      await set('5+1')
      await assert.rejects(ai('inspect_prompt', ref), /8 步/)
      await assert.rejects(set('5+3'))
      await post('config', { models })
      await ai('edit_shot', {
        ...ref,
        values: { mode: shotBefore.mode, model: shotBefore.model, tuning: shotBefore.tuning ?? {} },
      })
      assert.equal((await ai('inspect_prompt', ref)).video.split, undefined)
    },
  )
  await t.test('Agent permissions, model manifest and paused queue', async () => {
    await post('rights', { project, rights: ['read'] })
    await assert.rejects(ai('edit_shot', { project, shot, values: { title: '新镜头' } }), /授权/)
    await post('rights', { project, rights: ['read', 'generate_video'] })
    await post('config', { paused: true })
    await assert.rejects(
      ai('request_image', { project, shot, target: 'first', note: '日出' }),
      /未授权「图片生成」/,
    )
    const plan = await ai('setup_plan', { profile: 'fl' })
    assert(plan.items.some((x) => x.id === 'fl' && x.sha256.length === 64))
    const { job } = await ai('generate_shot', { project, shot, kind: 'video' })
    assert.equal((await ai('list_jobs', { job }))[0].state, 'queued')
    await post('rights', { project, rights: ['read', 'generate_image'] })
    await assert.rejects(ai('cancel_job', { job }), /未授权「视频生成」/)
    for (const kind of ['video', 'enhance'])
      await assert.rejects(ai('generate_shot', { project, shot, kind }), /未授权「视频生成」/)
    await assert.rejects(
      ai('repair_transition', { project, shot, revision: 0, motion: {} }),
      /未授权「视频生成」/,
    )
    await post('rights', { project, rights: ['read', 'generate_video'] })
    await ai('cancel_job', { job })
    assert.equal((await ai('list_jobs', { job }))[0].state, 'cancelled')
    await post('config', { agent: false })
    await assert.rejects(ai('list_projects'), /暂停/)
    await post('config', { agent: true })
  })
  await t.test('Switching the active project hides other information', async () => {
    const { project: other } = await ai('create_project', { title: '另一个项目' })
    await assert.rejects(get(), /当前项目/)
    const list = await ai('list_projects')
    assert.deepEqual(
      list.projects.map((x) => x.id),
      [other],
    )
    await post('config', { data: path.join(home, 'second') })
    assert.equal((await ai('list_projects')).projects.length, 0)
    await post('config', { data: path.join(home, 'projects') })
    assert.equal((await ai('list_projects')).active, other)
  })
  await t.test('Whole-film undo only retracts unanswered requests created in the chosen batch', async () => {
    const { project, shots } = await ai('create_project', {
      title: '全片评估',
      shots: ['起', '承', '转', '合'].map((title) => ({ title })),
    })
    const get = () => ai('get_project', { project })
    const args = {
      project,
      area: 'assessment',
      body: '核对剧本、前后镜头、动作顺序与角色参考。分别判断首帧和尾帧应保留、重做还是可省，说明原因。',
    }
    await post('request_changes', { ...args, shot: shots[0] })
    await post('request_changes', { project, shot: shots[3], area: 'video', body: '请保留后退的动作' })
    const result = await post('request_changes', args)
    assert.equal(result.added, 3)
    assert.equal((await post('request_changes', args)).added, 0)
    const before = (await get()).shots.map((s) => s.requests[0])
    assert.equal(before[0].batch, undefined)
    assert(before.slice(1).every((n) => n.batch === result.batch))
    const ref = { project, shot: shots[1], request: before[1].id }
    await ai('respond_to_note', { ...ref, answer: '已分析' })
    await post('close_note', { project, shot: shots[2], request: before[2].id, closed: true })
    const undo = { project, batch: result.batch, revision: result.revision }
    await assert.rejects(post('withdraw_assessment', undo), /更新/)
    const revision = (await get()).rev
    await assert.rejects(post('withdraw_assessment', { ...ref, revision }), /只可撤回/)
    await assert.rejects(post('withdraw_assessment', { ...undo, batch: 'missing', revision }), /批次/)
    const removed = await post('withdraw_assessment', { ...undo, revision })
    assert.equal(removed.removed, 1)
    const after = (await get()).shots.map((s) => s.requests)
    assert.deepEqual(after[0], [before[0]])
    assert.equal(after[1][0].answer, '已分析')
    assert.equal(after[2][0].closed, true)
    assert.deepEqual(
      after[3].map((n) => n.body),
      ['请保留后退的动作'],
    )
    await post('withdraw_assessment', {
      project,
      shot: shots[0],
      request: before[0].id,
      revision: removed.revision,
    })
    assert.equal((await get()).shots[0].requests.length, 0)
  })
  await t.test('Cast, frame selection, asset filtering and export records survive a reload', async () => {
    const {
      project,
      shots: [shot],
    } = await ai('create_project', { title: 'Test', idea: '甲：湖边见。' })
    const ref = { project, shot }
    const p = await ai('get_project', { project })
    const { randomUUID } = await import('node:crypto')
    const [a, b, one, two, film] = Array.from({ length: 5 }, () => randomUUID())
    p.assets = [a, b, one, two].map((id, i) => ({
      id,
      kind: i < 2 ? 'audio' : 'image',
      name: 'asset-' + i,
      review: 'pending',
      width: 720,
      height: 1280,
    }))
    const name = 'example-1080P-' + film.slice(0, 8) + '.mp4'
    const fake = path.join(home, name)
    fs.writeFileSync(fake, 'fixture')
    p.exports = [{ id: film, name, path: fake, when: new Date().toISOString(), duration: 2 }]
    const file = path.join(home, 'fixture', project, 'project.json')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(p))
    await post('config', { data: path.dirname(path.dirname(file)) })
    await ai('edit_shot', { ...ref, values: { dialogue: '甲：湖边见。\n乙：好。' } })
    await ai('set_cast', {
      project,
      cast: [
        { role: '甲', audio: a },
        { role: '乙', audio: b },
      ],
      apply: true,
    })
    const readShot = async () => (await ai('get_project', { project })).shots[0]
    assert.deepEqual((await readShot()).refs, [])
    await post('save_characters', {
      project,
      cast: [
        { role: '甲', audio: a, voiceConfirmed: true },
        { role: '乙', audio: b, voiceConfirmed: true },
      ],
      apply: true,
    })
    assert.deepEqual((await readShot()).refs, [a, b])
    await ai('edit_shot', { ...ref, values: { dialogue: '乙：好。\n甲：湖边见。' } })
    assert.deepEqual((await readShot()).refs, [b, a])
    const binding = { ...(await readShot()).binding, first: one, last: two }
    await ai('edit_shot', { ...ref, values: { mode: 'frames', binding } })
    assert.deepEqual((await readShot()).refs, [one, two])
    await ai('edit_shot', { ...ref, values: { mode: 'reference' } })
    assert.deepEqual((await readShot()).refs, [one, two, b, a])
    assert.equal((await ai('search_assets', { ...ref, query: '甲', kind: 'audio' })).total, 1)
    await assert.rejects(ai('edit_shot', { ...ref, values: { binding: { ...binding, last: a } } }), /图片/)
    const update = (args) => post('edit_film', { project, film, ...args })
    await update({ label: '候选', final: true })
    assert.equal((await ai('list_films', { project }))[0].final, true)
    await update({ archived: true })
    assert.equal((await ai('list_films', { project })).length, 0)
    assert(fs.existsSync(fake))
    await update({ archived: false })
    fs.renameSync(fake, fake + '.moved')
    assert.equal((await ai('list_films', { project }))[0].available, false)
    await assert.rejects(update({ final: true }), /找不到/)
  })
  await t.test(
    'Image requests surface in pending_work, can be claimed once, and never reach Tela',
    async () => {
      const {
        project,
        shots: [shot],
      } = await ai('create_project', {
        title: '渡轮',
        shots: [{ title: '靠岸', description: '林夏目视前方' }],
      })
      const ref = { project, shot }
      const before = await ai('list_jobs')
      await post('request_changes', { ...ref, area: 'first', body: '只讨论动作', image: false })
      assert.equal((await ai('list_image_tasks', { project })).tasks.length, 0)
      const waiting = ai('list_image_tasks', { project, waitSeconds: 3 })
      const args = { ...ref, area: 'first', body: '眼神自然，看向岸边' }
      const { task } = await post('request_changes', args)
      assert.equal((await waiting).tasks[0].id, task)
      assert.equal((await post('request_changes', args)).task, task)
      const todo = await ai('pending_work', { project, requestsOnly: true })
      assert.equal(todo.imageTasks.length, 1)
      assert.equal(todo.imageTasks[0].request, todo.requests[0].id)
      const claim = await ai('claim_image_task', { project, task })
      assert.equal(claim.provider, 'codex_imagegen')
      assert.match(claim.prompt, /眼神自然/)
      assert(!claim.prompt.includes('subject_definitions'))
      assert(!JSON.stringify(await ai('get_project', { project })).includes(claim.lease))
      await assert.rejects(ai('claim_image_task', { project, task }), /领取/)
      await assert.rejects(
        ai('fail_image_task', { project, task, lease: project, message: '错误令牌' }),
        /认领/,
      )
      const key = { project, task, lease: claim.lease }
      await ai('heartbeat_image_task', key)
      await post('rights', { project, rights: ['read', 'write', 'generate_video'] })
      await assert.rejects(ai('heartbeat_image_task', key), /未授权「图片生成」/)
      await assert.rejects(ai('complete_image_task', { ...key, filename: 'x.png' }), /未授权「图片生成」/)
      await assert.rejects(ai('fail_image_task', { ...key, message: '权限不足' }), /授权/)
      await post('rights', { project, rights: ['read', 'write', 'generate_image'] })
      await ai('fail_image_task', { ...key, message: '客户端无法生图' })
      assert.equal((await ai('list_image_tasks', { project })).tasks[0].state, 'failed')
      await post('manage_image_task', { project, task, action: 'retry' })
      const next = await ai('claim_image_task', { project, task, provider: 'client_api' })
      assert.equal(next.provider, 'client_api')
      await assert.rejects(ai('heartbeat_image_task', key), /认领/)
      const claimKey = { project, task, lease: next.lease }
      await assert.rejects(ai('complete_image_task', { ...claimKey, filename: '../bad.png' }), /文件名/)
      await assert.rejects(
        ai('complete_image_task', { ...claimKey, generatedPath: path.resolve('docs/preview.png') }),
      )
      await assert.rejects(
        ai('complete_image_task', { ...claimKey, dataUrl: 'data:image/png;base64,Zm9v' }),
        /图片/,
      )
      await post('manage_image_task', { project, task, action: 'cancel' })
      await assert.rejects(ai('complete_image_task', { ...claimKey, filename: 'x.png' }), /认领/)
      assert.deepEqual(await ai('list_jobs'), before)
    },
  )
  await t.test(
    'Image round trip, character approvals, reference order and isolated shared copies',
    async (t) => {
      const { spawnSync } = await import('node:child_process')
      const cfg = (await (await fetch(base + '/state?space=' + space)).json()).config
      if (
        [cfg.ffmpeg, path.join(path.dirname(cfg.ffmpeg), 'ffprobe.exe')].some(
          (exe) => spawnSync(exe, ['-version'], { windowsHide: true }).status !== 0,
        )
      ) {
        t.skip('FFmpeg and FFprobe required for real media tests')
        return
      }
      const {
        project,
        shots: [shot],
        inbox,
      } = await ai('create_project', {
        title: '船长',
        shots: [{ title: '告别', dialogue: '甲：再见。', english: 'She waves goodbye.' }],
      })
      const ref = { project, shot }
      const png = fs.readFileSync('docs/preview.png')
      const dataUrl = 'data:image/png;base64,' + png.toString('base64')
      const img = async (target, opts = {}) => {
        const { task } = await ai('request_image', { project, target, note: '测试', ...opts })
        const { lease } = await ai('claim_image_task', { project, task })
        return { project, task, lease }
      }
      await ai('set_cast', { project, cast: [{ role: '甲', audio: '' }] })
      const portraitKey = await img('portrait', { role: '甲' })
      const { asset: portrait } = await ai('complete_image_task', { ...portraitKey, dataUrl })
      assert(portrait)
      await assert.rejects(ai('complete_image_task', { ...portraitKey, dataUrl }), /认领/)
      const wav = path.join(inbox, 'voice.wav')
      assert.equal(
        spawnSync(cfg.ffmpeg, ['-f', 'lavfi', '-i', 'sine=frequency=330:duration=0.3', wav], {
          windowsHide: true,
        }).status,
        0,
      )
      const audio = (await ai('attach_media', { project, filename: 'voice.wav' })).id
      const role = { role: '甲', portrait, audio }
      await ai('set_cast', { project, cast: [role] })
      const cast = async () => (await ai('get_cast', ref)).characters[0]
      assert.equal((await cast()).portrait, null)
      assert.equal((await cast()).voice, null)
      await assert.rejects(ai('set_cast', { project, cast: [{ ...role, portraitConfirmed: true }] }))
      await post('save_characters', {
        project,
        cast: [{ ...role, portraitConfirmed: true, voiceConfirmed: true }],
        apply: true,
      })
      assert.equal((await cast()).portrait.id, portrait)
      assert.equal((await cast()).voice.id, audio)
      const sample = await client.callTool({ name: 'inspect_voice', arguments: { project, asset: audio } })
      assert.equal(sample.content[0].type, 'audio')
      assert.equal(Buffer.from(sample.content[0].data, 'base64').toString('ascii', 0, 4), 'RIFF')
      await assert.rejects(ai('set_cast', { project, cast: [] }), /确认/)
      await assert.rejects(ai('set_cast', { project, cast: [{ ...role, audio: '' }] }), /确认/)
      const { task } = await post('request_changes', { ...ref, area: 'first', body: '改为侧面' })
      const status = () => ai('list_jobs', { job: task, includeImages: true })
      assert.equal((await status())[0].state, 'pending')
      const c = await ai('claim_image_task', { project, task })
      const [claimed] = await status()
      assert.equal(claimed.state, 'claimed')
      assert.ok(!('leaseHash' in claimed) && !('progress' in claimed))
      assert.equal(c.refs[0].id, portrait)
      assert.equal(c.cast[0].voice.id, audio)
      assert(fs.existsSync(c.refs[0].path))
      fs.writeFileSync(path.join(c.inbox, 'shot.png'), png)
      await ai('edit_shot', { ...ref, values: { description: '转向港口' } })
      const { asset: first, message } = await ai('complete_image_task', {
        project,
        task,
        lease: c.lease,
        filename: 'shot.png',
        prompt: c.prompt,
      })
      assert.match(message, /变化/)
      const pending = (await ai('pending_work', { project })).requests[0]
      assert.equal(pending.needsAnswer, false)
      const get = () => ai('get_project', { project })
      const p = await get()
      assert.equal(p.shots[0].images[0], first)
      assert.equal(p.assets[0].review, 'pending')
      assert(!p.shots[0].binding.first)
      await ai('edit_shot', {
        ...ref,
        values: {
          mode: 'reference',
          binding: { first, last: '', extras: [portrait], voices: [{ role: '甲', audio }] },
        },
      })
      const prompt = await ai('inspect_prompt', ref)
      assert.match(prompt.prompt, /speaker from <Picture 2>/)
      assert.match(prompt.prompt, /<Audio 1>/)
      assert.deepEqual(
        prompt.direction.voices.map((v) => [v.role, v.sent, v.slot]),
        [['甲', audio, 1]],
      )
      await t.test(
        'Multi-reference NVFP4 preserves the prompt, picture order, voice and configured budget',
        async () => {
          await post('config', { profile: 'nv', budget: '16gb', paused: true })
          const { video, refs } = await ai('inspect_prompt', { ...ref, quality: 'wide' })
          assert.equal(video.selected, 'ref_nv')
          assert.equal(video.size, '864x1536')
          assert.equal(video.budget, '16gb')
          assert.deepEqual(refs, [first, portrait, audio])
          const { job } = await ai('generate_shot', {
            ...ref,
            kind: 'video',
            quality: 'wide',
            expectedPrompt: prompt.prompt,
          })
          const [queued] = await ai('list_jobs', { job })
          assert.deepEqual(queued.video, video)
          assert.equal(queued.state, 'queued')
          const recipe = JSON.parse(fs.readFileSync(path.join(home, 'jobs.json'))).find(
            (j) => j.id === job,
          ).recipe
          assert.equal(recipe.prompt, prompt.prompt)
          assert.deepEqual(
            recipe.refs.map((r) => r.kind),
            ['image', 'image', 'audio'],
          )
          await ai('cancel_job', { job })
          await post('config', { profile: cfg.profile, budget: cfg.budget, paused: cfg.paused })
        },
      )
      await post('publish_global', { project, role: '甲' })
      await assert.rejects(ai('search_global_assets', { project }), /授权/)
      const { project: other } = await ai('create_project', { title: '港口' })
      await assert.rejects(ai('import_global', { project: other, role: '甲' }), /授权/)
      await post('rights', { project: other, rights: ['read', 'write'], shareGlobal: true })
      const shared = await ai('search_global_assets', { project: other, query: '甲' })
      assert.equal(shared.items.length, 2)
      const result = await ai('import_global', { project: other, role: '甲' })
      const copy = result.character
      assert.notEqual(copy.portrait, portrait)
      assert.notEqual(copy.audio, audio)
      assert.equal(copy.voiceConfirmed, true)
      assert.deepEqual(
        png,
        Buffer.from(await (await fetch(base + '/media/' + other + '/' + copy.portrait)).arrayBuffer()),
      )
      await assert.rejects(ai('import_global', { project: other, role: '甲' }), /同名/)
      const redraw = await post('review', {
        project: other,
        asset: copy.portrait,
        decision: 'changes',
        note: '需要新图',
        redraw: true,
      })
      const redo = (await ai('pending_work', { project: other, requestsOnly: true })).imageTasks[0]
      assert.equal(redo.id, redraw.task)
      assert.equal(redo.source, copy.portrait)
      assert.equal(redo.target, 'portrait')
      const changed = (await ai('get_cast', { project: other })).characters[0]
      assert.equal(changed.portrait, null)
      assert.equal(changed.voice.id, copy.audio)
      await post('switch_project', { project })
      assert.equal((await cast()).portrait.id, portrait)
      await assert.rejects(post('manage_asset', { project, asset: portrait, archived: true }), /角色/)
      assert.equal((await get()).shots[0].binding.first, first)
    },
  )
  await t.test(
    'Director context travels with the client. Turn timing and voice warnings reflect the shot',
    async () => {
      assert.match(client.getInstructions(), /镜织短片导演/)
      const {
        project,
        shots: [first, shot],
      } = await ai('create_project', {
        title: '试读',
        shots: [
          { title: '上岸', description: '他走上来。' },
          { title: '问答', dialogue: '船长：坐船吗？\n乘客：这是我头一回坐船。', seconds: 6, mode: 'frames' },
        ],
      })
      const {
        manual,
        shots: [d],
      } = await ai('get_direction', { project, shot })
      assert.match(manual, /record_take_review/)
      assert.equal(d.previous.title, '上岸')
      assert.equal(d.next, null)
      const [a, b] = d.estimate.beats
      assert.ok(b.turn && a.length < b.length && b.at > a.at + a.length)
      assert.deepEqual(
        d.voices.map((x) => x.sent),
        [null, null],
      )
      assert.match(d.advice.join(' '), /音色/)
      assert.equal(
        (await ai('get_direction', { project, shot: first })).shots[0].estimate.suggestedSeconds,
        null,
      )
    },
  )
  await t.test(
    'Performance and continuity guides are independent, read-only and preserve shot timing',
    async () => {
      const dialogue = '姐姐：这张票你还留着，你是想跟我一起去吗？'
      const goals = [5, 6.25, 7, 8]
      const { project, shots } = await ai('create_project', {
        title: '同句试演',
        shots: goals.map((seconds, i) => ({
          title: ['打趣', '惊疑', '犹豫', '失望'][i],
          seconds,
          dialogue,
          tuning: { timing: 'cover' },
        })),
      })
      const plain = await ai('get_direction', { project })
      assert.equal(plain.performance, undefined)
      assert.equal(plain.continuity, undefined)
      assert.equal(plain.topics, undefined)
      const film = await ai('get_direction', { project, topics: ['film-production'] })
      assert.deepEqual(film.topics, {
        'film-production': fs.readFileSync('skills/shotweave-director/references/film-production.md', 'utf8'),
      })
      assert.deepEqual(film.shots, plain.shots)
      assert.equal(film.revision, plain.revision)
      const full = await ai('get_direction', { project, performance: true, continuity: true })
      assert.deepEqual(full.shots, plain.shots)
      assert.deepEqual(
        full.shots.map((s) => s.timing.requestedSeconds),
        goals,
      )
      assert.deepEqual(
        full.shots.map((s) => s.timing.frames),
        [124, 158, 175, 192],
      )
      for (const name of ['performance', 'continuity']) {
        const file = 'skills/shotweave-director/references/' + name + '.md'
        assert.equal(full[name].trim(), fs.readFileSync(file, 'utf8').trim())
      }
      const one = await ai('get_direction', { project, shot: shots[2], performance: true })
      assert.deepEqual(one.shots, [plain.shots[2]])
      assert.equal(one.performance, full.performance)
      assert.equal(one.continuity, undefined)
      const current = await ai('get_project', { project })
      assert.equal(current.rev, plain.revision)
      assert(current.shots.every((s) => s.dialogue === dialogue && !s.takes.length))
    },
  )
  await t.test(
    'Per-take observations never approve or recut. Switching takes restores each cut and gain',
    async (t) => {
      const { spawnSync } = await import('node:child_process')
      const { config: cfg } = await (await fetch(base + '/state?space=' + space)).json()
      if (
        [cfg.ffmpeg, path.join(path.dirname(cfg.ffmpeg), 'ffprobe.exe')].some(
          (exe) => spawnSync(exe, ['-version'], { windowsHide: true }).status !== 0,
        )
      )
        return t.skip('FFmpeg and FFprobe required for real media tests')
      const {
        project,
        shots: [shot, other],
        inbox,
      } = await ai('create_project', {
        workflow: { mode: 'auto' },
        title: '版本试剪',
        shots: [{ title: '答话' }, { title: '离岸' }],
      })
      const ref = { project, shot }
      const get = async () => (await ai('get_project', { project })).shots[0]
      const make = async (filename, hz) => {
        const r = spawnSync(
          cfg.ffmpeg,
          [
            '-v',
            'error',
            '-f',
            'lavfi',
            '-i',
            'color=size=128x72:rate=24:duration=1',
            '-f',
            'lavfi',
            '-i',
            'sine=frequency=' + hz + ':duration=1',
            '-af',
            "volume=0:enable='between(t,0.19,0.81)'",
            '-c:v',
            'libx264',
            '-c:a',
            'aac',
            path.join(inbox, filename),
          ],
          { windowsHide: true },
        )
        assert.equal(r.status, 0, r.stderr?.toString())
        return (await ai('attach_media', { ...ref, filename })).id
      }
      const take = await make('first.mp4', 440)
      const alt = await make('next.mp4', 550)
      const heard = await client.callTool({
        name: 'inspect_voice',
        arguments: { project, asset: take, seconds: 0.5 },
      })
      assert.equal(heard.content[0].type, 'audio')
      assert.equal(heard.content.length, 1)
      const withLevels = await client.callTool({
        name: 'inspect_voice',
        arguments: { project, asset: take, time: 0.08, seconds: 0.9, levels: true },
      })
      const stats = JSON.parse(withLevels.content[1].text)
      assert.ok(stats.peakDbfs > stats.rmsDbfs && stats.peakDbfs < 0)
      assert.equal(stats.start, 0.08)
      assert.equal(stats.quiet.length, 1)
      assert.ok(Math.abs(stats.quiet[0].start - 0.19) < 0.08 && Math.abs(stats.quiet[0].end - 0.81) < 0.08)
      assert.equal(Buffer.from(heard.content[0].data, 'base64').subarray(0, 4).toString(), 'RIFF')
      await ai('edit_cut', { ...ref, take, trimIn: 0.125, trimOut: 0.875, volume: 0.73 })
      const note = { ...ref, take, recommendation: 'trim', performance: '动作提前', sound: '开头有噪声' }
      await assert.rejects(ai('record_take_review', { ...note, shot: other }), /本镜/)
      await assert.rejects(ai('record_take_review', note), /区间/)
      await assert.rejects(ai('record_take_review', { ...note, range: { start: 0.2, end: 1.5 } }), /区间/)
      const observations = { trigger: '0.3 秒收手', sync: '尾音和收口同步', retry: '只改起手时间' }
      await ai('record_take_review', { ...note, observations, range: { start: 0.25, end: 0.75 } })
      await ai('record_take_review', { ...note, range: { start: 0.25, end: 0.75 } })
      const cut = (s) => [s.take, s.trimIn, s.trimOut, s.volume, s.review]
      assert.deepEqual(cut(await get()), [take, 0.125, 0.875, 0.73, 'pending'])
      const d = (await ai('get_direction', ref)).shots[0]
      assert.equal(d.takes.find((x) => x.selected).observation.sound, note.sound)
      assert.deepEqual(d.takes.find((x) => x.selected).observation.observations, observations)
      assert.deepEqual((await ai('pending_work', { project })).unreviewedTakes, [{ shot, take: alt }])
      await ai('edit_cut', { ...ref, take: alt, trimIn: 0.25, trimOut: 0.75, volume: 0.59 })
      await ai('edit_cut', { ...ref, take })
      assert.deepEqual(cut(await get()), [take, 0.125, 0.875, 0.73, 'pending'])
      await ai('edit_cut', { ...ref, take: alt })
      assert.deepEqual(cut(await get()), [alt, 0.25, 0.75, 0.59, 'pending'])
      await assert.rejects(ai('export_film', { project, confirm: true }), /人工/)
      await t.test(
        'Inspect selected boundaries and audition candidates without changing either edit',
        async (t) => {
          const next = { project, shot: other }
          await assert.rejects(ai('inspect_transition', ref), /前镜/)
          await assert.rejects(ai('inspect_transition', next), /选择/)
          await assert.rejects(ai('capture_reference', { ...ref, offsetFrames: 12 }), /范围/)
          const pic = await ai('capture_reference', ref)
          assert.equal(pic.cutSource.time, 0.25 + 11 / 24)
          assert.equal((await ai('capture_reference', ref)).reused, true)
          const atStart = await ai('capture_reference', { ...ref, edge: 'in' })
          assert.equal(atStart.cutSource.time, 0.25)
          const img = (await ai('get_project', { project })).assets.find((x) => x.id === pic.asset)
          assert.deepEqual([img.width, img.height, img.parent, img.review], [128, 72, alt, 'pending'])
          await ai('edit_shot', {
            ...next,
            values: {
              mode: 'reference',
              roles: ['小岚'],
              description: '无声微笑',
              binding: { first: '', last: '', extras: [pic.asset], voices: [] },
            },
          })
          const prompt = await ai('inspect_prompt', next)
          assert.match(prompt.prompt, /Use <Picture 1> as a continuity reference/)
          assert.doesNotMatch(prompt.prompt, /subject from <Picture 1>/i)
          assert.match(prompt.prompt, /without audible laughter/)
          assert.equal(prompt.direction.previous.cut.lastTime, pic.cutSource.time)
          assert.match((await ai('get_direction', { ...next, continuity: true })).continuity, /Hermite/)
          await ai('edit_shot', { ...next, values: { prompt: prompt.prompt + '\nShe giggles.' } })
          assert.match((await ai('inspect_prompt', next)).warn.join(' '), /仍有笑声/)
          await ai('edit_shot', { ...next, values: { description: '她大笑出声', prompt: '' } })
          const laugh = await ai('inspect_prompt', next)
          assert.match(laugh.prompt, /requested laugh/)
          assert.doesNotMatch(laugh.prompt, /completely silent/)
          await ai('edit_shot', { ...next, values: { prompt: prompt.prompt } })
          assert.equal((await ai('inspect_prompt', next)).prompt, prompt.prompt)
          const makeVideo = (filename, filter, sound = true) => {
            const r = spawnSync(
              cfg.ffmpeg,
              [
                '-v',
                'error',
                '-f',
                'lavfi',
                '-i',
                filter,
                ...(sound ? ['-f', 'lavfi', '-i', 'sine=frequency=660:duration=1'] : []),
                '-pix_fmt',
                'yuv420p',
                '-c:v',
                'libx264',
                '-c:a',
                'aac',
                path.join(inbox, filename),
              ],
              { windowsHide: true },
            )
            assert.equal(r.status, 0, r.stderr?.toString())
            return ai('attach_media', { ...next, filename })
          }
          const black = await makeVideo('black.mp4', 'color=size=128x72:rate=24:duration=1')
          const white = await makeVideo('white.mp4', 'color=white:size=128x72:rate=24:duration=1', false)
          await t.test(
            'inspect_video serves independent native frames, timestamps and audio without a guide',
            async () => {
              const initial = (await ai('get_project', { project })).rev
              const view = async (args) => {
                const result = await client.callTool({
                  name: 'inspect_video',
                  arguments: { project, ...args },
                })
                assert.equal(result.isError, undefined, result.content[0].text)
                const [metadata, ...media] = result.content
                const page = JSON.parse(metadata.text)
                assert.equal(page.revision, initial)
                assert.equal(page.frames.length, media.filter((x) => x.type === 'image').length)
                return { page, media }
              }
              const first = await view({ ...next, take: black.id })
              assert.equal(first.page.sourceFrames, 24)
              assert.equal(first.page.next, 12)
              assert.equal(first.media[0].mimeType, 'image/jpeg')
              assert.equal(first.media.at(-1).mimeType, 'audio/wav')
              assert.equal(first.page.audio.start, 0)
              const last = await view({ take: black.id, offset: first.page.next })
              assert.equal(last.page.next, undefined)
              assert.equal(last.media.length, 12)
              assert.deepEqual(
                [...first.page.frames, ...last.page.frames],
                Array.from({ length: 24 }, (_, i) => i),
              )
              const detail = await view({ asset: white.id, start: 0.25, end: 0.375, format: 'png' })
              assert.deepEqual(detail.page.frames, [6, 7, 8])
              assert.equal(detail.page.times[0], 0.25)
              assert.equal(detail.page.hasAudio, false)
              assert.equal(detail.media.length, 3)
              assert.equal(detail.media[1].mimeType, 'image/png')
              assert.equal(Buffer.from(detail.media[1].data, 'base64').toString('ascii', 1, 4), 'PNG')
              await assert.rejects(ai('inspect_video', { ...ref, take: white.id }), /本镜/)
              assert.equal((await ai('get_project', { project })).rev, initial)
            },
          )
          const preview = async (args) => {
            const result = await client.callTool({
              name: 'inspect_transition',
              arguments: { ...next, ...args },
            })
            assert.equal(result.isError, undefined, result.content[0].text)
            const [json, image, audio] = result.content
            assert.equal(image.mimeType, 'image/png')
            assert.equal(Buffer.from(image.data, 'base64').subarray(1, 4).toString(), 'PNG')
            assert.equal(audio.mimeType, 'audio/wav')
            const wav = Buffer.from(audio.data, 'base64')
            assert.equal(wav.readUInt32LE(40), wav.length - 44)
            return JSON.parse(json.text)
          }
          const initial = await preview({})
          assert.equal(initial.previous.times.at(-1), pic.cutSource.time)
          assert.equal(initial.next.take, black.id)
          assert.equal(initial.audioCut, 0.5)
          const reverse = await preview({ previous: { take } })
          assert.equal(reverse.previous.trimIn, 0.125)
          assert.equal(reverse.previous.trimOut, 0.875)
          assert.equal(reverse.audioCut, 0.75)
          assert.equal((await get()).take, alt)
          assert.equal(initial.lumaStep, 0)
          const trial = await preview({ take: white.id, trimIn: 0.5, trimOut: 13 / 24 })
          assert.ok(trial.lumaStep > 50)
          assert.equal(trial.next.frames, 1)
          assert.equal(trial.next.hasAudio, false)
          assert.equal(trial.next.edgeDbfs, -96)
          assert.equal((await preview({ volume: 0 })).next.edgeDbfs, -96)
          assert.equal(initial.revision, trial.revision)
          await assert.rejects(ai('inspect_transition', { ...next, take: alt }), /本镜|属于/)
          await assert.rejects(ai('inspect_transition', { ...next, trimOut: 8 }), /范围/)
          const {
            shots: [check],
          } = await ai('assess_shots', next)
          await ai('write_assessment', {
            ...next,
            fingerprint: check.fingerprint,
            first: 'keep',
            last: 'optional',
            reason: '核对已选出点',
          })
          await ai('edit_cut', { ...ref, take, trimIn: 0, trimOut: 1 })
          const updated = await ai('assess_shots', next)
          assert.equal(updated.shots[0].stale, true)
          assert.ok(updated.shots[0].issues.some((x) => x.includes('接戏参考')))
          assert.equal(updated.shots[0].cutReferences[0].stale, true)
          assert.equal(updated.shots[0].cut.take, black.id)
          await assert.rejects(
            ai('repair_transition', { ...next, revision: initial.revision, motion: {} }),
            /已更新/,
          )
          const opt = { ...next, revision: updated.revision }
          await assert.rejects(ai('repair_transition', opt), /请选择/)
          const sound = { roomStart: 0, roomEnd: 0.32, start: 0.22, end: 0.75 }
          await assert.rejects(ai('repair_transition', { ...opt, sound: { ...sound, end: 2 } }), /补声范围/)
          await assert.rejects(
            ai('repair_transition', {
              ...opt,
              sound: { ...sound, preserve: [{ start: 0.1, end: 0.4, gainDb: -10 }] },
            }),
            /保留原声/,
          )
          await assert.rejects(
            ai('repair_transition', {
              ...opt,
              sound: { ...sound, effect: { asset: pic.asset, start: 0, end: 0.1, at: 0.3 } },
            }),
            /拟音/,
          )
          await assert.rejects(
            ai('repair_transition', {
              ...opt,
              motion: { region: { left: 0.4, right: 0.2, top: 0, bottom: 1, anchors: [{ x: 0.3, y: 0.2 }] } },
            }),
            /锚点/,
          )
          if (
            cfg.python &&
            spawnSync(cfg.python, ['-I', '-c', 'import numpy,scipy'], { windowsHide: true }).status === 0
          ) {
            assert.ok((await ai('list_jobs')).every((x) => !['queued', 'running'].includes(x.state)))
            await post('config', { paused: false })
            const runRepair = async (args) => {
              const { job } = await ai('repair_transition', {
                ...next,
                revision: (await preview({})).revision,
                ...args,
              })
              let state
              for (let i = 0; i < 120; i++) {
                await new Promise((done) => setTimeout(done, 150))
                ;[state] = await ai('list_jobs', { job })
                if (!['queued', 'running'].includes(state.state)) break
              }
              return state
            }
            const state = await runRepair({ motion: { frames: 6 }, sound })
            assert.equal(state.state, 'done', state.message)
            const repaired = await ai('get_project', { project })
            assert.equal(repaired.shots[1].take, black.id)
            assert.equal(repaired.shots[0].take, take)
            const candidate = repaired.assets.find((x) => x.id === state.result)
            assert.equal(candidate.duration, 1)
            assert.equal(candidate.parent, black.id)
            assert.equal(candidate.repair.previous, take)
            assert.equal(candidate.review, 'pending')
            assert.equal((await preview({ take: state.result })).next.frames, 24)
            await t.test(
              'Separate motion or sound repairs respect the trim, gain and prior approval',
              async () => {
                await ai('edit_cut', { ...next, trimIn: 0.125, trimOut: 0.875, volume: 0.5 })
                await post('review', { ...next, decision: 'approved', note: '已选' })
                const initial = (await ai('get_project', { project })).shots[1]
                for (const params of [
                  { motion: {} },
                  { sound: { ...sound, preserve: [{ start: 0.25, end: 0.58, gainDb: -8 }] } },
                ]) {
                  const result = await runRepair(params)
                  assert.equal(result.state, 'done', result.message)
                  const current = (await ai('get_project', { project })).shots[1]
                  assert.deepEqual(cut(current), cut(initial))
                  assert.equal(current.review, 'approved')
                  const trial = await preview({ take: result.result })
                  assert.equal(trial.next.frames, 18)
                  assert.equal(trial.next.hasAudio, true)
                  assert.equal(trial.next.volume, 0.5)
                }
              },
            )
            await t.test('Large camera changes fail without returning a warped version', async () => {
              await ai('edit_cut', { ...next, take: white.id })
              const before = (await ai('get_project', { project })).shots[1]
              const result = await runRepair({ motion: {} })
              assert.equal(result.state, 'failed')
              assert.match(result.message, /画面变化过大/)
              assert.deepEqual((await ai('get_project', { project })).shots[1], before)
              await ai('edit_cut', { ...next, take: black.id })
            })
          } else t.diagnostic('NumPy/SciPy unavailable, skipped optional repair worker')
          await post('rights', { project, rights: ['read'] })
          await assert.rejects(ai('capture_reference', ref), /授权/)
          await assert.rejects(ai('repair_transition', opt), /授权/)
          assert.equal((await preview({})).next.take, black.id)
        },
      )
      await t.test('Motion MCP splits, binds, resamples, compares and respects project rights', async () => {
        const { project, inbox } = await ai('create_project', { title: '动作', shots: [] })
        const filename = 'source.mp4'
        const cmd = (...args) => spawnSync(cfg.ffmpeg, ['-v', 'error', ...args], { windowsHide: true })
        const r = cmd(
          '-f',
          'lavfi',
          '-i',
          'color=black:s=160x96:r=24:d=2,drawbox=t=fill:c=white:enable=gte(n\\,24)',
          '-f',
          'lavfi',
          '-i',
          'sine=d=2',
          path.join(inbox, filename),
        )
        assert.equal(r.status, 0, r.stderr?.toString())
        const { id: source } = await ai('attach_media', { project, filename })
        const params = { project, source, start: 12, end: 36 }
        const scan = await client.callTool({ name: 'analyze_motion', arguments: params })
        assert(!scan.isError, scan.content[0].text)
        assert.equal(scan.content[1].mimeType, 'image/png')
        const plan = JSON.parse(scan.content[0].text)
        assert.deepEqual(
          plan.shots.map((x) => x.start),
          [12, 24],
        )
        const person = { role: '甲', look: '换装', crop: { frame: 14, x: 0, y: 0, w: 0.5, h: 1 } }
        const made = await ai('prepare_motion', {
          ...params,
          revision: plan.revision,
          anchors: true,
          people: [person],
          keyframes: [23],
          beats: [
            { frame: 12, phase: 'windup', english: 'S1 lowers his center of gravity' },
            { frame: 24, phase: 'evade', english: 'S1 ducks under the swing' },
          ],
          foreground: 'left',
        })
        assert.equal(made.motion.mode, 'reference')
        const { shot, motion } = made
        assert.equal(motion.people[0].origin, 'crop')
        const cast = await ai('get_cast', { project, shot })
        assert.deepEqual(cast.casting.missingPortraits, [])
        assert.deepEqual(cast.casting.needsReview, ['甲'])
        assert.equal(cast.motionPeople[0].portrait, motion.people[0].portrait)
        assert.equal(motion.frames, 56)
        assert.deepEqual(made.refs, [motion.first, motion.people[0].portrait, motion.guide, motion.last])
        const p = await ai('get_project', { project })
        const clip = p.assets.find((x) => x.id === motion.guide)
        const file = path.resolve(inbox, '..', clip.file)
        const exact = cmd('-i', file, '-vf', 'scale=1:1,format=gray', '-f', 'rawvideo', 'pipe:1').stdout
        assert.equal(exact.length, 56)
        assert.equal(
          exact.findIndex((n) => n > 128),
          28,
        )
        assert.notEqual(cmd('-i', file, '-map', '0:a', '-f', 'null', '-').status, 0)
        const preview = await ai('inspect_prompt', { project, shot })
        assert.match(preview.prompt, /subject from <Picture 2>/)
        assert.match(preview.prompt, /<Video 1>/)
        assert.match(preview.prompt, /At 1.21s \(evade\), S1 ducks/)
        assert.match(preview.prompt, /screen-left/)
        assert.equal(preview.direction.actionBeats[1].guideFrame, 29)
        assert.ok(motion.keyframes.includes(24))
        for (const [beats, reason] of [
          [[{ frame: 36, phase: 'land', english: 'Plants a foot' }], /范围/],
          [[{ frame: 20, phase: 'land', english: 'S2 lands' }], /没有对应角色/],
          [
            [
              { frame: 21, phase: 'land', english: 'Land' },
              { frame: 20, phase: 'recover', english: 'Stand' },
            ],
            /递增/,
          ],
          [[{ frame: 20, phase: 'land', english: '<Video 2>' }], /标签/],
        ])
          await assert.rejects(ai('prepare_motion', { ...params, people: [person], beats }), reason)
        await assert.rejects(
          ai('prepare_motion', { ...params, mode: 'frames', foreground: 'right' }),
          /多参考/,
        )
        assert.deepEqual(preview.checks.errors, [])
        await assert.rejects(ai('prepare_motion', { ...params, revision: plan.revision }), /项目已更新/)
        await assert.rejects(ai('prepare_motion', { ...params, people: [person, person] }), /不能重复/)
        await assert.rejects(
          ai('prepare_motion', { ...params, people: [{ role: '乙', portrait: source }] }),
          /角色图/,
        )
        await assert.rejects(ai('prepare_motion', { ...params, focus: { x: 0.5, y: 0, w: 1, h: 1 } }), /超出/)
        assert.equal((await ai('get_project', { project })).assets.length, p.assets.length)
        const follow = await ai('prepare_motion', {
          ...params,
          start: 24,
          people: [{ role: '甲', look: '换装' }],
        })
        assert.equal(follow.motion.people[0].origin, 'reuse')
        assert.equal(follow.motion.people[0].portrait, motion.people[0].portrait)
        const blank = await ai('prepare_motion', { ...params, start: 24 })
        assert.equal(blank.motion.mode, 'frames')
        assert.equal(blank.refs.length, 2)
        const get = async () => (await ai('get_project', { project })).shots[0]
        assert.equal((await get()).take, '')
        await ai('edit_cut', { project, shot, take: clip.id })
        const before = await get()
        const review = await client.callTool({
          name: 'inspect_motion',
          arguments: { project, shot, center: 23 },
        })
        assert(!review.isError, review.content[0].text)
        assert.equal(JSON.parse(review.content[0].text).check.forward, 0)
        const proof = JSON.parse(review.content[0].text)
        assert.deepEqual(proof.sourceFrames, [20, 21, 22, 23, 24, 25, 26])
        assert.equal(proof.beats[1].takeFrame, 29)
        assert.equal(review.content[1].mimeType, 'image/png')
        assert.deepEqual(await get(), before)
        const invalidPose = { take: clip.id, role: '甲' }
        await assert.rejects(ai('inspect_pose', { project, shot: follow.shot, pose: invalidPose }), /本镜/)
        await assert.rejects(
          ai('inspect_prompt', { project, shot, pose: invalidPose, continuity: { mode: 'long' } }),
          /续拍/,
        )
        await assert.rejects(
          ai('generate_shot', { project, shot, kind: 'enhance', pose: invalidPose }),
          /超分/,
        )
        await assert.rejects(
          ai('generate_shot', { project, shot, kind: 'video', pose: invalidPose }),
          /revision/,
        )
        assert.deepEqual(await get(), before)
        await assert.rejects(ai('inspect_motion', { project, shot: follow.shot, take: clip.id }), /本镜/)
        await post('rights', { project, rights: ['read'] })
        await assert.rejects(ai('prepare_motion', params), /授权/)
        await ai('analyze_motion', params)
      })
    },
  )
})
