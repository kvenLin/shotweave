import { z } from 'zod'
import { errorLabels } from './art-model'
const line = z.string().trim().min(1).max(320)
const cue = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^(?!.*--)[a-zA-Z0-9 ,.'()/-]*$/, 'H3 提示请用一行简短英文，留空可跳过视频注入')
export const profileSchema = z.strictObject({
  name: z.string().trim().min(1).max(56),
  palette: z
    .array(z.string().regex(/^#[0-9a-fA-F]{6}$/))
    .min(3)
    .max(6),
  color: line,
  lighting: line,
  composition: line,
  camera: line,
  material: line,
  avoid: z.string().trim().max(320),
  video: cue(220),
})
const note = z.string().trim().max(380).optional()
export const stagingSchema = z.strictObject({
  focus: note,
  placement: note,
  action: note,
  light: note,
  camera: note,
  video: cue(200).optional(),
})
const issues = Object.keys(errorLabels) as [keyof typeof errorLabels, ...(keyof typeof errorLabels)[]]
export const findingSchema = z
  .strictObject({
    verdict: z.enum(['pass', 'fix', 'uncertain']),
    issues: z.array(z.enum(issues)).max(10),
    evidence: z.string().trim().min(4).max(700),
    fix: z.string().trim().max(420),
  })
  .refine(
    (r) =>
      r.verdict === 'pass'
        ? !r.issues.length && !r.fix
        : (r.verdict === 'uncertain' || r.issues.length > 0) && !!r.fix,
    { message: '通过时不应包含问题，需返工请写缺陷和修正要求，看不清请写复核建议' },
  )
const short = { type: 'string' }
const schema = (properties: Record<string, object>) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  required: Object.keys(properties),
})
export const visionStyleSchema = schema({
  name: short,
  palette: { type: 'array', items: short },
  color: short,
  lighting: short,
  composition: short,
  camera: short,
  material: short,
  avoid: short,
  video: short,
})
export const visionFindingSchema = schema({
  verdict: { type: 'string', enum: ['pass', 'fix', 'uncertain'] },
  issues: { type: 'array', items: { type: 'string', enum: issues } },
  evidence: short,
  fix: short,
})
