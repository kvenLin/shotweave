import fs from 'node:fs'
import path from 'node:path'
import type { z } from 'zod'
import type { tools } from './contracts'
import { cfg, ensure, guard, mediaPath, run, type Run } from './base'
import { model, posePython, valid } from './environment'
import { inspect } from './media'
import type { Project } from './types'
import { videoSize } from './video'
import { poseBlock, posePlan, type PosePlan, type PoseReport } from './pose'
const script = fs.readFileSync(path.join(__dirname, 'pose.py'))

export async function extractControl(
  file: string,
  method: 'pair' | 'single' | 'edges',
  size: string,
  frames: number,
  work: string,
  ctx: Run,
) {
  const [w, h] = size.split('x').map(Number)
  const edges = method === 'edges'
  ctx.report(0.04, edges ? '提取运动边缘' : '提取动作骨架')
  const filter =
    'fps=24,scale=' +
    w +
    ':' +
    h +
    ':force_original_aspect_ratio=increase,crop=' +
    w +
    ':' +
    h +
    ',setsar=1' +
    (edges ? ',edgedetect=low=0.1:high=0.3' : '')
  const src = path.join(work, 'structure.mp4')
  await run(
    cfg.ffmpeg,
    [
      '-v',
      'error',
      '-y',
      '-nostdin',
      '-i',
      file,
      '-vf',
      filter,
      '-an',
      '-frames:v',
      String(frames),
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      '14',
      src,
    ],
    ctx,
  )
  guard((await inspect(src)).frames === frames, '引导帧数不足，检查源素材时长')
  if (edges) return src
  guard(
    valid('rtmpose') && fs.existsSync(posePython()),
    '自动骨架需要在环境中心安装 RTMPose，或直接选用预制骨架',
  )
  fs.writeFileSync(path.join(work, 'pose.py'), script)
  fs.writeFileSync(
    path.join(work, 'pose-input.json'),
    JSON.stringify({ size: [w, h], frames, model: model('rtmpose'), pair: method === 'pair' }),
  )
  await run(posePython(), ['-I', '-X', 'utf8', 'pose.py', 'control'], ctx, undefined, process.env, work)
  return path.join(work, 'skeleton.mp4')
}

export function poseFiles(p: Project, plan: PosePlan) {
  return { base: mediaPath(p, plan.take), guide: mediaPath(p, plan.guide) }
}
type Files = ReturnType<typeof poseFiles>
async function validate(file: string, plan: PosePlan, size: string) {
  const v = await inspect(file)
  guard(
    v.width + 'x' + v.height === size &&
      v.fps === '24/1' &&
      v.nominalFps === '24/1' &&
      v.pixelFormat === 'yuv420p' &&
      Math.round(v.duration * 24) === plan.frames,
    '需要同尺寸、24 fps、YUV420P 的完整短镜头',
  )
  return v
}
async function compute(
  plan: PosePlan,
  files: Files,
  size: string,
  work: string,
  ctx: Run,
  prepare: boolean,
  center?: number,
) {
  guard(valid('rtmpose') && fs.existsSync(posePython()), '请先到环境中心安装「动作修复 · RTMPose-M（CPU）」')
  await validate(files.base, plan, size)
  if (center !== undefined) guard(center >= plan.origin && center < plan.limit, '请用本镜的原片帧号')
  const input = {
    pose: plan,
    ...files,
    frames: plan.frames,
    start: plan.origin,
    end: plan.limit,
    center,
    model: model('rtmpose'),
    size: size.split('x').map(Number),
  }
  fs.writeFileSync(path.join(work, 'pose.py'), script)
  fs.writeFileSync(path.join(work, 'pose-input.json'), JSON.stringify(input))
  await run(
    posePython(),
    ['-I', '-X', 'utf8', 'pose.py', prepare ? 'prepare' : 'preview'],
    ctx,
    undefined,
    process.env,
    work,
  )
  return JSON.parse(fs.readFileSync(path.join(work, 'pose-report.json'), 'utf8')) as PoseReport
}
let previewing = false
export async function inspectPose(p: Project, a: z.infer<typeof tools.inspect_pose.shape>) {
  const shot = p.shots.find((s) => s.id === a.shot)
  guard(shot, '请选择本镜')
  const size = videoSize(p.ratio, a.quality)
  const plan = posePlan(p, shot, a.pose, size)
  guard(!previewing, '已有姿态分析进行中，请稍后再试')
  const work = fs.mkdtempSync(path.join(ensure(cfg.cache), 'pose-preview-'))
  previewing = true
  try {
    const metrics = await compute(
      plan,
      poseFiles(p, plan),
      size,
      work,
      { signal: AbortSignal.timeout(110000), report: () => {} },
      false,
      a.center,
    )
    return {
      report: {
        revision: p.rev,
        plan,
        ...metrics,
        blocked: poseBlock(plan, metrics),
        layout:
          '上排原片引导，中排未修候选（帧号和拟对齐帧），下排校正底片，红色为重绘区。weakFrames 是关节不足的原片帧，不能据此判断身份和动作成功率。',
      },
      image: fs.readFileSync(path.join(work, 'preview.png')).toString('base64'),
    }
  } finally {
    previewing = false
    for (const f of fs.readdirSync(work)) fs.unlinkSync(path.join(work, f))
    fs.rmdirSync(work)
  }
}
const raw = (size: string, format: string, file: string) => [
  '-f',
  'rawvideo',
  '-pixel_format',
  format,
  '-video_size',
  size,
  '-framerate',
  '24',
  '-i',
  file,
]
function ff(work: string, ctx: Run, args: string[]) {
  return run(cfg.ffmpeg, ['-nostdin', '-y', '-v', 'error', ...args], ctx, undefined, process.env, work)
}
export function cleanPose(work: string) {
  for (const file of ['canvas.bgr', 'mask.gray', 'tracks.npz'])
    fs.rmSync(path.join(work, file), { force: true })
}
export async function preparePose(plan: PosePlan, files: Files, size: string, work: string, ctx: Run) {
  ctx.report(0.035, 'CPU 跟踪关节、校正动作并生成局部遮罩')
  const metrics = await compute(plan, files, size, work, ctx, true)
  ctx.video?.({ poseReport: metrics })
  const blocked = poseBlock(plan, metrics)
  guard(!blocked, blocked)
  for (const [format, src, dest] of [
    ['bgr24', 'canvas.bgr', 'canvas.mp4'],
    ['gray', 'mask.gray', 'mask.mp4'],
  ]) {
    await ff(work, ctx, [
      ...raw(size, format, src),
      '-an',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '0',
      '-pix_fmt',
      'yuv420p',
      dest,
    ])
  }
  fs.unlinkSync(path.join(work, 'canvas.bgr'))
  return [
    '--canvas',
    path.join(work, 'canvas.mp4'),
    '--mask',
    path.join(work, 'mask.mp4'),
    '--denoise',
    String(plan.denoise),
    '--diff-diffusion',
    'on',
  ]
}
// Composite all three YUV planes using the original, uncompressed mask. Preserve the base audio.
export async function finishPose(
  plan: PosePlan,
  files: Files,
  size: string,
  work: string,
  dest: string,
  ctx: Run,
) {
  ctx.report(0.955, '恢复遮罩外的底片并保留候选原声')
  const [source, rendered] = await Promise.all([validate(files.base, plan, size), validate(dest, plan, size)])
  guard(
    !source.colorSpace || !rendered.colorSpace || source.colorSpace === rendered.colorSpace,
    '底片与重绘色彩矩阵不一致',
  )
  const out = path.join(work, 'repaint.mp4')
  const blend =
    plan.mix < 1
      ? "[3:v][edit]blend=all_expr='A*" + (1 - plan.mix) + '+B*' + plan.mix + "'[e];"
      : '[edit]null[e];'
  await ff(work, ctx, [
    '-i',
    files.base,
    '-i',
    dest,
    ...raw(size, 'gray', 'mask.gray'),
    ...(plan.mix < 1 ? ['-i', 'canvas.mp4'] : []),
    '-filter_complex',
    '[2:v]split=3[y][u0][v0];[u0]scale=iw/2:ih/2[u];[v0]scale=iw/2:ih/2[v];[y][u][v]mergeplanes=0x001020:yuv420p[m];[0:v]setpts=PTS-STARTPTS[b];[1:v]setpts=PTS-STARTPTS[edit];' +
      blend +
      '[b][e][m]maskedmerge[out]',
    '-map',
    '[out]',
    '-map',
    '0:a:0?',
    '-c:v',
    'libx264',
    '-crf',
    '10',
    '-preset',
    'fast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'copy',
    '-movflags',
    '+faststart',
    out,
  ])
  const result = await validate(out, plan, size)
  guard(result.sound === source.sound, '原声合并失败')
  ctx.report(0.965, '对照修复前后同帧可见关节')
  try {
    await run(posePython(), ['-I', '-X', 'utf8', 'pose.py', 'verify'], ctx, undefined, process.env, work)
    ctx.video?.({ poseCheck: JSON.parse(fs.readFileSync(path.join(work, 'pose-check.json'), 'utf8')) })
  } catch (error) {
    ctx.signal.throwIfAborted()
    fs.writeFileSync(path.join(work, 'pose-check-error.txt'), String(error))
    ctx.video?.({ poseCheckFailed: true })
  }
  return out
}
