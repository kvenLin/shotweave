import { useState, useRef } from 'react'
import {
  WandSparkles,
  Copy,
  RefreshCw,
  Save,
  Clapperboard,
  ArrowRight,
  ArrowLeft,
  SlidersHorizontal,
  Video,
  BookOpenText,
} from 'lucide-react'
import { compose } from '../studio/prompts'
import { direction } from '../studio/director'
import { assess } from '../studio/assessment'
import { presets, type Shot } from '../studio/types'
import { useStudio, Field } from './ui'
import { SentRefs, ShotRail, ShotHeader, NoteLink, Assessment } from './Board'
import { videoModel, videoSize, precisions } from '../studio/video'
import { ModeHint } from './Prepare'

type Draft = {
  revision: number
  prompt: string
  seconds: number
  seed: number
  steps: number
  style: string
  model: string
  english: string
}
const drafts = new Map<string, Draft>()
function readDraft(s: Shot, rev: number): Draft {
  const { prompt, seconds, seed, steps, style, model, english } = s
  return { revision: rev, prompt, seconds, seed, steps, style, model, english }
}
export function Production() {
  const { s, p, act, show, go, notify, ask, state } = useStudio()
  const [editing, set] = useState(() => drafts.get(s.id))
  const [chosen, select] = useState('standard'),
    [posting, busy] = useState(false)
  const wide = p.ratio === '16:9' || p.ratio === '9:16'
  const quality = chosen === 'wide' && !wide ? 'standard' : chosen
  const params = editing || readDraft(s, p.rev)
  const { revision, ...values } = params
  const v = { ...s, ...values }
  const report = assess(p, v)
  const director = direction(p, v)
  const prompt = values.prompt === ' ' ? '' : compose(p, v).prompt
  const changed = !!editing,
    conflict = changed && revision !== p.rev
  const active = state.jobs.find(
    (j) => j.shot === s.id && j.action === 'video' && ['queued', 'running'].includes(j.state),
  )
  const raw = useRef<HTMLTextAreaElement>(null)
  function update(patch: Partial<Draft>) {
    const draft = { ...params, ...patch }
    drafts.set(s.id, draft)
    set(draft)
  }
  const ids = { project: p.id, shot: s.id }
  const reset = () => {
    drafts.delete(s.id)
    set(undefined)
  }
  async function save() {
    if (!changed) return p.rev
    const r = await act('edit_shot', { ...ids, values, revision }, '已保存本镜原文和参数')
    if (r) {
      reset()
      return r.revision
    }
  }
  async function generate() {
    busy(true)
    try {
      const rev = await save()
      if (
        rev &&
        (await act(
          'generate_shot',
          { ...ids, revision: rev, kind: 'video', expectedPrompt: prompt, quality },
          '已按当前原文加入队列',
        ))
      )
        show('任务队列')
    } finally {
      busy(false)
    }
  }
  const mode = { text: '文生视频', reference: '多参考', frames: '首尾帧' }[s.mode]
  return (
    <div className="flow generation">
      <ShotRail />
      <main className="work-area">
        <ShotHeader />
        <div className="scroll work-body">
          <NoteLink />
          <div className="row">
            <div className="row">
              <h3>MiniMax H3 原文</h3>
              <small className="mint">
                {values.prompt ? '手写' : '自动组装'}
                {changed ? ' · 未保存' : ''}
              </small>
            </div>
            <div className="row">
              <button
                className="link"
                disabled={!values.prompt}
                onClick={async () => {
                  if (
                    await ask(
                      '恢复自动组装？',
                      '将用当前分镜、时长和音色重新组装提示词。保存前仍可撤销。',
                      '恢复自动',
                    )
                  )
                    update({ prompt: '' })
                }}
              >
                <RefreshCw />
                恢复自动
              </button>
              <button
                className="link"
                onClick={() =>
                  navigator.clipboard
                    .writeText(prompt)
                    .then(() => notify('已复制 H3 原文'))
                    .catch(() => {
                      raw.current?.select()
                      notify('已选中原文，请复制')
                    })
                }
              >
                <Copy />
                复制
              </button>
            </div>
          </div>
          <textarea
            ref={raw}
            aria-label="MiniMax H3 原文"
            spellCheck={false}
            className="raw native-prompt"
            value={prompt}
            onChange={(e) => update({ prompt: e.target.value || ' ' })}
          />
          <div className="row">
            <small>{prompt.length} 字符 · 生成时原样提交。修改后转为手写，切镜暂存草稿。</small>
            {changed && (
              <button className="link" onClick={reset}>
                撤销修改
              </button>
            )}
          </div>
          {conflict && (
            <div className="notice error">工程有更新，请先复制原文，再撤销修改以读取最新版本。</div>
          )}
          {report.errors.map((t) => (
            <div className="notice error" key={t}>
              {t}
            </div>
          ))}
          {report.issues.map((t) => (
            <div className="notice" key={t}>
              {t}
            </div>
          ))}
          <div className="row">
            <h3>分镜依据</h3>
            <button className="link" onClick={() => show('经验库')}>
              <BookOpenText />
              创作经验
            </button>
          </div>
          <p>{s.description || '尚未填写画面描述'}</p>
          {s.dialogue && <blockquote>{s.dialogue}</blockquote>}
          {director.estimate.beats.length > 0 && (
            <details className="direction-note">
              <summary>
                对白调度 · 估算约 {director.estimate.suggestedSeconds} 秒 · 音色{' '}
                {director.voices.filter((x) => x.sent).length}/{director.voices.length}
              </summary>
              <p>
                {director.manual
                  ? '已手写原文。下方为试读建议，不会改动原文。'
                  : '按字数、换气和接话估算。实际节奏以试拍为准。'}
              </p>
              {director.estimate.beats.map((b, i) => (
                <p key={i}>
                  {b.at.toFixed(2)} 秒　{b.role}　{b.text}
                </p>
              ))}
              {director.advice.map((item, i) => (
                <p key={i}>{item}</p>
              ))}
            </details>
          )}
          <Field
            name="英文动作"
            hint={
              values.prompt ? '已使用手写原文。恢复自动后英文动作才会生效。' : '改动会实时写入上方提示词。'
            }
          >
            <textarea rows={3} value={v.english} onChange={(e) => update({ english: e.target.value })} />
          </Field>
          <div className="row">
            <button onClick={() => show('创作请求')}>
              <WandSparkles />
              交给 AI 扩写
            </button>
            {state.config.apiBase && (
              <button
                onClick={async () => {
                  const rev = await save()
                  if (rev) await act('prompt_assist', { ...ids, revision: rev, task: 'rewrite' })
                }}
              >
                用 API 扩写
              </button>
            )}
          </div>
        </div>
        <footer>
          <button onClick={() => go('素材准备')}>
            <ArrowLeft />
            返回素材准备
          </button>
          <button disabled={!changed || conflict || !prompt.trim()} onClick={save}>
            <Save />
            保存本镜
          </button>
        </footer>
      </main>
      <aside className="flow-detail">
        <div className="scroll stack">
          <div className="row">
            <h3>
              <SlidersHorizontal />
              视频参数
            </h3>
            <button className="link" onClick={() => go('素材准备')}>
              {mode}
              <ArrowRight />
            </button>
          </div>
          <ModeHint mode={s.mode} />
          <Field name="模型">
            <select value={v.model} onChange={(e) => update({ model: e.target.value })}>
              <option value="auto">跟随工作台 · {videoModel(s.mode, 'auto', state.config).model}</option>
              {Object.keys(precisions).map((key) => (
                <option key={key} value={key}>
                  {videoModel(s.mode, key, state.config).model}
                </option>
              ))}
            </select>
          </Field>
          <small>
            {videoSize(p.ratio, quality).replace('x', ' × ')}　·　预算 {state.config.budget.toUpperCase()}
            　·　
            {state.config.engine === 'managed'
              ? '本机 Tela ' + (state.config.engineVersion || '待安装')
              : state.config.engine === 'auto'
                ? '自动调度'
                : 'Tela ' + state.config.engine.toUpperCase()}
          </small>
          <div className="two">
            <Field name="清晰度">
              <select value={quality} onChange={(e) => select(e.target.value)}>
                <option value="draft">低成本试拍</option>
                <option value="standard">标准 · 720 级</option>
                {wide && <option value="wide">精确画幅 · 864 级</option>}
                <option value="large">高清 · 1080 级</option>
              </select>
            </Field>
            <Field name="时长 · 秒">
              <input
                type="number"
                min={2}
                max={15}
                value={v.seconds}
                onChange={(e) => update({ seconds: +e.target.value })}
              />
            </Field>
            <Field name="采样步数">
              <input type="number" value={v.steps} onChange={(e) => update({ steps: +e.target.value })} />
            </Field>
            <Field name="随机种子">
              <input type="number" value={v.seed} onChange={(e) => update({ seed: +e.target.value })} />
            </Field>
          </div>
          <Field name="自动组装风格">
            <select disabled={!!v.prompt} value={v.style} onChange={(e) => update({ style: e.target.value })}>
              {presets.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </Field>
          <div className="line" />
          <SentRefs />
          <div className="line" />
          <Assessment />
        </div>
        <footer>
          <button onClick={() => go('剪辑')}>
            <Video />
            剪辑
          </button>
          <button
            className="primary"
            disabled={posting || !!active || !!report.errors.length || conflict || !prompt.trim()}
            onClick={generate}
          >
            <Clapperboard />
            {active
              ? active.state === 'running'
                ? '生成中 ' + Math.round(active.progress * 100) + '%'
                : '排队中 · ' + active.position
              : changed
                ? '保存并生成视频'
                : '生成视频'}
          </button>
        </footer>
      </aside>
    </div>
  )
}
