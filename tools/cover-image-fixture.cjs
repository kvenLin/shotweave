// Preload in the isolated test server only. There is no Codex executable at the sentinel path.
const cp = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const home = process.env.SHOTWEAVE_HOME
assert(path.basename(home).startsWith('.test-publisher-'))
assert.equal(process.env.SHOTWEAVE_CODEX, path.join(home, 'offline-codex'))
if (require.main !== module) {
  const spawn = cp.spawn
  cp.spawn = function (command, args, options) {
    if (command !== process.env.SHOTWEAVE_CODEX) return spawn(command, args, options)
    assert.equal(args[0], 'app-server')
    return spawn(process.execPath, [__filename], options)
  }
} else {
  const send = (frame) => process.stdout.write(JSON.stringify(frame) + '\n')
  let vision = false
  require('node:readline')
    .createInterface({ input: process.stdin })
    .on('line', (line) => {
      const { id, method, params } = JSON.parse(line)
      if (id == null) return
      const reply = (result) => send({ id, result })
      if (method === 'initialize') return reply({})
      if (method === 'account/read') return reply({ account: { type: 'chatgpt' } })
      if (method === 'config/read') return reply({ config: { features: { image_generation: true } } })
      if (method === 'thread/start') {
        assert.equal(params.ephemeral, true)
        assert.equal(params.sandbox, 'read-only')
        vision = params.config.features?.image_generation === false
        assert.equal(params.developerInstructions.includes('内置生图的真实质感'), !vision)
        return reply({
          thread: { id: 'fixture', ephemeral: true },
          sandbox: { type: 'readOnly' },
          modelProvider: 'openai',
        })
      }
      if (method === 'turn/interrupt') return reply({})
      assert.equal(method, 'turn/start')
      if (vision) {
        const brief = JSON.parse(params.input[0].text)
        assert(!params.input[0].text.includes(home))
        const review = brief.stage === 'review'
        assert.deepEqual(
          Object.keys(params.outputSchema.properties),
          review
            ? ['status', 'summary', 'correction']
            : brief.stage === 'overview'
              ? ['summary', 'designs', 'seek']
              : brief.destinations.map((d) => d.key),
        )
        if (review) {
          assert.equal(brief.references.length, params.input.length - 2)
          assert.equal(brief.candidate, params.input.length - 1)
        } else {
          assert.equal(brief.frames.length + (brief.portraits?.length ?? 0), params.input.length - 1)
          assert(brief.frames.length >= 2)
        }
        assert(
          params.input
            .slice(1)
            .every((i) => i.type === 'image' && i.url.startsWith('data:image/jpeg;base64,/9j/')),
        )
        fs.appendFileSync(
          path.join(home, review ? 'review.jsonl' : 'watch.jsonl'),
          JSON.stringify(brief) + '\n',
        )
        const creative = brief.request.includes('全新海报')
        const mixed = brief.request.includes('仅借色彩')
        const answer = review
          ? brief.references.length === 2
            ? { status: 'changes', summary: '边缘需要留白', correction: '增加留白，保留主体' }
            : { status: 'match', summary: '主体特征一致', correction: '' }
          : brief.stage === 'overview'
            ? {
                summary: '影片呈现明暗交替的彩色色块',
                designs: Object.fromEntries(
                  brief.destinations.map((d) => {
                    const mode =
                      mixed && d.key === 'xiaohongshu' ? 'reference' : creative ? 'create' : 'frame'
                    return [
                      d.key,
                      {
                        layout: mode === 'frame' ? 'frame' : 'design',
                        subjects:
                          mode === 'create'
                            ? []
                            : [
                                { name: '中心色块', anchor: 0 },
                                ...(d.key === 'xiaohongshu' && !creative
                                  ? [{ name: '侧边色块', anchor: 1 }]
                                  : []),
                              ],
                        textOnlyQuote: mode === 'create' ? (mixed ? '纯概念' : '把色彩画成城市') : '',
                        concept: mode === 'create' ? '色块组成一座城市' : '中心色块与边缘留白',
                        composition: mode === 'create' ? '霓虹楼群倒映在海面' : '保留中心色块，边缘留白',
                        reason: '明暗变化是全片的视觉主题',
                        headline: creative ? '' : '色彩测试',
                      },
                    ]
                  }),
                ),
                seek: creative && !mixed ? -1 : 1,
              }
            : Object.fromEntries(
                brief.destinations.map((d, i) => [
                  d.key,
                  {
                    links: [
                      {
                        frame: brief.frames.find((f) => f.seconds === 1).id,
                        portrait: 0,
                        purpose: '取中心颜色',
                      },
                      ...(i
                        ? [{ frame: brief.candidates[d.key][1][0], portrait: 0, purpose: '保留侧面纹理' }]
                        : []),
                    ],
                    reason: '画面主体清楚，左右色块对比明显',
                    composition: '保留中心色块，边缘留白',
                    headline: '色彩测试',
                  },
                ]),
              )
        const turnId = brief.stage
        reply({ turn: { id: turnId } })
        send({
          method: 'item/completed',
          params: {
            threadId: 'fixture',
            turnId,
            item: { type: 'agentMessage', text: JSON.stringify(answer) },
          },
        })
        return send({
          method: 'turn/completed',
          params: { threadId: 'fixture', turn: { id: turnId, status: 'completed' } },
        })
      }
      assert(!params.outputSchema)
      fs.appendFileSync(path.join(home, 'draw.jsonl'), JSON.stringify(params.input) + '\n')
      reply({ turn: { id: 'draw' } })
      const item = {
        id: 'one',
        type: 'imageGeneration',
        status: 'completed',
        revisedPrompt: 'ImageGen 测试回传',
        result: fs.readFileSync(path.join(home, 'mock.jpg')).toString('base64'),
      }
      send({ method: 'item/completed', params: { threadId: 'fixture', turnId: 'draw', item } })
      send({
        method: 'turn/completed',
        params: { threadId: 'fixture', turn: { id: 'draw', status: 'completed' } },
      })
    })
}
