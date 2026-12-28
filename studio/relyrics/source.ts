import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { aceJson, inspectTranscriber } from '../ace-service'
import { cfg, dirOf, exec, guard, mediaPath, now, save, under, type Run } from '../base'
import { inspect } from '../media'
import { asset, type Project } from '../types'
import type { RewriteInput } from '../music-schemas'
import { scanScore, type Guide, type Anchor } from './score'
import { singAs, type LyricDraft } from './words'

export type RelyricInfo = { guide: Guide; draft?: LyricDraft; draftGuide?: Guide; analyzedAt: string }
type RecordFile = {
  version: 1
  signature: string
  abc: string
  seconds: number
  analyzedAt: string
  draft?: LyricDraft
}
export type RewriteJob = RewriteInput & { signature: string }
export function sourceKey(p: Project, id: string) {
  const item = asset(p, id)
  guard(
    p.id !== 'global' &&
      item &&
      !item.archived &&
      item.review !== 'changes' &&
      (item.kind === 'audio' || item.kind === 'video'),
    '请选择本项目中可用的音频或带声音的视频',
  )
  guard(item.duration >= 2 && item.duration <= 600, '原曲换词支持 2–600 秒，请先截取需要的音乐段落')
  const file = mediaPath(p, id)
  const stat = fs.lstatSync(file)
  guard(stat.isFile() && stat.size > 0, '原曲不是有效的本地素材')
  return createHash('sha256')
    .update(JSON.stringify([p.id, id, item.file, item.duration, stat.size, stat.mtimeMs, stat.ctimeMs]))
    .digest('hex')
}
function recordPath(p: Project, id: string) {
  const folder = path.join(dirOf(p.id), 'scores')
  if (fs.existsSync(folder))
    guard(under(folder, dirOf(p.id)) && !fs.lstatSync(folder).isSymbolicLink(), '项目曲谱目录不可用')
  return path.join(folder, id + '.json')
}
function cached(p: Project, id: string, signature: string): RecordFile | undefined {
  const file = recordPath(p, id)
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return
  guard(stat.isFile() && stat.size <= 2 * 1024 * 1024, '项目曲谱文件不可用')
  const value = JSON.parse(fs.readFileSync(file, 'utf8')) as RecordFile
  if (value.version === 1 && value.signature === signature && typeof value.abc === 'string') return value
}
export function cachedAnalysis(p: Project, job?: RewriteJob) {
  if (!job || (job.mode !== 'analyze' && job.mode !== 'draft')) return false
  guard(sourceKey(p, job.source) === job.signature, '原曲已变化，请重新选择素材')
  return !!cached(p, job.source, job.signature)
}

export function inspectRelyric(p: Project, id: string, anchors?: Anchor[]): RelyricInfo | undefined {
  const record = cached(p, id, sourceKey(p, id))
  if (!record) return
  const { abc, seconds, draft, analyzedAt } = record
  const guide = scanScore(abc, seconds, anchors)
  const draftGuide =
    draft && JSON.stringify(draft.anchors) !== JSON.stringify(anchors)
      ? scanScore(abc, seconds, draft.anchors)
      : undefined
  return { guide, draft, draftGuide, analyzedAt }
}

export function prepareRewrite(p: Project, input: RewriteInput): RewriteJob {
  const signature = sourceKey(p, input.source)
  if (input.diction) singAs('', input.diction)
  if (input.mode === 'sing') guard(input.lyrics?.trim(), '请提供完整新词，或先用 analyze 取得唱句参考')
  if (input.mode === 'analyze')
    guard(
      !input.lyrics &&
        !input.caption &&
        !input.name &&
        !input.diction &&
        input.seed === undefined &&
        !input.anchors,
      '仅转谱只传 source，歌词和演唱参数请留到 sing',
    )
  if (input.anchors)
    guard(
      input.anchors.some((x) => x.count > 0) &&
        input.anchors.every(
          (a, i) => a.at < asset(p, input.source)!.duration && (!i || a.at > input.anchors![i - 1].at),
        ),
      '参考歌词的时间须递增且落在原曲内，并至少包含一个唱句',
    )
  return { ...input, signature }
}

async function extract(file: string, work: string, ctx: Run) {
  const wav = path.join(work, 'source.wav')
  try {
    const meta = await inspect(file)
    guard(meta.sound, '源视频没有音轨，请换一份带声音的文件')
    ctx.signal.throwIfAborted()
    // Strip video, artwork, metadata and subtitles. No network protocols.
    await exec(
      cfg.ffmpeg,
      [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-i',
        file,
        '-map',
        '0:a:0',
        '-map_metadata',
        '-1',
        '-vn',
        '-sn',
        '-dn',
        '-ac',
        '1',
        '-ar',
        '24000',
        '-c:a',
        'pcm_s16le',
        '-t',
        '600.1',
        '-n',
        wav,
      ],
      { signal: ctx.signal, windowsHide: true, timeout: 180000 },
    )
    const { duration: seconds } = await inspect(wav)
    guard(seconds >= 2 && seconds <= 600, '有效音轨必须为 2–600 秒')
    guard(fs.statSync(wav).size <= 30 * 1024 * 1024, '提取的音轨过大')
    return { seconds, bytes: await fs.promises.readFile(wav, { signal: ctx.signal }) }
  } catch (e) {
    ctx.signal.throwIfAborted()
    if (e instanceof Error && /^(源视频|有效音轨|提取的音轨)/.test(e.message)) throw e
    throw Error('无法提取原曲，请检查音轨、FFmpeg 和 FFprobe')
  } finally {
    fs.rmSync(wav, { force: true })
  }
}

export async function prepareScore(
  input: RewriteJob,
  work: string,
  ctx: Run,
  authorize: () => Project,
  cacheOnly: boolean,
) {
  const { source, signature } = input
  const { signal, report } = ctx
  const project = authorize()
  const store = (value: RecordFile) => save(recordPath(authorize(), source), value)
  let record = cached(project, source, signature)
  if (record) ctx.signal.throwIfAborted()
  if (!record) {
    guard(!cacheOnly, '曲谱缓存已变化，请重新转谱')
    report(0.1, '检查本机 MERT 与 SheetSage2')
    const check = await inspectTranscriber(signal)
    guard(check.ready, '请先在「原曲换词」中安装或启用 MERT 与 SheetSage2')
    report(0.13, 'FFmpeg · 提取音轨，移除画面与文件标签')
    const { seconds, bytes } = await extract(mediaPath(authorize(), source), work, ctx)
    authorize()
    report(0.18, '正在将音轨写入本机 ACE 曲库')
    const uploaded = await aceJson('library/upload', bytes, signal)
    guard(typeof uploaded?.id === 'string' && /^[\w-]{8,80}$/.test(uploaded.id), 'ACE 没有返回有效的音轨编号')
    authorize()
    report(0.22, 'MERT 提取特征 · SheetSage2 转写旋律与和弦')
    const { abc } = await aceJson('sessions/' + uploaded.id + '/score', {}, signal)
    guard(typeof abc === 'string' && abc.trim(), '未识别到乐谱，未生成新歌曲')
    scanScore(abc, seconds, input.anchors)
    record = { version: 1, signature, abc, seconds, analyzedAt: now() }
    store(record)
  } else report(0.22, '已复用本项目相同音轨的曲谱')
  const guide = scanScore(record.abc, record.seconds, input.anchors)
  return { abc: record.abc, guide, saveDraft: (draft: LyricDraft) => store({ ...record!, draft }) }
}
