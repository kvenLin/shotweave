import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { probe, hash, download } from './artifacts'
import { enginePlan, installEngine, isEngine, managedBinary, preferredVersion, runtimeStatus } from './engine'
export { probe, hash } from './artifacts'
import catalog from './catalog.json'
import { cfg, root, configFile, save, first, guard, ensure, run, type Run } from './base'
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
  relay: ['relay', 'relay_vae'],
  seedvr: ['seedvr', 'seed_vae'],
  control: ['text', 'video', 'audio', 'enc', 'ref_int8', 'control'],
  refvsr: ['text', 'video', 'audio', 'enc', 'ref_int8', 'ref_adapter', 'ref_up'],
  decoder: ['enc'],
  selflift: ['selflift'],
  pose: ['rtmpose'],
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
  if (k === 'rtmpose') return path.join(cfg.models, 'pose', row.file)
  if (k === 'selflift') return path.join(cfg.models, 'latent_upscale_models', path.basename(row.file))
  if (k === 'ref_adapter' || k === 'ref_up')
    return path.join(
      cfg.models,
      k === 'ref_adapter' ? 'loras' : 'latent_upscale_models',
      'TaoMate-RefVSR',
      row.file,
    )
  return path.join(cfg.models, row.file.replace(/^dit\//, 'diffusion_models/'))
}
const isArchive = (k: string) => k === 'uv' || k === 'ffmpeg'
const binPath = (k: string) => path.join(cfg.cache, 'tools', k, k === 'uv' ? 'uv.exe' : 'bin/ffmpeg.exe')
const py = () => path.join(cfg.cache, 'superres', 'Scripts', 'python.exe')
export const python = () => first(py(), cfg.python)
const poseUv = () => first(binPath('uv'), path.join(os.homedir(), '.local', 'bin', 'uv.exe'))
export const posePython = () => path.join(cfg.cache, 'pose', 'Scripts', 'python.exe')
const poseCheck = [
  '-I',
  '-c',
  'import numpy,cv2,onnxruntime as ort;print(int("CPUExecutionProvider" in ort.get_available_providers()))',
]
export const binary = () => (cfg.engine === 'managed' ? managedBinary() : first(cfg.tela) || managedBinary())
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
export function telaEnv(exe: string) {
  return {
    ...process.env,
    TELA_OFFLINE: '1',
    TELA_MODELS: cfg.models,
    TELA_FFMPEG: cfg.ffmpeg,
    TELA_FFPROBE: ffprobe(),
    TELA_CACHE: path.join(cfg.cache, 'tela'),
    TELA_PREVIEW_PROTO: 'ansi',
    NO_COLOR: undefined,
    PATH: path.dirname(cfg.ffmpeg) + path.delimiter + path.dirname(exe) + path.delimiter + process.env.PATH,
  }
}
export function plan(profile: string, engineVersion?: string) {
  guard(Object.hasOwn(profiles, profile), '请选择已登记的版本')
  const keys = [...profiles[profile]]
  if (profile === 'sr' && !python()) keys.push('uv')
  if (profile === 'pose' && !poseUv()) keys.push('uv')
  if (
    !isEngine(profile) &&
    !isArchive(profile) &&
    profile !== 'sr' &&
    profile !== 'pose' &&
    cfg.engine !== 'mcp' &&
    !binary()
  )
    keys.unshift(cfg.version)
  if (!isEngine(profile) && !isArchive(profile) && (!fs.existsSync(cfg.ffmpeg) || !fs.existsSync(ffprobe())))
    keys.unshift('ffmpeg')
  const items = keys.map((k) => {
    if (isEngine(k)) return enginePlan(k, isEngine(profile) ? engineVersion : preferredVersion())
    const item = entry(k),
      location = model(k),
      ready = valid(k)
    const previous = ready && item.previous?.size === fs.statSync(location).size ? item.previous : undefined
    return { ...item, ...previous, ready, location, cached: false }
  })
  return { profile, items, bytes: items.filter((i) => !i.ready && !i.cached).reduce((s, i) => s + i.size, 0) }
}
export async function diagnostics(checkUpdates = false) {
  const [gpu, ff, fp, cli, sr, runtime, pose] = await Promise.all([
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
    runtimeStatus(checkUpdates),
    valid('rtmpose') && probe(posePython(), poseCheck, 12000),
  ])
  const [name, total, free, driver, load, cap] = gpu
    .split('\n')[0]
    .split(',')
    .map((s) => s.trim())
  const gpuInfo = name ? { name, total: +total, free: +free, driver, load: +load, cap: +cap } : null
  const plans = Object.keys(profiles).map((k) => plan(k))
  return {
    gpu: gpuInfo,
    runtime: { ...runtime, executable: binary() },
    ffmpeg: !!(ff && fp),
    cli,
    sr: sr === '1' && valid('sr'),
    pose: pose === '1',
    plans,
    recommend: gpuInfo && gpuInfo.total > 10500 ? '12gb' : '6gb',
    driverUrl: 'https://www.nvidia.com/drivers/',
    next: !gpu
      ? '先安装 NVIDIA 驱动并重启电脑'
      : !ff || !fp
        ? '从完整便携包启动，或指定 FFmpeg 所在位置'
        : !cli && cfg.engine !== 'mcp'
          ? '请安装镜织独立引擎，已有模型会自动复用'
          : plan(cfg.profile).bytes
            ? '下载当前 H3 方案缺失的权重'
            : '可以先渲染一个短镜头',
  }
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
  const item = entry(k)
  if (!isArchive(k) || !fs.existsSync(file) || (await hash(file, ctx.signal)) !== item.sha256) {
    const url = item.repo
      ? (cfg.mirror ? 'https://hf-mirror.com/' : 'https://huggingface.co/') +
        item.repo +
        '/resolve/' +
        (item.revision ?? 'main') +
        '/' +
        item.file
      : urls[k] + path.basename(file)
    await download(item, file, url, isArchive(k), ctx)
  }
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
export async function install(profile: string, ctx: Run, engineVersion?: string) {
  const list = plan(profile, engineVersion).items
  for (const [idx, it] of list.entries()) {
    ctx.signal.throwIfAborted()
    const progress: Run = {
      ...ctx,
      report: (p, msg) => ctx.report((idx + p) / (list.length + (profile === 'sr' ? 1 : 0)), msg),
    }
    if ('version' in it && isEngine(it.id)) {
      await installEngine(it.id, it.version, progress)
      continue
    }
    await installOne(it.id, progress)
    if (it.id === 'ffmpeg') {
      guard(await probe(binPath('ffmpeg'), ['-version']), '无法启动 FFmpeg')
      cfg.ffmpeg = binPath('ffmpeg')
      save(configFile, cfg)
    }
  }
  if (profile === 'pose') {
    const uv = poseUv()
    guard(uv, '未找到 uv 安装工具')
    const env = {
      ...process.env,
      UV_CACHE_DIR: path.join(cfg.cache, 'uv'),
      UV_PYTHON_INSTALL_DIR: path.join(cfg.cache, 'interpreters'),
    }
    ctx.report(0.92, '安装独立 CPU 姿态运行环境，不修改视频模型和其他 Python 环境')
    if (!fs.existsSync(posePython())) {
      const current = await probe(cfg.python, [
        '-I',
        '-c',
        'import sys;print(int((3,10)<=sys.version_info[:2]<=(3,13)))',
      ])
      await run(
        uv,
        ['venv', '--python', current === '1' ? cfg.python : '3.12', path.dirname(path.dirname(posePython()))],
        ctx,
        undefined,
        env,
      )
    }
    await run(
      uv,
      [
        'pip',
        'install',
        '--python',
        posePython(),
        '--only-binary',
        ':all:',
        'numpy==2.2.6',
        'opencv-python-headless==4.12.0.88',
        'onnxruntime==1.23.2',
      ],
      ctx,
      undefined,
      env,
    )
    guard(
      (await probe(posePython(), poseCheck, 20000)) === '1',
      '无法启动 CPU 姿态环境，请检查 Python 运行库',
    )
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
