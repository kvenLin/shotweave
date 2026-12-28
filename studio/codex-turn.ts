import type { Event, Rpc, Listen } from './codex-session'

export async function startThread(cwd: string, rpc: Rpc, instructions: string, generateImages = false) {
  const account = await rpc('account/read', { refreshToken: false })
  if (account.account?.type !== 'chatgpt')
    throw Error('需要在本机 Codex 使用 ChatGPT 账号登录。不会使用 API 密钥计费。')
  const { config } = await rpc('config/read', { cwd, includeLayers: false })
  if (generateImages && config.features?.image_generation === false)
    throw Error('Codex 的内置生图功能已关闭，请检查 Codex 设置。')
  const mcp_servers = Object.fromEntries(
    Object.keys(config.mcp_servers ?? {}).map((k) => [k, { enabled: false }]),
  )
  const session = await rpc('thread/start', {
    cwd,
    ephemeral: true,
    modelProvider: 'openai',
    sandbox: 'read-only',
    approvalPolicy: 'on-request',
    config: { mcp_servers, ...(!generateImages ? { features: { image_generation: false } } : {}) },
    developerInstructions: instructions,
  })
  const threadId = session.thread?.id
  if (
    !threadId ||
    !session.thread.ephemeral ||
    session.modelProvider !== 'openai' ||
    session.sandbox?.type !== 'readOnly'
  )
    throw Error('本机 Codex 无法建立只读临时会话，请升级 CLI。')

  return threadId as string
}

export async function runTurn(
  threadId: string,
  input: object[],
  rpc: Rpc,
  listen: Listen,
  signal: AbortSignal,
  notify: (stage: string) => void,
  problem: (reason: unknown) => string,
  outputSchema?: object,
) {
  let turnId = '',
    item: any
  const early: Event[] = []
  let handle: (e: Event) => void
  const done = new Promise<void>((resolve, reject) => {
    handle = ({ method, params }) => {
      if (params?.threadId !== threadId || (params.turnId ?? params.turn?.id) !== turnId) return
      if (outputSchema && params.item?.type === 'imageGeneration')
        return reject(Error('分析阶段出现意外生图请求，已停止'))
      if (outputSchema && method === 'item/completed' && params.item?.type === 'agentMessage')
        item = params.item
      if (params.item?.type === 'imageGeneration') {
        if (method === 'item/started') notify('ImageGen 正在生成')
        if (method === 'item/completed') {
          item = params.item
          notify('正在接收图片')
        }
      }
      if (method === 'turn/completed') {
        if (params.turn.status !== 'completed' && (outputSchema || !item))
          reject(Error(problem(params.turn.error?.message)))
        else resolve()
      }
    }
  })
  listen((e) => {
    if (turnId) handle(e)
    else if (e.params?.threadId === threadId && early.length < 64) early.push(e)
  })
  signal.throwIfAborted()
  const result = await rpc('turn/start', {
    threadId,
    input,
    effort: outputSchema ? 'medium' : 'low',
    ...(outputSchema ? { outputSchema } : {}),
  })
  turnId = result.turn?.id
  if (!turnId) throw Error('Codex 未返回本次会话编号')
  const interrupt = () => {
    void rpc('turn/interrupt', { threadId, turnId }).catch(() => {})
  }
  if (signal.aborted) {
    interrupt()
    signal.throwIfAborted()
  }
  signal.addEventListener('abort', interrupt, { once: true })
  try {
    for (const event of early) handle!(event)
    early.length = 0
    await done
  } finally {
    signal.removeEventListener('abort', interrupt)
  }

  return { item, turnId }
}
