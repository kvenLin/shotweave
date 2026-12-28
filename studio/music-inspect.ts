import { inspectAce } from './ace-service'
import { aceReady, selectAudio, selectRelyric, type Intent } from './audio-route'
import { guard } from './base'
import { inspectSound } from './codex-sound'
import { audioAsset, planMusic } from './music'
import { analyzeBeat } from './music-media'
import type { Anchor } from './relyrics/score'
import { inspectRelyric } from './relyrics/source'
import { hasRight, type Project } from './types'

type Query = {
  checkTranscription?: boolean
  source?: string
  anchors?: Anchor[]
  intent?: Intent
  asset?: string
  checkSound?: boolean
}

export async function inspectMusic(a: Query, initial: Project, agent: boolean, current: () => Project) {
  guard(!a.anchors || a.source, '校准时间表需要原曲素材')
  guard(
    !a.source || (!a.intent && !a.asset && a.checkSound === undefined),
    '原曲换词单独指定 source，不同时检查 Sound 或估算节拍',
  )
  const { intent } = a
  const canCheck = (project: Project) => !agent || hasRight(project.rights, 'generate_sound')
  const check =
    canCheck(initial) &&
    (a.checkSound ??
      (!!intent && intent.provider !== 'ace' && intent.kind !== 'vocals' && intent.duration <= 180))
  const [ace, estimate, connection] = await Promise.all([
    inspectAce(!!a.source || !!a.checkTranscription),
    a.asset ? analyzeBeat(initial, a.asset) : undefined,
    check ? inspectSound() : undefined,
  ])
  // An import or a human review can finish during the device probe. Refresh
  // both the read permit and the project snapshot, never the write revision.
  const p = current()
  if (a.asset)
    guard(audioAsset(initial, a.asset).file === audioAsset(p, a.asset).file, '音频已更换，请重新估算节拍')
  const rev = p.rev
  const relyric = a.source ? inspectRelyric(p, a.source, a.anchors) : undefined
  const local = !agent || hasRight(p.rights, 'generate_music')
  const online = canCheck(p)
  const sound = online ? connection : undefined
  // Long songs can exceed the per-plan shot limit. Keep the edit and service
  // status available so that callers can adjust the split without losing work.
  const access = {
    ace: { allowed: local, ready: aceReady(ace) },
    sound: { allowed: online, ready: sound?.ready },
  }
  const route = a.source
    ? selectRelyric(ace, local, !!relyric)
    : intent
      ? selectAudio(intent, access)
      : undefined
  if (route?.provider === 'sound' && route.ready && !sound) {
    route.ready = false
    route.reason = '尚未检测 Sound 连接。请带 intent 重新检查，或传 checkSound=true。'
  }
  const song = {
    revision: rev,
    ace,
    estimate,
    relyric,
    master: p.music,
    gain: p.musicGain,
    timeline: p.mv,
    access,
    sound,
    route,
  }
  if (!p.mv) return song
  try {
    return { ...song, plan: planMusic(p) }
  } catch (error) {
    return { ...song, planError: (error as Error).message }
  }
}
