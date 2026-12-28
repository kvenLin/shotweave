import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { cfg, exec, first, guard, home, root, type Run } from './base'
import { probe } from './artifacts'
import { gpuLease } from './lease'
import type { Job } from './types'

// Only the installed native Flash service. Never follow redirects, auto-start via "run",
// forward credentials, or allow the caller to supply CLI arguments/hosts.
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

export async function aceRequest(route: string, body?: object, signal?: AbortSignal) {
  const upload = route === 'library/upload'
  const scoring = route.endsWith('/score')
  const timeout = AbortSignal.timeout(
    scoring || route === 'cover/setup' ? 900000 : upload || route.endsWith('/wav') ? 120000 : 15000,
  )
  const result = await fetch(host + '/api/' + route, {
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    ...(body && {
      method: 'POST',
      headers: upload
        ? { 'Content-Type': 'audio/wav', 'X-Filename': 'shotweave.wav' }
        : { 'Content-Type': 'application/json' },
      body: upload ? (body as BodyInit) : JSON.stringify(body),
    }),
  })
  if (!result.ok) {
    await result.body?.cancel()
    if (scoring)
      throw Error(
        result.status === 409
          ? '转谱环境未就绪，请安装 MERT 和 SheetSage2'
          : 'SheetSage2 转谱失败，请检查音轨与显存 · HTTP ' + result.status,
      )
    throw Error('ACE Music 本机接口异常 · HTTP ' + result.status)
  }
  return result
}
export async function aceJson(route: string, body?: object, signal?: AbortSignal) {
  return (await aceRequest(route, body, signal)).json() as Promise<any>
}
export function serviceState(config: any, info: any, version?: string) {
  guard(
    typeof info?.busy === 'boolean' &&
      Array.isArray(info.running) &&
      Array.isArray(info.queued) &&
      ['cold', 'warming', 'ready', 'failed'].includes(info.readiness),
    'ACE Music 状态格式未知，已阻止并行加载',
  )
  // The 0.4.1 desktop default omits "model" when it is Flash. Require its
  // positive local signature as well; unknown providers remain ineligible.
  const implicitFlash =
    version === '0.4.1' &&
    config &&
    !Object.hasOwn(config, 'model') &&
    config.backend === info.audio_backend &&
    config['lm-backend'] === info.lm_backend &&
    info.mode === 'live' &&
    !!info.flash_precision &&
    Number(config['loop-depth']) === info.loop_depth &&
    Number.isInteger(info.loop_depth) &&
    info.loop_depth > 0
  const local =
    (config?.model === 'flash' || !!implicitFlash) &&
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
    identity = await aceJson('identity')
  } catch (error: any) {
    if (error.cause?.code === 'ECONNREFUSED') {
      launchedHere = false
      return null
    }
    throw Error('无法确认本机 ACE 服务状态，请检查 23765 端口。未启动第二个模型')
  }
  guard(identity?.service === 'acemusic', '23765 端口并非 ACE Music，未发送任何任务')
  const config = await aceJson('service/config')
  return serviceState(config, await aceJson('info'), identity.version)
}
export async function inspectTranscriber(signal?: AbortSignal) {
  const info = await aceJson('cover', undefined, signal)
  guard(typeof info.ready === 'boolean', 'ACE 未提供可识别的转谱状态')
  return {
    ready: info.ready,
    device: info.device === 'cuda' ? 'CUDA' : info.device === 'cpu' ? 'CPU' : undefined,
  }
}
// This endpoint may probe the Python environment. Share only overlapping
// UI checks, never reuse a decision in the worker before sending audio.
let checkingScore: ReturnType<typeof inspectTranscriber> | undefined
function previewTranscriber() {
  return (checkingScore ??= inspectTranscriber().finally(() => {
    checkingScore = undefined
  }))
}
export async function inspectAce(checkScore = false) {
  const installed = !!aceBinary()
  try {
    const service = await status()
    const transcription =
      checkScore && service?.local && service.ready
        ? await previewTranscriber().catch(() => ({ ready: false, device: undefined, unavailable: true }))
        : undefined
    return { installed, service, transcription }
  } catch (e) {
    return { installed, error: (e as Error).message }
  }
}
type Service = Awaited<ReturnType<typeof status>>
export type Update = (fields: NonNullable<Job['music']>) => void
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

export async function withFlash<T>(ctx: Run, update: Update, authorize: () => void, task: () => Promise<T>) {
  const { signal, report } = ctx
  let managed = false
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
    return await task()
  } finally {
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
