import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { dirOf, ensure, guard, id, mediaPath, now, under } from './base'
import { ingest } from './media'
import { asset, type ImageTask, type Project, type Shot, type Asset } from './types'
import { activeImageTasks, availableImageTask, bindingOf } from './prep'
import { picturePlan } from './assessment'
import { shotLook } from './prompts'
import imageRealism from '../skills/shotweave-director/references/image-realism.md'

const ttl = 20 * 60 * 1000
const digest = (s: string) => createHash('sha256').update(s).digest('hex')
const names = { first: '首帧', last: '尾帧', reference: '参考图', portrait: '定妆照' }
export const imageInstructions =
  'Codex 请先确认本会话有内置 image_gen，再用它生图。其他客户端使用用户授权的生图 API。先查看真实参考图，遵守用户备注与已确认定妆。无可用工具请 fail_image_task，禁止改用 H3 或自行切换付费接口。出图后用 complete_image_task 回填，保留原图，交给用户选择。项目启用美术指导时，回填后使用 inspect_art 查看图片并用 record_art_review 记录真实结果。'
export const inbox = (p: Project) => ensure(path.join(dirOf(p.id), 'inbox'))

export function taskList(p: Project, all = false) {
  return (p.imageTasks || [])
    .filter((t) => all || !['returned', 'cancelled'].includes(t.state))
    .map(({ leaseHash, workspace: _space, ...t }) => ({
      ...t,
      available: availableImageTask(t),
      title: p.shots.find((s) => s.id === t.shot)?.title || t.role || p.title,
    }))
}
export function requestImage(
  p: Project,
  opts: Pick<ImageTask, 'target' | 'source' | 'role' | 'note' | 'shot' | 'request'>,
) {
  const { target, source, role, note, shot, request } = opts
  guard(!shot || p.shots.some((s) => s.id === shot), '镜头不存在')
  guard(
    target === 'reference' || (target === 'portrait' ? !shot && role : shot),
    '帧任务需指定镜头，定妆照需指定角色且不绑定镜头',
  )
  guard(!role || target === 'portrait', '仅定妆照任务可以指定角色名')
  if (role)
    guard(
      p.cast?.some((c) => c.role === role),
      '请先用 set_cast 登记此角色',
    )
  if (source) guard(asset(p, source)?.kind === 'image' && !asset(p, source)?.archived, '源图不可用')
  const previous = activeImageTasks(p).find(
    (t) =>
      t.shot === shot && t.source === source && t.role === role && t.target === target && t.note === note,
  )
  if (previous) {
    if (request && !previous.request) previous.request = request
    return previous.id
  }
  const t: ImageTask = {
    id: id(),
    state: 'pending',
    created: now(),
    updated: now(),
    shot,
    source,
    role,
    note,
    target,
    request,
  }
  ;(p.imageTasks ??= []).unshift(t)
  return t.id
}
export function imageTask(p: Project, uid: string) {
  const task = p.imageTasks?.find((t) => t.id === uid)
  guard(task, '找不到图片任务')
  return task
}
function brief(p: Project, t: ImageTask) {
  const s = p.shots.find((v) => v.id === t.shot)
  guard(!t.shot || s, '原镜头已移除')
  const { cast, refs: sources, prompt } = picturePlan(p, t)
  const binding = s && bindingOf(p, s)
  const refs = sources.map((uid) => {
    const a = asset(p, uid)
    guard(a?.kind === 'image' && !a.archived, '关联参考图已失效')
    return {
      id: uid,
      name: a.name,
      source: t.source === uid,
      slot: binding?.first === uid ? 'first' : binding?.last === uid ? 'last' : undefined,
      role: cast.find((c) => c.portrait?.id === uid)?.role,
    }
  })
  const idx = s ? p.shots.indexOf(s) : -1
  const adjacent = (v?: Shot) => v && { title: v.title, description: v.description, dialogue: v.dialogue }
  const context = s
    ? {
        title: s.title,
        description: s.description,
        dialogue: s.dialogue,
        notes: s.notes,
        previous: adjacent(p.shots[idx - 1]),
        next: adjacent(p.shots[idx + 1]),
      }
    : undefined
  return {
    shot: t.shot,
    target: t.target,
    role: t.role,
    note: t.note,
    prompt,
    ratio: p.ratio,
    look: shotLook(p.look),
    refs,
    cast,
    context,
  }
}
function release(t: ImageTask) {
  delete t.workspace
  delete t.scheduled
  delete t.awaitingRenderer
  delete t.leaseHash
  delete t.expires
  t.updated = now()
}
export function hashContext(p: Project, t: ImageTask) {
  return digest(JSON.stringify(brief(p, t)))
}
export function claim(p: Project, t: ImageTask, provider: 'codex_imagegen' | 'client_api') {
  guard(availableImageTask(t), '图片任务已被领取或已结束')
  const plan = brief(p, t)
  const refs = plan.refs.map((a) => ({ ...a, path: mediaPath(p, a.id) }))
  const lease = id()
  delete t.direct
  delete t.message
  Object.assign(t, {
    state: 'claimed',
    leaseHash: digest(lease),
    expires: Date.now() + ttl,
    provider,
    updated: now(),
    fingerprint: hashContext(p, t),
  })
  return {
    ...plan,
    refs,
    task: t.id,
    project: p.id,
    lease,
    expires: t.expires,
    provider,
    instructions:
      provider === 'codex_imagegen' ? imageInstructions + '\n\n' + imageRealism : imageInstructions,
    inbox: inbox(p),
    suggestedFilename: 'shotweave-' + t.id + '.png',
  }
}
export function verify(t: ImageTask, lease: string) {
  guard(
    t.state === 'claimed' && t.leaseHash === digest(lease) && (t.expires || 0) > Date.now(),
    '认领无效、已过期或任务已取消',
  )
}
export function manage(t: ImageTask, action: 'cancel' | 'retry' | 'fail' | 'extend', message?: string) {
  if (action === 'extend') {
    t.updated = now()
    t.expires = Date.now() + ttl
    return { expires: t.expires }
  }
  guard(t.state !== 'returned', '已回填的图片保存在素材库')
  if (action === 'retry') {
    guard(
      t.state === 'failed' || t.state === 'cancelled' || (t.state === 'claimed' && availableImageTask(t)),
      '请先取消正在处理的任务',
    )
    t.state = 'pending'
    delete t.provider
    delete t.direct
  } else t.state = action === 'fail' ? 'failed' : 'cancelled'
  t.message = message
  release(t)
  return { state: t.state }
}

const maxBytes = 24 * 1024 ** 2
const codecs = { png: 'png', jpeg: 'mjpeg', jpg: 'mjpeg', webp: 'webp' }
function verifyPicture(src: string) {
  const ext = path.extname(src).slice(1).toLowerCase()
  guard(
    Object.hasOwn(codecs, ext) && fs.lstatSync(src).isFile() && fs.statSync(src).size <= maxBytes,
    '请提供不超过 24 MB 的 PNG、JPEG 或 WebP',
  )
  const buf = Buffer.alloc(12)
  const fd = fs.openSync(src, 'r')
  try {
    fs.readSync(fd, buf)
  } finally {
    fs.closeSync(fd)
  }
  const head = buf.toString('hex')
  guard(
    ext === 'png'
      ? head.startsWith('89504e470d0a1a0a')
      : ext === 'webp'
        ? head.startsWith('52494646') && head.endsWith('57454250')
        : head.startsWith('ffd8ff'),
    '图片内容与格式不符',
  )
}
type ReturnInput = {
  filename?: string
  generatedPath?: string
  dataUrl?: string
  prompt?: string
  message?: string
}
export async function readResult(p: Project, input: ReturnInput, upload?: string) {
  return withImageSource(p, input, (src) => ingest(p, src), upload)
}
export async function withImageSource<T>(
  p: Project,
  input: ReturnInput,
  accept: (src: string) => Promise<T>,
  upload?: string,
) {
  const { filename, generatedPath, dataUrl } = input
  guard([filename, generatedPath, dataUrl, upload].filter(Boolean).length === 1, '请提供一种图片来源')
  let src = upload || '',
    temp = false
  if (filename) {
    guard(!/[\\/:*?"<>|]/.test(filename), '请传入收件箱内文件的文件名')
    const dir = inbox(p)
    src = path.join(dir, filename)
    guard(under(dir, dirOf(p.id)) && under(src, dir), '图片必须在项目收件箱内')
  } else if (generatedPath) {
    const root = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'generated_images')
    guard(
      path.isAbsolute(generatedPath) && fs.existsSync(root) && under(generatedPath, root),
      '仅接受 Codex generated_images 目录中的图片，或复制到项目收件箱',
    )
    src = generatedPath
  } else if (dataUrl) {
    const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl)
    guard(m, '图片 data URL 格式不正确')
    src = path.join(ensure(path.join(dirOf(p.id), 'inbox')), id() + '.' + m[1])
    guard(under(path.dirname(src), dirOf(p.id)), '无效的收件箱')
    fs.writeFileSync(src, Buffer.from(m[2], 'base64'), { flag: 'wx' })
    temp = true
  }
  try {
    verifyPicture(src)
    return await accept(src)
  } finally {
    if (temp) fs.unlinkSync(src)
  }
}
export function finish(p: Project, t: ImageTask, a: Asset, input: ReturnInput, manual = false) {
  const s = p.shots.find((x) => x.id === t.shot)
  guard(!t.shot || s, '镜头不存在')
  guard(a.kind === 'image' && a.width && a.height, '仅允许回填图片')
  const target = t.target
  let changed = false
  if (t.fingerprint) {
    try {
      changed = hashContext(p, t) !== t.fingerprint
    } catch {
      changed = true
    }
  }
  a.name =
    (t.role || s?.title || p.title) +
    ' · ' +
    names[target] +
    ' · ' +
    (p.assets.filter((v) => v.target === target).length + 1)
  a.target = target
  a.role = t.role
  a.recipe = input.prompt?.trim() || t.note
  a.parent = t.source
  p.assets.unshift(a)
  s?.images.unshift(a.id)
  t.result = a.id
  t.state = 'returned'
  if (manual) t.provider = 'manual'
  t.message = [
    input.message || '已回填' + names[target] + '候选，请查看并选用。',
    changed ? '生成期间参考或分镜有变化，请复核。' : '',
  ]
    .filter(Boolean)
    .join(' ')
  release(t)
  const note = s?.requests?.find((x) => x.id === t.request)
  if (note && !note.closed) note.answer = [note.answer, t.message].filter(Boolean).join('\n')
  return { task: t.id, asset: a.id, shot: t.shot, target, message: t.message }
}
