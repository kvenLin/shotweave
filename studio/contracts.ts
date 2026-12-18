import { z } from 'zod'
import { presets, ratios, scopes, type Scope } from './types'
const set = (arr: readonly string[]) => z.enum(arr as [string, ...string[]])
export const key = z.string().uuid()
const title = z.string().trim().min(1).max(100),
  text = z.string().max(12000),
  pid = { project: key },
  ver = { ...pid, revision: z.number().int().optional() },
  sid = { ...ver, shot: key }
const level = z.number().min(0).max(1)
const link = z.union([key, z.literal('')])
const voice = z.object({ role: z.string().trim().min(1).max(32), audio: link }).strict()
const binding = z
  .object({ first: link, last: link, extras: z.array(key).max(9), voices: z.array(voice).max(9) })
  .strict()
const target = z.enum(['first', 'last', 'reference'])
const advice = z.enum(['keep', 'redo', 'optional'])
const message = z.string().trim().min(1).max(2400)
export const profile = set(['ref', 'image', 'fl', 'nv', 'int8', 'sr', 'ffmpeg', 'cuda128', 'cuda134'])
export const inputs = z
  .object({
    title,
    description: text.describe('中文原始画面与动作'),
    english: text.describe(
      'English blocking and events. Translate the user intent, keep all names and details.',
    ),
    dialogue: text.describe('每行 角色：台词，按首个说话人顺序排列音色参考。'),
    seconds: z.number().min(2).max(15),
    notes: text,
    style: set(presets),
    seed: z.number().int().min(0).max(4294967295),
    steps: z.number().int().min(1).max(50),
    mode: set(['text', 'frames', 'reference']),
    model: set(['auto', 'fl', 'nv', 'int8']),
    refs: z.array(key).max(9),
    binding: binding.describe('首帧、尾帧、其余图片或视频、逐角色音色。空位用空字符串。与 refs 互斥。'),
    prompt: text.describe('可选，手写 H3 六段提示。留空使用自动组装'),
  })
  .partial()
  .strict()
const create = z.object({
  title,
  ratio: set(ratios).default('9:16'),
  idea: text.default(''),
  script: text.default(''),
  look: text.default(''),
  shots: z.array(inputs).max(120).optional(),
})
const tool = (scope: Scope, desc: string, shape: z.ZodObject) => ({ scope, desc, shape: shape.strict() })
export const tools = {
  open_studio: tool(
    'read',
    '启动镜织，打开本机可见工作台并返回地址。用户希望查看时调用。',
    z.object({
      show: z.boolean().default(true),
      page: z.enum(['script', 'board', 'prepare', 'generate', 'edit', 'films']).optional(),
      shot: key.optional(),
    }),
  ),
  inspect_environment: tool(
    'read',
    '检测 NVIDIA、Tela CLI/MCP、FFmpeg、模型文件与安装建议，不修改设置。',
    z.object({}),
  ),
  setup_plan: tool(
    'read',
    '检查指定版本的文件、位置和待下载字节。sr 是 Real-ESRGAN。',
    z.object({ profile }),
  ),
  install_profile: tool(
    'install',
    '安装清单中选定版本和缺失依赖。需要用户在环境中心开启允许 AI 安装。',
    z.object({ profile, confirm: z.literal(true) }),
  ),
  list_projects: tool('read', '列出已授权的项目、当前项目和权限。', z.object({})),
  list_films: tool(
    'read',
    '列出授权项目的导出版本、备注、定稿、可用性与保存路径。',
    z.object({ project: key.optional(), archived: z.boolean().default(false) }),
  ),
  get_project: tool('read', '读取剧本、镜头、资产 ID、人工意见和导出阻碍。', z.object(pid)),
  inspect_frame: tool(
    'read',
    '查看项目内图片或视频指定秒的预览帧，核对眼神、手势和口型，不改变审核结果。',
    z.object({ ...pid, asset: key, time: z.number().min(0).default(0) }),
  ),
  create_project: tool(
    'write',
    '根据用户描述先创作剧本和视觉风格，再一次性写入镜头。英文动作放 english。',
    create,
  ),
  edit_project: tool(
    'write',
    '更新标题、剧本、画幅、风格或配乐。修改文本后必须重新审核。',
    z.object({
      ...ver,
      title: title.optional(),
      idea: text.optional(),
      ratio: set(ratios).optional(),
      look: text.optional(),
      script: text.optional(),
      music: z.union([key, z.literal('')]).optional(),
      musicGain: level.optional(),
    }),
  ),
  add_shot: tool('write', '新增镜头。', z.object({ ...ver, after: key.optional(), values: inputs })),
  edit_shot: tool('write', '按人工反馈修改单个镜头，保留旧版本。', z.object({ ...sid, values: inputs })),
  arrange_shots: tool(
    'write',
    '提交全部镜头 ID 的新顺序，不能省略。',
    z.object({ ...ver, order: z.array(key).min(1) }),
  ),
  inspect_prompt: tool(
    'read',
    '查看拼装后的 H3 提示词、经验与警告。',
    z.object({ ...sid, image: z.boolean().default(false), target: target.optional() }),
  ),
  assess_shots: tool(
    'read',
    '按镜头检查剧本、前后衔接、帧和音色。返回规则提示、人工请求、已存的 AI 判断与当前指纹。',
    z.object({ ...pid, shot: key.optional() }),
  ),
  write_assessment: tool(
    'write',
    '核对台本和素材后写回专业判断。first/last 用 keep 保留、redo 重做、optional 可省。指纹来自 assess_shots。',
    z.object({ ...sid, fingerprint: z.string().max(40), reason: message, first: advice, last: advice }),
  ),
  set_cast: tool(
    'write',
    '设置全片角色音色表。apply 为真时按角色名补齐未绑定的音色，不覆盖单镜指定。',
    z.object({ ...ver, cast: z.array(voice).max(80), apply: z.boolean().default(false) }),
  ),
  respond_to_note: tool(
    'write',
    '回复具体分镜的修改请求，保留原文并交给用户确认。',
    z.object({ ...sid, request: key, answer: message }),
  ),
  search_assets: tool(
    'read',
    '按名称、类型、关联镜头和审核状态检索。',
    z.object({
      ...pid,
      query: z.string().max(120).optional(),
      kind: z.enum(['image', 'video', 'audio']).optional(),
      shot: key.optional(),
      review: z.enum(['approved', 'changes', 'pending']).optional(),
      offset: z.number().int().min(0).default(0),
    }),
  ),
  pending_work: tool(
    'read',
    '读取修改要求。长项目建议用 requestsOnly 仅取人工备注和未回复项。',
    z.object({ ...pid, requestsOnly: z.boolean().default(false) }),
  ),
  attach_media: tool(
    'write',
    '复制项目 inbox 内的媒体并回填，可选关联镜头。禁止任意路径读取。',
    z.object({ ...ver, shot: key.optional(), filename: z.string().min(1).max(160) }),
  ),
  generate_shot: tool(
    'generate',
    '将生图、原声视频或 Real-ESRGAN 加入本地串行队列，返回 job ID。',
    z.object({
      ...sid,
      kind: set(['image', 'video', 'enhance']),
      target: target.optional().describe('生图目标，候选按首帧、尾帧和普通参考图分别保存'),
      imagePrompt: text.optional().describe('本次生图使用的原文'),
      imageSeed: z.number().int().min(0).max(4294967295).optional(),
      expectedPrompt: text.optional().describe('视频提交前核对 inspect_prompt 的原文，变更时拒绝提交'),
      quality: set(['draft', 'standard', 'large']).default('standard'),
      strength: z.number().min(0.05).max(1).default(0.45),
    }),
  ),
  edit_cut: tool(
    'write',
    '选择当前剪辑版本，修改以秒计的入出点和音量。',
    z.object({
      ...sid,
      take: key.optional(),
      trimIn: z.number().min(0).optional(),
      trimOut: z.number().positive().optional(),
      volume: level.optional(),
    }),
  ),
  list_jobs: tool('read', '读取队列状态与结果 ID。', z.object({ job: key.optional() })),
  cancel_job: tool('generate', '取消本连接有权控制的生成任务。', z.object({ job: key })),
  export_film: tool(
    'export',
    '仅在用户明确要求导出时调用。剧本和所有选定视频须已人工通过。',
    z.object({
      ...ver,
      confirm: z.literal(true),
      size: z.union([z.literal(720), z.literal(1080)]).default(1080),
    }),
  ),
}
export const configSchema = z
  .object({
    data: z.string().min(2),
    models: z.string().min(2),
    cache: z.string().min(2),
    exports: z.string().min(2),
    tela: z.string(),
    ffmpeg: z.string().min(1),
    python: z.string(),
    port: z.number().int().min(1024).max(65535),
    engine: set(['auto', 'cli', 'mcp']),
    budget: set(['6gb', '8gb', '12gb', '16gb', 'auto']),
    version: set(['cuda128', 'cuda134']),
    profile: set(['fl', 'nv', 'int8']),
    mirror: z.boolean(),
    agent: z.boolean(),
    activeOnly: z.boolean(),
    allowSetup: z.boolean(),
    paused: z.boolean(),
    apiBase: z.string(),
    apiModel: z.string(),
    keyEnv: z.string().regex(/^[A-Za-z_]\w*$/),
  })
  .partial()
  .strict()
export const rightsSchema = z.array(set(scopes)).max(5)
export type ToolName = keyof typeof tools
export const uiOnly = {
  edit_film: z.object({
    ...ver,
    film: key,
    label: title.optional(),
    note: text.optional(),
    final: z.boolean().optional(),
    archived: z.boolean().optional(),
  }),
  request_changes: z.object({
    ...ver,
    shot: key.optional(),
    area: z.enum(['story', 'first', 'last', 'voice', 'prompt', 'video', 'assessment']),
    body: message,
  }),
  close_note: z.object({ ...sid, request: key, closed: z.boolean() }),
  switch_project: z.object(pid),
  config: configSchema,
  rights: z.object({ ...pid, rights: rightsSchema }),
  review: z.object({
    ...ver,
    shot: key.optional(),
    asset: key.optional(),
    decision: set(['approved', 'changes', 'pending']),
    note: text.default(''),
  }),
  remove_shot: z.object(sid),
  duplicate_shot: z.object(sid),
  prompt_assist: z.object({ ...sid, task: set(['rewrite', 'image', 'video']) }),
  compose_script: z.object({ ...ver, api: z.boolean().default(false) }),
  open_folder: z.object({
    place: set(['inbox', 'exports', 'data', 'models', 'cache']),
    project: key.optional(),
  }),
  pick: z.object({ file: z.boolean().default(false) }),
  reveal: z.object({ ...pid, export: key }),
  shutdown: z.object({}),
}
