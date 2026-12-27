import fs from 'node:fs'
import path from 'node:path'
import { cfg, exec, guard, mediaPath, id, now, ensure, run, dirOf, type Run } from './base'
import { type Asset, type Media, type Project, blocks, duration, asset } from './types'
import { hash, python, model, entry, ffprobe } from './environment'
import { musicMix } from './music-media'
import { sourceLevel } from './music'

export const types: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.flac': 'audio/flac',
}
const ff = (...a: string[]) => ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...a]
const simple: Run = { signal: new AbortController().signal, report() {} }
export async function still(p: Project, aid: string, time: number) {
  const a = asset(p, aid)
  guard(a && a.kind !== 'audio', '请选择图片或视频')
  const at = a.kind === 'image' ? 0 : time
  guard(a.kind === 'image' || at < a.duration, '时间超出原片长度')
  const seek = a.kind === 'image' ? [] : ['-ss', String(Math.min(at, Math.max(0, a.duration - 1 / 24)))]
  const args = ff(
    ...seek,
    '-i',
    mediaPath(p, aid),
    '-frames:v',
    '1',
    '-vf',
    'scale=960:960:force_original_aspect_ratio=decrease',
    '-q:v',
    '3',
    '-f',
    'image2pipe',
    '-c:v',
    'mjpeg',
    'pipe:1',
  )
  const { stdout } = await exec(cfg.ffmpeg, args, {
    encoding: 'buffer',
    windowsHide: true,
    timeout: 18000,
    maxBuffer: 4 * 1024 * 1024,
  })
  guard(stdout.length > 0, '该时间点没有可用帧')
  return { data: stdout.toString('base64'), mimeType: 'image/jpeg' }
}
export async function listen(p: Project, aid: string, time: number, seconds: number) {
  const a = asset(p, aid)
  guard(a && (a.kind === 'audio' || a.kind === 'video') && !a.archived, '请指定项目内的音频或视频')
  guard(time < a.duration, '起点超出音频范围')
  const { stdout } = await exec(
    cfg.ffmpeg,
    ff(
      '-ss',
      String(time),
      '-i',
      mediaPath(p, aid),
      '-t',
      String(seconds),
      '-vn',
      '-ac',
      '1',
      '-ar',
      '24000',
      '-c:a',
      'pcm_s16le',
      '-f',
      'wav',
      'pipe:1',
    ),
    {
      windowsHide: true,
      timeout: 15000,
      maxBuffer: 1024 * 1024,
      encoding: 'buffer',
    },
  )
  guard(stdout.length > 80, '没有可播放的音频')
  return { data: stdout.toString('base64'), mimeType: 'audio/wav' }
}
export async function inspect(src: string, mp4Only = false) {
  const out = await exec(
    ffprobe(),
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration:stream=codec_type,codec_name,width,height,duration,sample_rate,avg_frame_rate,r_frame_rate,color_space,pix_fmt,nb_frames',
      '-of',
      'json',
      ...(mp4Only ? ['-protocol_whitelist', 'file', '-f', 'mov', '-enable_drefs', '0'] : []),
      src,
    ],
    { windowsHide: true, timeout: 15000 },
  )
  const data = JSON.parse(out.stdout),
    video = data.streams.find((s: any) => s.codec_type === 'video'),
    audio = data.streams.find((s: any) => s.codec_type === 'audio')
  return {
    width: +video?.width || 0,
    height: +video?.height || 0,
    duration: Number(video?.duration) || Number(data.format.duration) || Number(audio?.duration) || 0,
    sound: !!audio,
    audioDuration: Number(audio?.duration) || 0,
    audioCodec: audio?.codec_name,
    frames: Number(video?.nb_frames) || undefined,
    codec: video?.codec_name,
    fps: video?.avg_frame_rate,
    nominalFps: video?.r_frame_rate,
    colorSpace: video?.color_space,
    pixelFormat: video?.pix_fmt,
  }
}
export async function ingest(
  p: Project,
  src: string,
  name = path.basename(src),
  ctx = simple,
): Promise<Asset> {
  const ext = path.extname(name).toLowerCase()
  guard(Object.hasOwn(types, ext), '支持 PNG、JPG、WebP、MP4、MOV、WebM、MP3、M4A、OGG、Opus、FLAC 和 WAV')
  const kind = types[ext].split('/')[0] as Media
  guard(fs.statSync(src).isFile(), '请选择媒体文件')
  const uid = id(),
    dir = dirOf(p.id)
  const info = await inspect(src)
  if (kind === 'audio' && info.audioDuration > 0) info.duration = info.audioDuration
  guard(kind === 'audio' ? info.sound : info.width > 0, '无法识别媒体内容')
  if (kind === 'image')
    guard(
      ['png', 'mjpeg', 'webp'].includes(info.codec) && !info.sound && info.width * info.height <= 64000000,
      '请提供有效的静态图片',
    )
  guard(kind === 'image' || info.duration > 0, '素材缺少时长')
  ensure(path.join(dir, 'media'))
  ensure(path.join(dir, 'thumb'))
  const convert = kind === 'video' && (ext === '.mov' || !['h264', 'vp9', 'av1', 'vp8'].includes(info.codec))
  const file = 'media/' + uid + (convert ? '.mp4' : ext)
  const dest = path.join(dir, file)
  if (convert)
    await run(
      cfg.ffmpeg,
      ff('-i', src, '-c:v', 'libx264', '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'aac', dest),
      ctx,
    )
  else await fs.promises.copyFile(src, dest)
  const thumbnail = kind === 'audio' ? '' : 'thumb/' + uid + '.jpg'
  if (thumbnail)
    await run(
      cfg.ffmpeg,
      ff(
        '-ss',
        String(Math.min(0.35, info.duration * 0.2)),
        '-i',
        dest,
        '-frames:v',
        '1',
        '-vf',
        'scale=420:420:force_original_aspect_ratio=decrease',
        '-q:v',
        '3',
        path.join(dir, thumbnail),
      ),
      ctx,
    )
  return {
    id: uid,
    kind,
    file,
    thumbnail,
    name: path.basename(name),
    created: now(),
    width: info.width,
    height: info.height,
    duration: info.duration,
    review: 'pending',
    note: '',
  }
}
// A plugin cache can be replaced while an older service drains its queue.
const enhanceScript = fs.readFileSync(path.join(__dirname, 'enhance.py'))
export async function enhance(p: Project, take: string, work: string, strength: number, ctx: Run) {
  const py = python()
  guard(py, '请先安装超分环境')
  const weight = model('sr')
  guard(
    fs.existsSync(weight) && (await hash(weight, ctx.signal)) === entry('sr').sha256,
    '请先安装并校验 Real-ESRGAN x2plus',
  )
  const src = mediaPath(p, take),
    out = path.join(work, 'enhanced.mp4')
  const script = path.join(work, 'enhance.py')
  fs.writeFileSync(script, enhanceScript)
  await run(py, ['-I', script, cfg.ffmpeg, ffprobe(), src, out, weight, String(strength)], ctx, (str) => {
    const m = /FRAME (\d+) (\d+)/.exec(str)
    if (m) ctx.report(+m[1] / +m[2], 'Real-ESRGAN · ' + m[1] + ' / ' + m[2] + ' 帧')
  })
  return out
}
export async function render(p: Project, size: number, work: string, ctx: Run) {
  const problems = blocks(p)
  guard(!problems.length, problems.join(' · '))
  const [rw, rh] = p.ratio.split(':').map(Number)
  const w = Math.round((size * rw) / Math.min(rw, rh) / 2) * 2,
    h = Math.round((size * rh) / Math.min(rw, rh) / 2) * 2
  const list: string[] = []
  let total = 0
  for (const [i, s] of p.shots.entries()) {
    ctx.report(i / (p.shots.length + 1), '整理镜头 ' + (i + 1) + ' / ' + p.shots.length)
    const src = mediaPath(p, s.take),
      info = await inspect(src)
    const n = Math.round(24 * duration(s)),
      secs = n / 24,
      part = 'shot-' + i + '.mkv'
    guard(n >= 1, '镜头需要至少一帧')
    const args = ff('-ss', String(s.trimIn), '-t', String(secs), '-i', src)
    const keepSound = info.sound && sourceLevel(p, s) > 0
    if (!keepSound) args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000')
    args.push(
      '-map',
      '0:v:0',
      '-map',
      keepSound ? '0:a:0' : '1:a:0',
      '-vf',
      'fps=24,scale=' +
        w +
        ':' +
        h +
        ':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos,pad=' +
        w +
        ':' +
        h +
        ':(ow-iw)/2:(oh-ih)/2,setsar=1,tpad=stop_mode=clone:stop_duration=0.2,trim=end_frame=' +
        n +
        ',setpts=N/(24*TB)',
      '-af',
      'aresample=48000,volume=' + s.volume + ',apad,atrim=end_sample=' + n * 2000 + ',asetpts=N/SR/TB',
      '-t',
      String(secs),
      '-c:v',
      'libx264',
      '-crf',
      '16',
      '-preset',
      'veryfast',
      '-bf',
      '0',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'pcm_s16le',
      '-ac',
      '2',
      path.join(work, part),
    )
    await run(cfg.ffmpeg, args, ctx)
    list.push("file '" + part + "'", 'duration ' + secs.toFixed(9))
    total += n
  }
  const listFile = path.join(work, 'join.ffconcat')
  fs.writeFileSync(listFile, 'ffconcat version 1.0\n' + list.join('\n') + '\n')
  ctx.report(0.94, '写入 MP4 并核对音画时长')
  const args = ff('-f', 'concat', '-safe', '1', '-i', listFile)
  if (p.mv) args.push(...musicMix(p, total))
  else if (p.music) {
    args.push(
      '-stream_loop',
      '-1',
      '-i',
      mediaPath(p, p.music),
      '-filter_complex',
      '[1:a]aresample=48000,volume=' +
        p.musicGain +
        ',afade=t=out:st=' +
        Math.max(0.01, total / 24 - 0.72) +
        ':d=0.72[m];[0:a][m]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95:latency=1[a]',
      '-map',
      '0:v:0',
      '-map',
      '[a]',
    )
  } else args.push('-map', '0:v:0', '-map', '0:a:0')
  const filename =
    (p.title.replace(/[<>:"/\\|?*\x00-\x1F]/g, '-').slice(0, 52) || 'Film') +
    '-' +
    size +
    'P-' +
    id().slice(0, 8) +
    '.mp4'
  const dest = path.join(ensure(cfg.exports), filename),
    temp = path.join(work, 'master.mp4')
  await run(
    cfg.ffmpeg,
    [
      ...args,
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-ar',
      '48000',
      '-b:a',
      '256k',
      '-t',
      String(total / 24),
      '-movflags',
      '+faststart',
      temp,
    ],
    ctx,
  )
  const result = await inspect(temp)
  guard(
    result.width === w &&
      result.height === h &&
      result.sound &&
      (!p.mv || (result.frames === total && Math.abs(result.audioDuration - total / 24) < 1 / 24)) &&
      Math.abs(result.duration - total / 24) < 0.08,
    '输出时长或音轨异常，请核对素材后重新导出',
  )
  ctx.signal.throwIfAborted()
  await fs.promises.copyFile(temp, dest, fs.constants.COPYFILE_EXCL)
  return {
    id: id(),
    path: dest,
    name: filename,
    duration: result.duration,
    when: now(),
    width: w,
    height: h,
    count: p.shots.length,
    revision: p.rev,
    cover: p.shots[0]?.take,
  }
}
