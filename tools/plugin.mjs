// The Git marketplace copies just plugins/shotweave. Never copy the checkout
// wholesale: it may contain projects, credentials, local engines and models.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
const root = 'plugins/shotweave'
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'))
const check = process.argv.includes('--check')
const manifest = read(root + '/.codex-plugin/plugin.json')
const market = read('.agents/plugins/marketplace.json').plugins.find((p) => p.name === manifest.name)
assert.equal(market.source.path, './' + root)
assert.equal(manifest.version, read('package.json').version)
assert.equal(manifest.skills, './skills/')
const server = read(path.join(root, manifest.mcpServers)).mcpServers.shotweave
assert.equal(server.cwd, '.')
assert(fs.existsSync(path.join(root, server.args[0])))
const files = [
  'main.cjs',
  'creator.cjs',
  'enhance.py',
  'repair.py',
  'pose.py',
  'public/index.html',
  'public/app.js',
  'public/app.css',
  'THIRD-PARTY.txt',
]
const pairs = files.map((f) => ['dist/' + f, 'app/' + f])
for (const f of [
  'shotweave/SKILL.md',
  'shotweave-art-director/SKILL.md',
  'shotweave-art-director/agents/openai.yaml',
  'shotweave-art-director/references/review.md',
  'shotweave-art-director/references/visual-design.md',
  'shotweave-relyric/SKILL.md',
  'shotweave-relyric/agents/openai.yaml',
  'shotweave-relyric/references/writing.md',
  'shotweave-director/SKILL.md',
  'shotweave-director/references/continuity.md',
  'shotweave-director/references/performance.md',
  'shotweave-director/references/microacting.md',
  'shotweave-director/references/facial-actions.md',
  'shotweave-director/references/skin-realism.md',
  'shotweave-director/references/image-realism.md',
  'shotweave-director/references/dialogue-performance.md',
  'shotweave-director/references/spatial-direction.md',
  'shotweave-director/references/cinematography.md',
  'shotweave-director/references/performance-review.md',
  'shotweave-director/references/film-production.md',
  'shotweave-director/agents/openai.yaml',
]) {
  pairs.push(['skills/' + f, 'skills/' + f])
}
// Catch new skills omitted from the reviewed file list without publishing arbitrary files.
for (const dir of fs.readdirSync('skills', { withFileTypes: true })) {
  if (!dir.isDirectory()) continue
  const entry = 'skills/' + dir.name + '/SKILL.md'
  assert(
    pairs.some(([src]) => src === entry),
    'Review and add the missing plugin skill: ' + entry,
  )
}
// Only reviewed, public Markdown is eligible. A new file under docs/ must not
// accidentally publish project notes, artwork, private paths or generated data.
const guides = read('studio/docs-index.json')
assert.deepEqual(guides.map((g) => g.id).sort(), [
  'art-direction',
  'guide',
  'music',
  'publishing',
  'quality',
  'relyric',
  'workflows',
])
pairs.push(['studio/docs-index.json', 'knowledge/index.json'])
for (const { id } of guides) {
  const src = 'docs/' + id + '.md'
  assert(fs.lstatSync(src).isFile(), 'Guide must be a regular file')
  pairs.push([src, 'knowledge/' + id + '.md'])
}
for (const [src, target] of pairs) {
  const dest = path.join(root, target)
  const content = fs.readFileSync(src, 'utf8').replaceAll('\r\n', '\n')
  if (check) {
    assert(
      fs.readFileSync(dest, 'utf8').replaceAll('\r\n', '\n') === content,
      'Plugin out of sync: ' + target,
    )
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, content)
  }
}
const allowed = new Set([
  '.codex-plugin/plugin.json',
  '.mcp.json',
  'mcp.cjs',
  'approvals.mjs',
  'codex-client.mjs',
  'tool-policy.json',
  'assets/shotweave.svg',
  ...pairs.map((p) => p[1]),
])
for (const name of allowed) assert(fs.existsSync(path.join(root, name)), 'Missing plugin file: ' + name)
for (const name of fs.readdirSync(root, { recursive: true })) {
  if (fs.statSync(path.join(root, name)).isFile())
    assert(allowed.has(name.replaceAll('\\', '/')), 'Unexpected plugin file: ' + name)
}
console.log('ShotWeave plugin ' + manifest.version + ' · ' + allowed.size + ' files')
