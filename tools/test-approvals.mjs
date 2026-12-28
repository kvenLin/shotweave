// Feed predetermined Responses events to a real, disposable Codex instance.
// No model, API key, download or render. Always decline requests in this fixture.
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { withCodex } from '../plugins/shotweave/codex-client.mjs'

export async function checkPrompts(env, cwd, project, shot) {
  const creative = [
    ['open_studio', { show: false }],
    ['list_projects', {}],
    ['edit_shot', { project, shot, values: { title: '窗边递信' } }],
    ['inspect_prompt', { project, shot }],
    ['request_image', { project, shot, target: 'first', note: '窗边光线柔和' }],
    ['list_jobs', {}],
  ]
  const guarded = [
    ['install_profile', { profile: 'sr', confirm: true }],
    ['install_relyric', { confirm: true }],
    ['export_film', { project, confirm: true }],
  ]
  const attempts = [...creative, ...guarded, ...guarded]
  let step = 0
  const api = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    if (!req.url.endsWith('/responses')) return res.writeHead(404).end()
    const data = JSON.parse(body)
    const namespaced = data.tools?.some((t) => t.type === 'namespace' && t.name === 'mcp__shotweave')
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const emit = (event) => res.write('data: ' + JSON.stringify(event) + '\n\n')
    const response = { id: 'resp_' + step, object: 'response', output: [] }
    emit({ type: 'response.created', response: { ...response, status: 'in_progress' } })
    const prev = data.input?.at(-1)
    if (
      attempts[step - 1]?.[0] === 'list_projects' &&
      ![project, 'HarborKeeper'].every((word) => JSON.stringify(prev)?.includes(word))
    ) {
      console.error(
        'Codex did not discover the test project and global role. Stopping before any project writes.',
      )
      step = attempts.length
    }
    const attempt = attempts[step++]
    if (attempt) {
      const [name, args] = attempt
      const item = {
        type: 'function_call',
        call_id: 'call_' + step,
        id: 'fc_' + step,
        ...(namespaced ? { namespace: 'mcp__shotweave', name } : { name: 'mcp__shotweave__' + name }),
        arguments: JSON.stringify(args),
      }
      emit({ type: 'response.output_item.done', output_index: 0, item })
    }
    emit({ type: 'response.completed', response: { ...response, status: 'completed' } })
    res.end()
  })
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  const prompts = [],
    ran = []
  const turn = Promise.withResolvers()
  const args = [
    'model_provider="fixture"',
    'model_providers.fixture.name="ShotWeave test"',
    'model_providers.fixture.base_url="http://127.0.0.1:' + api.address().port + '/v1"',
    'model_providers.fixture.wire_api="responses"',
    'model_providers.fixture.requires_openai_auth=false',
    'features.tool_search=false',
    'features.code_mode=false',
  ].flatMap((setting) => ['-c', setting])
  function onMessage(m, send) {
    const { item } = m.params ?? {}
    if (m.method === 'turn/completed') turn.resolve(m.params.turn)
    if (m.method === 'item/completed' && item.type === 'mcpToolCall') {
      if (item.status !== 'completed' && !guarded.some(([name]) => name === item.tool))
        console.error('Failed test call', item.tool, item.error)
      if (item.status === 'completed') ran.push(item.tool)
    }
    if (m.id == null) return
    if (m.method === 'mcpServer/elicitation/request') {
      prompts.push(m.params._meta?.tool_name)
      send({ id: m.id, result: { action: 'decline', content: null, _meta: null } })
    } else send({ id: m.id, error: { code: -32601, message: 'Unsupported request' } })
  }
  try {
    await withCodex({ env, cwd, args, onMessage }, async (request) => {
      const start = await request('thread/start', {
        cwd,
        ephemeral: true,
        model: 'gpt-5.4',
        modelProvider: 'fixture',
        approvalPolicy: 'on-request',
        approvalsReviewer: 'user',
      })
      await request('turn/start', {
        threadId: start.thread.id,
        input: [{ type: 'text', text: 'Test ShotWeave permissions.', text_elements: [] }],
      })
      const timeout = setTimeout(() => turn.reject(Error('Codex turn timed out, step ' + step)), 26000)
      try {
        const result = await turn.promise
        assert.equal(result.status, 'completed', JSON.stringify(result.error))
        assert.deepEqual(
          ran,
          creative.map(([name]) => name),
        )
        assert.deepEqual(
          prompts,
          [...guarded, ...guarded].map(([name]) => name),
        )
        console.log('Codex ran without prompts:', ran.join(', '))
        console.log('New Codex session received the authorized global role index.')
        console.log('Codex approval prompts:', prompts.join(', '))
      } finally {
        clearTimeout(timeout)
      }
    })
  } finally {
    api.close()
    api.closeAllConnections()
  }
}
