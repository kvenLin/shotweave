import { asset, duration, type Project, type Shot } from './types'

export type MusicRequest = {
  name?: string
  caption: string
  lyrics: string
  duration: number
  seed?: number
  bpm?: number
}
export type MusicSource = MusicRequest & {
  session: string
  model: 'flash'
  relyric?: import('./relyrics/words').CoverTrace
}
export type MusicTrack = { asset: string; at: number; gain: number; muted: boolean }
export type Section = { at: number; label: string; english?: string }
export type MusicTimeline = {
  previous: { music: string; gain: number }
  lyrics: string
  bpm: number
  offset: number
  beats: number
  sections: Section[]
  tracks: MusicTrack[]
  sourceGain: number
  guide: boolean
  visual: string
  split: 'beats' | 'lyrics' | 'sections'
}
export type MusicCue = { master: string; start: number; end: number; section: string; lyric: string }
export type MusicSpan = { master: string; start: number; end: number; guide: boolean; lipSync: false }
export type MusicEdit = Partial<Omit<MusicTimeline, 'previous'>> & { master?: string; gain?: number }
export type Lyric = { at: number; text: string; label: string; timed: boolean }

export function newTimeline(p: Project, master: string): MusicTimeline {
  const source = asset(p, master)?.ace
  return {
    previous: p.mv?.previous ?? { music: p.music, gain: p.musicGain },
    lyrics: source?.relyric?.timed ?? source?.lyrics ?? '',
    bpm:
      source?.bpm && source.bpm >= 40 && source.bpm <= 240
        ? source.bpm
        : (asset(p, master)?.sound?.bpm ?? 120),
    offset: 0,
    beats: 8,
    sections: [],
    tracks: [],
    sourceGain: 0,
    guide: false,
    visual: '',
    split: 'beats',
  }
}

function check(value: unknown, message: string): asserts value {
  if (!value) throw Error(message)
}
export function audioAsset(p: Project, id: string) {
  const a = asset(p, id)
  check(a?.kind === 'audio' && !a.archived && a.duration > 0, '请选择当前项目中未归档的音频')
  return a
}

// LRC points keep their times. Only interpolate untimed rows between anchors.
// Section tags in ACE lyrics belong to the next line and are never treated as dialogue.
export function lyricLines(text: string, seconds: number): Lyric[] {
  const lines: Lyric[] = []
  let label = ''
  for (let row of text.split(/\r?\n/)) {
    row = row.trim()
    if (!row || /^\[(?:ar|ti|al|by|offset|length):/i.test(row)) continue
    const stamps: number[] = []
    for (;;) {
      const m = /^\[(\d{1,3}):([0-5]\d(?:\.\d{1,3})?)\]\s*/.exec(row)
      if (!m) break
      stamps.push(+m[1] * 60 + +m[2])
      row = row.slice(m[0].length)
    }
    check(!/^\[\d+:/.test(row), '歌词时间使用 [分:秒.毫秒]，例如 [00:03.50]')
    const tag = /^\[([^\]]{1,60})\]\s*/.exec(row)
    if (tag) {
      label = tag[1]
      row = row.slice(tag[0].length)
    }
    if (!row && !stamps.length) continue
    for (const at of stamps.length ? stamps : [-1]) {
      check(at < seconds, '歌词时间超出主音乐时长')
      lines.push({ at, text: row, label, timed: at >= 0 })
    }
  }
  check(lines.length <= 1000, '歌词最多 1000 行')
  if (lines.every((l) => l.timed)) lines.sort((a, b) => a.at - b.at)
  let first = 0
  for (let i = 0; i <= lines.length; ++i) {
    if (i !== lines.length && !lines[i].timed) continue
    const start = first ? lines[first - 1].at : 0
    const until = lines[i]?.at ?? seconds
    check(until >= start && (first === i || until > start), '请按时间顺序填写带时间的歌词')
    for (let n = first; n < i; ++n) {
      const k = first ? first - 1 : first
      lines[n].at = start + ((until - start) * (n - k)) / (i - k)
    }
    first = i + 1
  }
  return lines
}

export function lyricStamp(at: number) {
  const ms = Math.floor(at * 1000 + 1e-6)
  return (
    '[' +
    String(Math.floor(ms / 60000)).padStart(2, '0') +
    ':' +
    ((ms % 60000) / 1000).toFixed(3).padStart(6, '0') +
    ']'
  )
}
export function writeLrc(text: string, seconds: number) {
  const lines = lyricLines(text, seconds)
  let previous = ''
  return lines
    .map(({ at, label, text }) => {
      const tag = label && previous !== label ? '[' + label + ']\n' : ''
      previous = label
      return tag + lyricStamp(at) + text
    })
    .join('\n')
}

export function editMusic(p: Project, changes: MusicEdit) {
  const { master = p.music, gain, ...edit } = changes
  const audio = audioAsset(p, master)
  const keep = p.mv && p.music === master
  const mv = { ...(keep ? p.mv! : newTimeline(p, master)), ...edit }
  check(audio.duration <= 3600, 'MV 主音乐最长支持 60 分钟')
  check(
    mv.offset >= 0 && mv.offset <= 60 && mv.offset < audio.duration,
    '第一拍必须在主音乐内，最多延迟 60 秒',
  )
  check(
    mv.bpm >= 40 && mv.bpm <= 240 && Number.isInteger(mv.beats) && mv.beats >= 1 && mv.beats <= 64,
    'BPM 使用 40–240，每镜拍数使用 1–64 的整数',
  )
  check(
    new Set([master, ...mv.tracks.map((t) => t.asset)]).size === mv.tracks.length + 1,
    '同一份音频不能重复叠加',
  )
  for (const t of mv.tracks) {
    audioAsset(p, t.asset)
    check(t.at >= 0 && t.at < audio.duration, '音轨入点超出主音乐范围')
  }
  mv.sections.forEach((part, i) => {
    check(part.label.trim(), '请填写每段的名称')
    check(
      part.at >= 0 &&
        part.at < audio.duration &&
        (!i || Math.round(part.at * 24) > Math.round(mv.sections[i - 1].at * 24)),
      '结构标记需在歌曲内按时间递增，每帧最多一处',
    )
  })
  lyricLines(mv.lyrics, audio.duration)
  const nextGain = gain ?? (keep ? p.musicGain : 0.9)
  if (p.music !== master || p.musicGain !== nextGain || JSON.stringify(mv) !== JSON.stringify(p.mv))
    p.scriptReview = 'pending'
  p.music = master
  p.musicGain = nextGain
  p.mv = mv
}

// Enhanced/repaired versions can inherit a guided take's embedded music.
export function guidedSound(p: Project, shot: Shot) {
  let a = asset(p, shot.take)
  const seen = new Set<string>()
  while (a && !seen.has(a.id)) {
    if (a.generation?.music?.guide) return true
    seen.add(a.id)
    a = a.parent ? asset(p, a.parent) : undefined
  }
  return false
}
export const sourceLevel = (p: Project, s: Shot) => (p.mv ? (guidedSound(p, s) ? 0 : p.mv.sourceGain) : 1)
export const cutFrames = (s: Shot) => Math.round(24 * duration(s))
export const sequenceFrames = (shots: Shot[]) => shots.reduce((n, s) => n + cutFrames(s), 0)
export const songFrames = (seconds: number) => Math.ceil(seconds * 24 - 1e-6)

// Use today's actual edit, even if a take was trimmed or rearranged after the draft was made.
export function musicSpan(p: Project, shot: Shot): MusicSpan | undefined {
  if (!p.mv) return
  const index = p.shots.findIndex((v) => v.id === shot.id)
  if (index < 0) return
  const start = sequenceFrames(p.shots.slice(0, index))
  return { master: p.music, start, end: start + cutFrames(shot), guide: p.mv.guide, lipSync: false }
}

// A changed guide flag, master or edit position requires a fresh shot preview.
// A timing-only edit never invalidates an ordinary, unguided video job.
export function sameMusicGuide(p: Project, shot: Shot, before?: MusicSpan) {
  if (!before?.guide && !p.mv?.guide) return true
  const now = musicSpan(p, shot)
  return !!(
    now?.guide &&
    before?.guide &&
    before.master === now.master &&
    before.start === now.start &&
    before.end === now.end &&
    asset(p, now.master)?.review === 'approved'
  )
}

// Lightweight local motifs make the first draft follow the lyric imagery.
// Explicit scene descriptions always win. Raw lyrics never become dialogue.
const motifs: [RegExp, string, string][] = [
  [
    /列车|火车|站台|铁轨|车站|\b(train|railway|platform)\b/i,
    '站台与列车',
    'A train rolls past the end of a quiet platform. Amber windows slide across polished rails.',
  ],
  [
    /海浪|大海|海岸|潮汐|海边|海面|沙滩|\b(ocean|seaside|waves?|beach|tide)\b/i,
    '潮水与岸线',
    'A breaking wave sends white foam up a dark beach. The wet sand mirrors the sky.',
  ],
  [
    /雨|水洼|水滴|\b(rain|rainy|raindrops?|puddles?)\b/i,
    '雨滴与倒影',
    'Raindrops strike a rain-slick street. Neon reflections tremble in concentric ripples.',
  ],
  [
    /雪|霜|冬夜|\b(snow|frost|winter)\b/i,
    '雪与树梢',
    'Loose snow falls from a pine branch into a quiet clearing in blue winter light.',
  ],
  [
    /星光|星空|星河|月光|月亮|夜空|\b(stars?|starlight|moon|moonlight)\b/i,
    '月光与云影',
    'A silver moon appears between moving clouds over a ridge of dark pines.',
  ],
  [
    /霓虹|城市|街道|街灯|路灯|\b(neon|city|traffic|street)\b/i,
    '夜路与车灯',
    'Tail lights sweep along a bend in an empty city street under amber lamps.',
  ],
  [
    /花瓣|樱花|花开|落花|\b(blossoms?|petals?)\b/i,
    '花瓣与微风',
    'A breeze releases pale petals from a flowering branch. They drift across a sunlit garden.',
  ],
  [
    /麦田|稻田|草原|草地|\b(wheat|meadow|grass)\b/i,
    '风吹草浪',
    'Wind moves in waves across a meadow of tall golden grass.',
  ],
  [
    /森林|树叶|树林|树影|\b(forest|leaves|woodland)\b/i,
    '林中光斑',
    'Sunlight filters through moving leaves onto a trail between tall trees.',
  ],
  [
    /黎明|晨光|日出|朝阳|\b(sunrise|dawn)\b/i,
    '晨光与山脊',
    'Early sunlight spills over a ridge as mist lifts from the valley.',
  ],
  [
    /小船|纸船|沿河|归航|溪流|河岸|\b(boat|river|stream)\b/i,
    '纸船与溪流',
    'A white paper boat drifts along a winding stream at sunrise.',
  ],
]
const motifFor = (text: string) => motifs.find(([pattern]) => pattern.test(text))

const moves = [
  [
    '全景建立空间，主体从画面边缘进入',
    'Open on a wide view. Track the subject entering from the edge of the frame.',
    'the camera eases forward and reveals the path ahead',
  ],
  [
    '中景跟随运动，在重拍改变方向',
    'Follow the motion in a lateral medium shot, keeping the background in soft focus.',
    'the subject changes direction as the camera arcs around it',
  ],
  [
    '近景捕捉细节，焦点从前景移向主体',
    'Move close to the texture in the foreground, with the subject just beyond it.',
    'focus shifts to the subject as a reflection travels across the frame',
  ],
  [
    '低角度仰拍，跟随光线抬升',
    'From a low angle, follow the changing light across the subject.',
    'tilt upward and reveal the opening above',
  ],
  [
    '俯拍交代路径，镜头缓缓拉开',
    'Look down from above and follow the winding path through the scene.',
    'the camera pulls back as the subject crosses a patch of light',
  ],
  [
    '侧逆光勾勒轮廓，停在动作落点',
    'Frame the subject in profile against the light and move in slowly.',
    'the motion settles and the framing holds steady',
  ],
]
export type MusicDraft = MusicCue & {
  title: string
  description: string
  english: string
  seconds: number
  notes: string
  cue?: { frame: number; english: string }
}

// Accumulate neither floating-point beat errors nor H3's 5 + 17n render padding.
// Only append to the unused tail. Existing shots, reviews, cuts and bindings stay intact.
export function planMusic(p: Project) {
  const mv = p.mv
  check(mv, '请先选择主音乐并保存时间轴')
  check(
    mv.bpm >= 40 && mv.bpm <= 240 && mv.beats >= 1 && mv.beats <= 64 && mv.offset >= 0,
    '请检查 BPM、每镜拍数及第一拍位置',
  )
  const master = audioAsset(p, p.music)
  const end = songFrames(master.duration),
    start = sequenceFrames(p.shots)
  const lines = lyricLines(mv.lyrics, master.duration)
  const sections = [...mv.sections]
  const theme = motifFor(p.idea) || motifFor(mv.lyrics) || motifs[motifs.length - 1]
  for (const [i, line] of lines.entries()) {
    if (
      line.label &&
      lines[i - 1]?.label !== line.label &&
      !sections.some((s) => Math.round(s.at * 24) === Math.round(line.at * 24))
    )
      sections.push({ at: line.at, label: line.label })
  }
  sections.sort((a, b) => a.at - b.at)
  const boundaries = new Set([start, end])
  const mark = (at: number) => {
    const frame = Math.round(at * 24)
    if (frame > start && frame < end) boundaries.add(frame)
  }
  for (const s of sections) mark(s.at)
  if (mv.split === 'lyrics') for (const l of lines) mark(l.at)
  const beat = 60 / mv.bpm
  if (mv.split === 'beats') {
    for (let i = 1; mv.offset + i * beat * mv.beats < master.duration; i++)
      mark(mv.offset + i * beat * mv.beats)
  }
  const points = [...boundaries].sort((a, b) => a - b)
  const shots: MusicDraft[] = []
  let from = start
  const add = (to: number) => {
    check(shots.length < 360, '分镜超过 360 镜，请增加每镜拍数或合并分段')
    const part = sections.findLast((s) => Math.round(s.at * 24) <= from)
    const section = part?.label ?? (from === 0 ? '前奏' : '乐段')
    const inRange = lines.filter((l) => Math.round(l.at * 24) >= from && Math.round(l.at * 24) < to)
    const lyric = (
      inRange.length ? inRange : lines.filter((l) => l.at >= (part?.at ?? 0) && l.at * 24 < from).slice(-1)
    )
      .map((l) => l.text)
      .join(' / ')
      .slice(0, 600)
    const i = p.shots.length + shots.length
    const refrain = /副歌|chorus|refrain/i.test(section)
    const move = moves[to === end ? moves.length - 1 : refrain ? [3, 1, 4][i % 3] : i % moves.length]
    const visual = part?.english || mv.visual
    const [, subject, scene] = motifFor(lyric) || theme
    const middle = (from + to) / 48
    const nearest = mv.offset + Math.max(0, Math.round((middle - mv.offset) / beat)) * beat
    const hit = Math.round(nearest * 24) - from
    shots.push({
      master: master.id,
      start: from,
      end: to,
      section,
      lyric,
      title: (section + ' · ' + (lyric || move[0])).slice(0, 92),
      description: (visual ? '' : subject + ' · ') + move[0] + (lyric ? '。歌词意象「' + lyric + '」' : ''),
      english: (visual || scene) + ' ' + move[1],
      notes:
        'MV · ' +
        section +
        ' · ' +
        (from / 24).toFixed(3) +
        '–' +
        (to / 24).toFixed(3) +
        ' 秒' +
        (lyric ? '\n歌词参考 · ' + lyric : ''),
      seconds: Math.max(2, (to - from) / 24),
      cue: hit > 0 && hit < to - from ? { frame: hit, english: move[2] } : undefined,
    })
    from = to
  }
  for (const point of points) {
    if (point <= from) continue
    // Group stray sub-second markers. Split long passages on the nearest usable beat.
    if (point !== end && (point - from < 24 || end - point < 24)) continue
    while (point - from > 15 * 24) {
      const middle = from + Math.min(12 * 24, Math.round((point - from) / 2))
      const boundary = mv.offset + Math.round((middle / 24 - mv.offset) / beat) * beat
      add(Math.round(boundary * 24))
    }
    add(point)
  }
  return { start, end, lines, sections, shots }
}
