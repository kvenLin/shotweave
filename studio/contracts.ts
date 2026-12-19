import { qualities } from './video'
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
const previewCut = {
  take: key.optional(),
  trimIn: z.number().nonnegative().optional(),
  trimOut: z.number().positive().optional(),
  volume: level.optional(),
}
const link = z.union([key, z.literal('')])
const voice = z.object({ role: z.string().trim().min(1).max(32), audio: link }).strict()
const role = voice.shape.role
const character = voice.extend({
  portrait: link.optional(),
  description: z.string().trim().max(1200).optional(),
})
const humanCast = character.extend({
  aliases: z.array(role).max(12).optional(),
  portraitConfirmed: z.boolean().optional(),
  voiceConfirmed: z.boolean().optional(),
})
const libraryId = z.union([key, z.literal('global')])
const lib = { ...ver, project: libraryId }
const transfer = { ...ver, asset: key.optional(), role: role.optional(), asRole: role.optional() }
const task = { ...pid, task: key, lease: key }
const binding = z
  .object({ first: link, last: link, extras: z.array(key).max(9), voices: z.array(voice).max(9) })
  .strict()
const target = z.enum(['first', 'last', 'reference'])
const advice = z.enum(['keep', 'redo', 'optional'])
const message = z.string().trim().min(1).max(2400)
const continuity = z
  .discriminatedUnion('mode', [
    z
      .object({
        mode: z.literal('long'),
        windowFrames: z
          .union([
            z.literal(56),
            z.literal(73),
            z.literal(90),
            z.literal(107),
            z.literal(124),
            z.literal(141),
          ])
          .optional(),
        overlap: z.union([z.literal(22), z.literal(39)]).optional(),
        blend: z.enum(['warmup', 'pin', 'average']).optional(),
      })
      .strict(),
    z
      .object({
        mode: z.literal('extend'),
        source: z
          .enum(['current', 'previous'])
          .describe('current 保留本镜已选区间并续拍成新候选，previous 只返回接在前镜之后的新内容'),
        seconds: z.number().min(1).max(15).describe('新增时长，历史不计入'),
        historyFrames: z.union([z.literal(22), z.literal(39), z.literal(90)]).optional(),
        audio: z.boolean().optional().describe('默认继承原声，22 帧仅画面'),
        prompt: text.optional().describe('本次续拍专用 H3 六段原文，覆盖原有动作和对白，不改剧本或选片'),
      })
      .strict(),
  ])
  .optional()
  .describe('用相同的 continuity 预览再提交。long 为重叠窗口长镜头，extend 需带预览时的 revision。')
const engineVersion = z
  .string()
  .regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/)
  .optional()
  .describe('独立 Tela 正式版本，例如 0.5.25。仅用于 cuda128 或 cuda134。')
export const profile = set([
  'ref',
  'ref_nv',
  'ref_int8',
  'fl',
  'nv',
  'int8',
  'sr',
  'ffmpeg',
  'cuda128',
  'cuda134',
])
export const inputs = z
  .object({
    title,
    description: text.describe('中文原始画面与动作'),
    english: text.describe(
      'English blocking and events. Translate the user intent, keep all names and details.',
    ),
    dialogue: text.describe('每行 角色：台词，按首个说话人顺序排列音色参考。'),
    seconds: z.number().min(2).max(30),
    notes: text,
    style: set(presets),
    seed: z.number().int().min(0).max(4294967295),
    steps: z.number().int().min(1).max(50),
    mode: set(['text', 'frames', 'reference']),
    model: set(['auto', 'fl', 'nv', 'int8']).describe(
      '按镜头模式选择权重家族。auto 跟随工作台，fl 为 INT4，nv 为 NVFP4，int8 为 INT8。多参考使用 Ref2VA。',
    ),
    refs: z.array(key).max(9),
    roles: z.array(role).max(20).describe('出镜角色名，含无台词的人物。用于查找已确认定妆照。'),
    binding: binding.describe('首帧、尾帧、其余图片或视频、逐角色音色。空位用空字符串。与 refs 互斥。'),
    prompt: text.describe('可选，手写 H3 六段提示。留空使用自动组装'),
  })
  .partial()
  .strict()
const create = z.object({
  privateCast: z.boolean().optional().describe('为此项目禁用全局库，默认继承工作台权限'),
  title,
  ratio: set(ratios).default('9:16'),
  idea: text.default(''),
  script: text.default(''),
  look: text.default(''),
  shots: z.array(inputs).max(120).optional(),
})
const tool = <T extends z.ZodRawShape>(scope: Scope, desc: string, shape: z.ZodObject<T>) => ({
  scope,
  desc,
  shape: shape.strict(),
})
export const tools = {
  open_studio: tool(
    'read',
    '启动镜织并返回地址。用户查看独立引擎、安装或升级时用 page=environment，查看进度用 page=queue。',
    z.object({
      show: z.boolean().default(true),
      page: z
        .enum([
          'script',
          'board',
          'prepare',
          'generate',
          'edit',
          'films',
          'assets',
          'cast',
          'global_cast',
          'images',
          'queue',
          'environment',
        ])
        .optional(),
      shot: key.optional(),
    }),
  ),
  inspect_environment: tool(
    'read',
    '检测镜织独立引擎、显卡和模型。默认离线。仅 checkUpdates=true 时查询官方引擎更新。',
    z.object({ checkUpdates: z.boolean().optional() }),
  ),
  setup_plan: tool(
    'read',
    '检查待下载字节。cuda128 和 cuda134 只安装对应 CUDA 分支的独立引擎，保留模型。',
    z.object({ profile, engineVersion }),
  ),
  install_profile: tool(
    'install',
    '安装清单中选定版本和缺失依赖。需要用户在环境中心开启允许 AI 安装。',
    z.object({ profile, engineVersion, confirm: z.literal(true) }),
  ),
  list_projects: tool('read', '列出已授权的项目和当前项目 casting，先看全局角色索引与缺项。', z.object({})),
  list_films: tool(
    'read',
    '列出授权项目的导出版本、备注、定稿、可用性与保存路径。',
    z.object({ project: key.optional(), archived: z.boolean().default(false) }),
  ),
  get_project: tool('read', '读取剧本、镜头、资产 ID、人工意见和导出阻碍。', z.object(pid)),
  get_direction: tool(
    'read',
    '对照导演手册，读实际剪点、接戏参考、实发音色和候选观察。续拍、修剪和补声时传 continuity 读取接戏指南。',
    z.object({ ...pid, shot: key.optional(), continuity: z.boolean().optional() }),
  ),
  record_take_review: tool(
    'write',
    '记录某条视频的表演与原声观察，可建议取用区间（原片秒数，右端不含）。不会代审或更改剪辑。',
    z.object({
      ...sid,
      take: key,
      recommendation: z.enum(['use', 'trim', 'retake', 'check']),
      performance: message,
      sound: message,
      range: z.object({ start: z.number().nonnegative(), end: z.number().positive() }).strict().optional(),
    }),
  ),
  repair_transition: tool(
    'generate',
    '为后镜当前选段生成独立修复候选，不改剪辑或审核。先 inspect_transition，再传其 revision。motion 限同机位微跳。sound 只替换听过且无台词的区间，start/end/at 均用各自原片秒数，roomStart/roomEnd 取前镜干净底声。可只选一项。需 Python、NumPy 与 SciPy。',
    z.object({
      ...sid,
      revision: z.number().int().nonnegative(),
      motion: z
        .object({
          frames: z.number().int().min(5).max(16).default(12),
          region: z
            .object({
              left: level,
              top: level,
              right: level,
              bottom: level,
              anchors: z
                .array(z.object({ x: level, y: level }).strict())
                .min(1)
                .max(8),
            })
            .strict()
            .optional()
            .describe('可选人物区域及稳定跟踪点，使用前镜末帧左上为原点的 0 到 1 比例坐标'),
        })
        .strict()
        .optional(),
      sound: z
        .object({
          start: z.number().nonnegative(),
          end: z.number().positive(),
          roomStart: z.number().nonnegative(),
          roomEnd: z.number().positive(),
          roomGainDb: z.number().min(-24).max(12).default(0),
          preserve: z
            .array(
              z
                .object({
                  start: z.number().nonnegative(),
                  end: z.number().positive(),
                  gainDb: z.number().min(-36).max(0),
                  fadeIn: z.number().min(0.01).max(2).default(0.08),
                  fadeOut: z.number().min(0.01).max(2).default(0.08),
                })
                .strict(),
            )
            .max(4)
            .optional()
            .describe('只混回已听过的干净呼吸等细节，按后镜原片秒数排列，淡入淡出均在保留区间内'),
          effect: z
            .object({
              asset: key,
              start: z.number().nonnegative(),
              end: z.number().positive(),
              at: z.number().nonnegative(),
              stretch: z.number().min(0.75).max(1.5).default(1),
              gainDb: z.number().min(-36).max(6).default(0),
            })
            .strict()
            .optional(),
        })
        .strict()
        .optional(),
    }),
  ),
  inspect_transition: tool(
    'read',
    '以 shot 为后镜，查看剪点前后两排画面并连听原声，包含镜头音量，不含配乐。可试后镜候选和剪点，previous 可试前镜。仅读取。',
    z.object({
      ...sid,
      ...previewCut,
      previous: z.object(previewCut).strict().optional(),
      seconds: z.number().min(0.25).max(5).default(2).describe('每侧试听秒数'),
    }),
  ),
  capture_reference: tool(
    'write',
    '从来源镜头 shot 当前选用范围提取原尺寸接戏图。out 的 0 是最后可见帧，in 的 0 是第一帧。只入素材库，不自动绑定。',
    z.object({
      ...sid,
      edge: z.enum(['in', 'out']).default('out'),
      offsetFrames: z
        .number()
        .int()
        .min(0)
        .max(86400)
        .default(0)
        .describe('从指定边缘向片内偏移的帧数，24 fps'),
    }),
  ),
  inspect_frame: tool(
    'read',
    '查看项目内图片或视频指定秒的预览帧，核对眼神、手势和口型，不改变审核结果。',
    z.object({ ...pid, asset: key, time: z.number().min(0).default(0) }),
  ),
  inspect_voice: tool(
    'read',
    '试听项目内的音色素材或视频原声。asset 为音频或视频 ID，最多返回 10 秒单声道 WAV。',
    z.object({
      ...pid,
      asset: key,
      time: z.number().min(0).default(0),
      seconds: z.number().min(0.25).max(10).default(6),
      levels: z.boolean().optional().describe('附加电平和低声区间，辅助查停顿。时间为原片秒数，需试听确认。'),
    }),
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
    '核对原文、实际素材、预算及 video.continuity 的窗口或接戏计划。quality 和 continuity 与 generate_shot 保持一致。',
    z.object({
      ...sid,
      image: z.boolean().default(false),
      target: target.optional(),
      quality: set(qualities).optional(),
      continuity,
    }),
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
    '提交项目角色表草稿。portrait 是定妆照 ID，audio 是音色 ID。保留人工已确认项。apply 仅用已确认音色补齐空位。',
    z.object({ ...ver, cast: z.array(character).max(80), apply: z.boolean().default(false) }),
  ),
  get_cast: tool(
    'read',
    '读取角色及实际引用。casting 按剧本匹配已确认的定妆和音色，区分可复用、待确认、缺失。先复用再生成。',
    z.object({ ...pid, shot: key.optional() }),
  ),
  search_global_assets: tool(
    'read',
    '仅在当前项目已获全局库访问权限时查询全局素材与已确认角色。先复制到项目再绑定。',
    z.object({
      ...pid,
      query: z.string().max(120).optional(),
      kind: z.enum(['image', 'audio', 'video']).optional(),
      offset: z.number().int().min(0).default(0),
    }),
  ),
  import_global: tool(
    'write',
    'matchScript=true 时按最新剧本补齐已确认的定妆和音色并绑定空位，不覆盖项目选择。也可按 asset 或 role 单独导入。',
    z.object({
      ...transfer,
      matchScript: z.literal(true).optional(),
      libraryRevision: z.number().int().optional(),
    }),
  ),
  request_image: tool(
    'generate',
    '登记图片任务。missing_portraits 仅登记剧本缺失的定妆照，跳过已有候选和待办。单张定妆用 portrait，首尾帧需 shot。仍由客户端生图回填。',
    z.object({
      ...ver,
      shot: key.optional(),
      role: role.optional(),
      target: z.enum(['first', 'last', 'reference', 'portrait', 'missing_portraits']),
      note: message,
      source: key.optional(),
    }),
  ),
  list_image_tasks: tool(
    'read',
    '列出等待生图、处理中及失败的图片任务。需要等候用户提交时可选 waitSeconds。',
    z.object({
      ...pid,
      all: z.boolean().default(false),
      waitSeconds: z.number().int().min(0).max(40).default(0),
    }),
  ),
  claim_image_task: tool(
    'generate',
    '领取生图任务，获得备注、参考图路径、上下文、lease 和回填入口。Codex 默认使用内置 image_gen，其他客户端用用户已授权的生图 API。',
    z.object({ ...pid, task: key, provider: z.enum(['codex_imagegen', 'client_api']).optional() }),
  ),
  complete_image_task: tool(
    'generate',
    '回填一张真实 PNG、JPEG 或 WebP。三选一：项目 inbox 文件名 filename、Codex generated_images 内的绝对路径 generatedPath、完整 dataUrl。不得以文字代图。',
    z.object({
      ...task,
      filename: z.string().min(1).max(240).optional(),
      generatedPath: z.string().max(4096).optional(),
      dataUrl: z
        .string()
        .max(32 * 1024 ** 2 + 64)
        .optional(),
      prompt: text.optional(),
      message: message.optional(),
    }),
  ),
  fail_image_task: tool(
    'generate',
    '缺少内置 image_gen、生成失败或权限不足时报告原因，用户可重试。',
    z.object({ ...task, message }),
  ),
  heartbeat_image_task: tool('generate', '为本次认领续期 20 分钟。', z.object(task)),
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
    '读取用户备注、待处理生图任务 imageTasks 和定稿角色。requestsOnly 可省略完整剧本。对可领取任务用 claim_image_task。',
    z.object({ ...pid, requestsOnly: z.boolean().default(false) }),
  ),
  attach_media: tool(
    'write',
    '从项目 inbox 导入 filename。或传 voiceFrom，从已试听的单人原声镜头截取缺失的角色音色，保存为待确认候选。',
    z.object({
      ...ver,
      shot: key.optional(),
      filename: z.string().min(1).max(160).optional(),
      voiceFrom: z
        .object({ role, take: key, time: z.number().min(0), seconds: z.number().min(1).max(12) })
        .strict()
        .optional(),
    }),
  ),
  generate_shot: tool(
    'generate',
    '所有 H3 视频、多参考 NVFP4 和超分通过此工具入队。长镜头用 continuity.mode=long，多帧续拍用 extend，先 inspect_prompt 再带 revision 提交。用 list_jobs 跟踪，禁止另起脚本代跑。',
    z.object({
      ...sid,
      kind: set(['video', 'enhance']),
      continuity,
      expectedPrompt: text.optional().describe('视频提交前核对 inspect_prompt 的原文，变更时拒绝提交'),
      quality: set(qualities).default('standard').describe('wide 为横版 1536×864 或竖版 864×1536。'),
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
  list_jobs: tool(
    'read',
    '查询镜织统一队列，返回进度、阶段、视频权重、路径、预算、可用的采样步数、显卡负载与结果 ID。includeImages 同时列出等待领取和制作中的客户端图片任务。',
    z.object({ job: key.optional(), includeImages: z.boolean().optional() }),
  ),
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
    engine: set(['managed', 'auto', 'cli', 'mcp']),
    budget: set(['6gb', '8gb', '12gb', '16gb', 'auto']),

    profile: set(['fl', 'nv', 'int8']),
    mirror: z.boolean(),
    agent: z.boolean(),
    activeOnly: z.boolean(),
    shareGlobalByDefault: z.boolean(),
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
  retry_job: z.object({ job: key }),
  save_characters: z.object({ ...lib, cast: z.array(humanCast).max(80), apply: z.boolean().default(false) }),
  publish_global: z.object(transfer),
  manage_asset: z.object({
    ...lib,
    asset: key,
    name: z.string().trim().min(1).max(240).optional(),
    archived: z.boolean().optional(),
  }),
  manage_image_task: z.object({ ...ver, task: key, action: z.enum(['cancel', 'retry']) }),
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
    area: z.enum(['story', 'first', 'last', 'reference', 'voice', 'prompt', 'video', 'assessment']),
    image: z.boolean().optional(),
    body: message,
  }),
  close_note: z.object({ ...sid, request: key, closed: z.boolean() }),
  switch_project: z.object(pid),
  config: configSchema,
  rights: z.object({ ...pid, rights: rightsSchema, shareGlobal: z.boolean().nullable().optional() }),
  review: z.object({
    ...lib,
    shot: key.optional(),
    asset: key.optional(),
    decision: set(['approved', 'changes', 'pending']),
    note: text.default(''),
    redraw: z.boolean().default(false),
    sourceShot: key.optional(),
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
