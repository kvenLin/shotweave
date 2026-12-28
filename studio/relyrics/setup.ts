import path from 'node:path'
import { aceBinary, aceJson, inspectAce, inspectTranscriber } from '../ace-service'
import { exec, guard, type Run } from '../base'

// This is only dispatched by the explicit install queue, never by analyze/sing.
export async function installTranscriber(ctx: Run, authorize: () => void) {
  const exe = aceBinary()
  guard(exe, '请先安装 ACE Music Flash 并在工作目录指定 acemusic.exe')
  const { service, error } = await inspectAce()
  guard(
    !error && (!service || (service.local && !service.busy && !service.warming)),
    '请先确认本机 ACE Flash 没有正在运行的任务',
  )
  authorize()
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ACEMUSIC_HOST: 'http://127.0.0.1:23765',
    NO_PROXY: '127.0.0.1,localhost',
  }
  for (const key of Object.keys(env)) if (/^ACE_API_KEY$/i.test(key)) delete env[key]
  ctx.report(0.08, 'ACE 正在准备 MERT、SheetSage2 与独立 Python 环境，首次下载可能需要较长时间')
  try {
    const { stdout } = await exec(exe, ['setup', '--sheetsage2', '--json', '--quiet'], {
      windowsHide: true,
      env,
      signal: ctx.signal,
      timeout: 2 * 3600 * 1000,
      maxBuffer: 8 * 1024 * 1024,
    })
    const info = JSON.parse(stdout)
    guard(
      info.ready &&
        info.sheetsage2 &&
        typeof info.models === 'string' &&
        path.isAbsolute(info.models) &&
        !/^[/\\]{2}/.test(info.models),
      '安装未完成',
    )
    authorize()
    ctx.report(0.95, '检查转谱环境')
    const state = await inspectAce(true)
    guard(!state.error, 'ACE 状态异常')
    if (state.service?.local && state.service.ready && !state.transcription?.ready) {
      guard(!state.service.busy, 'ACE 正在执行其他任务')
      authorize()
      await aceJson('cover/setup', { folder: path.join(info.models, 'sheetsage2') }, ctx.signal)
      guard((await inspectTranscriber(ctx.signal)).ready, '转谱加载失败')
    }
  } catch (e) {
    ctx.signal.throwIfAborted()
    const reason = String(e)
    if (/disk full|no space|磁盘空间/i.test(reason))
      throw Error('安装转谱环境时空间不足，请检查 ACE 模型与系统缓存目录')
    throw Error(
      '转谱环境未就绪。请核对 ACE CLI 版本、模型下载权限与网络，在本机运行 acemusic setup --sheetsage2 查看详情。',
    )
  }
}
