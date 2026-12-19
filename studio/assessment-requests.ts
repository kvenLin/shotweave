import type { RequestNote, Shot } from './types'

export const filmAssessment =
  '核对剧本、前后镜头、动作顺序与角色参考。分别判断首帧和尾帧应保留、重做还是可省，说明原因。'

export function pendingAssessment(note: RequestNote) {
  return note.area === 'assessment' && !note.answer && !note.closed
}

export function assessmentPlan(shots: Shot[]) {
  type Group = { batch: string; at: string; shots: Set<string>; pending: Set<string> }
  const groups = new Map<string, Group>()
  let count = 0
  for (const shot of shots) {
    let exists = false
    for (const n of shot.requests ?? []) {
      if (n.area !== 'assessment' || n.body !== filmAssessment) continue
      // Before 0.12.1 only the template and shared timestamp identified a full-film click.
      const batch = n.batch ?? 'legacy-' + n.at
      const group = groups.get(batch) ?? {
        batch,
        at: n.at,
        shots: new Set<string>(),
        pending: new Set<string>(),
      }
      group.shots.add(shot.id)
      if (pendingAssessment(n)) {
        exists = true
        group.pending.add(n.id)
      }
      groups.set(batch, group)
    }
    if (!exists) count++
  }
  const batches = [...groups.values()]
    .filter((g) => g.pending.size && (!g.batch.startsWith('legacy-') || g.shots.size > 1))
    .sort((a, b) => b.at.localeCompare(a.at))
  return { count, batches }
}
