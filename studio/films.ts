import fs from 'node:fs'
import path from 'node:path'
import { guard, ensure, id, now, cfg, log, commit, dirOf, projects, exec } from './base'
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
export async function importFilm(p: Project, src: string, name: string) {
  guard(/\.mp4$/i.test(name), '作品库只导入已有的 MP4')
  const info = await inspect(src)
  guard(info.width && info.duration && info.codec === 'h264', '请选择 H.264 编码的 MP4 成片')
  const uid = id()
  const label = path
    .parse(name)
    .name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .slice(0, 80)
  const filename = label + '-import-' + uid.slice(0, 8) + '.mp4'
  const file = path.join(ensure(cfg.exports), filename)
  const thumb = path.join(ensure(path.join(dirOf(p.id), 'thumb')), uid + '.jpg')
  await exec(
    cfg.ffmpeg,
    [
      '-nostdin',
      '-loglevel',
      'error',
      '-ss',
      String(Math.min(info.duration * 0.3, 2)),
      '-i',
      src,
      '-frames:v',
      '1',
      '-vf',
      'scale=360:360:force_original_aspect_ratio=decrease',
      thumb,
    ],
    { windowsHide: true, timeout: 30000 },
  )
  await fs.promises.copyFile(src, file, fs.constants.COPYFILE_EXCL)
  guard(projects.get(p.id) === p, '项目目录已切换，请回到原项目导入')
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
  }
  p.exports.unshift(film)
  commit(p)
  log('human', '导入已有作品', name, p.id)
  return film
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
