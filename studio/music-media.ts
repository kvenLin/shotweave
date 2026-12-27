import path from 'node:path'
import { cfg, exec, guard, mediaPath, run, type Run } from './base'
import type { Project } from './types'
import { audioAsset } from './music'

// Send the browser a bounded amplitude envelope, not a decoded one-hour file.
// Rectify before downsampling so high notes remain visible at the coarsest zoom.
const waves = new Map<string, Promise<number[]>>()
export function musicWave(p: Project, id: string) {
  const item = audioAsset(p, id)
  guard(item.duration <= 3600, '波形预览最长支持 60 分钟')
  const file = mediaPath(p, id)
  const cached = waves.get(file)
  if (cached) return cached
  const rate = Math.max(200, Math.min(8000, Math.ceil(4096 / item.duration)))
  const result = exec(
    cfg.ffmpeg,
    [
      '-nostdin',
      '-loglevel',
      'error',
      '-protocol_whitelist',
      'file',
      '-i',
      file,
      '-t',
      String(item.duration),
      '-vn',
      '-af',
      'aformat=channel_layouts=mono,aeval=abs(val(0)),aresample=' + rate,
      '-ac',
      '1',
      '-ar',
      String(rate),
      '-f',
      's16le',
      'pipe:1',
    ],
    { encoding: 'buffer', windowsHide: true, timeout: 45000, maxBuffer: 2 * 1024 * 1024 },
  )
    .then(({ stdout }) => {
      guard(stdout.length > 0, '音频波形为空')
      const samples = stdout.length / 2
      return Array.from({ length: 2048 }, (_, i) => {
        let max = 0
        for (let n = Math.floor((i * samples) / 2048); n < ((i + 1) * samples) / 2048; n++)
          max = Math.max(max, Math.abs(stdout.readInt16LE(n * 2)))
        return Math.min(255, Math.round(255 * Math.sqrt(max / 32768)))
      })
    })
    .catch((error) => {
      waves.delete(file)
      throw error
    })
  if (waves.size >= 32) waves.delete(waves.keys().next().value!)
  waves.set(file, result)
  return result
}

// 100 Hz positive energy changes, autocorrelation over 60–180 BPM.
// These are editing hints, never word alignment or automatic approval.
export function estimateBeat(pcm: Buffer) {
  const energy: number[] = []
  for (let i = 0; i + 80 <= pcm.length; i += 80) {
    let sum = 0
    for (let j = i; j < i + 80; j += 2) sum += pcm.readInt16LE(j) ** 2
    energy.push(Math.sqrt(sum / 40))
  }
  const onset = energy.map((e, i) => Math.max(0, e - (energy[i - 1] ?? 0)))
  const power = onset.reduce((sum, n) => sum + n * n, 0)
  if (!power || onset.length < 300) return null
  const scores = Array.from({ length: 102 }, (_, lag) => {
    let score = 0
    for (let i = lag; i < onset.length; i++) score += onset[i] * onset[i - lag]
    return score / power
  })
  let lag = 34
  for (let i = 35; i <= 100; i++) if (scores[i] > scores[lag]) lag = i
  if (scores[lag] < 0.06) return null
  const shift =
    (scores[lag - 1] - scores[lag + 1]) / (2 * (scores[lag - 1] + scores[lag + 1] - 2 * scores[lag]))
  const period = Number.isFinite(shift) && Math.abs(shift) <= 0.5 ? lag + shift : lag
  const sums = Array<number>(lag).fill(0)
  onset.forEach((n, i) => {
    sums[Math.round(i % period) % lag] += n
  })
  return {
    bpm: Math.round(60000 / period) / 10,
    offset: sums.indexOf(Math.max(...sums)) / 100,
    correlation: +scores[lag].toFixed(3),
    seconds: onset.length / 100,
  }
}
export async function analyzeBeat(p: Project, id: string) {
  audioAsset(p, id)
  const { stdout } = await exec(
    cfg.ffmpeg,
    [
      '-nostdin',
      '-loglevel',
      'error',
      '-protocol_whitelist',
      'file',
      '-i',
      mediaPath(p, id),
      '-t',
      '90',
      '-vn',
      '-ac',
      '1',
      '-ar',
      '4000',
      '-f',
      's16le',
      'pipe:1',
    ],
    { encoding: 'buffer', windowsHide: true, maxBuffer: 1024 * 1024, timeout: 20000 },
  )
  return estimateBeat(stdout)
}

// Every 24 fps frame corresponds to exactly 2000 samples, including the final partial beat.
export async function prepareMusicGuide(
  source: string,
  start: number,
  frames: number,
  work: string,
  ctx: Run,
) {
  const file = path.join(work, 'guide.wav')
  await run(
    cfg.ffmpeg,
    [
      '-nostdin',
      '-loglevel',
      'error',
      '-protocol_whitelist',
      'file',
      '-i',
      source,
      '-vn',
      '-af',
      'aresample=48000,atrim=start_sample=' +
        start * 2000 +
        ',asetpts=N/SR/TB,apad,atrim=end_sample=' +
        frames * 2000,
      '-ac',
      '2',
      '-ar',
      '48000',
      '-c:a',
      'pcm_s16le',
      '-n',
      file,
    ],
    ctx,
  )
  return file
}

// Master and optional layers each enter the final mux exactly once. Keep the first
// input's original sound only on explicit opt-in. No per-shot music, seek or loop.
export function musicMix(p: Project, frames: number) {
  guard(p.mv, '缺少 MV 时间轴')
  const args: string[] = []
  const filters: string[] = []
  const inputs: string[] = []
  const chain = (index: number, gain: number, offset: number) => {
    const name = '[m' + index + ']'
    filters.push(
      '[' +
        index +
        ':a:0]aresample=48000,aformat=channel_layouts=stereo,' +
        'asetpts=N/SR/TB,volume=' +
        gain +
        (offset ? ',adelay=' + Math.round(offset * 48000) + 'S:all=1' : '') +
        ',apad,atrim=end_sample=' +
        frames * 2000 +
        name,
    )
    inputs.push(name)
  }
  let index = 1
  for (const t of [{ asset: p.music, gain: p.musicGain, at: 0, muted: false }, ...p.mv.tracks]) {
    if (t.muted || !t.gain || t.at * 24 >= frames) continue
    args.push('-protocol_whitelist', 'file', '-i', mediaPath(p, t.asset))
    chain(index++, t.gain, t.at)
  }
  guard(inputs.length, '主音乐无声，请检查音量')
  if (p.mv.sourceGain) chain(0, p.mv.sourceGain, 0)
  filters.push(
    inputs.join('') +
      (inputs.length > 1 ? 'amix=inputs=' + inputs.length + ':duration=first:normalize=0,' : '') +
      'alimiter=limit=0.95:level=0:latency=1,atrim=end_sample=' +
      frames * 2000 +
      '[a]',
  )
  return [...args, '-filter_complex', filters.join(';'), '-map', '0:v:0', '-map', '[a]']
}
