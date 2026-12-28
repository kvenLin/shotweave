import { renderMusic } from '../ace'
import { withFlash, type Update } from '../ace-service'
import { guard, type Run } from '../base'
import type { Project } from '../types'
import { sourceKey, prepareScore, type RewriteJob } from './source'
import { writeLyrics } from './codex'
import { singAs, suppliedDraft } from './words'

export const rewriteTitles = {
  analyze: '原曲转谱',
  draft: 'AI 填词',
  auto: '原曲换词',
  sing: '按谱演唱',
} as const

export async function rewriteSong(
  input: RewriteJob,
  work: string,
  ctx: Run,
  update: Update,
  authorize: () => Project,
  cacheOnly: boolean,
) {
  const check = () => {
    ctx.signal.throwIfAborted()
    const project = authorize()
    guard(sourceKey(project, input.source) === input.signature, '原曲已变化，请重新选择素材')
    return project
  }
  check()
  const run = async () => {
    const { abc, guide, saveDraft } = await prepareScore(input, work, ctx, check, cacheOnly)
    update({ bpm: guide.bpm, seconds: guide.seconds, phraseCount: guide.slots.length })
    if (input.mode === 'analyze') return
    const writer = 'brief' in input ? 'codex' : 'provided'
    ctx.report(0.32, writer === 'codex' ? 'Codex 正在按唱句填词与复核' : '核对演唱稿')
    check()
    const draft =
      'brief' in input
        ? await writeLyrics(ctx.signal, input.brief, guide)
        : suppliedDraft(guide, input.name ?? '原曲换词', input.lyrics!)
    if (writer === 'codex') saveDraft({ ...draft, anchors: input.anchors })
    if (input.mode === 'draft') return
    guard(!cacheOnly, '演唱任务需要 ACE')
    check()
    const lyrics = singAs(draft.lyrics, input.diction)
    const track = await renderMusic(
      {
        name: input.name || draft.title,
        caption:
          input.caption ||
          draft.direction?.caption ||
          'Mandarin lead vocal, clear diction, follow the supplied score and vocal phrasing, dynamic instrumental breaks',
        duration: guide.seconds,
        lyrics,
        seed: input.seed,
        bpm: guide.bpm,
      },
      work,
      { ...ctx, report: (n, message) => ctx.report(0.4 + n * 0.55, message) },
      update,
      check,
      abc,
    )
    track.source.lyrics = draft.lyrics
    track.source.relyric = {
      direction: draft.direction,
      source: input.source,
      writer,
      anchors: input.anchors,
      key: guide.key,
      meter: guide.meter,
      basis: guide.basis,
      timed: draft.timed || undefined,
      diction: input.diction,
      warnings: draft.warnings,
    }
    return track
  }
  return cacheOnly ? run() : withFlash(ctx, update, check, run)
}
