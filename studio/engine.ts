import path from 'node:path'
import fs from 'node:fs'
import { z } from 'zod'
import { cfg, configFile, save, home, ensure, run, read, id, guard, under, type Run } from './base'
import { probe, download, hash } from './artifacts'
import pinned from './engines.json'

export const builds = ['cuda128', 'cuda134'] as const
export const isEngine = (key: string): key is Build => builds.some((build) => build === key)
const releaseNumber = z.string().regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/, '请输入三段数字的 Tela 版本号')
const spec = z.object({
  version: releaseNumber,
  build: z.enum(builds),
  size: z.number().int().positive().max(4e9),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
})
type Build = (typeof builds)[number]
type Package = z.infer<typeof spec>
const manifest = spec.extend({
  files: z
    .array(
      z.object({
        name: z.string().min(1),
        size: z.number().nonnegative(),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
      }),
    )
    .min(1),
})
const root = path.join(home, 'engines', 'tela')
const catalog = new Map<string, Package>()
const key = (v: string, b: string) => 'v' + v + '-' + b
export const stable = pinned[0].version
for (const p of pinned) catalog.set(key(p.version, p.build), spec.parse(p))
const fileName = (b: Build) => 'tela-windows-x86_64-cu' + b.slice(4) + '.zip'
const slot = (p: Package) => path.join(root, key(p.version, p.build))
const exe = (dir: string) => path.join(dir, 'bin', 'tela.exe')
const receipt = (dir: string) => path.join(dir, 'shotweave-engine.json')
const title = (p: Package) => 'Tela ' + p.version + ' · CUDA ' + (p.build === 'cuda134' ? '13.4' : '12.8')
const link = (p: Package) =>
  'https://github.com/sfumato-ai/tela/releases/download/v' + p.version + '/' + fileName(p.build)
const archive = (p: Package) => path.join(cfg.cache, 'archives', 'tela', 'v' + p.version, fileName(p.build))

// Only release metadata may come from the network, never an arbitrary URL or command from an MCP client.
export function fromGithub(data: unknown) {
  const release = z
    .object({
      tag_name: z.string(),
      draft: z.literal(false),
      prerelease: z.literal(false),
      assets: z.array(
        z.object({
          name: z.string(),
          size: z.number(),
          digest: z.string().nullish(),
          browser_download_url: z.string(),
        }),
      ),
    })
    .parse(data)
  const version = releaseNumber.parse(release.tag_name.replace(/^v/, ''))
  return builds.map((build) => {
    const item = release.assets.find((a) => a.name === fileName(build))
    guard(
      item && item.digest && item.digest.startsWith('sha256:'),
      '官方发布缺少 Windows 包或 SHA-256，已保留本地版本',
    )
    const pkg = spec.parse({ version, build, size: item.size, sha256: item.digest.slice(7) })
    guard(item.browser_download_url === link(pkg), 'Tela 下载来源与官方仓库不符')
    return pkg
  })
}
async function fetchRelease(version?: string) {
  const endpoint = version ? 'tags/v' + releaseNumber.parse(version) : 'latest'
  const res = await fetch('https://api.github.com/repos/sfumato-ai/tela/releases/' + endpoint, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'ShotWeave' },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  guard(res.ok, '查询 Tela 官方版本失败 · HTTP ' + res.status)
  const items = fromGithub(await res.json())
  for (const p of items) {
    guard(!version || p.version === version, '发布版本与请求不一致')
    const old = catalog.get(key(p.version, p.build))
    guard(!old || old.sha256 === p.sha256, '官方包校验值已变化，请先核实来源')
  }
  for (const p of items) catalog.set(key(p.version, p.build), p)
  return items[0].version
}
function local(dir: string) {
  try {
    const item = manifest.parse(read(receipt(dir), null))
    if (slot(item) !== dir || !item.files.some((f) => f.name === 'bin/tela.exe')) return
    const expected = catalog.get(key(item.version, item.build))
    if (expected && item.sha256 !== expected.sha256) return
    return item
  } catch {
    return
  }
}
function discover() {
  if (!fs.existsSync(root)) return
  for (const d of fs.readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory() || !/^v\d+\.\d+\.\d+-cuda(128|134)$/.test(d.name)) continue
    const item = local(path.join(root, d.name))
    if (item && !catalog.has(d.name)) catalog.set(d.name, spec.parse(item))
  }
}
discover()
export async function resolveEngine(profile: string, version?: string) {
  if (!isEngine(profile)) {
    guard(version === undefined, '只有独立引擎安装方案可以指定 engineVersion')
    return
  }
  const requested = version ?? stable
  if (!catalog.has(key(requested, profile))) await fetchRelease(requested)
  return requested
}
function checkedFiles(pkg: Package) {
  const dir = slot(pkg)
  const info = local(dir)
  if (!info || info.sha256 !== pkg.sha256) return
  try {
    if (!under(dir, root)) return
    for (const f of info.files) {
      const name = path.join(dir, f.name)
      if (!under(name, dir) || fs.statSync(name).size !== f.size) return
    }
    return info.files
  } catch {
    return
  }
}
export function enginePlan(build: string, version = stable) {
  const pkg = catalog.get(key(version, build))
  guard(pkg, '没有可用的 Tela 版本，请检查更新或选择已知版本')
  const ready = !!checkedFiles(pkg)
  return {
    ...pkg,
    id: build,
    repo: '',
    file: fileName(pkg.build),
    name: title(pkg),
    location: exe(slot(pkg)),
    ready,
    cached: fs.existsSync(archive(pkg)) && fs.statSync(archive(pkg)).size === pkg.size,
  }
}
export function preferredVersion() {
  return catalog.has(key(cfg.engineVersion, cfg.version)) ? cfg.engineVersion : stable
}
export function managedBinary() {
  const pkg = catalog.get(key(cfg.engineVersion, cfg.version))
  return pkg && checkedFiles(pkg) ? exe(slot(pkg)) : ''
}
export async function runtimeStatus(check = false) {
  let latest = '',
    error = ''
  if (check) {
    try {
      latest = await fetchRelease()
    } catch (e) {
      error = '检查更新失败，仍可使用已登记版本。' + (e as Error).message.slice(0, 120)
    }
  }
  return {
    root,
    stable,
    latest,
    error,
    active: cfg.engineVersion,
    build: cfg.version,
    mode: cfg.engine,
    available: [...catalog.values()]
      .sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }))
      .map((p) => enginePlan(p.build, p.version)),
  }
}
async function selfTest(dir: string, version: string, ctx: Run) {
  ctx.signal.throwIfAborted()
  const actual = await probe(exe(dir), ['--version'], 12000)
  guard(
    actual.match(/\b(\d+\.\d+\.\d+)\b/)?.[1] === version,
    'Tela 启动自检未通过，未切换引擎。请检查 CUDA 驱动或改用另一分支',
  )
  const help = await probe(exe(dir), ['--help'], 12000)
  const missing = [
    'render',
    '--models',
    '--checkpoint',
    '--vram-budget',
    '--quant',
    '--ref',
    '--prompt',
    '--preview',
    '--steps',
    '--qkv-chunk',
  ].filter((option) => !help.includes(option))
  guard(missing.length === 0, 'Tela 缺少所需参数 ' + missing.join('、') + '，已保留原版')
  ctx.signal.throwIfAborted()
}
async function inventory(dir: string, ctx: Run) {
  const files = []
  for (const rel of fs.readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
    const file = path.join(dir, rel)
    const stat = fs.lstatSync(file)
    guard(!stat.isSymbolicLink() && under(file, dir), '安装包包含无效文件')
    if (!stat.isFile()) continue
    files.push({ name: rel.split(path.sep).join('/'), size: stat.size, sha256: await hash(file, ctx.signal) })
  }
  return files
}
function activate(pkg: Package) {
  // Do not update the in-memory pointer if committing the new config fails.
  const next = { ...cfg, engine: 'managed' as const, engineVersion: pkg.version, version: pkg.build }
  save(configFile, next)
  Object.assign(cfg, next)
}
export async function installEngine(build: string, version: string, ctx: Run) {
  const pkg = catalog.get(key(version, build))
  guard(pkg, '无法识别该引擎版本')
  const target = slot(pkg)
  ctx.report(0.02, '验证独立引擎 · ' + title(pkg))
  const previous = checkedFiles(pkg)
  if (previous) {
    let intact = true
    for (const f of previous) {
      if ((await hash(path.join(target, f.name), ctx.signal)) !== f.sha256) {
        intact = false
        break
      }
    }
    if (intact) {
      await selfTest(target, version, ctx)
      activate(pkg)
      return
    }
  }
  const file = archive(pkg)
  if (
    !fs.existsSync(file) ||
    fs.statSync(file).size !== pkg.size ||
    (await hash(file, ctx.signal)) !== pkg.sha256
  ) {
    await download({ ...pkg, name: title(pkg) }, file, link(pkg), true, ctx)
  }
  ctx.signal.throwIfAborted()
  ctx.report(0.92, '解压独立引擎 · ' + title(pkg))
  const disk = fs.statfsSync(ensure(root))
  guard(disk.bavail * disk.bsize > 2e9, '独立引擎目录剩余空间不足 2 GB，请释放空间后再试')
  const stage = fs.mkdtempSync(path.join(root, '.stage-'))
  try {
    await run(process.platform === 'win32' ? 'tar.exe' : 'tar', ['-xf', file, '-C', stage], ctx)
    guard(
      fs.existsSync(exe(stage)) && fs.existsSync(path.join(stage, 'bin', 'tela.dll')),
      '安装包缺少 Tela 运行文件',
    )
    ctx.report(0.95, '检查运行文件和版本')
    const files = await inventory(stage, ctx)
    await selfTest(stage, version, ctx)
    save(receipt(stage), { ...pkg, files })
    ctx.signal.throwIfAborted()
    const retired = target + '.previous-' + id()
    if (fs.existsSync(target)) fs.renameSync(target, retired)
    try {
      fs.renameSync(stage, target)
      activate(pkg)
    } catch (error) {
      if (fs.existsSync(retired)) {
        if (fs.existsSync(target)) fs.renameSync(target, target + '.inactive-' + id())
        fs.renameSync(retired, target)
      }
      throw error
    }
  } finally {
    if (fs.existsSync(stage) && under(stage, root)) fs.rmSync(stage, { recursive: true, force: true })
  }
}
