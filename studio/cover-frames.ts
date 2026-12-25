import { cfg, exec, guard } from './base'
import { inspect } from './media'

export type Still = { at: number; jpeg: Buffer }
const round = (t: number) => Math.round(t * 1000) / 1000
const width = 64,
  height = 36,
  stride = width * height
const input = (file: string) => [
  '-protocol_whitelist',
  'file',
  '-f',
  'mov',
  '-enable_drefs',
  '0',
  '-threads',
  '2',
  '-i',
  file,
  '-map',
  '0:v:0',
  '-an',
  '-sn',
  '-dn',
]
const common = ['-nostdin', '-loglevel', 'error', '-filter_threads', '1']

// One visually informative moment per time bin, with a few extra slots for short cutaways.
// Tiny grayscale previews are only scored in memory. The model sees the actual color stills.
export function moments(raw: Buffer, fps: number, duration: number) {
  const frames = Math.floor(raw.length / stride)
  const count = Math.min(frames, 14, Math.max(5, Math.ceil(duration / 2)))
  const rows: { at: number; score: number; change: number; bin: number }[] = []
  for (let i = 0; i < frames; i++) {
    const pos = i * stride
    let sum = 0,
      edge = 0,
      change = 0
    for (let j = 0; j < stride; j++) {
      const v = raw[pos + j]
      sum += v
      if (j % width) edge += Math.abs(v - raw[pos + j - 1])
      if (j >= width) edge += Math.abs(v - raw[pos + j - width])
      if (i) change += Math.abs(v - raw[pos + j - stride])
    }
    const light = sum / stride
    if (light < 6 || light > 249) continue
    const bin = Math.floor((i * count) / frames)
    const distance = Math.abs(((i + 0.5) * count) / frames - bin - 0.5)
    rows.push({
      bin,
      at: round(i / fps),
      change: change / stride,
      score: edge / stride - 6 * distance - Math.min(12, (change / stride) * 0.12),
    })
  }
  const best = new Map<number, (typeof rows)[number]>()
  for (const r of rows) if (!best.has(r.bin) || r.score > best.get(r.bin)!.score) best.set(r.bin, r)
  const selected = [...best.values()]
  for (const jump of rows.filter((v) => v.change > 18).sort((a, b) => b.change - a.change)) {
    if (selected.length >= count + 4) break
    const pick = rows.find((v) => v.at >= jump.at + 0.2) || jump
    if (selected.every((v) => Math.abs(v.at - pick.at) > 0.55)) selected.push(pick)
  }
  return selected.map((r) => r.at).sort((a, b) => a - b)
}

export async function previewTimes(file: string, signal: AbortSignal) {
  const { duration } = await inspect(file, true)
  guard(Number.isFinite(duration) && duration > 0, '无法确认成片时长，请检查视频')
  signal.throwIfAborted()
  // Bound the decode cost on long films; never restrict the review to just the opening.
  if (duration > 300 || duration < 0.5) {
    const n = duration > 300 ? 18 : 1
    return {
      duration,
      times: Array.from({ length: n }, (_, i) =>
        n === 1 ? 0 : round(0.75 + ((duration - 1.5) * i) / (n - 1)),
      ),
    }
  }
  const fps = 4
  const { stdout } = await exec(
    cfg.ffmpeg,
    [
      ...common,
      ...input(file),
      '-t',
      String(duration),
      '-vf',
      'fps=' + fps + ',scale=64:36,format=gray',
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    { encoding: 'buffer', windowsHide: true, signal, timeout: 90000, maxBuffer: 4 * 1024 ** 2 },
  )
  const times = moments(stdout, fps, duration)
  guard(times.length, '没有找到可以辨认的画面，请检查成片或手选参考图')
  return { duration, times }
}

export function neighbors(anchors: number[], duration: number) {
  const delta = Math.min(0.32, duration / 9)
  const points = anchors.flatMap((at) => [at, at - delta, at + delta])
  const times = [...new Set(points.map(round))].filter((t) => t >= 0 && t < duration).sort((a, b) => a - b)
  return times.filter((at, i) => !i || at - times[i - 1] > 0.04)
}

export async function frame(
  file: string,
  at: number,
  size: number,
  signal: AbortSignal,
): Promise<Still | undefined> {
  const filter =
    "scale='min(iw," +
    size +
    ")':'min(ih," +
    size +
    ")':force_original_aspect_ratio=decrease:out_range=full,format=yuvj420p,setsar=1"
  const { stdout } = await exec(
    cfg.ffmpeg,
    [
      ...common,
      '-ss',
      String(at),
      ...input(file),
      '-frames:v',
      '1',
      '-vf',
      filter,
      '-q:v',
      '3',
      '-c:v',
      'mjpeg',
      '-color_range',
      'pc',
      '-threads',
      '1',
      '-f',
      'image2pipe',
      'pipe:1',
    ],
    { encoding: 'buffer', windowsHide: true, signal, timeout: 20000, maxBuffer: 5 * 1024 ** 2 },
  )
  if (!stdout.length) return // VFR footage can end before the last seek.
  guard(
    stdout[0] === 255 && stdout[1] === 216 && stdout.at(-2) === 255 && stdout.at(-1) === 217,
    '未能读取成片画面',
  )
  return { at, jpeg: stdout }
}
