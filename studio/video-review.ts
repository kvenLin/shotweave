import fs from 'node:fs'
import type { z } from 'zod'
import type { tools } from './contracts'
import { cfg, exec, guard, mediaPath } from './base'
import { ffprobe } from './environment'
import { inspect, listen } from './media'
import { previewSeconds } from './levels'
import { asset, type Project } from './types'

type Request = z.infer<typeof tools.inspect_video.shape>
const round = (seconds: number) => +seconds.toFixed(9)
const imageBudget = 3_600_000 // encoded characters, excluding the report and optional WAV

// Display order, not packet order. Preserve holds, B frames, real VFR timestamps and the last frame.
async function buildIndex(src: string) {
  const [info, { stdout }] = await Promise.all([
    inspect(src),
    exec(
      ffprobe(),
      [
        '-v',
        'error',
        '-threads',
        '4',
        '-skip_loop_filter',
        'all',
        '-select_streams',
        'v:0',
        '-show_entries',
        'frame=best_effort_timestamp,duration:stream=time_base:format=start_time',
        '-of',
        'compact=p=1',
        src,
      ],
      { windowsHide: true, timeout: 35000, maxBuffer: 24 * 1024 ** 2 },
    ),
  ])
  const scale = /stream\|time_base=(\d+)\/(\d+)/.exec(stdout)
  guard(scale && +scale[1] > 0 && +scale[2] > 0, '无法读取视频时间基准')
  const tick = +scale[1] / +scale[2]
  const origin = Number(/format\|start_time=([-\d.]+)/.exec(stdout)?.[1]) || 0
  const pts: number[] = []
  let repeated = false,
    duration = 0
  for (const line of stdout.split('\n')) {
    if (!line.startsWith('frame|')) continue
    const stamp = Number(/best_effort_timestamp=(-?\d+)/.exec(line)?.[1])
    guard(
      Number.isSafeInteger(stamp) && (!pts.length || stamp >= pts[pts.length - 1]),
      '原片缺少有序时间戳，无法可靠逐帧定位',
    )
    if (stamp === pts[pts.length - 1]) repeated = true
    pts.push(stamp)
    duration = Number(/\|duration=(\d+)/.exec(line)?.[1]) * tick
  }
  guard(pts.length, '未找到可解码的视频帧')
  const times = pts.map((n) => round(Math.max(0, n * tick - origin)))
  const last = times[times.length - 1]
  const [num, den] = String(info.fps).split('/').map(Number)
  const fps = num > 0 && den > 0 ? num / den : 0
  const end = duration > 0 ? last + duration : Math.max(info.duration, last + 1 / (fps || 24))
  return { pts, times, repeated, tick, duration: round(end), fps, sound: info.sound }
}

type Index = Awaited<ReturnType<typeof buildIndex>>
// Only timestamp tables are cached. Recheck the project, media path and file identity on every page.
const tables = new Map<string, Promise<Index>>()
function indexFor(src: string) {
  const s = fs.statSync(src)
  const key = JSON.stringify([src, s.size, s.mtimeMs, s.ctimeMs])
  const cached = tables.get(key)
  if (cached) return cached
  const pending = buildIndex(src)
  if (tables.size >= 4) tables.delete(tables.keys().next().value!)
  tables.set(key, pending)
  pending.catch(() => {
    if (tables.get(key) === pending) tables.delete(key)
  })
  return pending
}

function select(index: Index, a: Request) {
  const { times, duration } = index
  const count = times.length
  guard(
    (a.startFrame == null && a.endFrame == null) || (a.start == null && a.end == null),
    '请选择秒数或原生帧号中的一套区间',
  )
  const start = a.start ?? (a.startFrame == null ? 0 : times[a.startFrame])
  const end = a.end ?? (a.endFrame == null || a.endFrame === count ? duration : times[a.endFrame])
  guard(start >= 0 && end > start && start < duration && end <= duration + 0.000001, '原片区间越界或为空')
  const frames: number[] = []
  let bucket = -1
  const first = round(start),
    stop = round(end)
  for (let i = a.startFrame ?? 0; i < (a.endFrame ?? count); i++) {
    const t = times[i]
    if (a.start != null && t < first) continue
    if (a.end != null && t >= stop) break
    if (a.fps != null) {
      // Quantize only the selection grid. Never change the timestamps or manufacture extra frames.
      const step = Math.floor((t - start + Math.min(index.tick / 2, 0.001) + 1e-9) * a.fps)
      if (step <= bucket) continue
      bucket = step
    }
    frames.push(i)
  }
  guard(frames.length > 0, '该区间未包含视频帧')
  guard(a.offset < frames.length, '采样偏移超出当前区间')
  let offset = a.offset,
    focus = offset
  if (a.at != null) {
    const at = round(a.at)
    guard(!offset && at >= first && at <= stop + 0.000001, '定位时间须在所选区间内，续页请移除 at')
    focus = Math.max(
      0,
      frames.findLastIndex((i) => times[i] <= at),
    )
    offset = Math.max(0, Math.min(focus - Math.floor(a.pageSize / 2), frames.length - a.pageSize))
  }
  return { start, end: Math.min(end, duration), frames, offset, focus }
}

// One sequential decoder per page. Seek slightly early using the original PTS, never fps conversion.
// If a demuxer cannot seek precisely or timestamps repeat, use native display indices from the start.
async function pictures(
  src: string,
  index: Index,
  frames: number[],
  a: Request,
  seek = true,
): Promise<string[]> {
  const { shortSide, format } = a
  const at = index.times[frames[0]]
  const byPts = seek && !index.repeated && at > 0.25
  const filter = frames.map((i) => (byPts ? 'eq(pts,' + index.pts[i] + ')' : 'eq(n,' + i + ')')).join('+')
  const ratio = 'min(1,min(' + shortSide + '/min(iw,ih),1280/max(iw,ih)))'
  const scale = "scale='max(2,trunc(iw*" + ratio + "/2)*2)':'max(2,trunc(ih*" + ratio + "/2)*2)':flags=area"
  const { stdout } = await exec(
    cfg.ffmpeg,
    [
      '-v',
      'error',
      '-nostdin',
      '-threads',
      '4',
      ...(byPts ? ['-copyts', '-ss', (at - 0.15).toFixed(6)] : []),
      '-i',
      src,
      '-map',
      '0:v:0',
      '-an',
      '-sn',
      '-filter_threads',
      '2',
      '-vf',
      "select='" + filter + "'," + scale,
      '-frames:v',
      String(frames.length),
      '-fps_mode',
      'passthrough',
      '-threads',
      '1',
      ...(format === 'png' ? ['-c:v', 'png', '-pix_fmt', 'rgb24'] : ['-c:v', 'mjpeg', '-q:v', '3']),
      '-f',
      'image2pipe',
      'pipe:1',
    ],
    { encoding: 'buffer', windowsHide: true, timeout: 30000, maxBuffer: 20 * 1024 ** 2 },
  )
  const images: string[] = []
  const png = format === 'png'
  const eoi = png ? Buffer.from('0000000049454e44ae426082', 'hex') : Buffer.from([0xff, 0xd9])
  for (let begin = 0; begin < stdout.length; ) {
    const end = stdout.indexOf(eoi, begin)
    guard(
      end > begin && stdout.readUInt16BE(begin) === (png ? 0x8950 : 0xffd8),
      '预览帧不完整，请降低 shortSide 后重试',
    )
    images.push(stdout.toString('base64', begin, end + eoi.length))
    begin = end + eoi.length
  }
  if (byPts && images.length !== frames.length) return pictures(src, index, frames, a, false)
  guard(images.length === frames.length, '原片解码帧数与索引不符，无法确认帧号')
  return images
}

export async function inspectVideo(p: Project, a: Request) {
  const id = a.take ?? a.asset
  guard(id && !(a.take && a.asset), '请用 take 或 asset 指定一条项目视频')
  const source = asset(p, id)
  guard(source?.kind === 'video' && !source.archived, '请指定项目内未归档的视频')
  if (a.shot) {
    const shot = p.shots.find((s) => s.id === a.shot)
    guard(shot?.takes.includes(id), '该候选不属于本镜')
  }
  const src = mediaPath(p, id)
  const index = await indexFor(src)
  const range = select(index, a)
  let { offset } = range
  const limit =
    a.format === 'png'
      ? Math.min(a.pageSize, Math.max(1, Math.floor(imageBudget / (a.shortSide * a.shortSide * 3))))
      : a.pageSize
  offset = Math.max(offset, range.focus - Math.floor(limit / 2))
  const frames = range.frames.slice(offset, offset + limit)
  const images = await pictures(src, index, frames, a)
  // Reduce oversized replies without skipping samples. The cursor counts only returned images.
  let bytes = images.reduce((sum, image) => sum + image.length, 0)
  while (bytes > imageBudget && images.length > 1) {
    if (range.focus === offset + frames.length - 1) {
      bytes -= images.shift()!.length
      frames.shift()
      offset++
    } else {
      bytes -= images.pop()!.length
      frames.pop()
    }
  }
  const after = offset + frames.length
  const audioStart = a.at == null ? range.start : Math.max(range.start, Math.min(range.end - 10, a.at - 5))
  const requestedEnd = Math.min(audioStart + 10, range.end)
  let audioEnd = requestedEnd
  let audio: string | undefined, audioWarning: string | undefined
  if (a.includeAudio && (!offset || a.at != null) && index.sound && audioEnd > audioStart) {
    try {
      const clip = await listen(p, id, audioStart, requestedEnd - audioStart)
      const seconds = previewSeconds(clip.data)
      guard(seconds > 0, '音轨没有可用采样')
      audio = clip.data
      if (audioStart + seconds < requestedEnd - 0.001) {
        audioEnd = round(audioStart + seconds)
        audioWarning = '原声短于请求区间，已按实际采样时长标记。'
      }
    } catch {
      audioWarning = '本区间未取得原声。可尝试 inspect_voice 核实音轨。'
    }
  }
  return {
    report: {
      revision: p.rev,
      asset: id,
      shot: a.shot,
      name: source.name,
      sourceFrames: index.times.length,
      sourceFps: index.fps || null,
      duration: index.duration,
      start: range.start,
      end: range.end,
      fps: a.fps ?? 'native',
      shortSide: a.shortSide,
      format: a.format,
      offset,
      focus: range.focus - offset,
      samples: range.frames.length,
      next: after < range.frames.length ? after : undefined,
      frames,
      times: frames.map((i) => index.times[i]),
      hasAudio: index.sound,
      audioWarning,
      audio: audio
        ? {
            start: audioStart,
            end: audioEnd,
            next: !audioWarning && audioEnd < range.end ? audioEnd : undefined,
          }
        : undefined,
      instructions:
        '图片与 frames、times 一一对应。原片帧号从 0 开始，时间为秒。续页传 offset=next，移除 at，保留其他参数。精审省略 fps。原声在首页或定位时附带，audio.next 用 inspect_voice 续听。',
    },
    images,
    audio,
  }
}
