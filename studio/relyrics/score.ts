// SheetSage2 exports quantised ABC. Keep the original ABC opaque for Flash.
// Only this lossy, note-free prosody guide goes to the lyric writer.
export type Slot = {
  at: number
  end: number
  section: string
  part: number
  count: number
  peak: number
  accents: number[]
  leaps: number[]
}
export type Anchor = { at: number; count: number }
export type Guide = {
  bpm: number
  meter: string
  key: string
  seconds: number
  basis: 'vocal' | 'timing' | 'none'
  slots: Slot[]
  scoreOffset?: number
}
type Note = { beat: number; length: number; pitch: number; part: number; section: string }
const names: Record<string, string> = {
  verse: 'Verse',
  chorus: 'Chorus',
  refrain: 'Chorus',
  bridge: 'Bridge',
  'pre-chorus': 'Pre-Chorus',
  prechorus: 'Pre-Chorus',
  'post-chorus': 'Post-Chorus',
  intro: 'Intro',
  outro: 'Outro',
  interlude: 'Instrumental',
  instrumental: 'Instrumental',
  solo: 'Instrumental',
  silence: 'Instrumental',
}
const round = (v: number) => Math.round(v * 1000) / 1000
const letterOffsets: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
function fifths(key: string) {
  const minor = key.endsWith('m')
  const base = 'FCGDAEB'.indexOf(key[0]) - (minor ? 4 : 1)
  return base + (key.includes('#') ? 7 : key.includes('b') ? -7 : 0)
}
function readVocal(abc: string, key: string, unit: number, bar: number) {
  const alterations = fifths(key)
  const keySigns: Record<string, number> = {}
  for (const c of (alterations > 0 ? 'FCGDAEB' : 'BEADGCF').slice(0, Math.abs(alterations)))
    keySigns[c] = Math.sign(alterations)
  const notes: Note[] = []
  const multi = /^V:\s*\S+/m.test(abc)
  let vocal = !multi,
    beat = 0,
    section = 'Verse',
    part = 0,
    tied = false
  let accidentals: Record<string, number> = {}
  const tokens = /([_=^]*)([A-Ga-gzZx])([,']*)(\d*)(\/*)(\d*)(-?)|(\|)/g
  for (const raw of abc.split(/\r?\n/)) {
    let line = raw.trim()
    if (line.startsWith('%')) {
      const label = line
        .slice(1)
        .trim()
        .toLowerCase()
        .replace(/[\s_]+/g, '-')
        .replace(/-?\d+$/, '')
      if (Object.hasOwn(names, label)) {
        section = names[label]
        part++
      }
      continue
    }
    const voice = /^(?:V:\s*([^\s]+)|\[V:\s*([^\]]+)\])/.exec(line)
    if (voice) {
      vocal = /^(?:vocal|vocals|voice|melody|v1|1)$/i.test(voice[1] || voice[2])
      if (voice[1]) continue
      line = line.slice(voice[0].length)
    }
    if (!vocal || !line || /^[A-Za-z]:/.test(line)) continue
    line = line.replace(/"[^"]*"|![^!]*!|\[[A-Za-z]:[^\]]*\]|\{[^}]*\}|%.*/g, '')
    for (const [, sign, c, octave, amount, slash, div, tie, edge] of line.matchAll(tokens)) {
      if (edge) {
        accidentals = {}
        continue
      }
      const length =
        ((c === 'Z' ? bar : unit) * (Number(amount) || 1)) / (Number(div) || Math.pow(2, slash.length))
      if (!(length > 0 && length < 1e5) || !Number.isFinite(beat)) throw Error('转谱节拍超出范围，请核对原曲')
      if (!/[zZx]/.test(c)) {
        const upper = c.toUpperCase()
        const id = c + octave
        if (sign) accidentals[id] = sign.includes('=') ? 0 : (sign[0] === '^' ? 1 : -1) * sign.length
        const pitch =
          letterOffsets[upper] +
          (c === upper ? 0 : 12) +
          (octave.includes(',') ? -12 : 12) * octave.length +
          (accidentals[id] ?? keySigns[upper] ?? 0)
        if (tied && notes.length) notes[notes.length - 1].length += length
        else notes.push({ beat, pitch, length, part, section })
      }
      tied = !!tie
      beat += length
    }
  }
  return notes
}

// Prefer breaths, long held notes and bar lines over uniform cuts.
// A note onset is a hint for one syllable; a melisma can span several.
function group(notes: Note[], bar: number) {
  const groups: Note[][] = []
  let phrase: Note[] = []
  const flush = () => {
    if (phrase.length) groups.push(phrase)
    phrase = []
  }
  for (const note of notes) {
    const last = phrase.at(-1)
    if (last) {
      const rest = note.beat - last.beat - last.length
      const boundary = (note.beat + 0.001) % bar < 0.02
      if (
        note.part !== last.part ||
        rest >= 1.5 ||
        phrase.length >= 15 ||
        (phrase.length >= 4 && (rest >= 0.49 || last.length >= 2 || (boundary && phrase.length >= 8)))
      )
        flush()
    }
    phrase.push(note)
  }
  flush()
  for (let i = groups.length - 1; i > 0; i--) {
    const right = groups[i],
      left = groups[i - 1],
      last = left.at(-1)!
    if (
      last.part === right[0].part &&
      right[0].beat - last.beat - last.length < 1.5 &&
      Math.min(right.length, left.length) < 4 &&
      right.length + left.length <= 14
    ) {
      left.push(...right)
      groups.splice(i, 1)
    }
  }
  return groups
}
export function scanScore(abc: string, seconds: number, anchors?: Anchor[]): Guide {
  if (!abc || abc.length > 256000 || !Number.isFinite(seconds) || seconds <= 0 || seconds > 600)
    throw Error('转谱文件或时长异常')
  const q = /^Q:\s*(?:(\d+)\/(\d+)\s*=\s*)?(\d+(?:\.\d+)?)/m.exec(abc)
  const m = /^M:\s*(\d+)\/(\d+)/m.exec(abc)
  const l = /^L:\s*(\d+)\/(\d+)/m.exec(abc)
  const k = /^K:\s*([A-G][#b]?)(m(?:in)?|maj)?\s*$/im.exec(abc)
  const bpm = q ? round(+q[3] * (q[1] ? (4 * +q[1]) / +q[2] : 1)) : 0
  const bar = m ? (+m[1] * 4) / +m[2] : 0
  const unit = l ? (+l[1] * 4) / +l[2] : 0.5
  if (!m || !k || !(bar >= 1 && bar <= 32 && unit > 0 && unit <= 4 && bpm >= 20 && bpm <= 400))
    throw Error('无法确认曲谱的拍号、调性或速度，请核对本机转谱结果')
  const key = k[1] + (k[2]?.startsWith('m') && k[2] !== 'maj' ? 'm' : '')
  const time = (note: Note) => round((note.beat * 60) / bpm)
  const parsed = readVocal(abc, key, unit, bar)
  const notes = parsed.filter((n) => time(n) < seconds)
  let scoreOffset = 0
  const slot = (phrase: Note[], at: number, end: number, count: number): Slot => {
    const index = (i: number) => Math.min(count, 1 + Math.floor((i * count) / phrase.length))
    const accents = new Set<number>(),
      leaps = new Set<number>()
    let peak = 0
    phrase.forEach((note, i) => {
      if (note.pitch > phrase[peak].pitch) peak = i
      if ((note.beat + 0.001) % bar < 0.01 || note.length >= 1.5) accents.add(index(i))
      if (i && Math.abs(note.pitch - phrase[i - 1].pitch) >= 3)
        leaps.add((note.pitch > phrase[i - 1].pitch ? 1 : -1) * index(i))
    })
    const first = phrase[0]
    return {
      at,
      end,
      section: first?.section ?? 'Verse',
      part: first?.part ?? 0,
      count,
      peak: first ? index(peak) : 0,
      accents: [...accents],
      leaps: [...leaps],
    }
  }
  const slots: Slot[] = []
  if (anchors?.length) {
    // An ABC quantizer may pad the pickup by a bar. Estimate a constant
    // offset only when several independent phrase attacks agree with the LRC.
    // Keep the original score and the user's actual timestamps intact.
    const starts = anchors.filter((a) => a.count)
    const attacks = group(parsed, bar).map((g) => time(g[0]))
    if (starts.length >= 4 && attacks.length >= 4) {
      const tolerance = Math.min(0.36, 45 / bpm)
      const shift = round(attacks[0] - starts[0].at)
      const matches = (delay: number) =>
        starts.filter((a) => attacks.some((t) => Math.abs(t - delay - a.at) < tolerance)).length
      if (
        Math.abs(shift) <= Math.min(3, (60 * bar) / bpm + 0.05) &&
        Math.abs(shift) > 0.3 &&
        matches(shift) >= Math.max(4, Math.ceil(starts.length * 0.55), matches(0) + 2)
      )
        scoreOffset = shift
    }
    const on = (n: Note) => time(n) - scoreOffset
    for (const [i, a] of anchors.entries()) {
      const end = anchors[i + 1]?.at ?? seconds
      if (a.at < 0 || a.at >= end || end > seconds) throw Error('参考歌词的时间须递增且落在原曲内')
      if (!a.count) continue
      const line = parsed.filter((n) => on(n) >= a.at - 0.28 && on(n) < end - 0.28)
      const last = line.at(-1)
      slots.push(
        slot(
          line,
          a.at,
          last ? Math.min(end, Math.max(a.at + 0.01, round(on(last) + (last.length * 60) / bpm))) : end,
          a.count,
        ),
      )
    }
    if (!slots.length) throw Error('参考时间表没有可唱的行')
  } else {
    for (const phrase of group(notes, bar)) {
      const last = phrase.at(-1)!
      const end = Math.min(seconds, round(time(last) + (last.length * 60) / bpm))
      if (end > time(phrase[0])) slots.push(slot(phrase, time(phrase[0]), end, phrase.length))
    }
  }
  if (slots.length > 200) {
    if (anchors?.length) throw Error('最多支持 200 个唱句')
    // Keep the raw score usable for user-provided anchors and free-form lyrics.
    slots.length = 0
  }
  return {
    bpm,
    meter: m[1] + '/' + m[2],
    key,
    seconds,
    basis: anchors?.length ? 'timing' : slots.length ? 'vocal' : 'none',
    slots,
    ...(scoreOffset ? { scoreOffset } : {}),
  }
}
