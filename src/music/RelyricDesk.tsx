import { useEffect, useRef, useState } from 'react'
import { AudioLines, FileMusic, FileText, Mic2, PenLine, SlidersHorizontal, Sparkles, X } from 'lucide-react'
import { Field, UploadButton, useStudio, media } from '../ui'
import { anchorsFromLrc } from '../../studio/relyrics/words'
import type { RelyricInfo } from '../../studio/relyrics/source'
import { rewriteForm, rewriteRequest, type RewriteForm } from './relyric-form'
import { Transcription, type AceStatus } from './Transcription'
import { ScoreGuide } from './ScoreGuide'

type Inspection = {
  ace: AceStatus
  relyric?: RelyricInfo
  route?: { ready: boolean; reason: string }
  source: string
}
export function RelyricDesk({
  memory,
  open,
}: {
  memory: { rewrite?: RewriteForm }
  open: (id: string) => void
}) {
  const { p, state, show, read, act, ask, notify } = useStudio()
  const choices = p.assets.filter(
    (a) => !a.archived && a.review !== 'changes' && ['audio', 'video'].includes(a.kind),
  )
  const [form, setForm] = useState(
    () => memory.rewrite ?? rewriteForm(choices.length === 1 ? choices[0].id : ''),
  )
  const [last, setLast] = useState<Inspection>()
  const [pending, submit] = useState(false)
  const [reload, refresh] = useState(0)
  const player = useRef<HTMLAudioElement>(null),
    lrc = useRef<HTMLInputElement>(null)
  const source = choices.find((a) => a.id === form.source)
  const latest = state.jobs.find(
    (j) => j.project === p.id && j.music?.source === form.source && !!form.source,
  )
  const installer = state.jobs.find((j) => j.action === 'install')
  const busy =
    pending ||
    state.jobs.some(
      (j) => j.project === p.id && j.action === 'music' && ['queued', 'running'].includes(j.state),
    )
  const completed = latest && !['queued', 'running'].includes(latest.state) ? latest.id : undefined
  const invalid = source && (source.duration < 2 || source.duration > 600)
  const id = source && !invalid ? source.id : ''
  const status = last?.source === id ? last : undefined
  const draft = status?.relyric?.draft
  const ai = form.method === 'ai'
  const ready = !!id && !!status?.route?.ready && !busy
  const canDraft = !!id && !busy && !!form.brief.trim() && (ready || !!status?.relyric)
  const eligible = ready && (ai ? !!form.brief.trim() : !!form.lyrics.trim())
  function change(edit: Partial<RewriteForm>) {
    setForm((old) => ({ ...old, ...edit }))
  }
  useEffect(() => {
    memory.rewrite = form
  }, [form, memory])
  useEffect(() => {
    let stale = false
    read('inspect_music', {
      project: p.id,
      ...(id ? { source: id, anchors: form.anchors } : { checkTranscription: true }),
    }).then((value) => {
      if (!stale) setLast(value ? { ...value, source: id } : undefined)
    })
    return () => {
      stale = true
    }
  }, [p.id, id, form.anchors, completed, installer?.state, state.config.ace, reload])
  async function start(mode: 'analyze' | 'auto' | 'draft' | 'sing') {
    if (mode === 'draft' ? !canDraft : mode === 'analyze' ? !ready : !eligible) return
    submit(true)
    try {
      const input = rewriteRequest(form, mode)
      const name = mode === 'auto' || mode === 'draft' ? 'codex_relyric' : 'relyric_music'
      await act(name, { project: p.id, ...input }, '已加入音乐队列')
    } catch (e) {
      notify((e as Error).message)
    } finally {
      submit(false)
    }
  }
  function select(source: string) {
    if (source !== form.source) change({ source, anchors: undefined })
  }
  async function load() {
    if (!draft) return
    if (
      form.lyrics &&
      form.lyrics !== draft.lyrics &&
      !(await ask('载入 AI 词稿？', '当前编辑框里的歌词将被替换，已生成的歌曲会保留。', '载入词稿'))
    )
      return
    change({
      method: 'manual',
      name: form.name || draft.title,
      lyrics: draft.lyrics,
      anchors: draft.anchors,
      caption: form.caption || draft.direction?.caption || '',
    })
  }
  async function importTimes(file?: File) {
    if (!source || !file) return
    try {
      if (file.size > 256 * 1024) throw Error('参考文件最大 256 KB')
      const text = await file.text()
      if (text.includes('\uFFFD')) throw Error('请将 LRC 另存为 UTF-8 编码')
      const anchors = anchorsFromLrc(text, source.duration)
      setForm((old) => (old.source === source.id ? { ...old, anchors } : old))
    } catch (e) {
      notify((e as Error).message)
    }
  }
  function seek(at: number) {
    const el = player.current
    if (el) {
      el.currentTime = at
      void el.play().catch(() => notify('无法预听，请检查浏览器是否支持原曲格式'))
    }
  }
  return (
    <>
      <main className="work-area rw-main">
        <header className="mv-head">
          <h3>
            <AudioLines />
            原曲换词
          </h3>
          <small>本机 ACE Music Flash</small>
        </header>
        <div className="scroll grow mv-body">
          <div className="rw-body stack">
            <section className="rw-source stack">
              <header>
                <h3>
                  <span>01</span> 选择原曲
                </h3>
                <UploadButton label="导入音频或视频" songSource onDone={(a) => select(a.id)} />
              </header>
              <select aria-label="原曲素材" value={source?.id ?? ''} onChange={(e) => select(e.target.value)}>
                <option value="">从项目选择音频或视频</option>
                {choices.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.kind === 'video' ? '视频' : '音频'} · {a.name} · {a.duration.toFixed(1)} s
                  </option>
                ))}
              </select>
              {source && (
                <audio
                  key={source.id}
                  ref={player}
                  aria-label="试听原曲"
                  controls
                  preload="metadata"
                  src={media(p, source.id)}
                />
              )}
              {invalid ? (
                <p className="notice error">请选择 2–600 秒的音乐片段。</p>
              ) : (
                <>
                  {source ? (
                    <div className="row rw-wrap">
                      <input
                        type="file"
                        hidden
                        ref={lrc}
                        accept=".lrc,.txt"
                        onChange={(e) => {
                          void importTimes(e.target.files?.[0])
                          e.target.value = ''
                        }}
                      />
                      {form.anchors ? (
                        <button onClick={() => change({ anchors: undefined })}>
                          已校准 {form.anchors.filter((a) => a.count).length} 句 <X />
                        </button>
                      ) : (
                        <button
                          onClick={() => lrc.current?.click()}
                          className="link"
                          title="只读取每行时间和字数，不保留原词"
                        >
                          <FileMusic />用 LRC 校准分句
                        </button>
                      )}
                      <button disabled={!ready || !!status?.relyric} onClick={() => start('analyze')}>
                        <FileText />
                        {status?.relyric ? '已转谱' : '只转谱'}
                      </button>
                    </div>
                  ) : (
                    <small>支持 2–600 秒音频和带声音的视频。镜织会自动提取音轨。</small>
                  )}
                </>
              )}
            </section>
            <section className="stack rw-compose">
              <header>
                <h3>
                  <span>02</span> 写新词
                </h3>
                <div className="rw-method">
                  <button aria-pressed={ai} onClick={() => change({ method: 'ai' })}>
                    <Sparkles />
                    AI 填词
                  </button>
                  <button aria-pressed={!ai} onClick={() => change({ method: 'manual' })}>
                    <PenLine />
                    编辑歌词
                  </button>
                </div>
              </header>
              {ai ? (
                <Field name="创作要求">
                  <textarea
                    rows={5}
                    maxLength={1600}
                    placeholder="谁来唱？讲什么故事？例如，让一位追捕逃犯的少主唱出自己的委屈，越解释越像在表白，最后让新娘补一刀。"
                    value={form.brief}
                    onChange={(e) => change({ brief: e.target.value })}
                  />
                </Field>
              ) : (
                <Field name="演唱稿" hint="每个唱句一行。可使用 [Verse]、[Chorus] 等段落标记。">
                  <textarea
                    rows={10}
                    maxLength={12000}
                    placeholder="输入新词，或从右侧载入 AI 词稿"
                    value={form.lyrics}
                    onChange={(e) => change({ lyrics: e.target.value })}
                  />
                </Field>
              )}
              <details className="rw-options">
                <summary>
                  <SlidersHorizontal /> 演唱风格、读音与种子
                </summary>
                <div className="stack">
                  <Field name="候选名称">
                    <input
                      value={form.name}
                      maxLength={80}
                      onChange={(e) => change({ name: e.target.value })}
                      placeholder="可选，默认使用 AI 歌名"
                    />
                  </Field>
                  <Field name="演唱风格">
                    <textarea
                      value={form.caption}
                      rows={2}
                      maxLength={1600}
                      onChange={(e) => change({ caption: e.target.value })}
                      placeholder="例如 Mandarin male vocal, theatrical, clear diction"
                    />
                  </Field>
                  <Field name="读音替换" hint="每行一组，等字数。只改送给 ACE 的唱词，展示稿保留原字。">
                    <textarea
                      rows={2}
                      value={form.diction}
                      onChange={(e) => change({ diction: e.target.value })}
                      placeholder="丫鬟=丫环"
                    />
                  </Field>
                  <Field name="随机种子">
                    <input
                      type="number"
                      min="0"
                      max="4294967295"
                      placeholder="留空随机"
                      value={form.seed}
                      onChange={(e) => change({ seed: e.target.value })}
                    />
                  </Field>
                </div>
              </details>
              <small>
                请使用有权改编的素材。音轨会保存在本机 ACE 曲库。
                {ai
                  ? 'AI 填词通过本机已登录的 Codex 把创作要求和唱句结构发给 ChatGPT，原音频和参考 LRC 原文留在本机。'
                  : '自填歌词仅在本机演唱。'}
                生成结果作为候选保存。
              </small>
              {status?.route && !status.route.ready && <p className="notice">{status.route.reason}</p>}
            </section>
          </div>
        </div>
        {latest && (
          <div className="rw-feedback" role="status">
            {busy && <progress max={1} value={latest.progress} />}
            <span className={latest.state === 'failed' ? 'warn' : ''}>{latest.message}</span>
            {latest.state === 'done' && latest.result && choices.some((a) => a.id === latest.result) ? (
              <button className="link" onClick={() => open(latest.result!)}>
                试听候选
              </button>
            ) : latest.state === 'done' && draft && latest.music?.operation === 'draft' ? (
              <button className="link" onClick={load}>
                编辑新词
              </button>
            ) : (
              <button className="link" onClick={() => show('任务队列')}>
                查看任务
              </button>
            )}
          </div>
        )}
        <footer>
          {ai && (
            <button disabled={!canDraft} onClick={() => start('draft')}>
              仅生成词稿
            </button>
          )}
          <button className="primary" disabled={!eligible} onClick={() => start(ai ? 'auto' : 'sing')}>
            <Mic2 />
            {busy ? '任务处理中…' : ai ? 'AI 填词并生成' : '按谱演唱'}
          </button>
        </footer>
      </main>
      <aside className="flow-detail">
        <div className="scroll stack rw-aside">
          <Transcription ace={status?.ace} refresh={() => refresh((n) => n + 1)} />
          <ScoreGuide
            record={status?.relyric}
            anchors={form.anchors}
            seek={seek}
            load={load}
            lyrics={ai ? '' : form.lyrics}
          />
        </div>
      </aside>
    </>
  )
}
