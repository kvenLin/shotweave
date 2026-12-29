import { asset, type Project, type Shot, type Binding, type Voice, type Asset } from './types'

export function linesOf(text: string) {
  return text
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((line) => {
      const m = line.match(/^([^:：]{1,32})[:：](.*)$/)
      return { role: m?.[1].trim() || '', text: (m?.[2] ?? line).trim() }
    })
}
export function speakers(s: Shot) {
  return [
    ...new Set(
      linesOf(s.dialogue)
        .map((v) => v.role)
        .filter(Boolean),
    ),
  ]
}
// Older projects store one ordered reference array. Do not change the saved project on read.
export function bindingOf(p: Project, s: Shot): Binding {
  if (s.binding) return s.binding
  const pics = s.refs.filter((id) => asset(p, id)?.kind === 'image')
  const sounds = s.refs.filter((id) => asset(p, id)?.kind === 'audio')
  const names = speakers(s)
  const first = pics[0] || '',
    last = s.mode === 'frames' ? pics[1] || '' : ''
  const extras = s.refs.filter((id) => asset(p, id)?.kind !== 'audio' && id !== first && id !== last)
  const voices = Array.from({ length: Math.max(names.length, sounds.length) }, (_, i) => {
    const audio = sounds[i] || ''
    const saved = p.cast?.find((c) => audio && c.audio === audio)
    return { role: names[i] || saved?.role || '角色 ' + (i + 1), audio }
  })
  if (!voices.length && s.dialogue.trim()) voices.push({ role: '角色 1', audio: '' })
  return { first, last, voices, extras }
}
export function ordered(s: Shot, b: Binding, cast: Voice[] = []): Binding {
  const names = speakers(s)
  if (!names.length) return b
  const linked = names.map((role, i) => {
    const previous = b.voices[i]
    const named = b.voices.find((v) => v.role === role) || cast.find((v) => v.role === role)
    if (named) return { role, audio: named.audio }
    if (previous && /^角色 \d+$/.test(previous.role) && !names.includes(previous.role))
      return { role, audio: previous.audio }
    return { role, audio: '' }
  })
  return {
    ...b,
    voices: [
      ...linked,
      ...b.voices.filter(
        (v) => v.audio && !names.includes(v.role) && !linked.some((x) => x.audio === v.audio),
      ),
    ],
  }
}
export function refsFor(mode: Shot['mode'], b: Binding) {
  if (mode === 'text') return []
  return (
    mode === 'frames' ? [b.first, b.last] : [b.first, ...b.extras, b.last, ...b.voices.map((v) => v.audio)]
  ).filter(Boolean)
}
export function linked(p: Project, s: Shot) {
  const b = bindingOf(p, s)
  const guides = s.motion ? [s.motion.source, s.motion.guide, s.motion.first, s.motion.last] : []
  const pinned = s.tuning?.pins?.map((k) => k.image) ?? []
  const control = s.tuning?.control
  return [
    ...new Set([
      ...refsFor('reference', b),
      ...guides,
      ...pinned,
      ...(control ? [control.asset] : []),
      ...s.images,
      ...s.takes,
      ...s.refs,
    ]),
  ]
}
export function voiceFor(p: Project, s: Shot) {
  return bindingOf(p, s).voices.map((v) => ({ ...v, file: asset(p, v.audio)?.name || '' }))
}
export function assetFilter(
  p: Project,
  list: Asset[],
  opts: { query?: string; kind?: string; shot?: string; review?: string; archived?: boolean },
) {
  const shot = p.shots.find((x) => x.id === opts.shot)
  const ids = shot ? new Set(linked(p, shot)) : null
  const term = opts.query?.toLowerCase().trim()
  return list.filter(
    (a) =>
      !!a.archived === !!opts.archived &&
      (!opts.shot || ids?.has(a.id)) &&
      (!opts.kind || a.kind === opts.kind) &&
      (!opts.review || a.review === opts.review) &&
      (!term ||
        [
          a.name,
          a.note,
          a.target === 'first' ? '首帧' : a.target === 'last' ? '尾帧' : '',
          a.role,
          ...(p.cast
            ?.filter((v) => v.audio === a.id || v.portrait === a.id)
            .flatMap((v) => [v.role, ...(v.aliases || [])]) ?? []),
        ]
          .join(' ')
          .toLowerCase()
          .includes(term)),
  )
}

export function confirmedVoices(p: Project) {
  return (p.cast || []).filter((c) => c.voiceConfirmed).map(({ role, audio }) => ({ role, audio }))
}
export function castFor(p: Project, s?: Shot) {
  const names =
    s && new Set([...speakers(s), ...bindingOf(p, s).voices.map((v) => v.role), ...(s.roles || [])])
  return (p.cast || [])
    .filter((c) => !names || names.has(c.role))
    .map((c) => {
      const ref = (id?: string) => {
        const a = asset(p, id || '')
        return a && a.review !== 'changes' && !a.archived ? { id: a.id, name: a.name, kind: a.kind } : null
      }
      return {
        role: c.role,
        description: c.description || '',
        portrait: c.portraitConfirmed ? ref(c.portrait) : null,
        voice: c.voiceConfirmed ? ref(c.audio) : null,
      }
    })
}
export const activeImageTasks = (p: Project) =>
  (p.imageTasks || []).filter((t) => t.state === 'pending' || t.state === 'claimed')
export const availableImageTask = (t: NonNullable<Project['imageTasks']>[number]) =>
  !t.scheduled && (t.state === 'pending' || (t.state === 'claimed' && (t.expires || 0) <= Date.now()))
