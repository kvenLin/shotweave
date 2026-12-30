import test from 'node:test'
import assert from 'node:assert/strict'
import { actionFixture } from './action-fixture.mjs'

test('A failed portrait is neither an approval candidate nor an implicit bulk retry', async (t) => {
  const api = await actionFixture(t)
  const ai = (name, args) => api.invoke('agent', name, args)
  const role = '乘客'
  const { project } = await ai('create_project', {
    title: '夜班',
    shots: [{ title: '车站', roles: [role] }],
  })
  const report = async () => (await ai('get_cast', { project })).casting
  const batch = { project, target: 'missing_portraits', note: '半身' }
  const first = await ai('request_image', batch)
  const task = first.tasks[0].task
  const { lease } = await ai('claim_image_task', { project, task })
  await ai('fail_image_task', { project, task, lease, message: '服务未返回文件' })
  const failed = await report()
  assert.equal(failed.roles[0].portrait, 'failed')
  assert.deepEqual(failed.failedPortraits, [role])
  assert.deepEqual(failed.needsReview, [])
  assert.deepEqual(failed.missingPortraits, [])
  assert.deepEqual((await ai('request_image', batch)).tasks, [])
  assert.equal((await ai('list_image_tasks', { project })).tasks.length, 1)

  const next = await ai('request_image', { project, role, target: 'portrait', note: '另一种光线' })
  assert.equal((await report()).roles[0].portrait, 'requested')
  assert.deepEqual((await report()).failedPortraits, [])
  assert.deepEqual((await report()).needsReview, [])
  await api.invoke('human', 'manage_image_task', { project, task: next.task, action: 'cancel' })
  assert.deepEqual((await report()).missingPortraits, [role])
  await api.invoke('human', 'manage_image_task', { project, task, action: 'retry' })
  await ai('claim_image_task', { project, task })
  assert.equal((await report()).roles[0].portrait, 'requested')
  assert.deepEqual((await ai('request_image', batch)).tasks, [])
})

test('An existing portrait candidate takes precedence over a failed alternative', async (t) => {
  const api = await actionFixture(t)
  const ai = (name, args) => api.invoke('agent', name, args)
  const role = '司机'
  const { project } = await ai('create_project', { title: '再版', shots: [{ roles: [role] }] })
  const { tasks } = await ai('request_image', { project, target: 'missing_portraits', note: '正脸' })
  const task = tasks[0].task
  const { lease } = await ai('claim_image_task', { project, task })
  await ai('fail_image_task', { project, task, lease, message: '没有图片' })
  const p = api.findProject(project)
  p.assets.push({ id: 'candidate', name: '定妆', kind: 'image', target: 'portrait', role, review: 'pending' })
  const { casting } = await ai('get_cast', { project })
  assert.equal(casting.roles[0].portrait, 'pending')
  assert.deepEqual(casting.needsReview, [role])
  assert.deepEqual(casting.failedPortraits, [])
  assert.deepEqual(casting.missingPortraits, [])
})
