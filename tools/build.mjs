import { build } from 'esbuild'
import { mkdirSync, copyFileSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
mkdirSync('dist/public', { recursive: true })
const results = await Promise.all([
  // Keep the creator browser lazy. Ship the driver but never a browser or a signed-in profile.
  build({
    entryPoints: ['playwright-core'],
    platform: 'node',
    format: 'cjs',
    minify: true,
    bundle: true,
    metafile: true,
    target: 'node22',
    outfile: 'dist/creator.cjs',
    legalComments: 'eof',
    external: ['chromium-bidi/*', 'electron'],
    logOverride: { 'require-resolve-not-external': 'silent' },
    plugins: [
      {
        name: 'playwright-bundle-path',
        setup(builder) {
          builder.onLoad({ filter: /[\\/]server[\\/]utils[\\/]nodePlatform\.js$/ }, ({ path }) => {
            // Playwright normally resolves its package root to trim internal stack frames.
            const source = readFileSync(path, 'utf8')
            const marker = 'require.resolve("../../../package.json")'
            if (!source.includes(marker)) throw Error('Check Playwright bundle path after upgrading')
            return { contents: source.replace(marker, '__filename'), loader: 'js' }
          })
        },
      },
    ],
  }),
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
for (const file of ['NOTICE', 'ThirdPartyNotices.txt'])
  notices.push(
    readFileSync('node_modules/playwright-core/' + file, 'utf8')
      .replaceAll('\r\n', '\n')
      .replace(/[ \t]+$/gm, '')
      .trimEnd(),
  )
writeFileSync('dist/THIRD-PARTY.txt', notices.join('\n\n---\n\n') + '\n')
await import('./plugin.mjs')
