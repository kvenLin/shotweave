import fs from 'node:fs'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { guard, type Run } from './base'
import type { MusicRequest, MusicSource } from './music'
import { aceJson, aceRequest, inspectAce as probeAce, withFlash, type Update } from './ace-service'
export { aceBinary, inspectAce, gpuIdle, reserveGenerator, serviceState } from './ace-service'

async function download(id: string, dest: string, signal: AbortSignal) {
  const response = await aceRequest('sessions/' + id + '/wav', undefined, signal)
  guard(response.body, 'ACE 没有返回 WAV')
  let bytes = 0
  await pipeline(
    Readable.fromWeb(response.body as any),
    new Transform({
      transform(chunk, _, cb) {
        bytes += chunk.length
        cb(bytes > 256 * 1024 ** 2 ? Error('ACE 音频大小异常') : null, chunk)
      },
    }),
    fs.createWriteStream(dest, { flags: 'wx' }),
    { signal },
  )
  guard(bytes > 44, 'ACE 返回的音频为空')
}

// No automatic resubmissions, including on ambiguous transport failures.
export async function composeMusic(
  input: MusicRequest,
  work: string,
  ctx: Run,
  update: Update,
  authorize: () => void,
) {
  return withFlash(ctx, update, authorize, () => renderMusic(input, work, ctx, update, authorize))
}

// Must be called inside withFlash. Only an internally transcribed project
// source can supply the score. No provider, path or ABC is accepted over MCP.
export async function renderMusic(
  input: MusicRequest,
  work: string,
  ctx: Run,
  update: Update,
  authorize: () => void,
  score?: string,
) {
  const { signal, report } = ctx
  let session = '',
    done = false
  const file = path.join(work, 'original.wav')
  try {
    authorize()
    signal.throwIfAborted()
    report(0.14, score ? 'ACE Flash · 正在按原曲谱演唱' : 'ACE Flash · 准备原创音乐')
    if (score) {
      // A user-managed service may have changed during a long AI writing turn.
      const { service } = await probeAce()
      guard(
        service?.local && service.ready && !service.busy,
        'ACE 服务状态已变化，请检查本机 Flash 后从词稿重唱',
      )
      authorize()
      signal.throwIfAborted()
    }
    const { caption, lyrics, duration } = input
    const result = await aceJson('sessions', {
      caption,
      lyrics,
      duration,
      max_duration: duration,
      seed: input.seed,
      bpm: score ? undefined : input.bpm,
      score,
      concurrency: 1,
    })
    guard(typeof result.id === 'string' && /^[a-z0-9_-]{8,80}$/i.test(result.id), 'ACE 返回的歌曲编号异常')
    session = result.id
    update({ session })
    let cursor = 0,
      bpm = input.bpm,
      seed = input.seed
    for (;;) {
      signal.throwIfAborted()
      authorize()
      const batch = await aceJson('sessions/' + session + '/events?since=' + cursor + '&progress=1')
      guard(Array.isArray(batch.events), 'ACE 事件格式异常，请检查本地任务')
      cursor += batch.events.length
      for (const e of batch.events) {
        if (e.event === 'metadata') {
          const tempo = Number(e.metadata?.bpm)
          if (tempo >= 40 && tempo <= 240) bpm = tempo
        }
        if (e.event === 'status' && Number.isSafeInteger(e.seed)) seed = e.seed
        if (e.event === 'lm_progress' && e.stage === 'music' && Number.isFinite(e.tokens))
          report(0.28, 'ACE Flash · 已生成 ' + e.tokens + ' 个音乐标记')
        if (e.event === 'dit_progress') report(0.55, 'ACE Flash · 渲染音频')
      }
      if (batch.status === 'complete') break
      guard(
        ['created', 'queued', 'running'].includes(batch.status),
        'ACE 生成已停止、暂停或失败，请检查本机记录',
      )
      await wait(1000, undefined, { signal })
    }
    done = true
    authorize()
    update({ bpm })
    report(0.9, '接收 48 kHz 候选音频')
    await download(session, file, signal)
    const source: MusicSource = { ...input, seed, bpm, session, model: 'flash' }
    return { file, source }
  } finally {
    if (session && !done && signal.aborted) {
      // Target only this request, never a global stop/pause.
      await aceJson('sessions/' + session + '/stop', {}).catch(() => {})
    }
  }
}
