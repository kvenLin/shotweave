import { useState, useEffect, useRef } from 'react'
import { modes, type ModeName } from '../studio/workflow-model'
import { FrameReview } from './FrameReview'
import { Plus, WandSparkles, Check, ArrowRight, NotebookPen, PenTool } from 'lucide-react'
import { useStudio, Modal, Field, Badge, ReviewBar, UploadButton, media } from './ui'
import { asset, ratios, type Asset } from '../studio/types'
export function Welcome() {
  const { show } = useStudio()
  return (
    <div className="welcome">
      <div className="intro">
        <div className="eyebrow">SHOTWEAVE　/　LOCAL STUDIO</div>
        <h1>
          从一句故事，
          <br />
          到每一帧。
        </h1>
        <p>与 AI 一起写作、制作镜头，再亲手定下每一个切点。</p>
        <div className="row">
          <button className="primary" onClick={() => show('新建项目')}>
            <Plus />
            新建项目
          </button>
          <button onClick={() => show('环境中心')}>
            检查本机环境
            <ArrowRight />
          </button>
          <button onClick={() => show('素材库')}>全局素材库</button>
        </div>
      </div>
      <div className="reel">
        <div />
        <div />
        <div />
        <span>01　/　03</span>
      </div>
    </div>
  )
}
export function Create() {
  const { act, go, show, state, page } = useStudio()
  const [mode, setMode] = useState<ModeName>('collaborative')
  const [privateCast, isolate] = useState(false)
  const [musicProject, blank] = useState(page === '音乐 MV')
  const [title, name] = useState(''),
    [ratio, frame] = useState('9:16'),
    [idea, describe] = useState('')
  return (
    <Modal title="新建项目">
      <Field name="片名">
        <input
          autoFocus
          maxLength={100}
          value={title}
          placeholder="给故事取个名字"
          onChange={(e) => name(e.target.value)}
        />
      </Field>
      <Field name="制作模式" hint="在「流程」里设置试拍镜头、审核节点和交接要求。">
        <select aria-label="制作模式" value={mode} onChange={(e) => setMode(e.target.value as ModeName)}>
          {Object.entries(modes).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <Field name="画幅">
        <div className="ratios">
          {ratios.map((v) => (
            <button key={v} className={v === ratio ? 'chosen' : ''} onClick={() => frame(v)}>
              <i style={{ aspectRatio: v.replace(':', '/'), height: v === '16:9' ? 15 : 22 }} />
              {v}
            </button>
          ))}
        </div>
      </Field>
      <label className="switch">
        <input type="checkbox" checked={musicProject} onChange={(e) => blank(e.target.checked)} />
        空白 MV 项目 · 先选音乐，再按节拍拆镜
      </label>
      <Field name="故事创意" hint="非 MV 项目可每行写一个镜头，本地自动拆分。">
        <textarea
          rows={6}
          value={idea}
          onChange={(e) => describe(e.target.value)}
          placeholder="例如，入夜前最后一班渡船靠岸，有人点亮了一盏等了七年的灯。"
        />
      </Field>
      {state.config.shareGlobalByDefault && (
        <label className="switch">
          <input type="checkbox" checked={privateCast} onChange={(e) => isolate(e.target.checked)} />
          此项目禁用全局库，不复用角色资料
        </label>
      )}
      <div className="end">
        <button onClick={() => show('')}>取消</button>
        <button
          className="primary"
          disabled={!title.trim()}
          onClick={async () => {
            if (
              await act('create_project', {
                title,
                ratio,
                idea,
                privateCast,
                workflow: { mode },
                ...(musicProject ? { shots: [] } : {}),
              })
            ) {
              go(musicProject ? '音乐 MV' : '剧本')
              show('')
            }
          }}
        >
          创建项目 <ArrowRight />
        </button>
      </div>
    </Modal>
  )
}
export function Script() {
  const { p, act, show, go, state, ask } = useStudio()
  const snapshot = () => ({ title: p.title, script: p.script, look: p.look, idea: p.idea, ratio: p.ratio })
  const [v, change] = useState(snapshot)
  const [draft, dirty] = useState(false)
  function set(next: typeof v) {
    change(next)
    dirty(true)
  }
  const [rev, revision] = useState(p.rev),
    [busy, load] = useState(false)
  const edited = draft && Object.keys(v).some((k) => v[k as keyof typeof v] !== p[k as keyof typeof v])
  useEffect(() => {
    if (!edited) {
      change(snapshot())
      revision(p.rev)
    }
  }, [p.rev, edited])
  async function save() {
    if (!edited) return p.rev
    const saved = await act('edit_project', { project: p.id, revision: rev, ...v }, '已保存剧本')
    if (!saved) return false
    dirty(false)
    return saved.revision
  }
  async function build(api: boolean) {
    if (
      p.shots.length &&
      !(await ask(
        '重新拆分剧本？',
        '将替换现有文字分镜。已关联素材或有未处理意见的镜头会受到保护。',
        '重新拆分',
      ))
    )
      return
    load(true)
    try {
      const revision = await save()
      if (revision && (await act('compose_script', { project: p.id, revision, api }))) go('分镜')
    } finally {
      load(false)
    }
  }
  return (
    <div className="page scroll">
      <div className="content">
        <div className="headline">
          <div>
            <small>SCREENPLAY</small>
            <h1>剧本创作</h1>
          </div>
          <div className="row">
            <Badge value={p.scriptReview} />
            <button disabled={!edited} onClick={save}>
              保存草稿
            </button>
            <button
              className="primary"
              onClick={async () => {
                if (await save()) show('创作请求')
              }}
            >
              <WandSparkles />
              交给 Codex
            </button>
          </div>
        </div>
        {edited && rev !== p.rev && (
          <div className="warn">
            其他操作已更新项目，请先复制需要保留的文字。{' '}
            <button onClick={() => dirty(false)}>重新载入</button>
          </div>
        )}
        <div className="paper">
          <section className="stack">
            <div className="row">
              <input
                className="title grow"
                aria-label="片名"
                value={v.title}
                onChange={(e) => set({ ...v, title: e.target.value })}
              />
              <select
                style={{ width: 98 }}
                value={v.ratio}
                onChange={(e) => set({ ...v, ratio: e.target.value })}
              >
                {ratios.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </div>
            <Field name="故事创意">
              <textarea
                rows={2}
                value={v.idea}
                placeholder="故事发生在什么地方，谁想做什么…"
                onChange={(e) => set({ ...v, idea: e.target.value })}
              />
            </Field>
            <Field name="剧本正文">
              <textarea
                className="script"
                rows={14}
                value={v.script}
                onChange={(e) => set({ ...v, script: e.target.value })}
                placeholder="每行一个镜头，用中文引号标注对白。"
              />
            </Field>
            <div className="row">
              <small>{v.script.length} 字</small>
              <div className="row">
                {state.config.apiBase && (
                  <button disabled={busy} onClick={() => build(true)}>
                    用 API 创作
                  </button>
                )}
                <button disabled={busy} onClick={() => build(false)}>
                  <PenTool />
                  按行拆镜
                </button>
                <button onClick={() => go('分镜')}>
                  查看分镜
                  <ArrowRight />
                </button>
              </div>
            </div>
          </section>
          <section className="stack">
            <h3>全片风格</h3>
            <Field name="人物、光线与摄影" hint="英文会加入每镜提示词，中文供 AI 参考。">
              <textarea
                rows={6}
                value={v.look}
                placeholder="Soft morning light, natural texture…"
                onChange={(e) => set({ ...v, look: e.target.value })}
              />
            </Field>
            <button onClick={() => show('经验库')}>
              <NotebookPen />
              查看创作经验
            </button>
            <div className="line" />
            <h3>剧本审核</h3>
            {edited ? <p>保存修改后即可提交审核。</p> : <ReviewBar />}
            <small>剧本、镜头顺序或配乐调整后需重新通过。</small>
          </section>
        </div>
      </div>
    </div>
  )
}
export function AssetInfo({ a }: { a: Asset }) {
  const { p, s, show, go } = useStudio()
  const reviewPlayer = useRef<HTMLVideoElement>(null)
  const src = media(p, a.id)
  return (
    <Modal title="素材详情" wide>
      <div className="assetView">
        {a.kind === 'video' ? (
          <video ref={reviewPlayer} src={src} controls />
        ) : a.kind === 'audio' ? (
          <audio src={src} controls />
        ) : (
          <img src={src} />
        )}
      </div>
      <div className="row">
        <strong className="ell">{a.name}</strong>
        <Badge value={a.review} />
        <FrameReview key={a.id} p={p} source={a} player={reviewPlayer} />
      </div>
      {s && (
        <button
          onClick={() => {
            go('素材准备')
            show('')
          }}
        >
          返回素材准备 · {s.title}
        </button>
      )}
      {a.recipe && (
        <details>
          <summary>生成提示词</summary>
          <pre>{a.recipe}</pre>
        </details>
      )}
      <ReviewBar media={a} />
    </Modal>
  )
}
export function Music() {
  const { p, act, show } = useStudio()
  const [id, set] = useState(p.music),
    [gain, mix] = useState(p.musicGain)
  const a = asset(p, id)
  return (
    <Modal title="配乐">
      <Field name="背景音乐">
        <select value={id} onChange={(e) => set(e.target.value)}>
          <option value="">不使用配乐</option>
          {p.assets
            .filter((a) => a.kind === 'audio')
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
        </select>
      </Field>
      <UploadButton audio onDone={(a) => set(a.id)} label="导入音乐" />
      {a && (
        <>
          <audio
            controls
            loop
            ref={(el) => {
              if (el) el.volume = Math.min(gain, 1)
            }}
            src={media(p, a.id)}
          />
          <Field
            name={'混音音量 · ' + Math.round(gain * 100) + '%'}
            hint="自动循环铺满时间线，导出时淡出。建议先以 10% 至 18% 试听。"
          >
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={gain}
              onChange={(e) => mix(+e.target.value)}
            />
          </Field>
          <div className="row">
            配乐审核 <Badge value={a.review} />
          </div>
          <ReviewBar media={a} key={a.id} />
        </>
      )}
      <div className="end">
        <button
          className="primary"
          onClick={async () => {
            if (await act('edit_project', { project: p.id, music: id, musicGain: gain })) show('')
          }}
        >
          <Check />
          应用配乐
        </button>
      </div>
    </Modal>
  )
}
