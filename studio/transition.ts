import { crc32, deflateSync } from 'node:zlib'
import { cfg, exec, guard, mediaPath } from './base'
import { inspect } from './media'
import { asset, cutInfo, type Project, type Shot } from './types'

type Preview = Partial<Pick<Shot, 'take' | 'trimIn' | 'trimOut' | 'volume'>>
export function selected(p: Project, s: Shot, overrides: Preview = {}) {
  const take = overrides.take ?? s.take
  const item = asset(p, take)
  guard(
    item?.kind === 'video' && !item.archived && s.takes.includes(take),
    '请先为两镜选择可用的拍摄版本，候选必须属于指定镜头',
  )
  const saved = take === s.take ? s : s.savedCuts?.[take]
  const cut = cutInfo({
    ...s,
    take,
    trimIn: overrides.trimIn ?? saved?.trimIn ?? 0,
    trimOut: overrides.trimOut ?? saved?.trimOut ?? Math.floor((item.duration + 0.001) * 24) / 24,
    volume: overrides.volume ?? saved?.volume ?? s.volume,
  })
  guard(
    cut &&
      cut.frames >= 1 &&
      cut.trimOut - cut.trimIn >= 1 / 24 - 0.00001 &&
      cut.trimOut <= item.duration + 0.002,
    '入出点超出范围或不足一帧',
  )
  return { ...cut, shot: s.id }
}
type Cut = ReturnType<typeof selected>

async function decode(args: string[], maxBuffer: number) {
  const { stdout } = await exec(
    cfg.ffmpeg,
    ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args, 'pipe:1'],
    {
      encoding: 'buffer',
      windowsHide: true,
      timeout: 30000,
      maxBuffer,
    },
  )
  return stdout
}
// Start at the actual in-point. Seeking directly to the last timestamp changes the
// phase of fps=24 on non-24 fps sources. Keep the exporter's padding convention.
function videoRange(first: number, count: number) {
  return (
    'fps=24,tpad=stop_mode=clone:stop_duration=0.2,trim=start_frame=' +
    first +
    ':end_frame=' +
    (first + count)
  )
}
function input(p: Project, c: Cut) {
  return ['-ss', String(c.trimIn), '-t', String(c.frames / 24), '-i', mediaPath(p, c.take)]
}
export async function reference(p: Project, c: Cut, index: number) {
  const bytes = await decode(
    [...input(p, c), '-an', '-vf', videoRange(index, 1), '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe'],
    64 * 1024 * 1024,
  )
  guard(bytes.length > 8, '该剪点没有可用画面')
  return bytes
}

function difference(a: Buffer, b: Buffer) {
  let sum = 0
  for (let i = 0; i < a.length; i += 3)
    sum += Math.abs(0.299 * (a[i] - b[i]) + 0.587 * (a[i + 1] - b[i + 1]) + 0.114 * (a[i + 2] - b[i + 2]))
  return +((sum * 3) / a.length).toFixed(2)
}
function chunk(tag: string, data: Buffer) {
  const buf = Buffer.alloc(12 + data.length)
  buf.writeUInt32BE(data.length)
  buf.write(tag, 4)
  data.copy(buf, 8)
  buf.writeUInt32BE(crc32(buf.subarray(4, -4)), buf.length - 4)
  return buf
}
// Encode the exact RGB samples used for the luma comparison, without disk writes.
export function sheet(pics: Buffer[], w: number, h: number, cols = 4) {
  const height = Math.ceil(pics.length / cols) * h
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(cols * w)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const stride = 1 + 3 * cols * w
  const rows = Buffer.alloc(height * stride)
  pics.forEach((pic, i) => {
    for (let y = 0; y < h; y++)
      pic.copy(
        rows,
        (Math.floor(i / cols) * h + y) * stride + 1 + (i % cols) * 3 * w,
        y * w * 3,
        (y + 1) * w * 3,
      )
  })
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(rows, { level: 2 })),
    chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64')
}
function wav(samples: Buffer) {
  const header = Buffer.alloc(44)
  header.write('RIFF')
  header.writeUInt32LE(samples.length + 36, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(24000, 24)
  header.writeUInt32LE(48000, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(samples.length, 40)
  return Buffer.concat([header, samples]).toString('base64')
}
function rmsDbfs(pcm: Buffer) {
  let energy = 0
  for (let i = 0; i < pcm.length; i += 2) energy += (pcm.readInt16LE(i) / 32768) ** 2
  return +Math.max(-96, 10 * Math.log10((2 * energy) / pcm.length)).toFixed(1)
}
async function side(p: Project, c: Cut, before: boolean, seconds: number, w: number, h: number) {
  const n = Math.min(9, c.frames),
    first = before ? c.frames - n : 0
  const size = w * h * 3
  const frames = await decode(
    [
      ...input(p, c),
      '-an',
      '-vf',
      videoRange(first, n) +
        ',scale=' +
        w +
        ':' +
        h +
        ':force_original_aspect_ratio=decrease:force_divisible_by=2,pad=' +
        w +
        ':' +
        h +
        ':(ow-iw)/2:(oh-ih)/2,setsar=1',
      '-fps_mode',
      'passthrough',
      '-pix_fmt',
      'rgb24',
      '-f',
      'rawvideo',
    ],
    size * n + 1024,
  )
  guard(frames.length === n * size, '无法读全切点画面，请核对素材与剪点')
  const at = (i: number) => frames.subarray(i * size, (i + 1) * size)
  const indices = [0, 1, 2, 3].map((i) => Math.round(((n - 1) * i) / 3))
  const hasAudio = (await inspect(mediaPath(p, c.take))).sound
  const count = Math.min(c.frames, Math.round(seconds * 24))
  const start = c.trimIn + (before ? c.frames - count : 0) / 24
  const pcm = Buffer.alloc(count * 2000)
  if (hasAudio && c.volume > 0) {
    const raw = await decode(
      [
        '-ss',
        String(start),
        '-t',
        String(count / 24),
        '-i',
        mediaPath(p, c.take),
        '-map',
        '0:a:0',
        '-vn',
        '-af',
        'volume=' + c.volume,
        '-ac',
        '1',
        '-ar',
        '24000',
        '-f',
        's16le',
      ],
      pcm.length + 65536,
    )
    raw.copy(pcm)
  }
  return {
    row: indices.map(at),
    pcm,
    info: {
      ...c,
      times: indices.map((i) => c.trimIn + (first + i) / 24),
      lumaSteps: Array.from({ length: n - 1 }, (_, i) => difference(at(i), at(i + 1))),
      hasAudio,
      audioStart: start,
      edgeDbfs: rmsDbfs(before ? pcm.subarray(-9600) : pcm.subarray(0, 9600)),
    },
  }
}
export function pair(p: Project, shot: string, opts: Preview & { previous?: Preview } = {}) {
  const i = p.shots.findIndex((x) => x.id === shot)
  guard(i > 0, '请选择有前镜的后一个镜头')
  return { previous: selected(p, p.shots[i - 1], opts.previous), next: selected(p, p.shots[i], opts) }
}
export async function transition(
  p: Project,
  shot: string,
  opts: Preview & { previous?: Preview; seconds: number },
) {
  const { previous, next } = pair(p, shot, opts)
  const [rw, rh] = p.ratio.split(':').map(Number)
  const edge = (x: number) => 2 * Math.round((144 * x) / Math.max(rw, rh))
  const w = edge(rw),
    h = edge(rh)
  const a = await side(p, previous, true, opts.seconds, w, h)
  const b = await side(p, next, false, opts.seconds, w, h)
  return {
    image: sheet([...a.row, ...b.row], w, h),
    audio: wav(Buffer.concat([a.pcm, b.pcm])),
    report: {
      revision: p.rev,
      previous: a.info,
      next: b.info,
      audioCut: a.pcm.length / 48000,
      lumaStep: difference(a.row[3], b.row[0]),
      note: '上排为前镜，下排为后镜，各从左向右。times 为原片秒数，短镜可能重复取样。audioCut 为试听内切点，edgeDbfs 为两侧各最多 0.2 秒单声道均方根电平。lumaStep 为缩略图切点亮度平均绝对差，lumaSteps 为各镜相邻帧差。仅同机位可比较，不能判断动作或笑声是否自然。',
    },
  }
}
