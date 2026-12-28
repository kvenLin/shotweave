// Shared by the workbench and the read-only agent preview. Routing happens before
// any submission. Once a provider accepts a job the queue never changes it.
export const audioKinds = ['instrumental', 'vocals', 'effect', 'ambience'] as const
export const providers = ['auto', 'sound', 'ace'] as const
export type AudioKind = (typeof audioKinds)[number]
export type Provider = (typeof providers)[number]
export type Intent = { provider: Provider; kind: AudioKind; duration: number }
export type SoundBrief = {
  kind: Exclude<AudioKind, 'vocals'>
  name?: string
  caption: string
  duration: number
  bpm?: number
  seed?: number
}
export type SoundSource = SoundBrief & { continuation: boolean; job: string }
export const audioLabels = {
  instrumental: '纯音乐',
  vocals: '演唱',
  effect: '音效',
  ambience: '环境声',
} as const
type Access = { allowed: boolean; ready?: boolean }
export function aceReady(ace?: Awaited<ReturnType<typeof import('./ace').inspectAce>>) {
  return (
    ace &&
    !ace.error &&
    (ace.service ? ace.service.local && (ace.service.warming || ace.service.ready) : ace.installed)
  )
}
type Selection = {
  provider: Exclude<Provider, 'auto'>
  tool: 'generate_sound' | 'generate_music'
  ready: boolean
  reason: string
}
// A reference melody cannot be routed to Sound or to an unconditioned song.
export function selectRelyric(
  ace: Awaited<ReturnType<typeof import('./ace').inspectAce>>,
  allowed: boolean,
  cached = false,
) {
  const issue = !allowed
    ? '请在「AI 接入」开启本项目的本地音乐生成权限。'
    : !aceReady(ace)
      ? '未检测到可用的本机 ACE Music Flash，请检查服务和 CLI。'
      : !cached && ace.transcription?.ready === false
        ? '请先安装或启用 MERT 与 SheetSage2 转谱环境。'
        : ''
  return {
    provider: 'ace',
    tool: 'relyric_music',
    ready: !issue,
    reason: issue || (cached ? '已找到本项目曲谱，可直接填词。' : '原曲由本机 ACE 转谱并演唱。'),
  } as const
}
export function selectAudio(intent: Intent, available: { sound: Access; ace: Access }): Selection {
  const { kind, duration } = intent
  const { sound, ace } = available
  const fx = kind === 'effect' || kind === 'ambience'
  const canUseAce = !fx && duration >= 2 && duration <= 600 && Number.isInteger(duration)
  const canUseSound =
    kind !== 'vocals' && duration >= 0.1 && duration <= 180 && Number.isInteger(duration * 10)
  const localFirst =
    kind === 'vocals' ||
    duration > 180 ||
    ((!sound.allowed || (sound.ready === false && ace.ready === true)) && ace.allowed && canUseAce)
  const engine = intent.provider === 'auto' ? (fx ? 'sound' : localFirst ? 'ace' : 'sound') : intent.provider
  if (engine === 'sound') {
    const result = { provider: 'sound', tool: 'generate_sound' } as const
    const issue =
      kind === 'vocals'
        ? 'Sound 不生成演唱，请选择本机 ACE。'
        : !canUseSound
          ? 'Sound 单次支持 0.1–180 秒，精确到 0.1 秒。'
          : !sound.allowed
            ? '请在「AI 接入」开启本项目的 ChatGPT Sound 权限。'
            : sound.ready === false
              ? 'Sound 暂不可用，请在 Codex 中检查插件与登录。'
              : ''
    return {
      ...result,
      ready: !issue,
      reason:
        issue ||
        (fx ? '环境声与音效由 Sound 制作，不占用本机显卡。' : '纯音乐优先选用 Sound，可与本机视频任务并行。'),
    }
  }
  const result = { provider: 'ace', tool: 'generate_music' } as const
  const issue = fx
    ? '本机 ACE 负责音乐与演唱，音效和环境声请选 Sound。'
    : !canUseAce
      ? 'ACE 支持 2–600 秒的整数时长。'
      : !ace.allowed
        ? '请在「AI 接入」开启本项目的本地音乐生成权限。'
        : ace.ready === false
          ? '本机 ACE 未就绪，请检查安装路径与服务。'
          : ''
  return {
    ...result,
    ready: !issue,
    reason:
      issue ||
      (kind === 'vocals'
        ? '使用本机 ACE 按原创歌词演唱。'
        : duration > 180
          ? '超过 Sound 单次时长，使用本机 ACE。'
          : intent.provider === 'auto'
            ? '当前可用的音乐工具为本机 ACE，描述留在本机。'
            : '使用本机 ACE，描述不会发送到 Sound。'),
  }
}
