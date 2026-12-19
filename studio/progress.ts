import type { Run } from './base'
import type { VideoInfo } from './video'

// Tela draws the HUD in-place. A pipe can split a UTF-8 glyph or a CSI sequence anywhere.
export function telaProgress(
  ctx: Run,
  steps: number,
  log: (line: string) => void,
  masked = false,
  split?: VideoInfo['split'],
) {
  let tail = '',
    last = '',
    highest = 0,
    reported = 0,
    stageName = ''
  function stage(value: number, message: string) {
    if (value < highest || (value === highest && stageName === message)) return
    stageName = message
    highest = value
    ctx.report(value, message)
  }
  function parse(raw: string) {
    const line = raw
      .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, ' ')
      .replace(/[▀▄]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!line || !/[a-zA-Z0-9]/.test(line) || line === last) return
    last = line
    const peak = /\bpeak_vram=([\d.]+)GiB\b/i.exec(line)
    if (peak && Number.isFinite(+peak[1])) ctx.video?.({ peakGiB: +peak[1] })
    const hud = /^(?:vram |compute |→ |░|encode |decode |step |loading )/i.test(line)
    if (!hud || /error|fail|oom/i.test(line)) log(line.slice(0, 2000) + '\n')
    const loading = line.match(/(\d+)\s*\/\s*(\d+)\s*blocks/i)
    if (loading && +loading[2] > 0 && highest < 0.1)
      return stage(0.06 + 0.04 * (+loading[1] / +loading[2]), '加载权重 · ' + loading[1] + ' / ' + loading[2])
    const match =
      line.match(/\b(?:done|steps?|iter(?:ation)?|denoise|sampl(?:e|ing))\s*[:=]?\s*(\d+)\s*\/\s*(\d+)\b/i) ??
      line.match(/(\d+)\s*\/\s*(\d+)\s*(?:steps?|it\b|[█▓▒░])/i)
    // A windowed HUD counts all DiT evaluations, including the joint blending phase.
    const rawTotal = Number(match?.[2])
    // Tela 0.5.25 starts at 1/8, then restarts at 1/1 or 1/2 after the lift.
    const restarted = split && rawTotal === split.secondSteps && /^(?:done|step|denoise|sampl)/i.test(line)
    const total = restarted ? steps : rawTotal
    const step = Number(match?.[1]) + (restarted ? split.firstSteps : 0)
    const sampling = masked
      ? total > 0 && total <= steps && /^(?:done|step|denoise|sampl)/i.test(line)
      : total >= steps && total % steps === 0
    if (match && sampling && step <= total && step > reported) {
      if (hud) log(line.slice(0, 2000) + '\n')
      reported = step
      const count = masked ? 1 : total / steps
      ctx.video?.({ step: reported, totalSteps: total, ...(count > 1 ? { windowCount: count } : {}) })
      if (split && total === steps) {
        const lifted = reported > split.firstSteps
        const current = lifted ? reported - split.firstSteps : reported
        const size = lifted ? split.finalSize : split.firstSize
        // The second stage processes more pixels at each step.
        const pixels = (dims: string) =>
          dims
            .split('x')
            .map(Number)
            .reduce((w, h) => w * h)
        const first = pixels(split.firstSize)
        const final = pixels(split.finalSize)
        const done =
          Math.min(reported - 1, split.firstSteps) * first +
          Math.max(0, reported - 1 - split.firstSteps) * final
        const work = split.firstSteps * first + split.secondSteps * final
        return stage(
          0.16 + (0.73 * done) / work,
          (lifted ? '双采第二段' : '双采第一段') +
            ' · ' +
            size +
            ' · ' +
            current +
            ' / ' +
            (lifted ? split.secondSteps : split.firstSteps),
        )
      }
      stage(
        0.16 + (0.73 * (reported - 1)) / total,
        (count > 1 ? count + ' 窗联合采样' : 'H3 采样') + ' · ' + reported + ' / ' + total,
      )
    } else if (/\bdecode\b|ViT3DDecoder/i.test(line)) stage(0.91, '解码视频与声音')
    else if (/^stages prompt_ms=|^clip i=|^saved /i.test(line)) stage(0.95, '写入视频')
    else if (/^dit_stream resident=|^sampling\b/i.test(line)) stage(0.16, 'H3 采样')
    else if (/^text_encoder|^text_weights|^cache prompt=|\bencode\b/i.test(line))
      stage(0.1, '编码提示词与参考素材')
  }
  return (chunk: string) => {
    const parts = (tail + chunk).split(/\r|\n|\x1b\[(?:0|2)?K/g)
    tail = parts.pop()!.slice(-8192)
    parts.forEach(parse)
  }
}
