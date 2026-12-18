import path from 'node:path'
import fs from 'node:fs'
import type { z } from 'zod'
import type { tools } from './contracts'
import { cfg, guard, mediaPath, run, first, type Run } from './base'
import { asset, type Project } from './types'
import { pair } from './transition'
import { inspect } from './media'
import { python } from './environment'

type Options = z.infer<typeof tools.repair_transition.shape>
const script = fs.readFileSync(path.join(__dirname, 'repair.py'))

export function repairPlan(p: Project, shot: string, { revision, motion, sound }: Options) {
  guard(revision === p.rev, '剪辑已变化，请重新检查接点')
  guard(motion || sound, '请选择运动校正或局部补声')
  const { previous, next } = pair(p, shot)
  guard(next.frames <= 24 * 30, '先将后镜选段缩短至 30 秒内')
  if (motion) {
    guard(previous.frames >= 3 && next.frames > motion.frames, '需保留前镜至少三帧和后镜校正段之后至少一帧')
    const r = motion.region
    if (r)
      guard(
        r.right - r.left >= 0.03 &&
          r.bottom - r.top >= 0.03 &&
          r.anchors.every((pt) => pt.x >= r.left && pt.x <= r.right && pt.y >= r.top && pt.y <= r.bottom),
        '请框选有效人物区域，锚点必须位于框内',
      )
  }
  if (sound) {
    const { start, end, roomStart, roomEnd, effect } = sound
    const contains = (cut: typeof next, a: number, b: number) =>
      a >= cut.trimIn && b <= Math.min(cut.trimOut, cut.trimIn + cut.frames / 24) + 1e-6
    guard(
      contains(next, start, end) && end - start >= 0.1 && end - start <= 10,
      '补声范围须在后镜选段内，长 0.1 到 10 秒',
    )
    guard(
      contains(previous, roomStart, roomEnd) && roomEnd - roomStart >= 0.25 && roomEnd - roomStart <= 10,
      '底声须在前镜选段内，长 0.25 到 10 秒',
    )
    let cursor = start
    for (const detail of sound.preserve ?? []) {
      guard(
        detail.start >= cursor &&
          detail.end <= end &&
          detail.end - detail.start + 1e-6 >= detail.fadeIn + detail.fadeOut,
        '保留原声须按时间顺序位于补声区间内，互不重叠并留足淡入淡出',
      )
      cursor = detail.end
    }
    if (effect) {
      const a = asset(p, effect.asset)
      const n = effect.end - effect.start
      guard(
        a &&
          !a.archived &&
          (a.kind === 'audio' || a.kind === 'video') &&
          n >= 0.05 &&
          effect.end <= a.duration &&
          effect.at >= start &&
          effect.at + n * effect.stretch <= end + 1e-6,
        '请核对拟音来源、取样范围与落点，拟音须完全位于补声区间内',
      )
    }
  }
  return { revision, take: next.take, previous, next, motion, sound }
}
type Plan = ReturnType<typeof repairPlan>

export async function repair(p: Project, plan: Plan, work: string, ctx: Run) {
  const { previous, next, motion, sound } = plan
  guard(plan.revision === p.rev, '项目已更新，请重新检查接点')
  const py = first(cfg.python, python())
  guard(py, '接戏修复需要已配置的 Python、NumPy 和 SciPy')
  const a = mediaPath(p, previous.take),
    b = mediaPath(p, next.take)
  const [left, right] = await Promise.all([inspect(a), inspect(b)])
  const { width, height } = right
  const ff = (...args: string[]) =>
    run(cfg.ffmpeg, ['-v', 'error', '-nostdin', '-y', ...args], ctx, undefined, process.env, work)
  const duration = String(next.frames / 24)
  const inputs = ['-ss', String(next.trimIn), '-t', duration, '-i', b]
  let video = '0:v:0',
    audio = '0:a:0',
    filters: string[] = []
  const temp = [
    'previous.rgb',
    'next.rgb',
    'aligned.rgb',
    'room.f32',
    'original.f32',
    'effect.f32',
    'patched.f32',
    'repair.py',
    'plan.json',
  ]
  try {
    ctx.report(0.08, '读取实际剪点')
    if (motion) {
      guard(
        left.width === width &&
          left.height === height &&
          width * height <= 2200000 &&
          Math.min(width, height) >= 64 &&
          Math.max(width, height) <= 2304,
        '运动校正需要同尺寸素材，短边至少 64 像素，最高约 1080p',
      )
      guard(
        [left, right].every(
          (v) => v.fps === '24/1' && v.nominalFps === '24/1' && v.pixelFormat === 'yuv420p',
        ) &&
          left.colorSpace === right.colorSpace &&
          (!right.colorSpace || ['bt709', 'smpte170m', 'bt470bg'].includes(right.colorSpace)),
        '运动校正仅支持同色彩矩阵、24 fps 的 YUV420P 原片',
      )
      const readFrames = (source: string, start: number, count: number, output: string) =>
        ff(
          '-ss',
          String(start),
          '-i',
          source,
          '-an',
          '-frames:v',
          String(count),
          '-pix_fmt',
          'rgb24',
          '-f',
          'rawvideo',
          output,
        )
      await readFrames(a, previous.trimIn + (previous.frames - 3) / 24, 3, 'previous.rgb')
      await readFrames(b, next.trimIn, motion.frames + 1, 'next.rgb')
      inputs.push(
        '-f',
        'rawvideo',
        '-s',
        width + 'x' + height,
        '-pix_fmt',
        'rgb24',
        '-r',
        '24',
        '-i',
        'aligned.rgb',
      )
      const matrix = right.colorSpace === 'bt709' ? 'bt709' : 'bt601'
      filters = [
        '[1:v]scale=out_color_matrix=' +
          matrix +
          ':flags=lanczos,format=yuv420p,setsar=1,setpts=N/(24*TB)[head]',
        '[0:v]trim=start_frame=' +
          (motion.frames - 1) +
          ':end_frame=' +
          next.frames +
          ',setsar=1,setpts=N/(24*TB)[tail]',
        '[head][tail]concat=n=2:v=1:a=0,fps=24[v]',
      ]
      video = '[v]'
    } else
      guard(
        right.fps === '24/1' && right.nominalFps === '24/1' && right.pixelFormat === 'yuv420p',
        '局部补声需要 24 fps YUV420P 后镜',
      )
    if (sound) {
      guard(left.sound && right.sound, '补声需要带原声的前后镜')
      const pcm = (src: string, start: number, n: number, output: string) =>
        ff(
          '-ss',
          String(start),
          '-t',
          String(n),
          '-i',
          src,
          '-map',
          '0:a:0',
          '-vn',
          '-ar',
          '48000',
          '-ac',
          '2',
          '-f',
          'f32le',
          output,
        )
      await pcm(a, sound.roomStart, sound.roomEnd - sound.roomStart, 'room.f32')
      await pcm(b, next.trimIn, next.frames / 24, 'original.f32')
      const fx = sound.effect
      if (fx) await pcm(mediaPath(p, fx.asset), fx.start, fx.end - fx.start, 'effect.f32')
      inputs.push('-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', 'patched.f32')
      audio = motion ? '2:a:0' : '1:a:0'
    }
    fs.writeFileSync(path.join(work, 'repair.py'), script)
    fs.writeFileSync(path.join(work, 'plan.json'), JSON.stringify({ width, height, ...plan }))
    ctx.report(0.25, motion ? '对齐运动及局部纹理' : '混合环境底声')
    await run(
      py,
      ['-I', '-X', 'utf8', 'repair.py'],
      ctx,
      undefined,
      { ...process.env, OPENBLAS_NUM_THREADS: '1' },
      work,
    )
    const output = path.join(work, 'repair.mp4')
    ctx.report(0.85, '编码候选并核对时长')
    await ff(
      ...inputs,
      ...(filters.length ? ['-filter_complex', filters.join(';')] : []),
      '-map',
      video,
      ...(right.sound
        ? [
            '-map',
            audio,
            '-c:a',
            'aac',
            '-b:a',
            '256k',
            '-af',
            'aresample=48000,apad,atrim=end_sample=' + next.frames * 2000,
          ]
        : ['-an']),
      '-c:v',
      'libx264',
      '-crf',
      '11',
      '-preset',
      'fast',
      '-pix_fmt',
      'yuv420p',
      ...(right.colorSpace ? ['-colorspace', right.colorSpace] : []),
      '-t',
      duration,
      '-movflags',
      '+faststart',
      output,
    )
    const actual = await inspect(output)
    guard(
      Math.abs(actual.duration - next.frames / 24) < 0.002 &&
        actual.width === width &&
        actual.height === height &&
        actual.sound === right.sound,
      '修复版与选段不一致',
    )
    return output
  } finally {
    for (const name of temp) fs.rmSync(path.join(work, name), { force: true })
  }
}
