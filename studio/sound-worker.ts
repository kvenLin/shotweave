import fs from 'node:fs'
import path from 'node:path'
import { cfg, commit, dirOf, ensure, findProject, guard, log, now, activeProject, under } from './base'
import { hasRight, type Job, type Project } from './types'
import { inspect, ingest } from './media'
import { withSound, SoundError } from './codex-sound'
import { receiveSound, type SoundRecipe } from './sound'

function audioFolder(p: Project, job: string) {
  const root = dirOf(p.id)
  const privateDir = ensure(path.join(root, '.sound'))
  const media = ensure(path.join(root, 'media'))
  guard(under(privateDir, root) && under(media, root) && /^[0-9a-f-]{36}$/.test(job), '项目音频目录无效')
  // A restart may have left a partially received pair. Never replace or trust it.
  const folder = fs.mkdtempSync(path.join(privateDir, job + '-'))
  return { privateDir, folder }
}

export function soundProject(j: Job) {
  const p = findProject(j.project)
  if (
    j.actor === 'agent' &&
    (!cfg.agent ||
      (cfg.activeOnly && activeProject(j.workspace || '') !== p.id) ||
      !hasRight(p.rights, 'generate_sound'))
  )
    throw new SoundError('项目已切换或 Sound 权限已撤销，已停止处理。')
  return p
}

export async function runSoundJob(j: Job, signal: AbortSignal, persist: () => void, session = withSound) {
  const recipe = j.recipe as SoundRecipe
  const brief = recipe.brief
  const check = () => {
    signal.throwIfAborted()
    return soundProject(j)
  }
  const update = (message: string, progress: number) => {
    Object.assign(j, { message, progress, updated: now() })
    persist()
  }
  j.state = 'running'
  j.started = now()
  j.sound = { kind: brief.kind }
  let staging: string | undefined
  try {
    update('正在连接 Codex 的 Sound 工具', 0.03)
    const initial = check()
    const { privateDir, folder } = audioFolder(initial, j.id)
    staging = folder
    const files = await session(signal, (client) =>
      receiveSound(client, recipe, { signal, folder, check, update }),
    )
    if (files.pending) {
      j.sound.recoverable = true
      throw new SoundError('Sound 仍在处理，可稍后查询原任务，不会重复提交。')
    }
    check()
    update('验证音频并回填候选', 0.92)
    const header = Buffer.alloc(12)
    const fd = fs.openSync(files.wav, 'r')
    try {
      fs.readSync(fd, header)
    } finally {
      fs.closeSync(fd)
    }
    if (header.toString('ascii', 0, 4) !== 'RIFF' || header.toString('ascii', 8, 12) !== 'WAVE')
      throw new SoundError('Sound 返回的 WAV 无效。')
    const info = await inspect(files.wav)
    if (
      !info.sound ||
      info.width ||
      !info.audioCodec?.startsWith('pcm_') ||
      !Number.isFinite(info.duration) ||
      info.duration <= 0 ||
      Math.abs(brief.duration - info.duration) > 0.55
    )
      throw new SoundError('Sound 返回的音频格式或时长与请求不符，未加入候选。')
    const audio = await ingest(check(), files.wav, 'original.wav')
    const privateFile = path.join(privateDir, audio.id + '.dat')
    let copied = false
    try {
      const current = check()
      const p = structuredClone(current)
      if (p.assets.some((a) => a.sound?.job === j.id)) throw new SoundError('这个 Sound 任务已有候选。')
      audio.sound = { ...brief, job: j.id, continuation: !!files.dat }
      audio.name =
        'Sound · ' +
        (brief.name ||
          brief.caption
            .split(/[。！？.!?\n]/)[0]
            .trim()
            .slice(0, 48) ||
          '音频候选')
      if (files.dat) {
        fs.copyFileSync(files.dat, privateFile, fs.constants.COPYFILE_EXCL)
        copied = true
      }
      p.assets.unshift(audio)
      commit(p)
      j.result = audio.id
      j.sound.seconds = audio.duration
    } catch (e) {
      if (copied) fs.rmSync(privateFile, { force: true })
      fs.rmSync(path.join(dirOf(initial.id), audio.file), { force: true })
      throw e
    }
    j.state = 'done'
    j.progress = 1
    j.message = files.dat ? 'Sound 音频已回填，待试听' : 'WAV 已回填，未能保存续作文件'
    delete recipe.task
    try {
      fs.unlinkSync(files.wav)
      if (files.dat) fs.unlinkSync(files.dat)
    } catch {
      /* Never undo a committed candidate if a temporary file is busy. */
    }
  } catch (error) {
    j.state = signal.aborted ? 'cancelled' : 'failed'
    j.message = signal.aborted
      ? recipe.submitted
        ? '本机已停止接收，Sound 端可能仍在处理。'
        : '已取消'
      : error instanceof SoundError
        ? error.message
        : recipe.submitted
          ? '无法确认 Sound 结果，请在原账号核对。未重复生成。'
          : '未能连接 Sound，请检查 Codex 登录、插件和授权。'
  } finally {
    if (staging) {
      try {
        fs.rmdirSync(staging)
      } catch {
        /* Keep received originals after a partial or failed import. */
      }
    }
    j.updated = now()
    persist()
    log('worker', j.message, j.title, j.project)
  }
}
