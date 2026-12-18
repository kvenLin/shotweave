import { build } from 'esbuild'
import { mkdirSync, copyFileSync } from 'node:fs'
mkdirSync('dist/public', { recursive: true })
await Promise.all([
  build({
    entryPoints: ['studio/main.ts'],
    platform: 'node',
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
