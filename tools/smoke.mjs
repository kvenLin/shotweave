import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js'
import assert from 'node:assert/strict'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
const mode = process.argv[2]
const test = process.env.SHOTWEAVE_HOME
if (!test || !path.basename(test).startsWith('.test-') || !process.env.SHOTWEAVE_PORT)
  throw Error('Set SHOTWEAVE_HOME to .test-… and specify an isolated port.')
const client = new Client({ name: 'shotweave-smoke', version: '1' })
const cmd = new StdioClientTransport({
  command: process.execPath,
  args: [path.resolve('dist/main.cjs'), 'mcp'],
  env: { ...getDefaultEnvironment(), SHOTWEAVE_HOME: test, SHOTWEAVE_PORT: process.env.SHOTWEAVE_PORT },
})
await client.connect(cmd)
async function call(name, args = {}) {
  const r = await client.callTool({ name, arguments: args })
  if (r.isError) throw Error(r.content[0].text)
  return JSON.parse(r.content[0].text)
}
try {
  const { tools } = await client.listTools()
  assert(!tools.some((t) => ['config', 'rights', 'review'].includes(t.name)))
  console.log('MCP tools', tools.length, await call('open_studio', { show: false }))
  const e = await call('inspect_environment')
  console.log('GPU', e.gpu, 'cli', e.cli, 'bridge', e.bridge.online, 'ffmpeg', e.ffmpeg)
  if (mode === 'video' || mode === 'image') {
    assert(!e.bridge.running)
    assert(e.gpu?.free > 11500)
    const {
      project,
      shots: [shot],
    } = await call('create_project', {
      title: '湖面 · 测试',
      ratio: '16:9',
      idea: '清晨，一只白鸭在雾气中穿过湖面。',
      shots: [
        {
          title: '晨光',
          description: '清晨的湖面',
          english:
            'A single white duck glides slowly across a blue lake at dawn. Its reflection leaves a widening V-shaped wake. Locked low angle, soft golden light, no people.',
          seconds: 3,
          steps: 8,
          style: '自然风光',
        },
      ],
    })
    const { job } = await call('generate_shot', { project, shot, kind: mode, quality: 'draft' })
    console.log(job)
    for (;;) {
      await wait(4500)
      const [j] = await call('list_jobs', { job })
      console.log(j.state, j.message)
      if (['failed', 'done', 'cancelled'].includes(j.state)) {
        assert.equal(j.state, 'done')
        break
      }
    }
  }
} finally {
  await client.close()
}
