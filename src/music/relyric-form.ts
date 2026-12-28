import type { Anchor } from '../../studio/relyrics/score'
import type { Asset } from '../../studio/types'
import { singAs } from '../../studio/relyrics/words'

export type RewriteForm = {
  source: string
  name: string
  brief: string
  caption: string
  lyrics: string
  method: 'ai' | 'manual'
  diction: string
  anchors?: Anchor[]
  seed: string
}

export function rewriteForm(source = '', item?: Asset): RewriteForm {
  const song = item?.ace,
    trace = song?.relyric
  return {
    source: trace?.source ?? source,
    name: song?.name ?? '',
    brief: '',
    lyrics: song?.lyrics ?? '',
    caption: song?.caption ?? '',
    method: trace ? 'manual' : 'ai',
    seed: '',
    anchors: trace?.anchors,
    diction: trace?.diction?.map(({ word, sing }) => word + '=' + sing).join('\n') ?? '',
  }
}

function pronunciations(text: string) {
  const pairs = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = /^([\p{L}]{1,16})\s*[=＝]\s*([\p{L}]{1,16})$/u.exec(line)
      if (!match) throw Error('按「丫鬟=丫环」的格式，每行写一组读音，每侧限 16 字')
      return { word: match[1], sing: match[2] }
    })
  if (pairs.length > 24) throw Error('最多添加 24 组读音')
  singAs('', pairs)
  return pairs.length ? pairs : undefined
}

export function rewriteRequest(form: RewriteForm, mode: 'analyze' | 'draft' | 'auto' | 'sing') {
  const { source, anchors } = form
  if (mode === 'analyze') return { source, mode }
  if (mode === 'draft') return { source, mode, brief: form.brief.trim(), anchors }
  const seed = form.seed.trim() ? Number(form.seed) : undefined
  if (seed !== undefined && (!Number.isInteger(seed) || seed < 0 || seed > 4294967295))
    throw Error('种子应为 0–4294967295 之间的整数')
  return {
    source,
    mode,
    anchors,
    name: form.name.trim() || undefined,
    caption: form.caption.trim() || undefined,
    seed,
    diction: pronunciations(form.diction),
    ...(mode === 'sing' ? { lyrics: form.lyrics.trim() } : { brief: form.brief.trim() }),
  }
}
