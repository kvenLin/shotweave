import fs from 'node:fs'
import path from 'node:path'
import type { z } from 'zod'
import type { tools } from './contracts'
import { cfg, dirOf, ensure, exec, guard, id, mediaPath } from './base'
import { grids } from './continuity'
import { beatError, beatPlan, findWipes } from './action-timing'
import { ingest } from './media'
import { sheet } from './transition'
import { refsFor } from './prep'
import { asset, newShot, type Asset, type Project, type Shot } from './types'
import {
  bytes,
  proxyWidth,
  proxyHeight,
  diagnose,
  split,
  segment,
  uniqueFrames,
  routeFor,
  indexAt,
  sourceAt,
  type Box,
  type Person,
  type MotionInput,
  type Motion,
} from './motion'

function region(b?: Box) {
  if (!b) return ''
  guard(
    b.x + b.w <= 1.000001 && b.y + b.h <= 1.000001 && Math.min(b.w, b.h) >= 0.01,
    '检查区域超出画面或小于 1%',
  )
  return 'crop=iw*' + b.w + ':ih*' + b.h + ':iw*' + b.x + ':ih*' + b.y + ','
}
function source(p: Project, key: string) {
  const a = asset(p, key)
  guard(a?.kind === 'video' && !a.archived, '请选择项目内未归档的视频')
  return { file: mediaPath(p, key), frames: Math.round(a.duration * 24), item: a }
}
const ff = ['-hide_banner', '-nostdin', '-loglevel', 'error']
function range(file: string, start: number, end: number) {
  // Seek on the second, keeping the original 24 Hz phase on non-integer cuts.
  const sec = Math.floor(start / 24)
  return {
    args: ['-ss', String(sec), '-i', file, '-an', '-sn', '-dn', '-vf'],
    filter:
      'fps=24:start_time=0,trim=start_frame=' +
      (start - sec * 24) +
      ':end_frame=' +
      (end - sec * 24) +
      ',setpts=PTS-STARTPTS,',
  }
}
async function samples(
  file: string,
  start: number,
  end: number,
  indices?: number[],
  w = proxyWidth,
  h = proxyHeight,
  focus?: Box,
) {
  const { args, filter } = range(file, start, end)
  const select = indices
    ? "select='" + indices.map((i) => 'eq(n,' + (i - start) + ')').join('+') + "'," + region(focus)
    : ''
  const fit = indices
    ? ':force_original_aspect_ratio=decrease,pad=' + w + ':' + h + ':(ow-iw)/2:(oh-ih)/2'
    : ''
  const scale = 'scale=' + w + ':' + h + ':flags=area' + fit
  const size = w * h * 3,
    count = indices?.length ?? end - start
  guard(count > 0 && size * count <= bytes * 24 * 60, '分析区间无效或过长')
  const { stdout } = await exec(
    cfg.ffmpeg,
    [
      ...ff,
      ...args,
      filter + select + scale,
      '-fps_mode',
      'passthrough',
      '-pix_fmt',
      'rgb24',
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    {
      windowsHide: true,
      encoding: 'buffer',
      timeout: 45000,
      maxBuffer: size * count + 65536,
    },
  )
  guard(stdout.length === size * count, '视频解码帧数与区间不符，请核对原片帧号或缩短区间')
  return Array.from({ length: count }, (_, i) => stdout.subarray(i * size, (i + 1) * size))
}
export async function analyzeMotion(p: Project, a: z.infer<typeof tools.analyze_motion.shape>) {
  const src = source(p, a.source)
  const end = a.end ?? Math.min(a.start + 1440, src.frames)
  guard(end <= src.frames && end - a.start >= 3 && end - a.start <= 1440, '按 24 fps 指定原片内的 3–1440 帧')
  const probes = await samples(src.file, a.start, end)
  const wipes = findWipes(probes, a.start)
  const shots = split(probes, a.start, a.sensitivity, wipes)
  const rows = shots.slice(a.offset, a.offset + 5)
  guard(rows.length, '超出分析页范围')
  const frames = rows.flatMap((r) => r.keyframes)
  const w = 280,
    h = 166
  const decoded = await samples(src.file, frames[0], frames.at(-1)! + 1, frames, w, h)
  const pictures = rows.flatMap((r) =>
    Array.from({ length: 5 }, (_, j) => decoded[frames.indexOf(r.keyframes[j])] ?? Buffer.alloc(w * h * 3)),
  )
  return {
    report: {
      revision: p.rev,
      source: a.source,
      sourceFrames: src.frames,
      fps: 24,
      start: a.start,
      end,
      shots,
      wipes,
      offset: a.offset,
      next: a.offset + rows.length < shots.length ? a.offset + rows.length : undefined,
      layout:
        '每行一镜，按 keyframes 顺序排列，空位为黑色。wipes 标记短暂全暗的 [start,end) 与建议切点 split，可能是转场，目视核对后再拆拍。',
    },
    image: sheet(pictures, w, h, 5),
  }
}
function available(p: Project, key: string | undefined) {
  const a = key && asset(p, key)
  return a && a.kind === 'image' && !a.archived && a.review !== 'changes' ? a.id : undefined
}
function match(p: Project, input: MotionInput['people'][number], source: string): Person {
  const matches = p.cast?.filter((c) => c.role === input.role || c.aliases?.includes(input.role)) ?? []
  guard(matches.length < 2, '角色别名有歧义，请改用唯一角色名')
  const c = matches[0]
  const role = c?.role || input.role
  const person = { ...input, role }
  guard(!(input.portrait && input.crop), '请选择单人图或原片取样之一')
  if (input.portrait) {
    guard(available(p, input.portrait), '角色图已归档、已退回或不属于本项目')
    return { ...person, origin: 'image' }
  }
  // Explicit alternate costumes are separate from the confirmed default.
  const portrait = !input.look && c?.portraitConfirmed && available(p, c.portrait)
  if (portrait) return { ...person, crop: undefined, portrait, origin: 'cast' }
  if (input.crop) return { ...person, origin: 'crop' }
  const previous = p.shots
    .flatMap((s) => (s.motion?.source === source ? s.motion.people : []))
    .filter(
      (r) => r.role === role && r.look === input.look && r.origin !== 'cast' && available(p, r.portrait),
    )
  const ids = new Set(previous.map((r) => r.portrait))
  guard(ids.size <= 1, role + ' 同一造型有多份参考，请指定 portrait')
  return ids.size
    ? { ...person, portrait: previous[0].portrait, origin: 'reuse' }
    : { ...person, origin: 'missing' }
}
export function discard(p: Project, assets: Asset[]) {
  for (const a of assets)
    for (const name of [a.file, a.thumbnail])
      if (name) fs.rmSync(path.join(dirOf(p.id), name), { force: true })
}
export async function prepareMotion(p: Project, a: MotionInput, created: Asset[], check: () => void) {
  const { start, end } = a
  const src = source(p, a.source)
  guard(src.item.review !== 'changes', '不能从已退回的视频准备拍摄')
  const length = end - start
  guard(
    length >= 3 && length <= 360 && end <= src.frames,
    '指定原片内至少 3 帧、至多 15 秒的一镜，end 不包含在内',
  )
  const people = a.people.map((r) => match(p, r, a.source))
  guard(new Set(people.map((v) => v.role)).size === people.length, '同一镜头的角色不能重复')
  region(a.focus)
  for (const person of people) {
    if (person.crop) {
      region(person.crop)
      guard(person.crop.frame < src.frames, '造型图取样超出原片')
    }
    for (const mark of person.marks || []) {
      region(mark)
      guard(mark.frame >= start && mark.frame < end, '角色位置超出本镜范围')
    }
  }
  guard(a.keyframes?.every((i) => i >= start && i < end) ?? true, '关键姿态超出本镜范围')
  const invalid = beatError(a)
  guard(!invalid, invalid)
  const probes = await samples(src.file, start, end)
  const stats = segment(probes, start)
  const wipes = findWipes(probes, start)
  const route = routeFor(a, stats.dynamic)
  guard(route.mode === 'reference' || !people.length, '首尾帧模式无法传入角色图，请选自动或多参考')
  let seconds = Math.max(2, length / 24),
    frames = grids(seconds)
  // Nearest H3 grid can skip a single source frame. Only promote the grid
  // when the downsample would actually omit an explicitly timed beat.
  const span = { start, end, frames }
  if (a.beats?.some((b) => sourceAt(span, indexAt(span, b.frame)) !== b.frame)) {
    seconds = Math.min(15, (frames + 17) / 24)
    frames = grids(seconds)
  }
  const title = a.title || '动作 ' + start + '–' + (end - 1)
  const temp = fs.mkdtempSync(path.join(ensure(cfg.cache), 'motion-'))
  async function extract(name: string, l: number, r: number, filter: string, video = false) {
    check()
    const file = path.join(temp, id() + (video ? '.mp4' : '.png'))
    const input = range(src.file, l, r)
    const args = video
      ? [
          '-frames:v',
          String(frames),
          '-c:v',
          'libx264',
          '-crf',
          '14',
          '-preset',
          'veryfast',
          '-pix_fmt',
          'yuv420p',
        ]
      : ['-frames:v', '1']
    await exec(cfg.ffmpeg, [...ff, ...input.args, input.filter + filter, ...args, file], {
      windowsHide: true,
      timeout: 60000,
    })
    check()
    const item = await ingest(p, file, title + ' · ' + name + path.extname(file))
    created.push(item)
    item.parent = a.source
    p.assets.unshift(item)
    return item
  }
  try {
    for (const r of people)
      if (r.origin === 'crop' && r.crop) {
        const pic = await extract(
          r.role + ' 造型',
          r.crop.frame,
          r.crop.frame + 1,
          region(r.crop) + 'setsar=1',
        )
        pic.role = r.role
        r.portrait = pic.id
      }
    const first = await extract('起势', start, start + 1, 'setsar=1')
    const last = await extract('收势', end - 1, end, 'setsar=1')
    // Change timestamp at the midpoint between source samples. The first and last
    // source frames map to the first and last output frames, even on short shots.
    const guide = await extract(
      '动作',
      start,
      end,
      "settb=1/24,setpts='if(eq(N,0),0,ceil((N-0.5)*" +
        (frames - 1) +
        '/' +
        (length - 1) +
        "))',fps=24:start_time=0:eof_action=pass," +
        'tpad=stop_mode=clone:stop=1,trim=end_frame=' +
        frames +
        ',scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1',
      true,
    )
    guard(Math.round(guide.duration * 24) === frames, '动作视频归一化失败，请重新选取区间')
    const binding = {
      first: route.anchors ? first.id : '',
      last: route.anchors ? last.id : '',
      extras:
        route.mode === 'reference'
          ? [...people.flatMap((r) => (r.portrait ? [r.portrait] : [])), guide.id]
          : [],
      voices: [],
    }
    const motion: Motion = {
      source: a.source,
      start,
      end,
      frames,
      guide: guide.id,
      first: first.id,
      last: last.id,
      people,
      keyframes: uniqueFrames([
        ...stats.keyframes,
        ...(a.keyframes || []),
        ...(a.beats || []).map((b) => b.frame),
      ]),
      ...(a.beats?.length ? { beats: a.beats } : {}),
      ...(a.foreground ? { foreground: a.foreground } : {}),
      ...(wipes.length ? { wipes } : {}),
      wide: a.wide,
      focus: a.focus,
      ...route,
    }
    const s: Shot = {
      ...structuredClone(newShot),
      id: id(),
      motion,
      title,
      description: a.description || '按原片保持动作次序、运镜与起落位置。',
      english:
        a.english?.trim() ||
        (route.mode === 'reference'
          ? 'Follow the action and camera path in the supplied clip, in forward time.'
          : 'Move naturally from the opening to the closing frame.'),
      notes: '原片 ' + start + '–' + (end - 1) + ' 帧 · 24 fps · ' + route.route,
      roles: people.map((r) => r.role),
      mode: route.mode,
      model: a.model || 'auto',
      seconds,
      seed: a.seed ?? start,
      steps: 8,
      refs: refsFor(route.mode, binding),
      binding,
    }
    p.shots.push(s)
    p.scriptReview = 'pending'
    return s
  } finally {
    // Only files created in this invocation's private temporary directory.
    for (const f of fs.readdirSync(temp)) fs.unlinkSync(path.join(temp, f))
    fs.rmdirSync(temp)
  }
}
function aligned(seq: Buffer[], n: number) {
  return Array.from({ length: n }, (_, i) => seq[Math.round((i * (seq.length - 1)) / (n - 1))])
}
export async function checkMotion(p: Project, m: Motion, file: string, n: number) {
  guard(n >= 3 && n <= 24 * 30, '对照视频时长超出范围')
  const g = await samples(source(p, m.guide).file, 0, m.frames)
  const v = await samples(file, 0, n)
  return diagnose(m, aligned(g, n), v)
}
export async function inspectMotion(p: Project, a: z.infer<typeof tools.inspect_motion.shape>) {
  const s = p.shots.find((s) => s.id === a.shot),
    take = a.take || s?.take
  guard(s && take && s.takes.includes(take), '请选择本镜的候选')
  const v = source(p, take)
  const m = v.item.motionSource ?? s.motion
  guard(m, '该镜没有动作引导')
  const check = v.item.motionCheck ?? (await checkMotion(p, m, v.file, v.frames))
  const center = a.center
  guard(center === undefined || (center >= m.start && center < m.end), '请用本镜范围内的原片帧号')
  const indices =
    center === undefined
      ? uniqueFrames(m.keyframes.map((i) => indexAt(m, i)))
      : uniqueFrames(
          Array.from({ length: 7 }, (_, i) =>
            indexAt(m, Math.max(m.start, Math.min(m.end - 1, center + i - 3))),
          ),
        )
  const target = indices.map((i) => Math.round((i * (v.frames - 1)) / (m.frames - 1)))
  const w = Math.min(380, Math.floor(2000 / indices.length)),
    h = 210
  const focus = a.focus ?? (center === undefined ? undefined : m.focus)
  const top = await samples(source(p, m.guide).file, 0, m.frames, indices, w, h, focus)
  const uniq = uniqueFrames(target)
  const lower = await samples(v.file, 0, v.frames, uniq, w, h, focus)
  return {
    report: {
      revision: p.rev,
      take,
      check,
      motion: m,
      beats: beatPlan(m, v.frames),
      center,
      focus,
      sourceFrames: indices.map((i) => sourceAt(m, i)),
      takeFrames: target,
      layout: '上排动作引导，下排候选。按列对比。颜色与亮度差异仅提示复看，不能确认身份或自动验收。',
    },
    image: sheet([...top, ...target.map((i) => lower[uniq.indexOf(i)])], w, h, indices.length),
  }
}
