import { linked } from './prep'
import type { Asset, Project, Shot } from './types'

// A version belongs to a shot, but its media can be shared. Keep the transitive
// sources of surviving assets, including a derived take also selected for removal.
function sources(a: Asset) {
  const g = a.generation
  return [
    a.parent,
    a.enhancement?.take,
    a.repair?.previous,
    a.repair?.sound?.effect?.asset,
    a.motionSource?.source,
    a.motionSource?.guide,
    g?.continuity?.mode === 'extend' ? g.continuity.take : undefined,
    g?.pose?.take,
    g?.pose?.guide,
    g?.framePlan?.control?.asset,
    ...(g?.references?.map((r) => r.asset) ?? []),
  ]
}

export function retainedTakes(p: Project, s: Shot, takes: string[]): Set<string> {
  const removing = new Set(takes)
  const byId = new Map(p.assets.map((v) => [v.id, v]))
  const keep = new Set<string>()
  const visit = (id: string | undefined) => {
    if (id && removing.has(id)) keep.add(id)
  }
  for (const shot of p.shots) {
    const rest = shot.id === s.id ? { ...shot, takes: [] } : shot
    if (shot.id !== s.id) visit(shot.take)
    linked(p, rest).forEach(visit)
  }
  for (const f of p.exports) visit(f.cover)
  for (const t of p.imageTasks ?? []) visit(t.source)
  for (const a of p.assets) if (!removing.has(a.id)) sources(a).forEach(visit)
  // Set iterators also visit entries added during traversal, without revisiting cycles.
  for (const id of keep) {
    const a = byId.get(id)
    if (a) sources(a).forEach(visit)
  }
  return keep
}
