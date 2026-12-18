import { useEffect, useRef } from 'react'

// Share the output clock across cuts. Starting a fresh audio device for every
// <video> stalls its first frames and gradually puts the music ahead of the edit.
export function usePreviewAudio() {
  const output = useRef<AudioContext | null>(null)
  const sources = useRef(new Map<HTMLMediaElement, MediaElementAudioSourceNode>())

  useEffect(() => {
    const connected = sources.current
    return () => {
      connected.forEach((source) => source.disconnect())
      connected.clear()
      void output.current?.close()
      output.current = null
    }
  }, [])

  // Called on play, first from a user gesture. Keep native playback available
  // when the device or browser cannot start Web Audio.
  return (...tracks: (HTMLMediaElement | null)[]) => {
    if (typeof AudioContext === 'undefined') return
    const connected = sources.current
    for (const [track, source] of connected) {
      if (track.isConnected) continue
      source.disconnect()
      connected.delete(track)
    }
    try {
      const ctx = (output.current ??= new AudioContext({ latencyHint: 'interactive' }))
      const route = () => {
        if (ctx.state !== 'running') return
        for (const track of tracks) {
          if (!track?.isConnected || connected.has(track)) continue
          const source = ctx.createMediaElementSource(track)
          source.connect(ctx.destination)
          connected.set(track, source)
        }
      }
      if (ctx.state === 'running') route()
      else
        void ctx
          .resume()
          .then(route)
          .catch(() => {})
    } catch {
      // Media elements without a source node still use the native output.
    }
  }
}
