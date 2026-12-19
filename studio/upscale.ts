import path from 'node:path'
import fs from 'node:fs'
import { cfg, guard, mediaPath, run, type Run } from './base'
import { asset, type Project, type Shot } from './types'
import { enhance, inspect } from './media'
import { binary, model, telaEnv, profiles, valid } from './environment'
import { upscalers } from './quality'
import type { EnhancementInfo } from './video'

export function enhancementPlan(p: Project, s: Shot, opts: Partial<EnhancementInfo>): EnhancementInfo {
  const a = asset(p, s.take)
  guard(s.take && a && a.kind === 'video' && !a.archived && s.takes.includes(a.id), '先选定一个有效视频')
  const { upscaler = 'sr', strength = 0.45, referenceImages = [], detailPrompt } = opts
  guard(!a.enhancement, '请从原始版本超分，避免重复放大')
  if (upscaler === 'refvsr') {
    guard(detailPrompt?.trim() && referenceImages.length, '参考超分需要定妆或场景图及细节提示')
    guard(
      new Set(referenceImages).size === referenceImages.length &&
        referenceImages.every((id) => {
          const ref = asset(p, id)
          return ref && ref.kind === 'image' && !ref.archived && ref.review !== 'changes'
        }),
      '参考图须是不同的项目内可用图片',
    )
  } else guard(!referenceImages.length && !detailPrompt, '只有参考超分接受图像和细节描述')
  return { take: s.take, upscaler, strength, referenceImages, detailPrompt, budget: cfg.budget }
}

export async function upscale(p: Project, r: EnhancementInfo, work: string, ctx: Run) {
  const file = mediaPath(p, r.take)
  const src = await inspect(file)
  if (!r.upscaler || r.upscaler === 'sr') return verify(src, await enhance(p, r.take, work, r.strength, ctx))
  const exe = binary()
  guard(exe, '请先配置独立引擎')
  const missing = profiles[r.upscaler].filter((k) => !valid(k))
  guard(!missing.length, '请在环境中心安装 ' + upscalers[r.upscaler] + '，缺少 ' + missing.join('、'))
  const out = path.join(work, 'upscaled.mp4')
  const args = ['render', '--models', cfg.models, '--vram-budget', r.budget]
  if (r.upscaler === 'refvsr') {
    const prompt = path.join(work, 'detail.txt')
    fs.writeFileSync(prompt, r.detailPrompt!)
    args.push(
      '--checkpoint',
      model('ref_int8'),
      '--quant',
      'dit=int8',
      '--quant',
      'text=int8',
      '--lora',
      'none',
      '--lora',
      model('ref_adapter') + ':1.0',
      '--latent-upscaler',
      model('ref_up') + ':x2',
      '--spark',
      'on',
      '--canvas',
      file,
    )
    for (const id of r.referenceImages) args.push('--ref', mediaPath(p, id))
    args.push('--prompt', '@' + prompt)
  } else
    args.push(
      '-i',
      file,
      '--upscaler',
      r.upscaler === 'relay' ? 'relayvsr:detail=' + r.strength : 'seedvr2:color-fix=lab',
    )
  args.push('-o', out)
  fs.writeFileSync(path.join(work, 'command.json'), JSON.stringify(args, null, 2))
  ctx.report(0.06, '加载 ' + upscalers[r.upscaler])
  await run(
    exe,
    args,
    ctx,
    (chunk) => {
      fs.appendFileSync(path.join(work, 'tela.log'), chunk)
      const match = /\b(?:frame|chunk|step)\s*[:=]?\s*(\d+)\s*\/\s*(\d+)/i.exec(chunk)
      if (match && +match[2])
        ctx.report(
          0.1 + (0.77 * Number(match[1])) / Number(match[2]),
          '视频超分 · ' + match[1] + '/' + match[2],
        )
      else if (chunk.includes('decode video_vae')) ctx.report(0.83, '解码超分视频')
      else if (chunk.includes('latent_upscaler src=')) ctx.report(0.52, '按参考图恢复细节')
      else if (chunk.includes('refvsr mode=')) ctx.report(0.14, '编码超分底片')
    },
    telaEnv(exe),
    work,
  )
  ctx.report(0.91, '核对帧数并保留原声音轨')
  const dst = path.join(work, 'enhanced.mp4')
  await run(
    cfg.ffmpeg,
    [
      '-v',
      'error',
      '-nostdin',
      '-y',
      '-i',
      out,
      '-i',
      file,
      '-map',
      '0:v:0',
      '-map',
      '1:a:0?',
      '-map_metadata',
      '-1',
      '-c:v',
      'copy',
      '-c:a',
      src.audioCodec === 'aac' ? 'copy' : 'aac',
      '-movflags',
      '+faststart',
      dst,
    ],
    ctx,
  )
  return verify(src, dst)
}

async function verify(src: Awaited<ReturnType<typeof inspect>>, dst: string) {
  const result = await inspect(dst)
  guard(result.width === 2 * src.width && result.height === 2 * src.height, '超分结果尺寸异常，原片已保留')
  guard(
    Math.abs(result.duration - src.duration) < 0.042 &&
      (!src.frames || result.frames === src.frames) &&
      src.sound === result.sound,
    '超分后时长、帧数或音轨异常，原片已保留',
  )
  return dst
}
