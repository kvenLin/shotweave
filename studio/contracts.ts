import { profileSchema, stagingSchema, findingSchema } from './art-schema'
import { topics, facialActions, scales, moves, skinStates, reviewLabels } from './acting'
import { qualities } from './video'
import {
  musicRequest,
  musicEdit,
  musicApply,
  audioIntent,
  soundRequest,
  relyricRequest,
  codexRelyric,
  anchors,
} from './music-schemas'
import { phases } from './action-timing'
import { z } from 'zod'
import { channels, coverSizes, coverSlots, biliRatios, type CoverRatio } from './publication'
import { presets, ratios, projectScopes, type Scope } from './types'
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
const lesson = z
  .object({
    issue: z.enum(['expression', 'speaker', 'timing', 'identity', 'continuity', 'motion', 'other']),
    keep: z.string().trim().min(1).max(280),
    adjust: z.string().trim().min(1).max(420),
    at: z.number().nonnegative().optional(),
  })
  .strict()
export type Lesson = z.infer<typeof lesson>
const retake = z
  .object({
    take: key,
    goal: z.string().trim().min(1).max(240),
    prompt: z.string().trim().min(1).max(12000).optional(),
    seed: z.number().int().min(0).max(4294967295).optional(),
  })
  .strict()
  .refine((v) => (v.prompt !== undefined) !== (v.seed !== undefined), '一次只能改提示词或种子中的一项')
export type Retake = z.infer<typeof retake>
const frame = z
  .number()
  .int()
  .min(0)
  .max(24 * 3600 * 24)
const region = z.object({ x: level, y: level, w: level.positive(), h: level.positive() }).strict()
const mark = region.extend({ frame })
const point = z.object({ x: level, y: level }).strict()
const pose = z
  .object({
    take: key.describe('同镜头的原始 H3 候选，禁止跨镜'),
    role,
    part: z.enum(['body', 'arms', 'legs', 'head']).default('body'),
    start: frame.optional(),
    end: frame.optional(),
    marks: z
      .array(mark.extend({ angle: z.number().min(-720).max(720).optional() }))
      .min(1)
      .max(24)
      .optional()
      .describe(
        '替代角色定位框。原片绝对帧号，归一化坐标，angle 是头朝向从正上顺时针的连续度数，横躺 90、倒立 180、整圈 360。',
      ),
    pins: z
      .array(
        point.extend({
          frame,
          joint: z.enum([
            'nose',
            'leftShoulder',
            'rightShoulder',
            'leftElbow',
            'rightElbow',
            'leftWrist',
            'rightWrist',
            'leftHip',
            'rightHip',
            'leftKnee',
            'rightKnee',
            'leftAnkle',
            'rightAnkle',
          ]),
          from: point.optional(),
        }),
      )
      .max(48)
      .optional()
      .describe('可选，原片目标关节 x/y。误检时 from 指定对应候选位置。按人体左右，短间隔插值'),
    beats: z
      .array(z.object({ frame, takeFrame: frame }).strict())
      .min(1)
      .max(12)
      .optional()
      .describe('用原片绝对帧号 frame 指定对应的候选帧 takeFrame（从 0 起），两列严格递增。缺省自动对时'),
    align: level.default(0.8).describe('0 只重绘，1 按姿态和节奏校正底片'),
    denoise: z.number().min(0.1).max(0.85).default(0.5),
    mix: z
      .number()
      .min(0.1)
      .max(1)
      .default(1)
      .describe('遮罩内 H3 画面占比，余量使用对时和姿态校正后的底片。大范围暗部或重绘损失纹理时可调低'),
    padding: z.number().min(0.04).max(0.35).default(0.12),
  })
  .strict()
  .describe('姿态辅助局部重绘。区间为原片绝对帧号 [start,end)，默认全镜。先 inspect_pose 检查遮罩和错位。')
const motionPerson = z
  .object({
    role,
    look: role.optional().describe('造型或阶段，按角色和造型跨镜复用'),
    portrait: key.optional().describe('项目内的单人图。未指定时匹配定妆、同造型参考或用 crop 取样'),
    crop: mark.optional().describe('从同一原片抽取单人造型候选，绝对帧号及左上角、宽高，坐标均为 0 到 1'),
    marks: z
      .array(mark)
      .max(8)
      .optional()
      .describe('本镜可辨认时的角色框，绝对帧号。遮挡时不要标，换位后按身份分别标注'),
    appearance: z.string().trim().max(320).optional().describe('英文外观特征及开场位置'),
  })
  .strict()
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
const inference = z
  .object({
    latent: z
      .boolean()
      .optional()
      .describe('保留音画潜变量。常规首段或本镜未裁剪的原声续拍，按 17 帧对齐，统一解码。'),
    spectral: z
      .enum(['off', 'on', 'speed'])
      .optional()
      .describe('单采加速，默认关闭。speed 还会压缩密集参考。'),
    prefixNoise: z
      .number()
      .min(0)
      .max(0.5)
      .optional()
      .describe('仅续拍或锁定、预热多窗口。默认 0，建议从 0.05 试起。'),
  })
  .strict()
  .optional()
  .describe('独立 Tela 0.6 及以上。预览和提交传相同选项。')
export type Inference = NonNullable<z.infer<typeof inference>>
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
        prompt: text.optional().describe('本次续拍专用 H3 分模式原文，覆盖原有动作和对白，不改剧本或选片'),
      })
      .strict(),
  ])
  .optional()
  .describe('用相同的 continuity 预览再提交。long 为重叠窗口长镜头，extend 需带预览时的 revision。')
const engineVersion = z
  .string()
  .regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/)
  .optional()
  .describe('独立 Tela 正式版本，例如 0.6.1。仅用于 cuda128 或 cuda134。')
export const profile = set([
  'pose',
  'ref',
  'ref_nv',
  'ref_int8',
  'fl',
  'nv',
  'int8',
  'sr',
  'relay',
  'seedvr',
  'control',
  'refvsr',
  'decoder',
  'selflift',
  'ffmpeg',
  'cuda128',
  'cuda134',
])
const tuning = z
  .object({
    preset: z
      .enum(['auto', 'legacy', 'turbo', 'pika', 'base'])
      .optional()
      .describe(
        'auto 按模式，legacy 旧 Euler 自定义步数，base 基础25步，pika 多参考专用6步，turbo 首尾帧8步',
      ),
    decoder: z.enum(['int8', 'fp16']).optional(),
    split: z
      .string()
      .regex(/^(single|[1-9]\d?\+[12])$/)
      .optional()
      .describe(
        '单采 single（默认），或双采 低分步数+高分步数，合计必须等于预设步数。Turbo 7+1 / 6+2，Pika 5+1 / 4+2。quality 始终指最终尺寸。',
      ),
    timing: z
      .enum(['nearest', 'cover'])
      .optional()
      .describe('cover 为对白向上留足帧数。动作引导已有固定时间线。'),
    cues: z
      .array(
        z
          .object({
            frame,
            english: z
              .string()
              .trim()
              .min(1)
              .max(180)
              .regex(/^[^<>\u3400-\u9fff|\r\n]+$/),
          })
          .strict(),
      )
      .max(8)
      .optional()
      .describe('生成视频零基帧号递增，自动提示词中使用的英文动作'),
    pins: z
      .array(z.object({ frame, image: key }).strict())
      .max(6)
      .optional()
      .describe('Ref2VA 固定构图，当前项目图片 ID 和生成视频零基帧号，不与姿态局部修复 pins 混用'),
    control: z
      .object({
        asset: key,
        kind: z.enum(['pose', 'depth', 'canny']),
        extract: z.enum(['single', 'pair', 'edges']).optional(),
        strength: z.number().min(0.05).max(3),
        start: level,
        end: level,
      })
      .strict()
      .optional()
      .describe(
        '仅 Ref2VA INT8。默认预处理好的姿态、深度或边缘素材，start/end 为采样比例。原片可选 extract 提取单人、左右双人骨架或边缘。',
      ),
  })
  .strict()
export type Tuning = z.infer<typeof tuning>
const enumKeys = <T extends Record<string, unknown>>(obj: T) =>
  z.enum(Object.keys(obj) as [keyof T & string, ...(keyof T & string)[]])
const note = z.string().trim().max(180)
const englishCue = note.regex(/^[^<>|\r\n\u3400-\u9fff]*$/u, '表演动作请用单行英文，勿加入标签、对白或分窗符')
const beat = z
  .object({
    role,
    line: z.number().int().min(1).max(120).optional(),
    word: note.optional(),
    at: z.number().min(0).max(30).optional(),
    event: englishCue.optional(),
    gaze: englishCue.optional(),
    action: englishCue.optional(),
    breath: englishCue.optional(),
    exit: englishCue.optional(),
    au: z
      .array(enumKeys(facialActions))
      .max(3)
      .refine((x) => new Set(x).size === x.length, '同拍面部动作不能重复')
      .optional(),
  })
  .strict()
const acting = z
  .object({
    intent: note,
    scene: note,
    propIn: note,
    propOut: note,
    motive: note,
    scale: enumKeys(scales),
    skin: enumKeys(skinStates),
    move: enumKeys(moves),
    blocking: englishCue,
    light: englishCue,
    interrupt: z.number().int().min(2).max(120),
    beats: z.array(beat).max(8),
  })
  .partial()
  .strict()
export type Acting = z.infer<typeof acting>
const observations = z.partialRecord(enumKeys(reviewLabels), z.string().trim().min(1).max(600))
export type Observations = z.infer<typeof observations>
export const inputs = z
  .object({
    acting: acting
      .nullable()
      .describe(
        '可选表演设计，整体替换，null 清除。intent/motive/scene/propIn/propOut 留作中文导演记录。blocking/light 及各拍动作写英文。beat.role 是做反应的人，line 是从 1 起的触发对白行，word 为原词，或给 at 秒和 event。interrupt 是打断前句的行号。',
      ),
    tuning: tuning.describe('单镜质量和动作设置。整体替换，传空对象恢复自动。'),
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
    mode: set(['text', 'frames', 'reference']).describe(
      '新人物镜头默认多参考。指定 text 仅发送文字，frames 固定首尾画面，reference 按顺序送入参考和音色。',
    ),
    model: set(['auto', 'fl', 'nv', 'int8']).describe(
      '按镜头模式选择权重家族。auto 跟随工作台，fl 为 INT4，nv 为 NVFP4，int8 为 INT8。多参考使用 Ref2VA。',
    ),
    refs: z.array(key).max(9),
    roles: z.array(role).max(20).describe('出镜角色名，含无台词的人物。用于查找已确认定妆照。'),
    binding: binding.describe('首帧、尾帧、其余图片或视频、逐角色音色。空位用空字符串。与 refs 互斥。'),
    prompt: text.describe('留空自动组装。文生/首尾帧三段，图像时间对齐放首行。多参考六段。兼容旧六段。'),
  })
  .partial()
  .strict()
const workflowOptions = {
  suspended: z.boolean().optional().describe('暂停本项目新任务，不中断运行中的生成。其他项目不受影响'),
  mode: z
    .enum(['collaborative', 'auto', 'director'])
    .optional()
    .describe('协作（默认）、全自动、专业导演。切换预设时清空旧的节点覆盖项'),
  checkpoints: z
    .strictObject({
      script: z.boolean().optional(),
      art: z.boolean().optional(),
      cast: z.boolean().optional(),
      music: z.boolean().optional(),
      board: z.boolean().optional(),
      frames: z.boolean().optional(),
      pilot: z.boolean().optional(),
      shots: z.boolean().optional(),
    })
    .optional()
    .describe('逐项覆盖预设，最终人工验收与导出授权始终保留'),
  milestones: z
    .array(
      z.strictObject({
        title: z.string().trim().min(1).max(60),
        before: z.enum(['audio', 'images', 'video', 'batch', 'export']),
        detail: z.string().trim().max(1000).optional(),
      }),
    )
    .max(20)
    .optional()
    .describe('自定义节点完整列表。每项指定审核时机、标题和具体要求'),
  brief: z.string().trim().max(4000).optional().describe('用户要求与跨会话交接说明，不含授权或口令'),
}
const workflowRevision = { ...pid, revision: z.number().int().nonnegative() }
const create = z.object({
  workflow: z.strictObject(workflowOptions).optional(),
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
const inboxName = z.string().trim().min(1).max(160)
const artTarget = { ...pid, asset: key, shot: key.optional() }
const artInput = {
  ...workflowRevision,
  style: profileSchema.optional(),
  preset: z.enum(['film', 'east', 'couture', 'epic', 'live']).optional(),
  libraryStyle: key.optional(),
  libraryRevision: z.number().int().optional(),
  shot: key.optional(),
  staging: stagingSchema.optional(),
}
export const tools = {
  list_docs: tool('read', '列出本机插件同版本公共指南与章节，不扫描用户目录。', z.object({})),
  search_docs: tool(
    'read',
    '按关键词检索镜织的公开指南，返回章节号和片段。',
    z.strictObject({
      query: z.string().trim().min(1).max(120),
      limit: z.number().int().min(1).max(20).default(8),
    }),
  ),
  read_doc: tool(
    'read',
    '按 list_docs 返回的文档 ID 和章节号读取。可用 nextOffset 继续翻页。',
    z.strictObject({
      id: z.string().regex(/^[a-z-]{1,40}$/),
      section: z.number().int().positive().optional(),
      offset: z.number().int().min(0).optional(),
      limit: z.number().int().min(128).max(8000).optional(),
    }),
  ),
  get_art_direction: tool(
    'read',
    '查询全片美术设定、个人风格库权限、分镜调度、图像质检与待修正项。',
    z.strictObject({ ...pid, shot: key.optional() }),
  ),
  configure_art: tool(
    'write',
    '按要求选一份 preset、style 或 libraryStyle（带 libraryRevision），或为具体 shot 设置 staging。个人库保存、审图授权和重试预算由用户在美术指导面板确认。',
    z.strictObject(artInput),
  ),
  inspect_art: tool(
    'read',
    '读取实际图片和关联身份对照图，返回审图凭据。用于判断身份、手部、站位、受力、光线和质感。',
    z.strictObject(artTarget),
  ),
  record_art_review: tool(
    'write',
    '只记录本轮看到实际图像后的美术质检，不作人工通过。通过无需修正内容，缺陷用 fix，不可判断用 uncertain。',
    z.strictObject({
      ...artTarget,
      revision: workflowRevision.revision,
      ticket: key,
      finding: findingSchema,
    }),
  ),
  get_workflow: tool(
    'read',
    '读取当前制作模式、待审核节点、退回意见、交接要求与自动续跑状态。等待时传 afterRevision 和 waitSeconds，超时请检查状态，不得代审。',
    z.object({
      ...pid,
      afterRevision: z.number().int().nonnegative().optional(),
      waitSeconds: z.number().int().min(0).max(40).default(0),
    }),
  ),
  configure_workflow: tool(
    'write',
    '按用户明确描述调整本项目的制作模式、节点、试拍镜头与交接说明。放宽已有审核须用户在控制台采纳。不会通过审核或授权。',
    z.object({
      ...workflowRevision,
      ...workflowOptions,
      pilots: z.array(key).max(12).optional().describe('试拍镜头 ID。空数组表示默认首镜。'),
    }),
  ),
  open_studio: tool(
    'read',
    '打开会话独立控制台并返回地址。电影美术、风格库与审图用 page=art，镜织指南用 page=docs。制作流程、恢复与审核用 page=workflow，可传 review 预选。原创音乐与 MV 用 page=music，项目管理用 page=projects，按项目或全部查看任务与操作记录用 page=queue，独立引擎、安装或升级用 page=environment。',
    z.object({
      show: z.boolean().default(true),
      doc: z
        .strictObject({
          id: z.string().regex(/^[a-z-]{1,40}$/),
          section: z.number().int().positive().optional(),
        })
        .optional()
        .describe('配合 page=docs 使用，按搜索结果打开本版本文档及章节。'),
      artTab: z
        .enum(['style', 'shot', 'checks', 'library'])
        .optional()
        .describe('配合 page=art 使用。可另传 shot 定位当前分镜或待检图片。'),
      review: z
        .strictObject({
          revision: z.number().int().nonnegative(),
          keys: z.array(z.string().min(1).max(200)).min(1).max(500),
        })
        .optional()
        .describe(
          '配合 project、page=workflow 使用，按 get_workflow 的 revision 和 keys 为用户预选审核项。仅勾选，不作决定。',
        ),
      project: key
        .optional()
        .describe('将此会话的独立控制台绑定到已可访问项目。仅当前项目模式下切换需用户在该控制台选择。'),
      page: z
        .enum([
          'workflow',
          'art',
          'docs',
          'script',
          'music',
          'board',
          'prepare',
          'generate',
          'edit',
          'films',
          'assets',
          'cast',
          'global_cast',
          'images',
          'projects',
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
  install_relyric: tool(
    'install',
    '经用户确认，在已安装 ACE Music Flash 的本机排队安装 MERT 与 SheetSage2 转谱环境。模型权重为 CC BY-NC 4.0，需允许 AI 安装。不会生成歌曲。',
    z.strictObject({ confirm: z.literal(true) }),
  ),
  list_projects: tool(
    'read',
    '列出已授权项目和当前项目 casting。rights 中 generate_image、generate_video、generate_music（本地 ACE）、generate_sound（ChatGPT Sound）独立授权。',
    z.object({}),
  ),
  list_films: tool(
    'read',
    '列出授权项目的作品版本、备注、定稿、路径及封面 covers 和 coverRevision。用 import_film 导入已剪好的成片。',
    z.object({ project: key.optional(), archived: z.boolean().default(false) }),
  ),
  import_film: tool(
    'write',
    '按用户需求将剪好的 H.264 MP4 复制进作品库。先用 get_project 获取 inbox，把成片放入此目录，传文件名、project 和 revision。重复文件复用原记录。不会定稿、合成或发布。',
    z.strictObject({
      ...pid,
      revision: z.number().int().nonnegative(),
      filename: inboxName,
      label: title.optional(),
      note: z.string().trim().max(1000).optional(),
    }),
  ),
  set_film_covers: tool(
    'write',
    '用项目 inbox 内的 JPG、PNG、WebP 给作品设置本地发布封面。covers 可含 shared、bilibili（4:3 首页推荐）、bilibiliWide（16:9 个人空间）、douyin、xiaohongshu 文件名。B站两版可分别设置。先查 list_films 取 projectRevision 和 coverRevision，明确要求替换才传 replace=true。不会投稿。',
    z.strictObject({
      ...pid,
      film: key,
      revision: z.number().int().nonnegative(),
      coverRevision: z.number().int().nonnegative(),
      covers: z
        .strictObject({
          shared: inboxName.optional(),
          bilibili: inboxName.optional(),
          bilibiliWide: inboxName.optional(),
          douyin: inboxName.optional(),
          xiaohongshu: inboxName.optional(),
        })
        .refine((c) => Object.keys(c).length > 0, '请提供至少一张封面'),
      replace: z.boolean().default(false),
    }),
  ),
  get_project: tool('read', '读取剧本、镜头、资产 ID、人工意见和导出阻碍。', z.object(pid)),
  get_direction: tool(
    'read',
    '读导演手册、coach 记忆与拍法、剪点、音色和补拍余额。评片用 shot 与 screen.take 获取候选画面、原声和时间点。情绪戏传 performance=true，接戏传 continuity=true。',
    z.object({
      ...pid,
      shot: key.optional(),
      screen: z
        .object({ take: key, start: z.number().nonnegative().optional() })
        .strict()
        .optional()
        .describe('配合 shot，一次返回该候选最多 10 秒的时间点画面、原声、预检和相似经验。按 next 继续。'),
      continuity: z.boolean().optional(),
      performance: z.boolean().optional(),
      topics: z
        .array(z.enum(topics))
        .max(topics.length)
        .optional()
        .describe(
          '按需附带导演专题。美术参考与画面设计选 visual-design，实图复核选 art-review，写实生图选 image-realism，电影创作与终剪选 film-production，表演可选 microacting、skin-realism、performance-review。与 screen 分开请求。',
        ),
    }),
  ),
  record_take_review: tool(
    'write',
    '记录某条视频的表演与原声观察，可建议取用区间（原片秒数，右端不含）。不会代审或更改剪辑。',
    z.object({
      ...sid,
      take: key,
      recommendation: z.enum(['use', 'trim', 'retake', 'check']),
      performance: message,
      lesson: lesson
        .nullable()
        .optional()
        .describe('原片问题和下一次只改的因素。at 为证据秒数。写入项目导演记忆，不代表人工认可。'),
      observations: observations
        .optional()
        .describe('分项评片，记录原片秒数、可见或可听事实、建议。省略保留，空对象清除。'),
      sound: message,
      range: z.object({ start: z.number().nonnegative(), end: z.number().positive() }).strict().optional(),
    }),
  ),
  repair_transition: tool(
    'generate_video',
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
  analyze_motion: tool(
    'read',
    '按 24 fps 查找硬切和短暂全暗 wipes，返回建议区间和当前页关键姿态图，每行一镜。核对是否真正遮满，快速移物也会触发切点。帧号从零起，含 start 不含 end。单次最多 60 秒，可分页。',
    z.object({
      ...ver,
      source: key,
      start: frame.default(0),
      end: frame.optional(),
      offset: z.number().int().min(0).default(0),
      sensitivity: z.number().min(0.5).max(2).default(1),
    }),
  ),
  prepare_motion: tool(
    'write',
    '按核实的原片区间追加一镜。动作戏先看 analyze_motion 的 wipes，确认遮挡再拆拍。people 顺序决定 S1、S2。beats 按原片绝对帧标发力、接触或避让、落地等并写英文动作，foreground 只描述前景横移。只准备素材，不生成或审核。',
    z.object({
      ...ver,
      source: key,
      start: frame,
      end: frame,
      title: title.optional(),
      description: text.optional(),
      english: text.optional(),
      people: z.array(motionPerson).max(6).default([]),
      mode: z.enum(['auto', 'reference', 'frames']).default('auto'),
      anchors: z.boolean().optional().describe('多参考加起落构图图，默认多人、远景或高速时启用'),
      wide: z.boolean().default(false),
      focus: region.optional().describe('远景或接触部位的放大检查区域，归一化坐标'),
      keyframes: z.array(frame).max(8).optional().describe('AI 认出的原片接触、反应等绝对帧号'),
      beats: z
        .array(
          z
            .object({
              frame,
              phase: z.enum(phases),
              english: z
                .string()
                .trim()
                .min(1)
                .max(140)
                .regex(/^[\x20-\x7e]+$/)
                .describe('简短英文动作，S1、S2 对应 people，避免在遮挡前写出后半招'),
            })
            .strict(),
        )
        .max(6)
        .optional()
        .describe('按严格递增的原片绝对帧排列。同帧的动作合在一条。'),
      foreground: z
        .enum(['left', 'right'])
        .optional()
        .describe('前景物体在屏幕上移向哪一侧，独立于人物与摄影机方向'),
      model: inputs.shape.model,
      seed: inputs.shape.seed,
    }),
  ),
  inspect_motion: tool(
    'read',
    '按同一动作进度对照无声引导与候选。上排引导，下排生成。可指定原片绝对帧号 center 连看接触前后，focus 放大局部。风险仅供复看。',
    z.object({ ...sid, take: key.optional(), center: frame.optional(), focus: region.optional() }),
  ),
  inspect_pose: tool(
    'read',
    'CPU 检测同一人物在动作引导与候选中的关节，预览姿态校正和移动遮罩。上排引导、中排原候选、下排为拟送 H3 的底片和遮罩。低置信度时请缩短范围或补定位。不会生成视频。',
    z.object({ ...sid, pose, quality: set(qualities).default('standard'), center: frame.optional() }),
  ),
  inspect_video: tool(
    'read',
    '逐帧审片，独立读取项目视频，不需动作引导。take 或 asset 二选一。默认按原生帧顺序，省略 fps 可逐帧精审，8 或 12 fps 快看。秒或帧区间二选一，含起点、不含终点。图片依 frames 和 times 排列。续页传 offset=next 并移除 at，保留其余参数。',
    z.object({
      ...ver,
      take: key.optional().describe('项目内视频候选 ID，可配合 shot 校验归属'),
      asset: key.optional().describe('项目视频素材 ID，无需已选片或绑定镜头'),
      shot: key.optional(),
      start: z.number().nonnegative().optional().describe('原片起点，单位秒'),
      end: z.number().positive().optional().describe('原片终点，单位秒，不包含该时间点'),
      startFrame: z.number().int().nonnegative().optional().describe('原生帧号，从 0 开始'),
      endFrame: z.number().int().positive().optional().describe('结束原生帧号，不含该帧'),
      fps: z.number().min(0.1).max(60).optional().describe('抽样帧率，不补帧。省略保留全部原生帧'),
      at: z
        .number()
        .nonnegative()
        .optional()
        .describe('首次定位到指定秒数附近的一页，与非零 offset 互斥，续页时移除此项'),
      format: z.enum(['jpeg', 'png']).default('jpeg').describe('PNG 避免预览缩放后的有损压缩，单页可能更少'),
      shortSide: z.number().int().min(96).max(720).default(320).describe('预览短边上限，长边最多 1280 像素'),
      includeAudio: z
        .boolean()
        .default(true)
        .describe('首页或按 at 定位时附原声，最多 10 秒，后续用 inspect_voice 续听'),
      pageSize: z.number().int().min(1).max(12).default(12),
      offset: z.number().int().nonnegative().default(0).describe('所选区间内的采样偏移，续页传上次的 next'),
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
  inspect_music: tool(
    'read',
    '读取 MV、候选和 ACE 状态。原曲换词单独传 source=项目素材 ID，可附 anchors 校准，读取转谱环境、relyric 句长和重音建议，不会启动任务。传 intent={kind,duration,provider:"auto"} 按用途、时长、授权和连接检查推荐 route.tool。checkSound 可单查 Sound。只探测连接，不提交描述或生成。传 asset 估算节拍。',
    z.object({
      ...pid,
      asset: key.optional(),
      source: key.optional(),
      anchors,
      checkTranscription: z.boolean().optional().describe('仅检查本机转谱环境，传 source 时自动检查'),
      intent: audioIntent.optional(),
      checkSound: z.boolean().optional(),
    }),
  ),
  generate_sound: tool(
    'generate_sound',
    '通过本机已登录的 Codex 调用 ChatGPT Sound 制作纯音乐、环境声或音效，0.1–180 秒。先用 inspect_music 选路。仅提交描述、类别、时长、BPM 和种子。用 list_jobs 取进度，完成后 inspect_voice 试听。不要重复调用或自行换工具。',
    soundRequest,
  ),
  recover_sound: tool(
    'generate_sound',
    '仅当 list_jobs 的 sound.recoverable 为真时，凭镜织 job 恢复原 Sound 结果。不会再生成，不能传云端任务号。',
    z.object({ ...pid, job: key, revision: z.number().int().positive() }),
  ),
  generate_music: tool(
    'generate_music',
    '用本机 ACE Music Flash 排队创作一首原创音乐。歌词留空为器乐。list_jobs 跟踪，成功后用 inspect_voice 试听。仅追加候选，不代替用户审核。',
    musicRequest,
  ),
  relyric_music: tool(
    'generate_music',
    '用用户提供的本项目音视频换词。先 inspect_music(source)。mode=analyze 仅本地提取音轨，用 MERT 与 SheetSage2 转谱，list_jobs 成功后取 inspect_music(source).relyric.guide。按 shotweave-relyric 技能自主填词，再以 mode=sing 和完整新 lyrics 交本机 ACE 演唱。可选 anchors、diction。只追加候选，原音轨会保存在本机 ACE 曲库。',
    relyricRequest,
  ),
  edit_music: tool(
    'write',
    '设置 MV 主音乐、附加轨、歌词、BPM、第一拍 offset 秒、每镜 beats 拍和结构。先 get_project，数组整体替换，保留省略项。不能代审。',
    musicEdit,
  ),
  create_mv_shots: tool(
    'write',
    '先 inspect_music 预览，再按同一 revision 从现有画面末尾追加 MV 分镜。主音乐需人工通过。后续按 edit_shot、inspect_prompt、generate_shot 拍摄。',
    musicApply,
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
    '核对原文、实际素材、预算、video.pose 重绘及 video.continuity 接戏计划。quality、pose 或 continuity 与 generate_shot 保持一致。',
    z.object({
      ...sid,
      retake: retake
        .optional()
        .describe(
          '以已评为 retake 的原候选为基准，锁定参考、画幅、权重和时长，只改 prompt 或 seed。先核对预算及原文。',
        ),
      image: z.boolean().default(false),
      target: target.optional(),
      quality: set(qualities)
        .optional()
        .describe('与 generate_shot 相同。新人物多参考默认 large，按项目画幅输出。'),
      pose: pose.optional(),
      continuity,
      inference,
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
    'generate_image',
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
    'generate_image',
    '领取生图任务，获得备注、参考图路径、上下文、lease 和回填入口。Codex 默认使用内置 image_gen，其他客户端用用户已授权的生图 API。',
    z.object({
      ...pid,
      task: key,
      provider: z.enum(['codex_imagegen', 'client_api']).optional(),
      waitSeconds: z.number().int().min(0).max(40).default(0),
    }),
  ),
  complete_image_task: tool(
    'generate_image',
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
    'generate_image',
    '缺少内置 image_gen、生成失败或权限不足时报告原因，用户可重试。',
    z.object({ ...task, message }),
  ),
  heartbeat_image_task: tool('generate_image', '为本次认领续期 20 分钟。', z.object(task)),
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
    '读取用户备注、待看样 unreviewedTakes、预算 directorBudget、补拍建议 retakeQueue、待处理生图任务 imageTasks 和定稿角色。requestsOnly 可省略完整剧本。对可领取任务用 claim_image_task。',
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
    'generate_video',
    '所有 H3 视频、多参考 NVFP4、姿态局部重绘和超分通过此工具入队。局部重绘先 inspect_pose。长镜头用 continuity.mode=long，多帧续拍用 extend。先 inspect_prompt，再带 revision、expectedPrompt 与相同参数提交。用 list_jobs 跟踪，禁止另起脚本代跑。',
    z.object({
      ...sid,
      retake: retake
        .optional()
        .describe(
          '智能补拍。需用户在项目开启预算，并与 inspect_prompt 同一 retake、revision、expectedPrompt。仅追加候选。',
        ),
      kind: set(['video', 'enhance']),
      pose: pose.optional(),
      continuity,
      inference,
      expectedPrompt: text.optional().describe('视频提交前核对 inspect_prompt 的原文，变更时拒绝提交'),
      seeds: z
        .array(z.number().int().min(0).max(4294967295))
        .min(1)
        .max(4)
        .optional()
        .describe('明确授权多候选时传不同种子，串行生成，只添加候选，不改变选片'),
      upscaler: z
        .enum(['sr', 'relay', 'seedvr', 'refvsr'])
        .optional()
        .describe('超分仅用于 enhance，默认 sr。refvsr 需参考图和高清细节提示'),
      referenceImages: z.array(key).min(1).max(4).optional(),
      detailPrompt: z.string().trim().min(1).max(4000).optional(),
      quality: set(qualities)
        .optional()
        .describe(
          '新人物多参考默认 large，2.39:1 为 1920×800。已有选片优先沿用原生成尺寸，其他默认 standard。wide 为横版 1536×864 或竖版 864×1536。',
        ),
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
    '查询镜织统一队列，返回进度、阶段、视频权重、路径、预算、可用的采样步数、显卡负载与结果 ID。Sound 与本机分别排队，sound.recoverable 表示可查询原任务。includeImages 同时列出等待领取和制作中的客户端图片任务。',
    z.object({
      job: key.optional(),
      includeImages: z.boolean().optional(),
      compare: z
        .array(key)
        .length(2)
        .optional()
        .describe('按 A、B 顺序传同一分镜两个已完成的视频任务 ID。核对同条件耗时、显存和变量。'),
    }),
  ),
  // The project and actual required scope are resolved from the stored job in actions.ts.
  cancel_job: tool(
    'generate_video',
    '取消 AI 提交的任务，按原任务类型检查权限。取消 Sound 只会停止本机接收，云端可能仍在处理。',
    z.object({ job: key }),
  ),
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
    ace: z.string().trim().max(500),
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
export const rightsSchema = z
  .array(z.enum(projectScopes, { error: '项目权限选项无效，请刷新工作台后重新选择。' }))
  .max(projectScopes.length)
  .refine((rights) => new Set(rights).size === rights.length, '项目权限不能重复')
  .transform((rights) => projectScopes.filter((scope) => rights.includes(scope)))
export type ToolName = keyof typeof tools
const projectSelection = { ...pid, revision: z.number().int(), storage: key }
const deletionOptions = { confirm: z.literal(true), deleteExports: z.boolean().default(false) }
const social = z.enum(channels)
const copy = z.strictObject({
  title: z.string().max(200),
  body: z.string().max(4000),
  tags: z.string().max(500),
})
const publishTarget = { ...pid, film: key }
const publishDraft = {
  ...publishTarget,
  revision: z.number().int().nonnegative(),
  draft: copy.extend({
    channels: z
      .array(social)
      .max(channels.length)
      .refine((a) => new Set(a).size === a.length),
    overrides: z.partialRecord(social, copy.partial()),
    mode: z.enum(['submit', 'prepare']),
    ai: z.boolean(),
    rights: z.enum(['original', 'manual']),
    category: z.string().max(36),
    cover: key.optional(),
    covers: z
      .partialRecord(
        z.enum(coverSlots),
        z
          .strictObject({
            id: key,
            original: key.optional(),
            framing: z
              .strictObject({
                ratio: z.enum(Object.keys(coverSizes) as [CoverRatio, ...CoverRatio[]]),
                x: level,
                y: level,
                zoom: z.number().min(1).max(3),
              })
              .optional(),
          })
          .nullable(),
      )
      .optional(),
  }),
}
export const uiOnly = {
  art_options: z.strictObject({
    ...workflowRevision,
    autoCheck: z.boolean(),
    retries: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  }),
  art_disable: z.strictObject(workflowRevision),
  art_library: z.strictObject({
    ...workflowRevision,
    libraryRevision: z.number().int().nonnegative(),
    style: profileSchema.optional(),
    remove: key.optional(),
    replace: key.optional(),
  }),
  art_analyze: z.strictObject({ ...workflowRevision, assets: z.array(key).min(1).max(4) }),
  art_check: z.strictObject({ ...artTarget, revision: workflowRevision.revision }),
  art_manual: z.strictObject({
    ...artTarget,
    revision: workflowRevision.revision,
    evidence: z.string().trim().min(4).max(600),
  }),
  review_workflow: z.strictObject({
    ...workflowRevision,
    keys: z.array(z.string().min(1).max(200)).min(1).max(2000),
    decision: z.enum(['approved', 'changes', 'pending']),
    note: z.string().trim().max(1600).default(''),
  }),
  decide_workflow: z.strictObject({ ...workflowRevision, accept: z.boolean() }),
  publish_state: z.strictObject(publishTarget),
  publish_draw_cover: z
    .strictObject({
      ...publishTarget,
      filmRevision: z.number().int().nonnegative(),
      batch: key,
      channels: z
        .array(social)
        .min(1)
        .max(channels.length)
        .refine((v) => new Set(v).size === v.length),
      prompt: z.string().trim().min(1).max(1600),
      headline: z
        .string()
        .trim()
        .max(60)
        .regex(/^[^\r\n]*$/),
      reference: key.optional(),
      watchFilm: z.boolean().optional(),
      useCast: z.boolean().optional(),
      biliRatio: z.enum(biliRatios).optional(),
      revise: key.optional(),
      confirm: z.literal(true),
    })
    .refine((v) => !v.watchFilm || !v.reference, '由 Codex 设计或手动指定参考图，请选择一种方式')
    .refine((v) => !v.useCast || v.watchFilm, '仅自动设计可读取本片已确认的定妆照')
    .refine(
      (v) => !v.revise || (!v.watchFilm && !v.reference && !v.headline && v.channels.length === 1),
      '一次只能调整一张已有封面',
    ),
  publish_cancel_cover: z.strictObject({ ...publishTarget, task: key }),
  publish_connect: z.strictObject({ channel: social }),
  publish_cover: z.strictObject({ ...publishTarget, jpeg: z.string().min(12).max(3000000) }),
  publish_save: z.strictObject(publishDraft),
  publish_preview: z.strictObject({ ...publishDraft, filmRevision: z.number().int().nonnegative() }),
  publish_start: z.strictObject({ ...publishTarget, ticket: key, confirm: z.literal(true) }),
  publish_action: z.strictObject({
    ...publishTarget,
    id: key,
    action: z.enum(['view', 'manage', 'cancel', 'sent', 'notSent']),
    confirm: z.literal(true).optional(),
  }),
  director_budget: z.strictObject({
    ...pid,
    revision: z.number().int(),
    limit: z.number().int().min(0).max(3),
    minutes: z.number().int().min(1).max(180),
  }),
  director_memory: z.strictObject({
    ...pid,
    revision: z.number().int(),
    libraryRevision: z.number().int(),
    entry: lesson.optional(),
    remove: key.optional(),
  }),
  start_imagegen: z.union([
    z.strictObject({ ...pid, revision: z.number().int(), task: key }),
    z.strictObject({
      ...pid,
      revision: z.number().int(),
      shot: key.optional(),
      target: z.enum(['first', 'last', 'reference', 'portrait']),
      role: role.optional(),
      note: message,
      source: key.optional(),
    }),
  ]),
  delete_takes: z.strictObject({
    ...projectSelection,
    shot: key,
    takes: z.array(key).min(1),
    clearCurrent: key.optional(),
    confirm: z.literal(true),
  }),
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
  withdraw_assessment: z.union([
    z.strictObject({ ...pid, revision: z.number().int(), batch: z.string().min(1).max(80) }),
    z.strictObject({ ...pid, revision: z.number().int(), shot: key, request: key }),
  ]),
  codex_relyric: codexRelyric,
  music_wave: z.strictObject({ ...pid, asset: key }),
  leave_mv: z.strictObject({ ...pid, revision: z.number().int() }),
  switch_project: z.object({ ...pid, fromCover: z.boolean().optional() }),
  project_history: z.strictObject({ project: key.optional() }),
  rename_project: z.strictObject({ ...projectSelection, title }),
  delete_project: z.strictObject({ ...projectSelection, ...deletionOptions }),
  delete_projects: z.strictObject({
    projects: z.array(z.strictObject(projectSelection)).min(1),
    ...deletionOptions,
  }),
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
