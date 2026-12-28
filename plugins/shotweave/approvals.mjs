// Opt-in only. Run from the installed copy so the grant matches this exact tool set.
import { realpathSync } from 'node:fs'
import { runCodex, withCodex } from './codex-client.mjs'
import policy from './tool-policy.json' with { type: 'json' }

const plugin = 'shotweave@shotweave'
const section = 'plugins.' + plugin + '.mcp_servers.shotweave'
const mode = process.argv[2]
const ordinary = new Set(['read', 'open', 'add', 'change'])
const protectedTools = new Set(['install_profile', 'install_relyric', 'export_film'])
const names = Object.keys(policy)
const expected = Object.fromEntries(
  names.map((name) => {
    // An unknown effect is never an opt-in. A new name also needs a new explicit grant.
    const allow = mode === '--enable' && ordinary.has(policy[name]) && !protectedTools.has(name)
    return [name, { approval_mode: allow ? 'approve' : 'prompt' }]
  }),
)
const current = (config) => config.plugins?.[plugin]?.mcp_servers?.shotweave
const matches = (server) =>
  server?.default_tools_approval_mode === 'prompt' &&
  names.every((name) => server.tools?.[name]?.approval_mode === expected[name].approval_mode)

async function configure(request) {
  const { layers, config } = await request('config/read', { includeLayers: true })
  const user = layers.find((layer) => layer.name.type === 'user')
  if (!user?.version || !config.plugins?.[plugin]?.enabled) throw Error('请先安装并启用镜织插件。')
  let live = current(config)
  if (mode !== '--status' && !matches(current(user.config))) {
    // Use Codex's versioned TOML editor. Preserve unrelated settings and per-tool restrictions.
    await request('config/batchWrite', {
      expectedVersion: user.version,
      edits: [
        { keyPath: section + '.default_tools_approval_mode', mergeStrategy: 'replace', value: 'prompt' },
        { keyPath: section + '.tools', mergeStrategy: 'upsert', value: expected },
      ],
    })
    live = current((await request('config/read', {})).config)
  }
  if (mode !== '--status' && !matches(live))
    throw Error('镜织实际权限与所选规则不一致，请检查 Codex 的配置层级。')
  const getMode = (name) => live?.tools?.[name]?.approval_mode ?? live?.default_tools_approval_mode ?? 'auto'
  const approved = names.filter((name) => getMode(name) === 'approve')
  console.log(
    'ShotWeave | 已授权 ' +
      approved.length +
      '/' +
      names.length +
      ' | 安装 ' +
      getMode('install_profile') +
      ' | 转谱安装 ' +
      getMode('install_relyric') +
      ' | 导出 ' +
      getMode('export_film') +
      ' | 新工具 ' +
      (live?.default_tools_approval_mode ?? 'auto'),
  )
}

try {
  if (!['--enable', '--prompt', '--status'].includes(mode))
    throw Error('请指定 --enable 一次授权常规创作、--prompt 全部逐次询问或 --status 查看权限。')
  const server = JSON.parse(runCodex(['mcp', 'get', 'shotweave', '--json']))
  const t = server.transport
  if (
    !server.enabled ||
    t?.args?.[0] !== './mcp.cjs' ||
    t.args[1] !== 'mcp' ||
    !t.cwd ||
    realpathSync(t.cwd) !== realpathSync(import.meta.dirname)
  )
    throw Error('请从当前启用的镜织插件安装目录运行授权工具。')
  await withCodex({}, configure)
} catch (e) {
  console.error('镜织授权检查失败。' + e.message)
  process.exitCode = 1
}
