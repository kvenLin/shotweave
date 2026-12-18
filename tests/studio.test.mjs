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
    for (const name of ['review', 'config', 'rights', 'switch_project', 'remove_shot', 'shutdown', 'pick'])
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
})
