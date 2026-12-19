import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'shotweave-engine-'))
const ctx = { signal: new AbortController().signal, report() {} }
const digest = (data) => createHash('sha256').update(data).digest('hex')
const fixture = (home, version) => {
  const base = path.join(home, 'pkg-' + version)
  fs.mkdirSync(path.join(base, 'bin'), { recursive: true })
  fs.writeFileSync(path.join(base, 'bin', 'tela.exe'), version)
  fs.writeFileSync(path.join(base, 'bin', 'tela.dll'), 'standalone')
  return execFileSync('tar', ['-cf', '-', 'bin'], { cwd: base, windowsHide: true })
}
const release = (version, data) => ({
  tag_name: 'v' + version,
  draft: false,
  prerelease: false,
  assets: ['128', '134'].map((cuda) => {
    const name = 'tela-windows-x86_64-cu' + cuda + '.zip'
    return {
      name,
      browser_download_url: 'https://github.com/sfumato-ai/tela/releases/download/v' + version + '/' + name,
      size: data.length,
      digest: 'sha256:' + digest(data),
    }
  }),
})
async function engineFixture(t) {
  const home = dir()
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const config = path.join(home, 'config.json')
  fs.writeFileSync(
    config,
    JSON.stringify({
      engine: 'auto',
      tela: path.join(home, 'legacy', 'resources', 'bin', 'tela.exe'),
      models: path.join(home, 'weights'),
      profile: 'nv',
      budget: '16gb',
      allowSetup: false,
    }),
  )
  // Exercise real download, checksum, unpack, version switching and receipts. Only the executable probe is a fixture.
  const outfile = path.join(home, 'check.cjs')
  await build({
    stdin: {
      contents: "export * from './studio/engine'; export {cfg} from './studio/base'",
      resolveDir: process.cwd(),
    },
    platform: 'node',
    bundle: true,
    format: 'cjs',
    outfile,
    define: { 'process.env.SHOTWEAVE_HOME': JSON.stringify(home) },
    plugins: [
      {
        name: 'engine-probe',
        setup(b) {
          b.onResolve({ filter: /^\.\/artifacts$/ }, (args) =>
            args.importer.endsWith('engine.ts') ? { path: 'fixture', namespace: 'test' } : undefined,
          )
          b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
            contents:
              "export {download,hash} from './studio/artifacts'; import fs from 'node:fs';export async function probe(exe,args){return args[0]==='--version'?'tela '+fs.readFileSync(exe,'utf8'):'render --models --checkpoint --vram-budget --quant --ref --prompt --preview --steps --qkv-chunk'}",
            resolveDir: process.cwd(),
          }))
        },
      },
    ],
  })
  return {
    home,
    config,
    api: require(outfile),
    restart() {
      delete require.cache[outfile]
      return require(outfile)
    },
  }
}
test('Standalone version upgrade, offline rollback and failed install keep model settings and the active pointer', async (t) => {
  const { home, api, config, restart } = await engineFixture(t)
  assert.equal(api.cfg.engine, 'managed')
  assert.equal(api.cfg.tela, '')
  const old = fixture(home, '2.0.1'),
    next = fixture(home, '2.0.2')
  let current = release('2.0.1', old),
    payload = old,
    requests = 0
  t.mock.method(globalThis, 'fetch', async (url) => {
    requests++
    if (url === 'https://api.github.com/repos/sfumato-ai/tela/releases/latest') return Response.json(current)
    assert.ok(current.assets.some((a) => a.browser_download_url === url))
    return new Response(payload)
  })
  assert.equal((await api.runtimeStatus()).latest, '')
  assert.equal(requests, 0)
  const install = async (version) => {
    const info = await api.runtimeStatus(true)
    assert.equal(info.latest, version)
    assert.equal(await api.resolveEngine('cuda128', version), version)
    await api.installEngine('cuda128', version, ctx)
  }
  await install('2.0.1')
  const initial = api.managedBinary()
  assert.ok(initial.startsWith(home))
  current = release('2.0.2', next)
  payload = Buffer.alloc(next.length)
  await assert.rejects(install('2.0.2'), /SHA-256/)
  assert.equal(api.managedBinary(), initial)
  payload = next
  await install('2.0.2')
  const upgraded = api.managedBinary()
  assert.notEqual(upgraded, initial)
  assert.ok(fs.existsSync(initial))
  current = release('2.0.3', next)
  await assert.rejects(install('2.0.3'), /自检/)
  assert.equal(api.managedBinary(), upgraded)
  const restarted = restart()
  assert.equal(restarted.managedBinary(), upgraded)
  const count = requests
  await restarted.installEngine('cuda128', '2.0.1', ctx)
  assert.equal(restarted.managedBinary(), initial)
  assert.equal(requests, count)
  const saved = JSON.parse(fs.readFileSync(config))
  assert.equal(saved.engineVersion, '2.0.1')
  assert.equal(saved.models, path.join(home, 'weights'))
  assert.equal(saved.budget, '16gb')
  assert.equal(saved.profile, 'nv')
  assert.equal(saved.allowSetup, false)
  assert.ok(!fs.existsSync(saved.models))
  const dll = path.join(path.dirname(initial), 'tela.dll')
  fs.writeFileSync(dll, 'broken')
  assert.equal(restarted.managedBinary(), '')
  await restarted.installEngine('cuda128', '2.0.1', ctx)
  assert.equal(fs.readFileSync(dll, 'utf8'), 'standalone')
  assert.equal(requests, count)
})
test('Only official Windows stable builds with the matching tag, URL and digest can enter the catalog', async (t) => {
  const { api } = await engineFixture(t)
  const valid = release('1.2.3', Buffer.from('sample'))
  assert.equal(api.fromGithub(valid).length, 2)
  assert.throws(() => api.fromGithub({ ...valid, prerelease: true }))
  assert.throws(() => api.fromGithub({ ...valid, tag_name: '../1.2.3' }))
  const corrupt = structuredClone(valid)
  corrupt.assets[0].digest = null
  assert.throws(() => api.fromGithub(corrupt), /SHA-256/)
  valid.assets[1].browser_download_url = 'https://example.com/unsigned'
  assert.throws(() => api.fromGithub(valid), /官方仓库/)
  await assert.rejects(api.resolveEngine('nv', '1.2.3'), /独立引擎/)
  t.mock.method(globalThis, 'fetch', async () => {
    throw Error('offline')
  })
  const offline = await api.runtimeStatus(true)
  assert.match(offline.error, /offline/)
  assert.ok(offline.available.some((p) => p.version === api.stable && p.build === 'cuda128'))
})
