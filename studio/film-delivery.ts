import fs from 'node:fs'
import path from 'node:path'
import type { z } from 'zod'
import type { tools } from './contracts'
import { cfg, guard, dirOf, under, id, exec, log } from './base'
import { inbox } from './images'
import { library, importFilm } from './films'
import { publisher, coverFolder } from './publisher'
import type { Project } from './types'
import { coverSizes, type CoverSlot, type CoverChoice } from './publication'

type Params<T extends 'import_film' | 'set_film_covers'> = z.infer<(typeof tools)[T]['shape']>
function localFile(p: Project, name: string) {
  guard(!/[\\/:*?"<>|\x00-\x1f]/.test(name) && name !== '.' && name !== '..', '仅允许收件箱文件名')
  const folder = inbox(p),
    file = path.join(folder, name)
  guard(
    under(folder, dirOf(p.id)) && !fs.lstatSync(folder).isSymbolicLink() && fs.existsSync(file),
    '项目收件箱内找不到文件',
  )
  const stat = fs.lstatSync(file)
  guard(
    stat.isFile() && stat.nlink === 1 && under(file, folder) && stat.size > 0,
    '仅允许非空、非链接的收件箱普通文件',
  )
  return file
}
export async function deliverFilm(p: Project, a: Params<'import_film'>, recheck: () => void) {
  const file = localFile(p, a.filename)
  const result = await importFilm(p, file, a.filename, { label: a.label, note: a.note, recheck })
  return {
    ...result,
    project: p.id,
    projectRevision: p.rev + (result.reused ? 0 : 1),
    ...publisher.coverInfo(p.id, result.id),
  }
}
export async function deliverCovers(p: Project, a: Params<'set_film_covers'>, recheck: () => void) {
  const item = library([p]).find((v) => v.id === a.film)
  guard(item?.available && !item.archived, '请选择当前项目内未归档且文件可用的成片')
  guard(
    publisher.coverInfo(p.id, item.id).coverRevision === a.coverRevision,
    '封面或文案已更新，请重新读取作品库',
  )
  const dir = coverFolder(p.id)
  const files: Partial<Record<CoverSlot | 'shared', CoverChoice>> = {}
  const staged: string[] = []
  let saved = false
  try {
    for (const [slot, name] of Object.entries(a.covers)) {
      if (!name) continue
      recheck()
      const src = localFile(p, name)
      guard(fs.statSync(src).size <= 20 * 1024 ** 2, '请选择不超过 20 MB 的 JPG、PNG 或 WebP')
      const uid = await convertCover(dir, src, staged)
      if (slot === 'bilibili' || slot === 'bilibiliWide') {
        recheck()
        const ratio = slot === 'bilibili' ? '4:3' : '16:9'
        const cropped = await convertCover(dir, src, staged, coverSizes[ratio])
        files[slot] = { id: cropped, original: uid, framing: { ratio, x: 0.5, y: 0.5, zoom: 1 } }
      } else files[slot as CoverSlot | 'shared'] = { id: uid }
    }
    guard(Object.keys(files).length, '请指定封面')
    recheck()
    const state = publisher.applyCovers(item, a.coverRevision, files, a.replace)
    saved = true
    log('agent', '准备作品封面', item.name + ' · ' + Object.keys(files).join(' / '), p.id)
    return { film: item.id, project: p.id, projectRevision: p.rev, ...state }
  } finally {
    if (!saved) for (const file of staged) fs.rmSync(file, { force: true })
  }
}
export async function convertCover(
  dir: string,
  src: string,
  staged: string[],
  dimensions?: readonly [number, number],
) {
  // Crop before upscaling to keep the working surface bounded for unusual image proportions.
  const ratio = dimensions?.join('/')
  const filter = dimensions
    ? "crop='min(iw,ih*(" +
      ratio +
      "))':'min(ih,iw/(" +
      ratio +
      "))',scale=" +
      dimensions.join(':') +
      ',setsar=1'
    : "scale='min(1920,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease"
  const uid = id(),
    out = path.join(dir, uid + '.jpg')
  staged.push(out)
  await exec(cfg.ffmpeg, [...coverImageInput(src), '-vf', filter, '-q:v', '3', out], {
    windowsHide: true,
    timeout: 25000,
  })
  const size = fs.statSync(out).size
  guard(size > 0 && size <= 2 * 1024 ** 2, '封面转为 JPEG 后超过 2 MB，请缩小图片后重试')
  return uid
}
// One local still only. Shared by cover conversion and in-memory portrait decoding.
export function coverImageInput(src: string) {
  const decoder = new Map([
    ['.png', 'png'],
    ['.webp', 'webp'],
    ['.jpg', 'mjpeg'],
    ['.jpeg', 'mjpeg'],
  ]).get(path.extname(src).toLowerCase())
  guard(decoder && fs.statSync(src).size <= 24 * 1024 ** 2, '请选择不超过 24 MB 的 JPG、PNG 或 WebP')
  return [
    '-nostdin',
    '-loglevel',
    'error',
    '-n',
    '-protocol_whitelist',
    'file',
    '-f',
    'image2',
    '-pattern_type',
    'none',
    '-c:v',
    decoder,
    '-max_pixels',
    '48000000',
    '-threads',
    '1',
    '-i',
    src,
    '-frames:v',
    '1',
  ]
}
