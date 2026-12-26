import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { actionFixture } from './action-fixture.mjs'

test('Legacy permissions migrate on load without rewriting projects or restoring revoked grants', async (t) => {
  const api = await actionFixture(t)
  const { project } = await api.invoke('human', 'create_project', { title: '旧版项目' })
  const original = api.findProject(project)
  const both = ['read', 'write', 'generate_image', 'generate_video', 'export']
  assert.deepEqual(original.rights, both)
  const file = path.join(api.dirOf(project), 'project.json')
  for (const [rights, expected] of [
    [['read', 'write', 'generate', 'export'], both],
    [
      ['read', 'write'],
      ['read', 'write'],
    ],
    [
      ['read', 'generate', 'generate_video'],
      ['read', 'generate_video'],
    ],
    [
      ['read', 'generate_image', 'generate'],
      ['read', 'generate_image'],
    ],
    [['read', 'install', 'other'], ['read']],
    [undefined, []],
  ]) {
    api.save(file, { ...original, rights })
    const bytes = fs.readFileSync(file)
    api.switchData()
    const p = api.findProject(project)
    assert.deepEqual(p.rights, expected)
    assert.equal(p.rev, original.rev)
    assert.deepEqual(fs.readFileSync(file), bytes)
  }
  const save = (rights) => api.invoke('human', 'rights', { project, rights })
  await save(['read', 'generate_video'])
  await assert.rejects(save(['read', 'generate']), /刷新工作台/)
  await assert.rejects(save(['read', 'install']))
  await assert.rejects(save(['read', 'generate_image', 'generate_image']))
  await assert.rejects(api.invoke('agent', 'rights', { project, rights: both }), /不支持/)
  api.switchData()
  assert.deepEqual((await api.invoke('agent', 'list_projects', {})).projects[0].rights, [
    'read',
    'generate_video',
  ])
})

test('Image tickets and video jobs respect only their own grant, and both require read access', async (t) => {
  const api = await actionFixture(t)
  const ai = (name, args) => api.invoke('agent', name, args)
  const {
    project,
    shots: [shot],
  } = await ai('create_project', {
    title: '独立权限',
    shots: [{ title: '归航', description: '小船入港' }],
  })
  const save = (rights) => api.invoke('human', 'rights', { project, rights })
  const draw = { project, shot, target: 'first', note: '黄昏' }
  const video = { project, shot, kind: 'video' }
  await save(['generate_image', 'generate_video'])
  await assert.rejects(ai('request_image', draw), /未授权「读取」/)
  await assert.rejects(ai('generate_shot', video), /未授权「读取」/)
  await save(['read', 'write'])
  await assert.rejects(ai('request_image', draw), /未授权「图片生成」/)
  await assert.rejects(ai('generate_shot', video), /未授权「视频生成」/)
  // A human can still leave a request without calling a provider.
  const { task } = await api.invoke('human', 'request_image', draw)
  await save(['read', 'generate_video'])
  assert.equal((await ai('list_image_tasks', { project })).tasks.length, 1)
  await assert.rejects(ai('claim_image_task', { project, task }), /未授权「图片生成」/)
  const { job } = await ai('generate_shot', video)
  await ai('cancel_job', { job })
  await save(['read', 'generate_image'])
  const { lease } = await ai('claim_image_task', { project, task })
  await ai('heartbeat_image_task', { project, task, lease })
  await ai('fail_image_task', { project, task, lease, message: '未调用生图服务' })
  await ai('request_image', { ...draw, target: 'last' })
  await assert.rejects(ai('generate_shot', video), /未授权「视频生成」/)
  assert.equal(api.jobs.length, 1)
  assert.equal(api.jobs[0].state, 'cancelled')
})
