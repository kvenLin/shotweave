// End-to-end check with a real Codex CLI, an empty profile and a local Responses fixture.
import { execFileSync } from 'node:child_process'
import { runCodex, withCodex } from '../plugins/shotweave/codex-client.mjs'
import { checkPrompts } from './test-approvals.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const profile = fs.mkdtempSync(path.resolve('.test-plugin-'))
// Codex filters custom environment variables when spawning stdio servers.
// Use the plugin's default location under this disposable user profile as well.
const home = path.join(profile, '.shotweave', 'studio')
const env = {
  ...process.env,
  CODEX_HOME: path.join(profile, 'codex'),
  USERPROFILE: profile,
  HOME: profile,
  SHOTWEAVE_HOME: home,
  SHOTWEAVE_PORT: String(28000 + Math.floor(Math.random() * 24000)),
}
fs.mkdirSync(env.CODEX_HOME)
const run = (...args) => runCodex(args, { env, cwd: profile, timeout: 90000 })
const plugin = 'shotweave@shotweave'
const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'))
const market = process.argv[2] || process.cwd()
const expectedSkills = fs
  .readdirSync('skills', { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort()
assert(expectedSkills.length > 0, 'No source skills found')

async function discover() {
  await withCodex({ env, cwd: profile }, async (request) => {
    const { config } = await request('config/read', {})
    const server = config.plugins[plugin].mcp_servers.shotweave
    assert.equal(server.default_tools_approval_mode, 'prompt')
    const skills = await request('skills/list', { cwds: [profile], forceReload: true })
    const ours = skills.data
      .flatMap((d) => d.skills)
      .filter((s) => s.pluginId === plugin || s.path.includes('shotweave' + path.sep + 'shotweave'))
    console.log(
      'Codex skills:',
      ours.map((s) => [s.name, s.enabled, s.pluginId]),
    )
    assert.deepEqual(
      ours.map((s) => s.name.split(':').at(-1)).sort(),
      expectedSkills,
      'Codex skill discovery differs from source: ' +
        JSON.stringify(skills.data.flatMap((d) => d.errors)).slice(0, 300),
    )
    for (const skill of ours) assert(skill.enabled, 'Disabled skill: ' + skill.name)
    const start = await request('thread/start', { cwd: profile, ephemeral: true })
    let m
    for (let retry = 0; retry < 12; retry++) {
      const status = await request('mcpServerStatus/list', {
        threadId: start.thread.id,
        serverName: 'shotweave',
        detail: 'full',
      })
      m = status.data.find((s) => s.name === 'shotweave')
      if (m?.tools?.get_direction) break
      await delay(300)
    }
    console.log(
      'MCP from Codex:',
      m?.pluginId,
      Object.keys(m?.tools || {}).length,
      m?.runtimeStatus,
      m?.toolsError,
    )
    assert(m && m.tools.get_direction && m.tools.open_studio)
    for (const name of [
      'list_docs',
      'search_docs',
      'read_doc',
      'configure_art',
      'get_art_direction',
      'inspect_art',
      'record_art_review',
      'import_film',
      'set_film_covers',
      'capture_reference',
      'inspect_transition',
      'repair_transition',
      'analyze_motion',
      'prepare_motion',
      'inspect_motion',
      'inspect_video',
      'inspect_pose',
      'generate_music',
      'relyric_music',
      'install_relyric',
      'generate_sound',
      'recover_sound',
      'inspect_music',
      'edit_music',
      'get_workflow',
      'configure_workflow',
      'create_mv_shots',
    ])
      assert(m.tools[name], name)
    assert.deepEqual(Object.keys(server.tools).sort(), Object.keys(m.tools).sort())
    for (const name of Object.keys(m.tools)) {
      const guarded = ['install_profile', 'install_relyric', 'export_film'].includes(name)
      assert.equal(server.tools[name].approval_mode, guarded ? 'prompt' : 'approve', name)
    }
  })
}
let app
const client = new Client({ name: 'codex-shotweave-check', version: '1' })
try {
  console.log(run('--version').trim())
  run('plugin', 'marketplace', 'add', market)
  const result = JSON.parse(run('plugin', 'add', plugin, '--json'))
  assert.equal(result.version, version)
  const settings = JSON.parse(run('mcp', 'list', '--json')).filter((s) => s.name === 'shotweave' && s.enabled)
  assert.equal(settings.length, 1)
  const transport = settings[0].transport
  assert.equal(path.resolve(transport.cwd), path.resolve(result.installedPath))
  const authorize = (flag) =>
    execFileSync(process.execPath, [path.join(result.installedPath, 'approvals.mjs'), flag], {
      env,
      cwd: profile,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 90000,
    }).trim()
  const configPath = path.join(env.CODEX_HOME, 'config.toml')
  const readConfig = () => fs.readFileSync(configPath, 'utf8')
  assert(!readConfig().includes('approval_mode'), 'Installation must not grant permissions')
  fs.appendFileSync(configPath, '\n# preserve me\n[plugins."other@other"]\nenabled = false\n')
  console.log(authorize('--enable'))
  const enabled = readConfig()
  assert(enabled.includes('# preserve me') && enabled.includes('other@other'))
  const count = Object.keys(JSON.parse(fs.readFileSync('plugins/shotweave/tool-policy.json', 'utf8'))).length
  const enabledCount = new RegExp(count - 3 + '/' + count + '\\b')
  assert.match(authorize('--enable'), enabledCount)
  assert.equal(readConfig(), enabled, 'Repeated grants must be idempotent')
  assert.match(authorize('--prompt'), new RegExp(' 0/' + count + '\\b'))
  assert.match(authorize('--enable'), enabledCount)
  run('plugin', 'add', plugin, '--json')
  await discover()
  await client.connect(new StdioClientTransport({ ...transport, env, cwd: transport.cwd }))
  const tools = (await client.listTools()).tools
  assert.match(client.getInstructions(), /镜织短片导演/)
  assert.match(client.getInstructions(), /真人表演的默认拍法/)
  for (const name of [
    'art_library',
    'art_options',
    'art_manual',
    'art_analyze',
    'art_check',
    'art_disable',
    'review_workflow',
    'decide_workflow',
    'delete_project',
    'delete_projects',
    'delete_takes',
    'rename_project',
    'project_history',
    'leave_mv',
    'music_wave',
    'codex_relyric',
  ])
    assert(!tools.some((t) => t.name === name), name + ' must remain a human UI action')
  assert(
    tools.some((t) => t.name === 'record_take_review') &&
      !tools.some((t) => ['shutdown', 'review', 'handoff'].includes(t.name)),
  )
  async function call(name, args = {}) {
    const r = await client.callTool({ name, arguments: args })
    if (r.isError) throw Error(r.content[0].text)
    return JSON.parse(r.content[0].text)
  }
  const help = await call('list_docs')
  assert.equal(help.version, version)
  assert.equal(help.docs.length, 7)
  const artDoc = (await call('search_docs', { query: '个人风格库' })).items.find(
    (r) => r.id === 'art-direction',
  )
  assert(artDoc)
  assert((await call('read_doc', { id: artDoc.id, section: artDoc.section })).text.includes('风格库'))
  assert(fs.existsSync(path.join(result.installedPath, 'knowledge', 'art-direction.md')))
  const consoleInfo = await call('open_studio', { show: false })
  app = new URL(consoleInfo.url).origin
  const suffix = '&space=' + consoleInfo.workspace
  assert.match(consoleInfo.workspace, /^[0-9a-f]{32}$/)
  assert.equal(consoleInfo.url, app + '/?space=' + consoleInfo.workspace)
  assert.equal(app, JSON.parse(fs.readFileSync(path.join(home, 'bridge.json'))).url)
  assert.equal((await (await fetch(app + '/ping')).json()).version, version)
  const {
    project,
    shots: [shot],
  } = await call('create_project', {
    title: '插件试拍',
    ratio: '2.39:1',
    shots: [{ title: '递信', dialogue: '甲：终于等到你了。' }],
  })
  assert.equal((await call('open_studio', { page: 'music', show: false })).url, app + '/?page=music' + suffix)
  assert.equal((await call('get_workflow', { project })).mode, 'collaborative')
  const music = await call('inspect_music', { project })
  assert.equal(music.master, '')
  assert.equal(typeof music.ace.installed, 'boolean')
  const effect = await call('inspect_music', { project, intent: { kind: 'effect', duration: 1.2 } })
  assert.equal(effect.route.tool, 'generate_sound')
  assert.equal(effect.route.ready, false)
  assert.equal(effect.access.sound.allowed, false)
  assert.equal(effect.sound, undefined)
  await assert.rejects(
    call('generate_sound', {
      project,
      revision: effect.revision,
      kind: 'effect',
      caption: 'single tap',
      duration: 1.2,
    }),
    /ChatGPT Sound/,
  )
  const preview = await call('inspect_prompt', { project, shot })
  const { video } = preview
  assert.equal(video.mode, 'reference')
  assert.equal(video.selected, 'ref_nv')
  assert.equal(video.quality, 'large')
  assert.equal(video.size, '1920x800')
  assert.equal(video.split ?? null, null)
  assert.equal(video.sampling.preset, 'pika')
  assert.equal(video.sampling.sampler, 'lcm')
  assert.equal(video.sampling.cfg, 1)
  assert.equal(video.steps, 6)
  assert.equal(video.sampling.decoder, 'int8')
  assert.equal((await call('inspect_prompt', { project, shot, quality: 'draft' })).video.size, '608x256')
  assert.equal(
    (await call('open_studio', { show: false, page: 'projects' })).url,
    app + '/?page=projects' + suffix,
  )
  const direction = await call('get_direction', { project })
  assert.equal(direction.shots[0].title, '递信')
  assert.equal(direction.manual.trim(), fs.readFileSync('skills/shotweave-director/SKILL.md', 'utf8').trim())
  const guide = 'skills/shotweave-director/references/performance.md'
  const installedGuide = fs.readFileSync(path.join(result.installedPath, guide), 'utf8')
  assert.equal(installedGuide.trim(), fs.readFileSync(guide, 'utf8').trim())
  const acting = await call('get_direction', { project, shot, performance: true })
  assert.equal(acting.performance.trim(), installedGuide.trim())
  const topics = [
    'microacting',
    'facial-actions',
    'skin-realism',
    'image-realism',
    'dialogue-performance',
    'spatial-direction',
    'cinematography',
    'performance-review',
    'film-production',
  ]
  const reading = await call('get_direction', { project, shot, topics })
  for (const topic of topics) {
    const f = 'skills/shotweave-director/references/' + topic + '.md'
    assert.equal(reading.topics[topic].trim(), fs.readFileSync(f, 'utf8').trim())
    assert.equal(
      reading.topics[topic].trim(),
      fs.readFileSync(path.join(result.installedPath, f), 'utf8').trim(),
    )
  }
  assert.equal(acting.revision, direction.revision)
  const p = await call('get_project', { project })
  assert(p.blockers.length && !p.exports.length)
  assert.equal(p.casting.globalAvailable, false)
  assert.equal(
    (await call('open_studio', { show: false, page: 'global_cast' })).url,
    app + '/?page=global_cast' + suffix,
  )
  // Use the isolated human UI endpoint once. A new Codex process must see the
  // current library on list_projects, without another grant or a manual search.
  for (const [name, args] of [
    ['save_characters', { project: 'global', cast: [{ role: 'HarborKeeper', audio: '', aliases: ['甲'] }] }],
    ['config', { shareGlobalByDefault: true }],
  ]) {
    const res = await fetch(app + '/api', {
      method: 'POST',
      headers: { 'X-ShotWeave': '1' },
      body: JSON.stringify({ name, args }),
    })
    assert(res.ok)
  }
  assert.equal((await call('get_cast', { project })).casting.roles[0].globalRole, 'HarborKeeper')
  await checkPrompts(env, profile, project, shot)
  assert.deepEqual(await call('list_jobs'), [])
  assert.equal((await call('get_project', { project })).shots[0].title, '窗边递信')
  const updated = await call('get_project', { project })
  const mp4 = '交付.mp4',
    poster = '封面.jpg'
  execFileSync(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=320x180:r=24:d=1',
      '-c:v',
      'libx264',
      path.join(updated.inbox, mp4),
    ],
    { windowsHide: true },
  )
  execFileSync(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-i',
      path.join(updated.inbox, mp4),
      '-frames:v',
      '1',
      path.join(updated.inbox, poster),
    ],
    { windowsHide: true },
  )
  const upload = await call('import_film', {
    project,
    revision: updated.rev,
    filename: mp4,
    label: '演示成片',
  })
  const posters = await call('set_film_covers', {
    project,
    film: upload.id,
    revision: upload.projectRevision,
    coverRevision: upload.coverRevision,
    covers: { bilibili: poster, bilibiliWide: poster, douyin: poster, xiaohongshu: poster },
  })
  const entry = (await call('list_films', { project })).find((f) => f.id === upload.id)
  assert(entry.available && entry.importedBy === 'agent' && !entry.final)
  assert.equal(Object.keys(entry.covers).length, 4)
  assert.deepEqual(entry.covers, posters.covers)
  assert(!tools.some((t) => t.name.startsWith('publish_') && t.name !== 'publish_global'))
  // Real plugin transports use one shared service. Reopening the same thread
  // must restore its binding without overwriting the first transport's project.
  const primary = (await call('list_projects')).active
  let bound
  for (const reconnect of [false, true]) {
    const other = new Client({ name: 'codex-shotweave-reconnect', version: '1' })
    const remote = async (name, args = {}) => {
      const result = await other.callTool({ name, arguments: args })
      assert(!result.isError, result.content[0].text.slice(0, 200))
      return JSON.parse(result.content[0].text)
    }
    try {
      await other.connect(
        new StdioClientTransport({
          ...transport,
          env: { ...env, CODEX_THREAD_ID: 'shotweave-reconnect-fixture' },
          cwd: transport.cwd,
        }),
      )
      if (!reconnect) {
        const { project, revision } = await remote('create_project', { title: '独立会话项目' })
        await remote('configure_workflow', { project, revision, brief: '保留空镜，先核对天色。' })
        const art = await remote('get_art_direction', { project })
        await remote('configure_art', { project, revision: art.revision, preset: 'film' })
        bound = await remote('open_studio', { project, page: 'workflow', show: false })
        assert.notEqual(bound.workspace, consoleInfo.workspace)
        assert.notEqual(bound.active, primary)
      }
      const state = await remote('list_projects')
      assert.equal(
        (await remote('get_art_direction', { project: bound.active })).style.name,
        '电影级真人实拍',
      )
      assert.equal(state.workspace, bound.workspace)
      assert.equal(state.active, bound.active)
      assert.equal((await remote('get_workflow', { project: bound.active })).brief, '保留空镜，先核对天色。')
      assert.equal((await call('list_projects')).active, primary)
    } finally {
      await other.close()
    }
  }
  console.log('Two independent installed MCP transports and same-thread reconnection verified.')
  console.log('Real MCP film and four covers across three platforms verified without publishing')
  console.log(
    'Installed ' +
      result.pluginId +
      ' ' +
      version +
      ', ' +
      tools.length +
      ' tools, director guidance, new project and review gates verified.',
  )
} finally {
  await client.close()
  if (app && fs.existsSync(path.join(home, 'bridge.json'))) {
    await fetch(app + '/api', {
      method: 'POST',
      headers: { 'X-ShotWeave': '1' },
      body: JSON.stringify({ name: 'shutdown', args: {} }),
    })
    await delay(550)
  }
  try {
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 180 })
  } catch (e) {
    if (e.code !== 'EBUSY') throw e
    console.warn('Codex still holds its disposable profile', path.basename(profile))
  }
}
