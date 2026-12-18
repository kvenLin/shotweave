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
async function post(name, args = {}, headers = {}) {
  const r = await fetch(base + '/api', {
    method: 'POST',
    headers: { 'X-ShotWeave': '1', ...headers },
    body: JSON.stringify({ name, args }),
  })
  const data = await r.json()
  if (!r.ok) throw Error(data.error)
  return data
}
test('ShotWeave integration', { timeout: 50000 }, async (t) => {
  const child = spawn(process.execPath, [file, 'serve'], {
    env: { ...process.env, ...env },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const client = new Client({ name: 'studio-tests', version: '1.0' })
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
  await t.test('MCP does not expose approval, files, config or admin commands', async () => {
    const result = await client.listTools()
    for (const name of [
      'review',
      'config',
      'rights',
      'switch_project',
      'remove_shot',
      'edit_film',
      'close_note',
      'request_changes',
      'shutdown',
      'pick',
    ])
      assert(!result.tools.find((t) => t.name === name))
    assert.equal((await ai('open_studio', { show: false })).url, base)
    assert.equal((await ai('list_projects')).projects.length, 0)
    await assert.rejects(ai('install_profile', { profile: 'ref', confirm: true }), /安装权限/)
    await assert.rejects(post('list_projects', {}, { Origin: 'https://evil.invalid' }), /本机/)
    await assert.rejects(post('config', { data: '..' }), /绝对路径/)
  })
  const {
    project,
    shots: [shot],
  } = await ai('create_project', { title: '雪夜', idea: '雨中她抬眼，看着远处的灯。' })
  const get = () => ai('get_project', { project })
  await t.test('Open the exact preparation page and shot', async () => {
    assert.equal(
      (await ai('open_studio', { show: false, page: 'prepare', shot })).url,
      base + '/?page=prepare&shot=' + shot,
    )
  })
  await t.test('Chinese screenplay rules, dialogue order and missing take gate', async () => {
    await ai('edit_shot', {
      project,
      shot,
      values: { dialogue: '甲：在哪里？\n乙：这里。', description: '对视，听完才抬手竖起一根手指' },
    })
    const { prompt } = await ai('inspect_prompt', { project, shot })
    assert.match(prompt, /subject_definitions:/)
    assert.match(prompt, /<d>\[Chinese\] 在哪里？<\/d>/)
    assert.match(prompt, /Only after it ends/)
    assert.match(prompt, /non_diegetic_music:\nN\/A/)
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
    assert.match(first.prompt, /BEFORE/)
    assert.match(last.prompt, /END of the action/)
    const jobs = []
    for (const target of ['first', 'last'])
      jobs.push((await ai('generate_shot', { ...ref, kind: 'image', target })).job)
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
  })
  await t.test('Agent permissions, model manifest and paused queue', async () => {
    await post('rights', { project, rights: ['read'] })
    await assert.rejects(ai('edit_shot', { project, shot, values: { title: '新镜头' } }), /授权/)
    await post('rights', { project, rights: ['read', 'generate'] })
    await post('config', { paused: true })
    const plan = await ai('setup_plan', { profile: 'fl' })
    assert(plan.items.some((x) => x.id === 'fl' && x.sha256.length === 64))
    const { job } = await ai('generate_shot', { project, shot, kind: 'video' })
    assert.equal((await ai('list_jobs', { job }))[0].state, 'queued')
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
})
