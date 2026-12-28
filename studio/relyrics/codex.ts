import { z } from 'zod'
import instructions from '../../skills/shotweave-relyric/references/writing.md'
import { codexSession, type Rpc, type Listen } from '../codex-session'
import { runTurn, startThread } from '../codex-turn'
import { formatDraft, units } from './words'
import type { Guide } from './score'

function problem(reason: unknown) {
  if (/auth|login|401/i.test(String(reason))) return '请在本机 Codex 登录 ChatGPT，或直接粘贴新词。'
  if (/limit|quota|capacity|429/i.test(String(reason)))
    return 'Codex 额度或速率受限。可保留曲谱并自行填写新词。'
  return 'Codex 作词未完成，请检查登录和连接。已保留本地曲谱，未切换服务。'
}
const direction = z.strictObject({
  intent: z.string().trim().min(1).max(180),
  persona: z.string().trim().min(1).max(120),
  caption: z.string().trim().min(1).max(850),
})
const reply = z.strictObject({
  direction,
  title: z.string().trim().min(1).max(80),
  lines: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(160)
        .regex(/^[^\[\]\r\n]+$/),
    )
    .min(1)
    .max(200),
})
const schema = {
  type: 'object',
  properties: {
    direction: {
      type: 'object',
      properties: { intent: { type: 'string' }, persona: { type: 'string' }, caption: { type: 'string' } },
      required: ['intent', 'persona', 'caption'],
      additionalProperties: false,
    },
    title: { type: 'string' },
    lines: { type: 'array', items: { type: 'string' } },
  },
  required: ['direction', 'title', 'lines'],
  additionalProperties: false,
}

export async function writeTurn(
  cwd: string,
  rpc: Rpc,
  listen: Listen,
  signal: AbortSignal,
  brief: string,
  guide: Guide,
) {
  if (!guide.slots.length) throw Error('未识别到人声唱句，请提供 LRC 作节奏参考，或改用自备新词')
  const thread = await startThread(
    cwd,
    rpc,
    instructions +
      '\n只返回含 direction、title 和 lines 的 JSON，每个唱句对应一个字符串。不得使用工具、网络、命令、文件或委托。',
  )
  const payload = {
    brief,
    bpm: guide.bpm,
    key: guide.key,
    meter: guide.meter,
    basis: guide.basis,
    lineCount: guide.slots.length,
    slots: guide.slots,
  }
  // Only structural constraints and the typed brief, never original audio,
  // note sequences, filenames, prior lyrics, scripts or other project data.
  let prompt = JSON.stringify(payload)
  for (let attempt = 0; attempt < 2; attempt++) {
    const { item } = await runTurn(
      thread,
      [{ type: 'text', text: prompt }],
      rpc,
      listen,
      signal,
      () => {},
      problem,
      schema,
    )
    let parsed
    try {
      parsed = reply.parse(JSON.parse(item?.text))
    } catch {
      throw Error('Codex 未返回可用的逐句词稿，未提交演唱')
    }
    const { title, lines } = parsed
    const mismatch = guide.slots.flatMap((s, i) =>
      units(lines[i] ?? '') === s.count ? [] : [{ line: i + 1, want: s.count, got: units(lines[i] ?? '') }],
    )
    const chinese = lines.join('').match(/\p{Script=Han}/gu)?.length ?? 0
    if (
      !attempt &&
      (lines.length !== guide.slots.length || (chinese > lines.join('').length * 0.5 && mismatch.length))
    ) {
      prompt =
        '在上一版基础上只校正句数和字数，保持原意和顺序。返回完整 direction、title 与 lines。' +
        JSON.stringify({ requiredLines: guide.slots.length, received: lines.length, mismatch })
      continue
    }
    return { ...formatDraft(guide, title, lines), direction: parsed.direction }
  }
  throw Error('未收到完整词稿')
}

export function writeLyrics(signal: AbortSignal, brief: string, guide: Guide) {
  return codexSession(
    'lyrics',
    problem,
    AbortSignal.any([signal, AbortSignal.timeout(360000)]),
    (cwd, rpc, listen) => writeTurn(cwd, rpc, listen, signal, brief, guide),
  )
}
