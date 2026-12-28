import { lyricLines, lyricStamp } from '../music'
import type { RewriteInput } from '../music-schemas'
import type { Anchor, Guide } from './score'

export type Direction = { intent: string; persona: string; caption: string }
export type LyricDraft = {
  direction?: Direction
  title: string
  lyrics: string
  timed: string
  anchors?: Anchor[]
  warnings: string[]
}
export type CoverTrace = {
  direction?: Direction
  source: string
  anchors?: Anchor[]
  key: string
  meter: string
  basis: Guide['basis']
  timed?: string
  diction?: RewriteInput['diction']
  writer: 'codex' | 'provided'
  warnings: string[]
}

export function units(line: string) {
  return Array.from(line.replace(/[^\p{L}\p{N}]/gu, '')).length
}
// Convert a user's timing reference in the browser. Original words never go
// into the project, queue, Codex prompt or ACE request as a timing aid.
export function anchorsFromLrc(text: string, seconds: number): Anchor[] {
  const rows = lyricLines(text, seconds)
  if (!rows.length || rows.length > 200 || rows.some((x, i) => !x.timed || (i && rows[i - 1].at >= x.at)))
    throw Error('请使用 1–200 行、逐句标时间的 LRC，每行起点不同')
  const result = rows.map((x) => ({ at: x.at, count: units(x.text) }))
  if (result.some((x) => x.count > 64) || !result.some((x) => x.count))
    throw Error('请检查 LRC，每个唱句最多 64 字')
  return result
}

export function singAs(display: string, diction: RewriteInput['diction']) {
  if (!diction?.length) return display
  const map = new Map<string, string>()
  for (const { word, sing } of diction) {
    if (units(word) !== units(sing) || map.has(word)) throw Error('请使用同字数、不重复的读音替换')
    map.set(word, sing)
  }
  // The schema limits each entry to letters. One pass prevents cascading replacements.
  const words = [...map.keys()].sort((a, b) => b.length - a.length)
  const regex = new RegExp(words.join('|'), 'gu')
  return display
    .split(/(\[[^\]\n]*\])/)
    .map((chunk, i) => (i % 2 ? chunk : chunk.replace(regex, (w) => map.get(w)!)))
    .join('')
}

function checkSize(lyrics: string) {
  if (!units(lyrics) || lyrics.length > 12000) throw Error('请提供非空、最多 12000 字符的演唱稿')
}

export function formatDraft(guide: Guide, title: string, lines: string[]): LyricDraft {
  if (!lines.length || lines.length !== guide.slots.length) throw Error('词稿与唱句数量不一致，请核对曲谱')
  const text: string[] = [],
    timed: string[] = [],
    warnings: string[] = []
  const tag = (s: string) => {
    text.push('[' + s + ']')
    timed.push('[' + s + ']')
  }
  const gap = Math.max(4, (8 * 60) / guide.bpm)
  if (guide.slots[0].at >= gap) tag('Intro')
  lines.forEach((raw, i) => {
    const slot = guide.slots[i],
      prev = guide.slots[i - 1]
    const line = raw.trim()
    const count = units(line)
    if (!count || /[\[\]\r\n]/.test(line)) throw Error('请确保每个唱句各写一行，不含标签')
    const pause = !!prev && slot.at - prev.end >= gap
    if (pause) {
      timed.push(lyricStamp(prev.end))
      tag('Instrumental')
    }
    if (!prev || pause || slot.part !== prev.part)
      tag(slot.section === 'Instrumental' ? 'Verse' : slot.section)
    text.push(line)
    timed.push(lyricStamp(slot.at) + line)
    if (count !== slot.count) warnings.push('第 ' + (i + 1) + ' 行 ' + count + ' / ' + slot.count + ' 字')
  })
  const last = guide.slots.at(-1)!
  if (guide.seconds - last.end >= gap) {
    timed.push(lyricStamp(last.end))
    tag('Outro')
  }
  const lyrics = text.join('\n')
  checkSize(lyrics)
  return { title, lyrics, timed: timed.join('\n'), warnings }
}

export function suppliedDraft(guide: Guide, title: string, raw: string): LyricDraft {
  raw = raw.replace(/^\s*\[(?:ar|ti|al|by|offset|length):[^\]\r\n]*\]\s*$/gim, '').trim()
  const rows = lyricLines(raw, guide.seconds).filter((x) => x.text.trim())
  if (!rows.length) throw Error('请提供新词，不能只写段落标签')
  const lines = rows.map((x) => x.text.trim())
  const aligned = lines.length === guide.slots.length ? formatDraft(guide, title, lines) : undefined
  const labels = /^\s*\[(?!\d+:)[^\]]+\]/m.test(raw)
  const text = raw.replace(/\[\d{1,3}:[0-5]\d(?:\.\d{1,3})?\]/g, '').trim()
  const lyrics = labels ? text : (aligned?.lyrics ?? text)
  checkSize(lyrics)
  return {
    title,
    lyrics,
    timed: rows.every((x) => x.timed) ? raw : (aligned?.timed ?? ''),
    warnings: aligned?.warnings ?? ['实际歌词行数与转谱估计不同，请试听核对。'],
  }
}
