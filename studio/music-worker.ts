import fs from 'node:fs'
import path from 'node:path'
import { composeMusic } from './ace'
import type { Update } from './ace-service'
import { dirOf, guard, type Run } from './base'
import { ingest } from './media'
import { rewriteSong } from './relyrics/worker'
import { sourceKey, type RewriteJob } from './relyrics/source'
import type { Job, Project } from './types'

// Save only verified, reviewable media. Neither analysis nor an AI draft
// changes the active track, project revision, timeline or review state.
export async function musicCandidate(
  job: Job,
  work: string,
  ctx: Run,
  update: Update,
  authorize: () => Project,
  cacheOnly: boolean,
) {
  const spec: RewriteJob | undefined = job.recipe.relyric
  const song = spec
    ? await rewriteSong(spec, work, ctx, update, authorize, cacheOnly)
    : await composeMusic(job.recipe, work, ctx, update, authorize)
  const project = authorize()
  if (!song) return
  const audio = await ingest(project, song.file, 'original.wav', ctx)
  try {
    const p = authorize()
    if (spec) {
      guard(sourceKey(p, spec.source) === spec.signature, '原曲已变化，请核对素材')
      guard(Math.abs(audio.duration - song.source.duration) < 1, '演唱时长与原曲不符，请检查 ACE 记录')
      audio.parent = spec.source
      if (song.source.relyric?.timed) {
        const timed = song.source.relyric.timed
        const stamps = [...timed.matchAll(/\[(\d+):([\d.]+)\]/g)]
        if (stamps.some((m) => Number(m[1]) * 60 + Number(m[2]) >= audio.duration))
          delete song.source.relyric.timed
      }
    }
    audio.ace = song.source
    const title = song.source.caption.split(/[。！？.!?\n]/, 1)[0].trim() || song.source.caption
    audio.name =
      (spec ? '换词 · ' : 'ACE · ') +
      (song.source.name || (title.length > 48 ? title.slice(0, 47) + '…' : title))
    return audio
  } catch (e) {
    fs.rmSync(path.join(dirOf(project.id), audio.file), { force: true })
    throw e
  }
}
