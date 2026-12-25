import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { guard, ensure, id, now, cfg, log, commit, dirOf, projects, exec, under } from './base'
import { inspect } from './media'
import type { Project, LibraryItem } from './types'
export function filmFile(p: Project, id: string) {
  const film = p.exports.find((x) => x.id === id)
  guard(
    film &&
      path.isAbsolute(film.path) &&
      path.basename(film.path) === film.name &&
      /-(1080P|720P|import)-[0-9a-f]{8}\.mp4$/i.test(film.name),
    '无效的成片记录',
  )
  guard(fs.existsSync(film.path) && fs.lstatSync(film.path).isFile(), '找不到此版本的文件，请检查导出目录')
  return film.path
}
export function filmThumb(p: Project, uid: string) {
  guard(
    p.exports.some((x) => x.id === uid && x.imported),
    '无效的作品',
  )
  return path.join(dirOf(p.id), 'thumb', uid + '.jpg')
}
type Delivery = { label?: string; note?: string; recheck: () => void }
async function fingerprint(file: string) {
  const hash = createHash('sha256')
  for await (const bytes of fs.createReadStream(file)) hash.update(bytes)
  return hash.digest('hex')
}
export async function importFilm(p: Project, src: string, name: string, delivery?: Delivery) {
  guard(/\.mp4$/i.test(name), '作品库只导入已有的 MP4')
  const uid = id()
  const label =
    (delivery?.label || path.parse(name).name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').slice(0, 80) || '作品'
  const filename = label + '-import-' + uid.slice(0, 8) + '.mp4'
  const file = path.join(ensure(cfg.exports), filename)
  const thumb = path.join(ensure(path.join(dirOf(p.id), 'thumb')), uid + '.jpg')
  guard(under(path.dirname(thumb), dirOf(p.id)), '缩略图目录已变化')
  const current = () => {
    guard(
      projects.get(p.id) === p && path.dirname(file) === path.resolve(cfg.exports),
      '项目或目录已变化，请重新读取项目',
    )
    delivery?.recheck()
  }
  let saved = false
  // Probe the managed copy, never transcode or remove the caller's file.
  await fs.promises.copyFile(src, file, fs.constants.COPYFILE_EXCL)
  try {
    const info = await inspect(file, true)
    guard(
      info.width &&
        info.height &&
        info.duration > 0 &&
        Number.isFinite(info.duration) &&
        info.codec === 'h264',
      '请选择 H.264 编码的 MP4 成片',
    )
    const sourceHash = await fingerprint(file)
    current()
    if (delivery) {
      const previous = p.exports.find(
        (f) => f.imported && f.sourceHash === sourceHash && fs.existsSync(f.path),
      )
      if (previous && (await fingerprint(filmFile(p, previous.id))) === sourceHash) {
        current()
        return { ...previous, reused: true }
      }
    }
    await exec(
      cfg.ffmpeg,
      [
        '-nostdin',
        '-loglevel',
        'error',
        '-n',
        '-ss',
        String(Math.min(info.duration * 0.3, 2)),
        '-protocol_whitelist',
        'file',
        '-f',
        'mov',
        '-enable_drefs',
        '0',
        '-i',
        file,
        '-frames:v',
        '1',
        '-vf',
        'scale=360:360:force_original_aspect_ratio=decrease',
        thumb,
      ],
      { windowsHide: true, timeout: 30000 },
    )
    current()
    const importedBy = delivery ? ('agent' as const) : ('human' as const)
    const film = {
      id: uid,
      label,
      name: filename,
      path: file,
      duration: info.duration,
      width: info.width,
      height: info.height,
      when: now(),
      imported: true,
      importedBy,
      sourceHash,
      note: delivery?.note,
    }
    commit({ ...p, exports: [film, ...p.exports] })
    saved = true
    log(importedBy, '导入已有作品', name, p.id)
    return { ...film, reused: false }
  } finally {
    if (!saved) {
      fs.rmSync(file, { force: true })
      fs.rmSync(thumb, { force: true })
    }
  }
}
export function library(projects: Project[]): LibraryItem[] {
  return projects
    .flatMap((p) =>
      p.exports.map((f, i) => {
        let bytes = 0
        try {
          bytes = fs.statSync(filmFile(p, f.id)).size
        } catch {
          /* keep missing versions visible */
        }
        return {
          ...f,
          bytes,
          available: bytes > 0,
          project: p.id,
          projectTitle: p.title,
          projectRevision: p.rev,
          version: p.exports.length - i,
        }
      }),
    )
    .sort((a, b) => b.when.localeCompare(a.when))
}
