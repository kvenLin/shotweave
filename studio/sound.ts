import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { SoundError, type SoundClient, type SoundInput } from './codex-sound'
import type { SoundBrief } from './audio-route'

// Receipts and signed links never go into project metadata or queue responses.
export type SoundRecipe = { brief: SoundBrief; task?: string; submitted?: boolean; recovered?: boolean }
type Receipt = {
  task?: string
  status: 'complete' | 'pending' | 'unknown' | 'unconfirmed'
  wait: number
  links: Link[]
}
type Link = {
  type: string
  uri: string
  name: string
  mimeType: string
  size: number
  _meta?: Record<string, string>
}
const fail = (message: string): never => {
  throw new SoundError(message)
}
export function soundInput(brief: SoundBrief): SoundInput {
  const type = {
    instrumental: 'Original instrumental music, no vocals or speech.',
    effect: 'Isolated sound effect, no speech or music.',
    ambience: 'Ambient soundscape, no speech or music.',
  }[brief.kind]
  const tempo = brief.kind === 'instrumental' && brief.bpm ? ' Target tempo ' + brief.bpm + ' BPM.' : ''
  return {
    caption: { description: type + tempo + ' ' + brief.caption },
    seconds: brief.duration,
    ...(brief.seed === undefined ? {} : { seed: brief.seed }),
  }
}

export function parseSound(raw: unknown): Receipt {
  const result = raw as { content?: unknown[]; isError?: boolean; structuredContent?: unknown }
  if (!Array.isArray(result?.content)) return fail('未能确认 Sound 的响应，请在原账号核对记录。')
  const links: Link[] = []
  const fragments: string[] = []
  const fields: Record<string, unknown> = {}
  function collect(obj: unknown) {
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      const item = obj as Record<string, unknown>
      for (const key of [
        'task_id',
        'status',
        'code',
        'poll_after_seconds',
        'retry_after_seconds',
        'wait_seconds',
        'message',
      ])
        if (typeof item[key] === 'string' || typeof item[key] === 'number') fields[key] = item[key]
      if (item.error && typeof item.error === 'object') collect(item.error)
    }
  }
  collect(result.structuredContent)
  for (const block of result.content) {
    const item = block as Link & { text?: string }
    if (item?.type === 'resource_link') links.push(item)
    if (item?.type === 'text' && typeof item.text === 'string') {
      const text = item.text.slice(0, 6000)
      fragments.push(text)
      try {
        collect(JSON.parse(text))
      } catch {
        /* Sound can return a plain-text task receipt. */
      }
    }
  }
  const text = [fields.status, fields.code, fields.message, ...fragments].join('\n')
  const key = fields.task_id ?? text.match(/\btask[ _-]?id\s*[:=]\s*[`"']?([\w.-]+)/i)?.[1]
  const task = typeof key === 'string' && /^[\w-][\w.-]{3,255}$/.test(key) ? key : undefined
  const seconds = Number(
    fields.poll_after_seconds ??
      fields.retry_after_seconds ??
      fields.wait_seconds ??
      text.match(/(?:wait|in|after|every)\s+(\d+(?:\.\d+)?)\s*(?:s\b|seconds?)/i)?.[1] ??
      10,
  )
  const wait = Math.max(1, Number.isFinite(seconds) ? seconds : 10)
  if (/\b(moderation_blocked|content_policy_violation|blocked)\b/i.test(text))
    return fail('Sound 拦截了这段音频，已停止。')
  if (/\b(resource_exhausted|rate_limited|quota_exceeded)\b/i.test(text))
    return fail('Sound 当前繁忙或额度受限，已停止。')
  if (/\b(failed|cancelled|canceled|duration_exceeded|failure)\b/i.test(text))
    return fail('Sound 未能完成音频，已停止，不会切换工具。')
  const state = String(fields.status ?? fields.code ?? text)
  if (/\bunconfirmed\b/i.test(state) && task && !links.length)
    return { task, status: 'unconfirmed', wait, links }
  if (/\bunknown\b(?!\s+tool)/i.test(state) && task && !links.length)
    return { task, status: 'unknown', wait, links }
  if (result.isError) return fail('Sound 未能完成音频，已停止，不会切换工具。')
  if (links.length || /\b(complete|completed|succeeded|success)\b/i.test(text))
    return { task, status: 'complete', wait, links }
  if (task && /\bpending\b/i.test(text)) return { task, status: 'pending', wait, links }
  return fail('Sound 未返回可确认的状态，请在原账号核对记录。')
}

type Part = 'wav' | 'dat'
function checkLink(link: Link, part: Part, base?: string) {
  const name =
    typeof link.name === 'string'
      ? link.name.match(/^((?:sound|music)-\d{1,3}(?:\.\d{1,2})?s-[0-9a-f]{12})\.(wav|dat|latents)$/)
      : null
  if (
    !name ||
    (base && name[1] !== base) ||
    (part === 'wav') !== (name[2] === 'wav') ||
    link.mimeType !== (part === 'wav' ? 'audio/wav' : 'application/octet-stream') ||
    typeof link.uri !== 'string' ||
    !link.uri.startsWith('sediment://') ||
    !Number.isSafeInteger(link.size) ||
    link.size <= 0 ||
    link.size > (part === 'wav' ? 116000000 : 10 * 1024 ** 2)
  )
    return fail('Sound 文件信息不完整或不匹配。')
  const url = link._meta?.['openai/downloadUrl']
  if (typeof url !== 'string' || !/^https:\/\/sdmnt[a-z0-9]+\.oaiusercontent\.com\//.test(url))
    return fail('Sound 没有提供有效的下载地址。')
  return { base: name[1], url }
}

async function savePart(
  folder: string,
  part: Part,
  link: Link,
  base: string | undefined,
  signal: AbortSignal,
  download: typeof fetch,
) {
  const valid = checkLink(link, part, base)
  const dest = path.join(folder, 'original.' + part)
  const tmp = path.join(folder, randomUUID() + '.part')
  const timed = AbortSignal.any([signal, AbortSignal.timeout(90000)])
  const res = await download(valid.url, { redirect: 'error', credentials: 'omit', signal: timed })
  if (res.status !== 200 || !res.body) return fail('Sound 文件未能完整下载。')
  const stream = res.body.getReader()
  let bytes = 0
  const file = await fs.promises.open(tmp, 'wx', 0o600)
  try {
    try {
      for (;;) {
        const { done, value } = await stream.read()
        if (done) break
        bytes += value.length
        if (bytes > link.size) return fail('Sound 文件超过声明的大小。')
        await file.writeFile(value)
      }
      if (bytes !== link.size) return fail('Sound 文件大小与回执不符。')
    } finally {
      await stream.cancel().catch(() => {})
      await file.close()
    }
    signal.throwIfAborted()
    if (fs.existsSync(dest)) return fail('检测到同名 Sound 文件，已保留原件。')
    fs.renameSync(tmp, dest)
    return valid.base
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

type Context = {
  signal: AbortSignal
  folder: string
  check: () => void
  update: (message: string, progress: number) => void
  download?: typeof fetch
  wait?: (ms: number) => Promise<void>
}

// The only possible second submission reuses an explicitly unconfirmed task ID.
// Failed, blocked, cancelled or ambiguous calls never fall through to another model.
export async function receiveSound(client: SoundClient, recipe: SoundRecipe, ctx: Context) {
  const { signal, folder, check, update } = ctx
  const started = Date.now(),
    args = soundInput(recipe.brief)
  const wait = ctx.wait ?? ((ms: number) => delay(ms, undefined, { signal }))
  const lookup = async () => {
    check()
    if (!recipe.task) return fail('无法定位 Sound 原任务。')
    return client.result(recipe.task)
  }
  const accept = (raw: unknown) => {
    const r = parseSound(raw)
    if (recipe.task && r.task && recipe.task !== r.task) return fail('Sound 返回了不同的任务，已停止。')
    if (r.task) recipe.task = r.task
    return r
  }
  let receipt: Receipt
  if (recipe.submitted) {
    update('查询原 Sound 任务', 0.24)
    receipt = accept(await lookup())
  } else {
    check()
    recipe.submitted = true
    update('已请求 ChatGPT Sound', 0.12)
    receipt = accept(await client.generate(args))
    if (receipt.status === 'unconfirmed' && receipt.task && Date.now() - started < 600000) {
      check()
      update('确认原 Sound 请求', 0.16)
      receipt = accept(await client.generate({ ...args, retry_task_id: receipt.task }))
    }
  }
  let checkedUnknown = false
  for (;;) {
    check()
    if (receipt.status === 'complete') break
    if (receipt.status === 'unconfirmed') return fail('Sound 请求未确认，已停止。')
    if (receipt.status === 'unknown') {
      if (checkedUnknown) return fail('未能确认 Sound 任务状态，已停止。')
      checkedUnknown = true
    } else {
      if (Date.now() + receipt.wait * 1000 - started > 960000) {
        update('Sound 仍在处理，保留原任务', 0.48)
        return { pending: true as const }
      }
      update('等待 Sound 返回音频', 0.36)
      await wait(receipt.wait * 1000)
      if (Date.now() - started >= 960000) {
        update('Sound 仍在处理，保留原任务', 0.48)
        return { pending: true as const }
      }
    }
    receipt = accept(await lookup())
  }
  update('正在核对 Sound 原件', 0.72)
  let base: string | undefined,
    wav = false,
    dat = false
  for (let pass = 0; pass < 2; pass++) {
    const links = receipt.links
    for (const part of ['wav', 'dat'] as const) {
      if (part === 'wav' ? wav : dat) continue
      const available = links.filter(
        (l) => l.mimeType === (part === 'wav' ? 'audio/wav' : 'application/octet-stream'),
      )
      if (available.length !== 1) continue
      try {
        check()
        base = await savePart(folder, part, available[0], base, signal, ctx.download ?? fetch)
        if (part === 'wav') wav = true
        else dat = true
      } catch {
        check() /* No signed URLs or transport errors in logs. */
      }
    }
    if ((wav && dat) || pass === 1 || !recipe.task || recipe.recovered) break
    recipe.recovered = true
    update('核对原任务的缺失文件', 0.8)
    let recovered: Receipt
    try {
      recovered = accept(await lookup())
    } catch {
      check()
      break
    }
    if (recovered.status !== 'complete') break
    receipt = recovered
  }
  check()
  if (!wav) return fail('未能保存 Sound 的完整 WAV，已停止。')
  return {
    pending: false as const,
    wav: path.join(folder, 'original.wav'),
    dat: dat ? path.join(folder, 'original.dat') : undefined,
  }
}
