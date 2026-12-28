import { z } from 'zod'
import { audioKinds, providers } from './audio-route'

const id = z.string().uuid()
const revision = z.number().int().positive()
const project = { project: id, revision }
const position = z.number().min(0).max(3600)
const gain = z.number().min(0).max(1)
const bpm = z.number().min(40).max(240)
const lyrics = z.string().max(24000)
const visual = z
  .string()
  .trim()
  .max(1000)
  .regex(/^[^<>|\r\n\u3400-\u9fff]*$/, '请使用单行英文画面描述')
export const musicRequest = z.object({
  ...project,
  name: z.string().trim().min(1).max(80).optional().describe('可选的项目内候选名，不参与生成'),
  caption: z.string().trim().min(1).max(1600),
  lyrics: lyrics.max(12000).default(''),
  duration: z.number().int().min(2).max(600),
  seed: z.number().int().min(0).max(4294967295).optional(),
  bpm: bpm.int().optional(),
})
export const audioIntent = z.strictObject({
  provider: z.enum(providers).default('auto'),
  kind: z.enum(audioKinds),
  duration: z.number().min(0.1).max(600).multipleOf(0.1),
})
export const soundRequest = z.object({
  ...project,
  name: musicRequest.shape.name,
  caption: musicRequest.shape.caption.describe('听感描述，不含剧本、个人信息或歌词。只生成非语音音频。'),
  kind: z.enum(['instrumental', 'effect', 'ambience']).default('instrumental'),
  duration: z.number().min(0.1).max(180).multipleOf(0.1),
  seed: musicRequest.shape.seed,
  bpm: musicRequest.shape.bpm,
})
const source = id.describe('用户指定的本项目音频或带声音的视频素材 ID')
export const anchors = z
  .array(
    z.strictObject({
      at: z.number().nonnegative().max(600),
      count: z.number().int().min(0).max(64),
    }),
  )
  .min(1)
  .max(200)
  .optional()
  .describe('可选。用户提供的逐行起点秒数与目标字数，空行 0 标记停唱。')
const diction = z
  .array(
    z.strictObject({
      word: z
        .string()
        .trim()
        .min(1)
        .max(16)
        .regex(/^[\p{L}]+$/u),
      sing: z
        .string()
        .trim()
        .min(1)
        .max(16)
        .regex(/^[\p{L}]+$/u),
    }),
  )
  .max(24)
  .optional()
  .describe('同字数的读音替换，仅影响演唱，保留展示词稿')
const songFields = {
  ...project,
  source,
  anchors,
  diction,
  name: musicRequest.shape.name,
  seed: musicRequest.shape.seed,
  caption: musicRequest.shape.caption
    .optional()
    .describe('可选，演唱与配器提示，不覆盖转谱所得速度、拍号与调性'),
}
export const relyricRequest = z.strictObject({
  ...songFields,
  mode: z.enum(['analyze', 'sing']),
  lyrics: lyrics.trim().min(1).max(12000).optional(),
})
// Only the workbench may open a new Codex account session. An MCP client
// writes its own lyrics using the skill and passes them through mode=sing.
export const codexRelyric = z.strictObject({
  ...songFields,
  mode: z.enum(['draft', 'auto']),
  brief: z.string().trim().min(1).max(1600),
})
export type RewriteInput =
  | Omit<z.infer<typeof relyricRequest>, 'project' | 'revision'>
  | Omit<z.infer<typeof codexRelyric>, 'project' | 'revision'>

export const musicEdit = z.object({
  ...project,
  master: id.optional().describe('本项目主音频 ID。更换时使用新音频的歌词和 BPM，重置音轨及结构'),
  gain: gain.min(0.01).optional(),
  sourceGain: gain.optional().describe('所有视频原声的混合系数，默认 0'),
  guide: z.boolean().optional().describe('独立 Tela 以主音乐切片作为 --audio 输入。无口型同步保证'),
  lyrics: lyrics.optional().describe('原创或授权文本，支持 LRC 时间和 [Verse]、[Chorus] 段落'),
  bpm: bpm.optional(),
  offset: position.max(60).optional(),
  beats: z.number().int().min(1).max(64).optional(),
  split: z.enum(['beats', 'lyrics', 'sections']).optional(),
  visual: visual.optional(),
  sections: z
    .array(
      z.strictObject({
        at: position,
        label: z.string().trim().min(1).max(60),
        english: visual.optional(),
      }),
    )
    .max(300)
    .optional(),
  tracks: z
    .array(
      z.strictObject({
        asset: id,
        at: position,
        gain,
        muted: z.boolean(),
      }),
    )
    .max(8)
    .optional(),
})
export const musicApply = z.object({
  ...project,
  mode: z.enum(['text', 'frames', 'reference']).default('text'),
  image: id.optional().describe('首帧或多参考的起始图片，之后可逐镜编辑'),
})
