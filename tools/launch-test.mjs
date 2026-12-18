import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import path from 'node:path'
const folder = path.resolve(process.argv[2] || '.')
const visible = process.argv.includes('--open')
const client = new Client({ name: 'shotweave-check', version: '1' })
const t = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(folder, 'dist/main.cjs'), 'mcp'],
})
await client.connect(t)
try {
  const { tools } = await client.listTools()
  console.log('Tools', tools.length)
  for (const name of ['open_studio', 'list_projects', 'inspect_environment']) {
    const r = await client.callTool({ name, arguments: name === 'open_studio' ? { show: visible } : {} })
    if (r.isError) throw Error(r.content[0].text)
    const v = JSON.parse(r.content[0].text)
    console.log(
      name,
      name === 'open_studio'
        ? v
        : name === 'list_projects'
          ? v.projects.map((x) => x.count)
          : { gpu: v.gpu?.name, ffmpeg: v.ffmpeg, bridge: v.bridge.online, sr: v.sr },
    )
    if (name === 'list_projects' && v.active && process.argv.includes('--frame')) {
      const p = JSON.parse(
        (await client.callTool({ name: 'get_project', arguments: { project: v.active } })).content[0].text,
      )
      const s = p.shots.find((x) => x.take)
      if (!s) continue
      const r = await client.callTool({
        name: 'inspect_frame',
        arguments: { project: p.id, asset: s.take, time: s.trimIn },
      })
      if (r.content[0]?.type !== 'image') throw Error('frame preview failed')
      console.log('MCP frame', r.content[0].mimeType, Buffer.from(r.content[0].data, 'base64').length)
    }
  }
} finally {
  await client.close()
}
