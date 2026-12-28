import { useEffect, useRef } from 'react'
import type { MusicTrack } from '../../studio/music'
import type { Project } from '../../studio/types'
import { media } from '../ui'

// Follow one absolute project clock, never a clip-local timer or a looping element.
export function useLayers(p: Project, tracks: MusicTrack[], muted: boolean) {
  const elements = useRef(new Map<string, HTMLAudioElement>())
  const nodes = tracks.map((t) => (
    <audio
      key={t.asset}
      src={media(p, t.asset)}
      preload="auto"
      muted={muted || t.muted}
      ref={(el) => {
        if (el) elements.current.set(t.asset, el)
        else elements.current.delete(t.asset)
      }}
    />
  ))
  const pause = () => elements.current.forEach((el) => el.pause())
  useEffect(() => () => pause(), [])
  const sync = (clock: number, playing: boolean, master?: HTMLAudioElement) => {
    for (const t of tracks) {
      const el = elements.current.get(t.asset)
      if (!el) continue
      const time = clock - t.at
      el.volume = t.gain
      el.muted = muted || t.muted || !!master?.muted
      el.playbackRate = master?.playbackRate ?? 1
      if (!playing || t.muted || !t.gain || time < 0 || time >= el.duration) el.pause()
      else if (el.readyState >= 2 && !el.seeking) {
        if (Math.abs(el.currentTime - time) > 0.08) el.currentTime = time
        if (el.paused) void el.play().catch(() => {})
      }
    }
  }
  return { nodes, sync, pause, all: () => Array.from(elements.current.values()) }
}
