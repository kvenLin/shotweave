import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import catalog from './catalog.json'
import { cfg, root, configFile, save, first, exec, guard, ensure, run, type Run } from './base'
export const entry = (key: string) => {
  const e = catalog.find((v) => v.id === key)
  guard(e, '不支持的模型版本')
  return e
}
export const profiles: Record<string, string[]> = {
  ...Object.fromEntries(
    ['ref', 'ref_nv', 'ref_int8'].map((key) => [key, ['text', 'video', 'audio', 'enc', key, 'pika']]),
  ),
  fl: ['text', 'video', 'audio', 'fl', 'turbo'],
  nv: ['text', 'video', 'audio', 'nv', 'turbo'],
  int8: ['text', 'video', 'audio', 'int8'],
  sr: ['sr'],
  ffmpeg: ['ffmpeg'],
  cuda128: ['cuda128'],
  cuda134: ['cuda134'],
}
const gh = 'https://github.com/'
const urls: Record<string, string> = {
  ffmpeg: gh + 'GyanD/codexffmpeg/releases/download/8.0.1/',
  sr: gh + 'xinntao/Real-ESRGAN/releases/download/v0.2.1/',
  uv: gh + 'astral-sh/uv/releases/download/0.11.7/',
}
function destination(k: string) {
  const row = entry(k)
  if (isArchive(k)) return path.join(cfg.cache, 'archives', row.file)
  return path.join(cfg.models, row.file.replace(/^dit\//, 'diffusion_models/'))
}
const isArchive = (k: string) => k.startsWith('cuda') || k === 'uv' || k === 'ffmpeg'
const binPath = (k: string) =>
  path.join(cfg.cache, 'tools', k, k === 'uv' ? 'uv.exe' : k === 'ffmpeg' ? 'bin/ffmpeg.exe' : 'bin/tela.exe')
const py = () => path.join(cfg.cache, 'superres', 'Scripts', 'python.exe')
export const python = () => first(py(), cfg.python)
export const binary = () => first(cfg.tela, binPath(cfg.version))
export function model(k: string) {
  if (isArchive(k)) return binPath(k)
  if (k === 'sr' && !fs.existsSync(destination(k))) {
    const d = path.resolve(root, '../outputs')
    if (fs.existsSync(d))
      return (
        first(...fs.readdirSync(d).map((v) => path.join(d, v, 'assets', path.basename(entry(k).file)))) ||
        destination(k)
      )
  }
  return destination(k)
}
export const valid = (k: string) => {
  const file = model(k)
  if (!fs.existsSync(file)) return false
  const size = fs.statSync(file).size
  return isArchive(k) || size === entry(k).size || size === entry(k).previous?.size
}
export const ffprobe = () => path.join(path.dirname(cfg.ffmpeg), 'ffprobe.exe')
export async function probe(program: string, args: string[], timeout = 6000) {
  if (!program) return ''
  try {
    return (await exec(program, args, { windowsHide: true, timeout })).stdout.trim()
  } catch {
    return ''
  }
}
export async function hash(file: string, signal?: AbortSignal) {
  const h = createHash('sha256')
  for await (const x of fs.createReadStream(file, { signal, highWaterMark: 4 * 1024 * 1024 })) h.update(x)
  return h.digest('hex')
}
export function plan(profile: string) {
  guard(Object.hasOwn(profiles, profile), '请选择已登记的版本')
  const keys = [...profiles[profile]]
  if (profile === 'sr' && !python()) keys.push('uv')
  if (!isArchive(profile) && profile !== 'sr' && !binary()) keys.unshift(cfg.version)
  if (!isArchive(profile) && (!fs.existsSync(cfg.ffmpeg) || !fs.existsSync(ffprobe()))) keys.unshift('ffmpeg')
  const items = keys.map((k) => {
    const item = entry(k),
      location = model(k),
      ready = valid(k)
    const previous = ready && item.previous?.size === fs.statSync(location).size ? item.previous : undefined
    return { ...item, ...previous, ready, location }
  })
  return { profile, items, bytes: items.filter((i) => !i.ready).reduce((s, i) => s + i.size, 0) }
}
export async function diagnostics() {
  const [gpu, ff, fp, cli, sr] = await Promise.all([
    probe('nvidia-smi', [
      '--query-gpu=name,memory.total,memory.free,driver_version,utilization.gpu,compute_cap',
      '--format=csv,noheader,nounits',
    ]),
    probe(cfg.ffmpeg, ['-version']),
    probe(ffprobe(), ['-version']),
    probe(binary(), ['--version']),
    probe(python(), [
      '-I',
      '-c',
      'import importlib.util as i;print(int(all(i.find_spec(k) for k in ["torch","spandrel","numpy"])))',
    ]),
  ])
  const [name, total, free, driver, load, cap] = gpu
    .split('\n')[0]
    .split(',')
    .map((s) => s.trim())
  const gpuInfo = name ? { name, total: +total, free: +free, driver, load: +load, cap: +cap } : null
  const plans = Object.keys(profiles).map(plan)
  return {
    gpu: gpuInfo,
    ffmpeg: !!(ff && fp),
    cli,
    sr: sr === '1' && valid('sr'),
    plans,
    recommend: gpuInfo && gpuInfo.total > 10500 ? '12gb' : '6gb',
    driverUrl: 'https://www.nvidia.com/drivers/',
    next: !gpu
      ? '先安装 NVIDIA 驱动并重启电脑'
      : !ff || !fp
        ? '从完整便携包启动，或指定 FFmpeg 所在位置'
        : !cli
          ? '安装 Tela CUDA 运行包'
          : plan(cfg.profile).bytes
            ? '下载当前 H3 方案缺失的权重'
            : '可以先渲染一个短镜头',
  }
}
async function download(k: string, ctx: Run) {
  const item = entry(k),
    file = destination(k)
  const name = path.basename(file)
  const url = item.repo
    ? (cfg.mirror ? 'https://hf-mirror.com/' : 'https://huggingface.co/') +
      item.repo +
      '/resolve/main/' +
      item.file
    : (urls[k] || gh + 'sfumato-ai/tela/releases/download/v0.5.17/') + name
  ensure(path.dirname(file))
  const temp = file + '.shotweave-part'
  let start = fs.existsSync(temp) ? fs.statSync(temp).size : 0
  if (start > item.size) start = 0
  if (start < item.size) {
    const stat = fs.statfsSync(path.dirname(file))
    guard(
      stat.bavail * stat.bsize > item.size - start + (isArchive(k) ? 2e9 : 1e8),
      '剩余磁盘空间不足，请切换目录',
    )
    const response = await fetch(url, {
      headers: start ? { Range: 'bytes=' + start + '-' } : {},
      signal: ctx.signal,
    })
    guard(response.ok && response.body, '下载失败 HTTP ' + response.status + '，请检查连接或切换镜像')
    if (response.status === 206)
      guard(
        response.headers.get('content-range') === 'bytes ' + start + '-' + (item.size - 1) + '/' + item.size,
        '断点校验失败，服务端范围异常',
      )
    else start = 0
    const began = Date.now()
    let bytes = start,
      last = 0
    const meter = new Transform({
      transform(buf, _enc, cb) {
        bytes += buf.length
        if (bytes > item.size) return cb(Error('资源大小超出清单'))
        if (Date.now() - last > 700) {
          ctx.transfer?.({
            bytes,
            total: item.size,
            rate: Math.round(((bytes - start) * 1000) / Math.max(1000, Date.now() - began)),
          })
          ctx.report(
            (bytes / item.size) * 0.9,
            item.name + ' · ' + Math.round((100 * bytes) / item.size) + '%',
          )
          last = Date.now()
        }
        cb(null, buf)
      },
    })
    await pipeline(
      Readable.fromWeb(response.body as any),
      meter,
      fs.createWriteStream(temp, { flags: start ? 'a' : 'w' }),
      { signal: ctx.signal },
    )
  }
  ctx.transfer?.()
  guard(fs.statSync(temp).size === item.size, '下载中断，重试将继续')
  ctx.report(0.91, '校验 SHA-256 · ' + name)
  if ((await hash(temp, ctx.signal)) !== item.sha256) {
    fs.renameSync(temp, temp + '.bad-' + Date.now())
    throw Error('SHA-256 与清单不符，已隔离未使用。')
  }
  if (fs.existsSync(file)) fs.renameSync(file, file + '.previous-' + Date.now())
  fs.renameSync(temp, file)
}
async function installOne(k: string, ctx: Run) {
  const fp = model(k)
  if (valid(k) && !isArchive(k)) {
    ctx.report(0.05, '核对已有文件 · ' + entry(k).name)
    const sum = await hash(fp, ctx.signal)
    if (sum === entry(k).sha256 || sum === entry(k).previous?.sha256) return
  }
  if (isArchive(k) && valid(k)) return
  const file = destination(k)
  if (!fs.existsSync(file) || (await hash(file, ctx.signal)) !== entry(k).sha256) await download(k, ctx)
  if (!isArchive(k)) return
  const out = ensure(path.join(cfg.cache, 'tools', k))
  await run('tar.exe', ['-xf', file, '-C', out, ...(k === 'ffmpeg' ? ['--strip-components', '1'] : [])], ctx)
  if (!fs.existsSync(binPath(k))) {
    const nested = fs.readdirSync(out, { withFileTypes: true }).filter((v) => v.isDirectory())
    const rel = path.relative(out, binPath(k))
    if (nested.some((v) => fs.existsSync(path.join(out, v.name, rel))))
      await run('tar.exe', ['-xf', file, '-C', out, '--strip-components', '1'], ctx)
  }
  guard(fs.existsSync(binPath(k)), '运行包目录不符合预期，请在设置中指定程序位置')
}
export async function install(profile: string, ctx: Run) {
  const list = plan(profile).items
  for (const [idx, it] of list.entries()) {
    ctx.signal.throwIfAborted()
    await installOne(it.id, { ...ctx, report: (p, msg) => ctx.report((idx + p) / (list.length + 1), msg) })
    if (it.id === 'ffmpeg') {
      guard(await probe(binPath('ffmpeg'), ['-version']), '无法启动 FFmpeg')
      cfg.ffmpeg = binPath('ffmpeg')
      save(configFile, cfg)
    }
    if (it.id.startsWith('cuda')) {
      guard(await probe(binPath(it.id), ['--version']), 'Tela 无法启动，请检查显卡驱动')
      cfg.tela = binPath(it.id)
      cfg.version = it.id
      save(configFile, cfg)
    }
  }
  if (profile === 'sr') {
    const check = ['-I', '-c', 'import torch,spandrel,numpy;print(int(torch.cuda.is_available()))']
    if ((await probe(python(), check, 40000)) !== '1') {
      if (!valid('uv')) await installOne('uv', ctx)
      const uv = binPath('uv')
      ctx.report(0.91, '正在创建 CUDA 超分隔离环境，首次下载依赖约数 GB')
      const env = {
        ...process.env,
        UV_CACHE_DIR: path.join(cfg.cache, 'uv'),
        UV_PYTHON_INSTALL_DIR: path.join(cfg.cache, 'interpreters'),
      }
      if (!fs.existsSync(py()))
        await run(uv, ['venv', '--python', '3.11', path.dirname(path.dirname(py()))], ctx, undefined, env)
      await run(
        uv,
        [
          'pip',
          'install',
          '--python',
          py(),
          'torch==2.8.0',
          'torchvision==0.23.0',
          '--index-url',
          'https://download.pytorch.org/whl/cu128',
        ],
        ctx,
        undefined,
        env,
      )
      await run(
        uv,
        ['pip', 'install', '--python', py(), 'numpy==2.2.6', 'spandrel==0.4.1'],
        ctx,
        undefined,
        env,
      )
      guard((await probe(py(), check, 45000)) === '1', '请检查 CUDA 支持及驱动版本')
    }
  }
  // Installation is independent from the selected precision and memory budget.
  save(configFile, cfg)
}
