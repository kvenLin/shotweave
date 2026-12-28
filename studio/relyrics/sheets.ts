import { lyricLines } from '../music'
import type { Guide, Slot } from './score'
import { units, type LyricDraft } from './words'

// The shared, inspectable subset used for a score-conditioned cover. Do not
// invent missing arrangements, syllable timings or an affirmative listening QA.
export function songSheets(guide: Guide, draft: LyricDraft) {
  const { key, meter, bpm, seconds, basis, slots } = guide
  const words = lyricLines(draft.lyrics, seconds)
    .filter((v) => v.text)
    .map((v) => v.text)
  const sections: { id: string; name: string; start: number; end: number; lines: string[]; slots: Slot[] }[] =
    []
  for (const [index, slot] of slots.entries()) {
    const previous = sections.at(-1)
    if (
      !previous ||
      slot.part !== previous.slots.at(-1)?.part ||
      slot.at - previous.end >= Math.max(4, 480 / bpm)
    ) {
      sections.push({
        id: 's' + (sections.length + 1),
        name: slot.section,
        start: slot.at,
        end: slot.end,
        lines: [],
        slots: [],
      })
    }
    const section = sections.at(-1)!
    section.slots.push(slot)
    section.lines.push(words[index] ?? '')
    section.end = slot.end
  }
  const meta = { title: draft.title, tempo: bpm, key }
  const intent = { one_thing: draft.direction?.intent }
  const form = sections.map(({ id, name, start, end }) => ({
    id,
    name,
    start_seconds: start,
    end_seconds: end,
  }))
  const vocal = { persona: draft.direction?.persona }
  return {
    format: 'shotweave-relyric/1',
    scope: '换词所用的规格字段，唱句与强弱拍为估计值，需试听确认',
    basis,
    score_offset_seconds: guide.scoreOffset ?? 0,
    'ARR-SPEC': {
      meta: { ...meta, meter, target_seconds: seconds },
      intent,
      form,
      vocal,
      arrangement: { performance_prompt: draft.direction?.caption },
    },
    'LYR-SPEC': {
      meta: { ...meta, flow: 'music-first', upstream: { meter, form: form.map((s) => s.id) } },
      intent,
      vocal,
      prosody: {
        sections: sections.map(({ id, slots }) => ({
          id,
          syllables: slots.map((v) => v.count),
          stress_positions: slots.map((v) => v.accents),
          peak_syllable: slots.map((v) => v.peak),
          signed_leap_positions: slots.map((v) => v.leaps),
          starts_seconds: slots.map((v) => v.at),
        })),
      },
      lyrics: sections.map(({ id, lines }) => ({ section: id, lines })),
      checks: {
        computed: { line_count: words.length, units: words.map(units), warnings: draft.warnings },
        listening: 'pending',
      },
    },
  }
}
