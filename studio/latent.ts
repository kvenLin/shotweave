import fs from 'node:fs'
import path from 'node:path'
import { cfg, dirOf, ensure, guard, run, under, type Run } from './base'
import { hash, telaEnv } from './environment'
import { inspect } from './media'
import { checkSeams } from './continuation'
import type { VideoInfo } from './video'

// The caller supplies only project and take IDs. Keep raw tensors outside public media.
export function latentPath(project: string, take: string, write = false) {
  guard(/^[0-9a-f-]{36}$/i.test(take), '潜变量版本 ID 无效')
  const root = dirOf(project),
    dir = path.join(root, 'latent')
  if (write) ensure(dir)
  guard(
    fs.existsSync(dir) && fs.lstatSync(dir).isDirectory() && under(dir, root),
    '潜变量目录缺失或已重定向，请改用视频续拍',
  )
  const file = path.join(dir, take + '.safetensors')
  if (!write)
    guard(
      fs.existsSync(file) && fs.lstatSync(file).isFile() && under(file, dir),
      '缺少原始潜变量，请改用视频续拍',
    )
  return file
}

export async function readHistory(
  project: string,
  take: string,
  metadata: VideoInfo['latent'],
  mediaHash: string,
  work: string,
  ctx: Run,
) {
  guard(metadata && mediaHash === metadata.mediaSha256, '原视频已变化，不能复用潜变量')
  const src = latentPath(project, take)
  const dest = path.join(work, 'history.safetensors')
  guard(fs.statSync(src).size === metadata.bytes, '原始潜变量大小异常，请改用视频续拍')
  await fs.promises.copyFile(src, dest, fs.constants.COPYFILE_EXCL)
  guard((await hash(dest, ctx.signal)) === metadata.sha256, '原始潜变量校验不符，请改用视频续拍')
}

export function cleanLatents(work: string) {
  for (const name of ['history', 'segment', 'joined'])
    fs.rmSync(path.join(work, name + '.safetensors'), { force: true })
}
export const tensorFile = (work: string, joined: boolean) =>
  path.join(work, joined ? 'joined.safetensors' : 'segment.safetensors')

// Fuse on CPU before the single VAE pass. The joined tensor is the next immutable parent.
export async function decodeLatents(
  exe: string,
  work: string,
  dest: string,
  r: VideoInfo,
  ctx: Run,
  progress: (s: string) => void,
) {
  const plan = r.continuity
  const joined = plan?.mode === 'extend'
  const file = tensorFile(work, joined)
  const execute = async (args: string[]) => {
    fs.appendFileSync(path.join(work, 'decode.jsonl'), JSON.stringify(args) + '\n')
    const start = Date.now()
    await run(exe, args, ctx, progress, telaEnv(exe), work)
    progress('\n')
    return Date.now() - start
  }
  let stitchMs = 0
  if (joined) {
    ctx.report(0.91, '按 ' + plan.history + ' 帧重叠合并音画潜变量')
    stitchMs = await execute([
      'decode',
      'history.safetensors',
      'segment.safetensors:overlap=' + plan.history,
      '-o',
      file,
    ])
  }
  ctx.report(0.93, joined ? '整段统一解码画面和声音' : '解码画面和声音并保留潜变量')
  const decodeMs = await execute([
    'decode',
    file,
    '-o',
    dest,
    '--models',
    cfg.models,
    '--vram-budget',
    r.budget,
    '--quant',
    'vae-video-dec=' + (r.sampling?.decoder ?? 'int8'),
  ])
  const out = await inspect(dest)
  const frames = plan?.outputFrames ?? r.frames
  guard(
    frames &&
      out.frames === frames &&
      out.width + 'x' + out.height === r.size &&
      out.sound &&
      Math.abs(out.audioDuration * 24 - frames) <= 1 &&
      Math.abs(out.duration * 24 - frames) < 0.1,
    '统一解码结果的帧数、时长、尺寸或音轨异常，保留原选片',
  )
  if (plan) await checkSeams(dest, plan, ctx)
  return { decodeMs, stitchMs }
}

export async function storeLatent(
  project: string,
  take: string,
  work: string,
  video: VideoInfo,
  media: string,
  segments: number,
  ctx: Run,
) {
  const frames = video.continuity?.outputFrames ?? video.frames
  guard(frames, '缺少潜变量帧数')
  const source = tensorFile(work, video.continuity?.mode === 'extend')
  const dest = latentPath(project, take, true)
  const mediaSha256 = await hash(media, ctx.signal)
  const sha256 = await hash(source, ctx.signal)
  const bytes = fs.statSync(source).size
  await fs.promises.copyFile(source, dest, fs.constants.COPYFILE_EXCL)
  return { frames, segments, bytes, sha256, mediaSha256 }
}
