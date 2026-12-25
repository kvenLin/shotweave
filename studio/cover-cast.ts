import fs from 'node:fs'
import { cfg, exec, mediaPath } from './base'
import { coverImageInput } from './film-delivery'
import { duration, type Project } from './types'

// A film can outlive its timeline. Only trust the exact edit that produced it.
// A completed export increments the revision once when the film is committed.
export function coverCast(p: Project, filmId: string) {
  const film = p.exports.find((v) => v.id === filmId)
  if (
    !film ||
    film.imported ||
    film.revision !== p.rev - 1 ||
    film.count !== p.shots.length ||
    film.cover !== p.shots[0]?.take
  )
    return
  let end = 0
  const cues = p.shots.map((s) => {
    end += Math.round(duration(s) * 24)
    const roles = [...new Set(s.roles ?? [])].filter((r) => r.trim() && r.length <= 64).slice(0, 8)
    const bound = s.binding ? [s.binding.first, s.binding.last, ...s.binding.extras] : s.refs
    const portraits = roles.flatMap((role) => {
      const cast = p.cast?.filter((c) => c.role === role)
      if (cast?.length !== 1 || !cast[0].portraitConfirmed) return []
      const id = cast[0].portrait
      if (!id || !bound.includes(id)) return []
      const asset = p.assets.find((a) => a.id === id)
      if (!asset || asset.kind !== 'image' || asset.archived || asset.review === 'changes') return []
      return [{ role, id }]
    })
    return { end, roles, portraits }
  })
  if (!end || Math.abs(end / 24 - film.duration) > 0.08 || p.shots.some((s) => !s.take)) return
  return (at: number) => cues.find((c) => at >= 0 && Math.floor(at * 24 + 0.0001) < c.end)
}
export type CoverCast = NonNullable<ReturnType<typeof coverCast>>

// Only decode previously confirmed project portraits selected by the actual edit.
// No filenames, asset IDs, scripts, voice samples or other projects go to Codex.
export async function portraitImage(p: Project, id: string, signal: AbortSignal) {
  try {
    const file = mediaPath(p, id)
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.nlink !== 1) return
    const { stdout } = await exec(
      cfg.ffmpeg,
      [
        ...coverImageInput(file),
        '-vf',
        "scale='min(iw,1400)':'min(ih,1400)':force_original_aspect_ratio=decrease,format=yuvj420p",
        '-q:v',
        '3',
        '-c:v',
        'mjpeg',
        '-threads',
        '1',
        '-f',
        'image2pipe',
        'pipe:1',
      ],
      { encoding: 'buffer', windowsHide: true, timeout: 20000, maxBuffer: 3 * 1024 ** 2, signal },
    )
    if (stdout.length) return stdout
  } catch {
    signal.throwIfAborted()
    // The independently validated movie still remains the primary reference.
  }
}
