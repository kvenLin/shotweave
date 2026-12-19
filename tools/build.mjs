import { build } from 'esbuild'
import { mkdirSync, copyFileSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
mkdirSync('dist/public', { recursive: true })
const results = await Promise.all([
  build({
    entryPoints: ['studio/main.ts'],
    platform: 'node',
    minify: true,
    metafile: true,
    loader: { '.md': 'text' },
    format: 'cjs',
    bundle: true,
    target: 'node22',
    outfile: 'dist/main.cjs',
    legalComments: 'eof',
  }),
  build({
    entryPoints: ['src/main.tsx'],
    platform: 'browser',
    metafile: true,
    format: 'esm',
    bundle: true,
    minify: true,
    target: 'es2022',
    outfile: 'dist/public/app.js',
    legalComments: 'eof',
  }),
])
copyFileSync('src/index.html', 'dist/public/index.html')
copyFileSync('studio/enhance.py', 'dist/enhance.py')
copyFileSync('studio/repair.py', 'dist/repair.py')
copyFileSync('studio/pose.py', 'dist/pose.py')
const packages = new Set()
for (const r of results)
  for (const f of Object.keys(r.metafile.inputs)) {
    const dir = f.match(/^(.+\/)?node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0]
    if (dir) packages.add(dir)
  }
const notices = [...packages].sort().map((dir) => {
  const info = JSON.parse(readFileSync(dir + '/package.json', 'utf8'))
  const name = readdirSync(dir).find((f) => /^(license|licence|copying)([-.].*)?$/i.test(f))
  if (!name) throw Error('Missing license in ' + dir)
  return (
    info.name +
    ' ' +
    info.version +
    '\n\n' +
    readFileSync(dir + '/' + name, 'utf8')
      .replaceAll('\r\n', '\n')
      .replace(/[ \t]+$/gm, '')
      .trim()
  )
})
writeFileSync('dist/THIRD-PARTY.txt', notices.join('\n\n---\n\n') + '\n')
await import('./plugin.mjs')
