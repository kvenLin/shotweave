import { setTimeout as delay } from 'node:timers/promises'
import { codexSession, type Rpc } from './codex-session'

const connector = 'connector_openai_audiogen'
const server = 'codex_apps'
export type SoundInput = {
  caption: { description: string }
  seconds: number
  seed?: number
  retry_task_id?: string
}
export type SoundClient = {
  generate(args: SoundInput): Promise<unknown>
  result(task: string): Promise<unknown>
}
export type SoundStatus = { ready: boolean; detail: string }

export class SoundError extends Error {}
const problem = (message: unknown) => {
  if (/auth|login|401|403|unauthorized/i.test(String(message)))
    return '请在 Codex 中确认 ChatGPT 登录与 Sound 授权。'
  if (/approval|interactive|disabled|unsupported|not supported|not allowed|not found/i.test(String(message)))
    return '当前 Codex 不支持直接调用 Sound，请检查插件、会话和授权。'
  return 'Codex Sound 连接异常，请检查登录和网络。'
}

export async function connectSound(cwd: string, rpc: Rpc, signal: AbortSignal): Promise<SoundClient> {
  const { account } = await rpc('account/read', { refreshToken: false })
  if (account?.type !== 'chatgpt') throw new SoundError('请在本机 Codex 使用 ChatGPT 账号登录。')
  const { config } = await rpc('config/read', { cwd, includeLayers: false })
  const settings = config.apps?.[connector]
  const defaults = config.apps?._default
  if (config.features?.apps === false || (settings?.enabled ?? defaults?.enabled) === false)
    throw new SoundError('请在 Codex 中启用 Sound。')
  // Direct calls have no interactive approval surface. Respect explicit connector
  // and tool restrictions instead of substituting a different account or policy.
  const links = Object.values(settings?.links ?? {}) as { default_tools_approval_mode?: string }[]
  for (const name of ['generate_audio', 'get_audio_result']) {
    const tool = settings?.tools?.['sound.' + name] ?? settings?.tools?.[name]
    if ((tool?.enabled ?? settings?.default_tools_enabled) === false)
      throw new SoundError('Codex 已禁用所需的 Sound 工具。')
    const mode =
      tool?.approval_mode ?? settings?.default_tools_approval_mode ?? defaults?.default_tools_approval_mode
    if (
      [mode, ...links.map((l) => l.default_tools_approval_mode)].some(
        (value) => value === 'prompt' || (value === 'writes' && name === 'generate_audio'),
      )
    )
      throw new SoundError('当前 Codex 为 Sound 设置了逐次确认，镜织不会代为确认。')
  }
  // Only discover the signed-in connector. Never issue a model turn or shell command.
  const mcp_servers = Object.fromEntries(
    Object.keys(config.mcp_servers ?? {})
      .filter((k) => k !== server)
      .map((k) => [k, { enabled: false }]),
  )
  const session = await rpc('thread/start', {
    cwd,
    ephemeral: true,
    sandbox: 'read-only',
    approvalPolicy: 'on-request',
    config: { mcp_servers },
  })
  const threadId = session.thread?.id
  if (!threadId || !session.thread.ephemeral || session.sandbox?.type !== 'readOnly')
    throw new SoundError('本机 Codex 无法建立只读临时会话，请更新 Codex。')
  for (let attempt = 0; attempt < 8; attempt++) {
    signal.throwIfAborted()
    if (attempt) await delay(500, undefined, { signal })
    const result = await rpc('mcpServerStatus/list', {
      threadId,
      serverName: server,
      connectorId: connector,
      detail: 'full',
    })
    const app = result.data?.find((s: any) => s.name === server && s.runtimeStatus === 'connected')
    const owns = (key: string) => {
      const tool = app?.tools?.[key]
      return tool?.name === key && (tool._meta?.connector_id ?? tool._meta?.connectorId) === connector
    }
    if (!owns('sound.generate_audio') || !owns('sound.get_audio_result')) continue
    for (const name of ['sound.generate_audio', 'sound.get_audio_result']) {
      const hints = app.tools[name].annotations
      if (
        ((settings?.open_world_enabled ?? defaults?.open_world_enabled) === false &&
          hints?.openWorldHint !== false) ||
        ((settings?.destructive_enabled ?? defaults?.destructive_enabled) === false &&
          hints?.destructiveHint !== false &&
          hints?.readOnlyHint !== true)
      )
        throw new SoundError('Codex 当前限制了所需的 Sound 工具。')
    }
    const call = (tool: string, args: object) => {
      signal.throwIfAborted()
      return rpc('mcpServer/tool/call', { threadId, server, tool, arguments: args })
    }
    return {
      generate: (args) => call('sound.generate_audio', args),
      result: (task) => call('sound.get_audio_result', { task_id: task }),
    }
  }
  throw new SoundError('当前 Codex 未提供 Sound 音频工具。请在插件中启用 Sound 并检查登录。')
}

export function withSound<T>(signal: AbortSignal, run: (client: SoundClient) => Promise<T>) {
  return codexSession('sound', problem, signal, async (cwd, rpc) => run(await connectSound(cwd, rpc, signal)))
}

let checking: Promise<SoundStatus> | undefined
export function inspectSound(): Promise<SoundStatus> {
  return (checking ??= withSound(AbortSignal.timeout(30000), async () => ({
    ready: true,
    detail: '已连接 ChatGPT Sound',
  }))
    .catch((error) => ({
      ready: false,
      detail: error instanceof SoundError ? error.message : problem(error),
    }))
    .finally(() => {
      checking = undefined
    }))
}
