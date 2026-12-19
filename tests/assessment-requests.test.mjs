import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
const bundle = await build({
  entryPoints: ['studio/assessment-requests.ts'],
  write: false,
  bundle: true,
  format: 'esm',
})
const { assessmentPlan, filmAssessment } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
)
test('Legacy film notes are grouped by exact template, timestamp and distinct shots', () => {
  const note = { at: '2026-01-01T00:00:00.111Z', area: 'assessment', body: filmAssessment }
  const shots = [
    {
      id: 'a',
      requests: [
        { ...note, id: '1' },
        { ...note, id: '2', body: '人工评语' },
      ],
    },
    {
      id: 'b',
      requests: [
        { ...note, id: '3', closed: true },
        { ...note, id: '4', at: '2026-01-01T00:01:00.000Z' },
      ],
    },
    { id: 'c', requests: [{ ...note, id: '5', answer: '已核对' }] },
    { id: 'd', requests: [{ ...note, id: '6', batch: 'new' }] },
  ]
  assert.equal(assessmentPlan(shots.slice(0, 1)).batches.length, 0)
  const plan = assessmentPlan(shots)
  assert.equal(plan.count, 1)
  assert.deepEqual(
    plan.batches.map((g) => [...g.pending]),
    [['1'], ['6']],
  )
})
