import type { Project, Shot } from './types'

export const profileFields = {
  color: '色调与明暗',
  lighting: '光源与反射',
  composition: '构图与空间',
  camera: '视角与景深',
  material: '材质与触感',
  avoid: '避免出现',
  video: 'H3 英文风格提示',
} as const
export const stagingFields = {
  focus: '视觉重点',
  placement: '位置与遮挡',
  action: '动作与接触',
  light: '本镜光线',
  camera: '机位与景深',
  video: 'H3 英文调度',
} as const
export type ArtProfile = { name: string; palette: string[] } & Record<keyof typeof profileFields, string>
export type Staging = Partial<Record<keyof typeof stagingFields, string>>
export type SavedStyle = { id: string; at: string; style: ArtProfile }
export const errorLabels = {
  identity: '人物身份',
  anatomy: '手部或肢体',
  blocking: '站位或遮挡',
  contact: '接触与受力',
  story: '剧情事实',
  material: '材质失真',
  lighting: '光源矛盾',
  palette: '色调偏离',
  framing: '构图或裁切',
  continuity: '前后不连贯',
}
export type ArtIssue = keyof typeof errorLabels
export type Finding = {
  verdict: 'pass' | 'fix' | 'uncertain'
  issues: ArtIssue[]
  evidence: string
  fix: string
}
export type ArtReview = Finding & {
  actor: 'agent' | 'worker' | 'human'
  asset: string
  shot?: string
  at: string
  fingerprint: string
}
export type ArtPlan = { style: ArtProfile; autoCheck: boolean; retries: 0 | 1 | 2; reviews: ArtReview[] }
function preset(
  name: string,
  palette: string,
  color: string,
  lighting: string,
  composition: string,
  camera: string,
  material: string,
  avoid: string,
  video: string,
): ArtProfile {
  return { name, palette: palette.split(' '), color, lighting, composition, camera, material, avoid, video }
}
export const presetsArt = {
  film: preset(
    '电影级真人实拍',
    '#242D32 #786552 #C99776 #D6CDB6',
    '低饱和环境，保留肤色和阴影细节',
    '现场主光明确，反射来自邻近墙面和衣料',
    '用前景遮挡表现空间，给视线留出方向',
    '眼平机位，近眼清晰，焦点自然过渡',
    '眼睑湿润，面颊与鼻翼质地不同，衣摆因重量下垂',
    '蜡皮、假毛孔、无来源轮廓光',
    'Live-action photography, motivated soft light, lifelike skin and weighted cloth.',
  ),
  east: preset(
    '东方仙侠',
    '#132E32 #657A6D #AC9F7D #ECE3CE',
    '石青、松烟与素绢，铜色点睛',
    '天光在石阶与雾面散射，法器只照亮邻近表面',
    '用廊柱、人物、远峰叠出深度，空白留给动作',
    '沿人物目光入景，近处衣领清楚，远景自然隐入薄雾',
    '丝绸有经纬与垂坠，磨旧铜饰有局部反光',
    '塑料盔甲、全身发光、无层次浓雾',
    'Misty mountain depth, restrained jade tones, woven silk and aged brass.',
  ),
  couture: preset(
    '高级时尚摄影',
    '#231F23 #796167 #D1AD96 #F6F0E8',
    '中性背景衬托主色，保护肤色层次',
    '大面积柔光塑形，用暗面收住下颌',
    '轮廓完整，背景边缘避开头饰',
    '略偏轴中近景，衣领与近眼同在清晰范围',
    '缎面高光顺褶皱移动，保留肌肤细节',
    '过度磨皮、身体拉伸、硬剪影',
    'Editorial portrait, soft directional light, sculpted fabric and natural skin.',
  ),
  epic: preset(
    '史诗奇幻',
    '#161F32 #47586C #B47541 #F3D6A0',
    '冷暗环境中保留少量暖色视觉中心',
    '低角度侧光穿过空间，远近体积光有衰减',
    '用人物、建筑和远山逐层说明尺度',
    '低位宽景，保留地平线与主体轮廓',
    '岩石粗糙且有风化层，金属与皮革高光不同',
    '满屏粒子、泛白光晕、缺少尺度参照',
    'Epic scale, layered silhouettes, raking light and tactile weathered surfaces.',
  ),
  live: preset(
    '演唱会现场',
    '#211C2A #6D2343 #378793 #F7C593',
    '深色舞台、冷青背景与受控暖色面光',
    '追光照到人物和道具，逆光只在光束所及处出现',
    '舞台前沿、主唱与观众分层，双手和话筒完整入画',
    '观众席长焦或侧台中景，焦点贴近表演者',
    '汗光随转头变化，绣线、金属网罩分别受光',
    '无来源光环、手部被切断、过曝屏幕',
    'Live concert photography, natural follow spot, layered audience and stage haze.',
  ),
}
export function stylePrompt(style: ArtProfile) {
  return [
    '美术方向 · ' + style.name,
    '色板 ' + style.palette.join(' '),
    ...Object.entries(profileFields).flatMap(([key, label]) => {
      const value = style[key as keyof typeof profileFields]
      return key !== 'video' && value ? [label + ' · ' + value] : []
    }),
  ].join('\n')
}
export function shotArtText(s?: Shot, includeVideo = true) {
  return Object.entries(stagingFields)
    .flatMap(([key, label]) => {
      if (key === 'video' && !includeVideo) return []
      const value = s?.art?.[key as keyof Staging]
      return value ? [label + ' · ' + value] : []
    })
    .join('\n')
}
export function artPrompt(p: Project, s?: Shot) {
  if (!p.art) return ''
  return [
    stylePrompt(p.art.style),
    shotArtText(s, false),
    '本镜明确的位置、动作和光向优先。色板仅作配色参考，画面内不印色卡、文字说明或色号。',
  ]
    .filter(Boolean)
    .join('\n')
}
export function artWarnings(p: Project, s: Shot) {
  if (!p.art) return []
  const warnings: string[] = []
  const a = s.art ?? {}
  const text = [
    s.description,
    s.english,
    s.acting?.blocking,
    a.focus,
    a.action,
    a.placement,
    a.light,
    a.camera,
    a.video,
  ].join(' ')
  const contact = /牵|握|扯|抓|递|拉住|揽|拥抱|\b(grabs?|holds?|holding|hand over|grasps?)\b/iu.test(text)
  if (!a.focus && !s.description && !s.english) warnings.push('写清本镜最先看到谁、在做什么。')
  if ((s.roles?.length || 0) > 1 && !a.placement && !s.acting?.blocking)
    warnings.push('多人同框，请核对画面左右、遮挡关系与视线。')
  if (contact && !a.action && !s.acting?.blocking) warnings.push('涉及接触，请写清哪只手、接触点和承重顺序。')
  if (contact && /面部特写|眼部特写|只拍脸|extreme close[- ]up of (?:the )?(?:eyes|face)/iu.test(text))
    warnings.push('近距离脸部特写可能截掉手和道具，请核对画幅能否交代接触点。')
  if (/俯拍|俯视|top[- ]down|high angle/iu.test(text) && /仰拍|仰视|low angle/iu.test(text))
    warnings.push('同时提到俯拍和仰拍，请核对是同一个机位还是有明确的运镜过程。')
  if (/浅景深|shallow (?:depth|focus)/iu.test(text) && /全景深|深景深|远近都清晰|deep focus/iu.test(text))
    warnings.push('前后景清晰范围存在两种要求，请明确焦点和景深变化的时机。')
  if (/--(?:ar|stylize|sref|chaos|v|style)\b/iu.test(text))
    warnings.push('请把平台参数换成可见的构图和受光约束。')
  if (a.video && (!/^[a-zA-Z0-9 ,.'()/-]*$/.test(a.video) || a.video.includes('--')))
    warnings.push('H3 调度请写简短英文，去掉平台参数。')
  if (s.prompt.trim() && (p.art.style.video || a.video))
    warnings.push('手写视频原文保留，全片风格与英文调度不会自动追加到手写原文。')
  return warnings
}
