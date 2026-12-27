import fs from 'node:fs'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { cfg, exec, first, guard, home, root, type Run } from './base'
import { probe } from './artifacts'
import { gpuLease } from './lease'
import type { MusicRequest, MusicSource } from './music'
import type { Job } from './types'

// Only the installed native Flash service. Never follow redirects, auto-start via "run",
// forward credentials, submit a cover, or allow the caller to supply CLI arguments/hosts.
const host = 'http://127.0.0.1:23765'
const library = path.join(home, 'ace-library')
// Matching a folder alone does not prove we own a process started by a user.
// A server inherited after a crash/restart is treated as external.
let launchedHere = false
export function aceBinary() {
  const chosen = cfg.ace || process.env.SHOTWEAVE_ACEMUSIC
  const file =
    chosen ||
    first(
      ...[
        process.env.ProgramFiles,
        process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs'),
        ...[root, cfg.data, cfg.models]
          .filter((dir) => /^[a-z]:[\\/]/i.test(dir))
          .map((dir) => path.join(path.parse(dir).root, 'software')),
      ]
        .filter((v): v is string => !!v)
        .map((v) => path.join(v, 'ACE Music', 'acemusic.exe')),
    )
  return file &&
    path.isAbsolute(file) &&
    !/^[\\/]{2}/.test(file) &&
    path.basename(file).toLowerCase() === 'acemusic.exe' &&
    fs.statSync(file, { throwIfNoEntry: false })?.isFile()
    ? file
    : ''
}

async function cli(action: 'start' | 'stop') {
  const exe = aceBinary()
  guard(exe, '未找到 acemusic.exe，请在工作目录设置中指定已安装的 CLI')
  const env = {
    ...process.env,
    ACEMUSIC_HOST: host,
    HF_HUB_OFFLINE: '1',
    UV_OFFLINE: '1',
    TRANSFORMERS_OFFLINE: '1',
    NO_PROXY: '127.0.0.1,localhost',
  }
  for (const key of Object.keys(env)) if (/^ACE_API_KEY$/i.test(key)) delete (env as NodeJS.ProcessEnv)[key]
  const args = action === 'start' ? ['--model', 'flash', '--out', library, '--port', '23765'] : []
  // Cancellation during warm-up waits for the native launcher and runs normal shutdown.
  // Terminating its client would leave a detached service running.
  try {
    const { stdout } = await exec(exe, ['service', action, ...args, '--json'], { windowsHide: true, env })
    const result = JSON.parse(stdout)
    guard(result.running === (action === 'start'), '服务状态不符')
  } catch {
    throw Error('ACE Music ' + (action === 'start' ? '启动' : '释放') + '失败，请检查本机服务日志与模型安装')
  }
}

async function request(route: string, body?: object, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(route.endsWith('/wav') ? 120000 : 15000)
  const result = await fetch(host + '/api/' + route, {
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    ...(body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  })
  if (!result.ok) {
    await result.body?.cancel()
    throw Error('ACE Music 本机接口异常 · HTTP ' + result.status)
  }
  return result
}
async function json(route: string, body?: object) {
  return (await request(route, body)).json() as Promise<any>
}
export function serviceState(config: any, info: any) {
  guard(
    typeof info?.busy === 'boolean' &&
      Array.isArray(info.running) &&
      Array.isArray(info.queued) &&
      ['cold', 'warming', 'ready', 'failed'].includes(info.readiness),
    'ACE Music 状态格式未知，已阻止并行加载',
  )
  const local =
    config?.model === 'flash' &&
    ['pytorch', 'cpp', 'mlx'].includes(info.audio_backend) &&
    ['vllm', 'nanovllm', 'mlx', 'cpp', 'transformers'].includes(info.lm_backend)
  const managed =
    launchedHere &&
    local &&
    typeof config?.out === 'string' &&
    path.isAbsolute(config.out) &&
    path.resolve(config.out) === path.resolve(library)
  return {
    managed,
    local,
    ready: info.readiness === 'ready',
    warming: info.readiness === 'warming',
    busy: !!(info.busy || info.current || info.running.length || info.queued.length),
    waiting: info.queued.length,
  }
}
async function status() {
  let identity
  try {
    identity = await json('identity')
  } catch (error: any) {
    if (error.cause?.code === 'ECONNREFUSED') {
      launchedHere = false
      return null
    }
    throw Error('无法确认本机 ACE 服务状态，请检查 23765 端口。未启动第二个模型')
  }
  guard(identity?.service === 'acemusic', '23765 端口并非 ACE Music，未发送任何任务')
  const config = await json('service/config')
  return serviceState(config, await json('info'))
}
export async function inspectAce() {
  const installed = !!aceBinary()
  try {
    return { installed, service: await status() }
  } catch (e) {
    return { installed, error: (e as Error).message }
  }
}
type Service = Awaited<ReturnType<typeof status>>
type Update = (fields: NonNullable<Job['music']>) => void
async function waitIdle(ctx: Run, authorize: () => void) {
  for (;;) {
    ctx.signal.throwIfAborted()
    authorize()
    const state = await status()
    if (!state || (!state.busy && !state.warming)) return state
    ctx.report(0.02, state.warming ? '等待 ACE 完成预热' : '等待已有 ACE 任务完成，不打断其他歌曲')
    await wait(2000, undefined, { signal: ctx.signal })
  }
}

export async function gpuFree() {
  const raw = await probe(
    'nvidia-smi',
    ['--query-gpu=memory.used,memory.total,utilization.gpu', '--format=csv,noheader,nounits'],
    5000,
  )
  const [used, total, load] = raw.split('\n')[0].split(',').map(Number)
  guard(
    total && [used, total, load].every(Number.isFinite),
    '未能核实 NVIDIA 显存，已暂停模型加载，请检查 nvidia-smi',
  )
  return { used, total, load }
}

// The 16 GB test device reached 13,588 MiB even for short H3 drafts.
// Hold at least 14 GiB free in that class without changing the user's Tela budget.
export function gpuIdle({ used, total, load }: { used: number; total: number; load: number }) {
  const available = total - used
  return (
    total > 0 &&
    used >= 0 &&
    load >= 0 &&
    load < 35 &&
    used < Math.min(3072, total * 0.2) &&
    (total < 15 * 1024 || available >= 14 * 1024)
  )
}

// The native stop command waits for the listener. Verify the driver independently,
// as a closed socket can precede the last model worker's exit on Windows.
async function release(state: Service) {
  if (state) {
    guard(state.managed && !state.busy && !state.warming, 'ACE 有其他任务或由外部启动，保留服务')
    await cli('stop')
    launchedHere = false
  }
  for (let n = 0; n < 30; n++) {
    if (!(await status()) && gpuIdle(await gpuFree())) return
    await wait(1000)
  }
  throw Error('ACE 服务或显存尚未释放，请检查服务与显卡后重试')
}

export async function reserveGenerator(ctx: Run, music: boolean, authorize: () => void = () => {}) {
  let unlock
  while (!(unlock = await gpuLease())) {
    authorize()
    ctx.report(0.01, '等待其他镜织工作区释放 GPU')
    await wait(600, undefined, { signal: ctx.signal })
  }
  try {
    for (;;) {
      const state = await waitIdle(ctx, authorize)
      if (music) break
      if (state) {
        guard(state.managed, '外部 ACE 服务仍在运行，请在 ACE 停止推理服务后重试。已保留外部程序')
        ctx.report(0.02, '释放空闲的镜织 ACE 服务')
        await release(await status())
        continue
      }
      // A closed listener can precede CUDA shutdown. Leave legacy bridge-only
      // installations alone: their resident H3 process is the intended target.
      if (cfg.engine === 'mcp' || cfg.engine === 'auto' || (!aceBinary() && !fs.existsSync(library))) break
      const gpu = await gpuFree()
      if (gpuIdle(gpu)) break
      ctx.report(0.02, '等待显卡空闲再加载 H3 · 已用 ' + gpu.used + ' MiB')
      await wait(2000, undefined, { signal: ctx.signal })
    }
    ctx.signal.throwIfAborted()
    return unlock
  } catch (e) {
    unlock()
    throw e
  }
}

async function download(id: string, dest: string, signal: AbortSignal) {
  const response = await request('sessions/' + id + '/wav', undefined, signal)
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
  const { signal, report } = ctx
  let session = '',
    done = false,
    managed = false
  const file = path.join(work, 'original.wav')
  try {
    let state = await waitIdle(ctx, authorize)
    if (!state) {
      for (;;) {
        signal.throwIfAborted()
        authorize()
        const gpu = await gpuFree()
        if (gpuIdle(gpu)) break
        report(0.02, '等待空闲显卡 · 已用 ' + gpu.used + ' MiB')
        await wait(2000, undefined, { signal })
      }
      authorize()
      guard(!(await status()), 'ACE 服务刚刚启动，请重新确认')
      authorize()
      signal.throwIfAborted()
      report(0.04, 'ACE Flash · 加载与预热，取消将等待安全释放')
      await cli('start')
      launchedHere = managed = true
      state = await waitIdle(ctx, authorize)
    }
    guard(state?.ready && state.local, '仅支持已就绪的本机 ACE Music Flash，未调用在线服务')
    managed = state.managed
    signal.throwIfAborted()
    authorize()
    report(0.14, 'ACE Flash · 准备原创音乐')
    const { caption, lyrics, duration } = input
    const result = await json('sessions', {
      caption,
      lyrics,
      duration,
      max_duration: duration,
      seed: input.seed,
      bpm: input.bpm,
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
      const batch = await json('sessions/' + session + '/events?since=' + cursor + '&progress=1')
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
    report(0.9, '接收 48 kHz 原创音频')
    await download(session, file, signal)
    const source: MusicSource = { ...input, seed, bpm, session, model: 'flash' }
    return { file, source }
  } finally {
    if (session && !done && signal.aborted) {
      // Target only this request, never a global stop/pause.
      await json('sessions/' + session + '/stop', {}).catch(() => {})
    }
    if (managed) {
      report(0.94, '等待 ACE 安全释放显存')
      try {
        let state = await status()
        for (let i = 0; state?.busy && i < 10 && signal.aborted; i++) {
          await wait(500)
          state = await status()
        }
        await release(state)
        update({ released: true })
      } catch {
        // Keep a completed WAV. Subsequent GPU jobs independently verify the service again.
        update({ released: false })
      }
    }
  }
}
