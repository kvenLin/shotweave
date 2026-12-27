import { musicSpan } from '../studio/music'
import { DirectorLink } from './DirectorPanel'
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
import { effectiveShot, strategy, takePrompt, type Continuity } from '../studio/continuity'
import { ContinuityControls, previewPlan } from './Continuity'
import { direction } from '../studio/director'
import { assess } from '../studio/assessment'
import { presets, type Shot } from '../studio/types'
import { useStudio, Field } from './ui'
import { SentRefs, ShotRail, ShotHeader, NoteLink, Assessment } from './Board'
import { MotionStatus } from './Motion'
import { defaultQuality, videoModel, videoSize, precisions, splitPlan, splitBlock } from '../studio/video'
import { ModeHint } from './Prepare'
import { Quality } from './Quality'
import { ManageTakes } from './TakeManager'
import { sampling } from '../studio/quality'
import { resolveInference } from '../studio/inference'
import type { Inference } from '../studio/contracts'
import { InferenceOptions } from './InferenceOptions'

type Draft = {
  tuning?: Shot['tuning']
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
  return { revision: rev, prompt, seconds, seed, steps, style, model, english, tuning: s.tuning }
}
export function Production() {
  const { s, p, act, show, go, notify, ask, state } = useStudio()
  const [editing, set] = useState(() => drafts.get(s.id))
  const [chosen, select] = useState<string>(),
    [posting, busy] = useState(false)
  const wide = p.ratio === '16:9' || p.ratio === '9:16'
  const quality = chosen && (chosen !== 'wide' || wide) ? chosen : defaultQuality(p, s)
  const params = editing || readDraft(s, p.rev)
  const { revision, ...values } = params
  const v = { ...s, ...values }
  const [method, setMethod] = useState<Continuity>()
  const [options, setOptions] = useState<Inference>({})
  const [count, setCount] = useState(1)
  const continuity = strategy(v, method)
  const extending = continuity?.mode === 'extend'
  const view = effectiveShot(v, continuity)
  let resolved = v.steps,
    samplingError = ''
  const selected = videoModel(v.mode, v.model, state.config).selected
  const size = videoSize(p.ratio, quality)
  const blocked = splitBlock(state.config.engine, !!continuity)
  let split: ReturnType<typeof splitPlan>
  try {
    resolved = sampling(v, selected, state.config.engine).steps
    split = splitPlan(v.tuning?.split, resolved, size)
    if (split) samplingError = blocked || (state.selfliftReady ? '' : '生成前请在环境中心安装双采权重')
    if (v.tuning?.control && selected !== 'ref_int8') samplingError = '结构控制需切换本镜至 Ref2VA INT8'
  } catch (e) {
    samplingError = (e as Error).message
  }
  const { plan, error } = previewPlan(p, { ...v, steps: resolved }, continuity, options.latent)
  let inference: Inference | undefined
  let optionError = ''
  try {
    inference = resolveInference(options, state.config, plan, !!split, !!v.tuning?.control)
  } catch (e) {
    optionError = (e as Error).message
  }
  const report = assess(p, view)
  if (optionError && !error) report.errors.push(optionError)
  if (samplingError) report.errors.push(samplingError)
  if (continuity && (v.tuning?.pins?.length || v.tuning?.cues?.length || v.tuning?.control))
    report.errors.push('请移除动作点、固定帧与结构控制后再使用连续镜头')
  const director = direction(p, view)
  const spec = takePrompt(p, v, continuity, plan)
  const span = musicSpan(p, v)
  const prompt = view.prompt === ' ' ? '' : spec.prompt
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
          {
            ...ids,
            revision: rev,
            kind: 'video',
            expectedPrompt: prompt,
            quality,
            continuity,
            inference,
            ...(count > 1 && !extending
              ? { seeds: Array.from({ length: count }, (_, i) => (v.seed + i) >>> 0) }
              : {}),
          },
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
          {span && (
            <div className="notice row wrap">
              <span>
                主音乐 {(span.start / 24).toFixed(2)}–{(span.end / 24).toFixed(2)} 秒
                {span.guide ? ' · H3 切片引导，不保证口型同步' : ' · 按剪辑时间对齐'}
              </span>
              <button className="link" onClick={() => go('音乐 MV')}>
                调整音乐
              </button>
            </div>
          )}
          <DirectorLink disabled={changed} />
          <div className="row">
            <div className="row">
              <h3>MiniMax H3 原文</h3>
              <small className="mint">
                {extending ? '仅本次续拍' : values.prompt ? '手写' : '自动组装'}
                {changed ? ' · 未保存' : ''}
              </small>
            </div>
            <div className="row">
              <button
                className="link"
                disabled={!view.prompt}
                onClick={async () => {
                  if (extending) return setMethod({ ...continuity, prompt: '' })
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
            onChange={(e) =>
              extending
                ? setMethod({ ...continuity, prompt: e.target.value || ' ' })
                : update({ prompt: e.target.value || ' ' })
            }
          />
          <div className="row">
            <small>
              {prompt.length} 字符 ·{' '}
              {extending
                ? '只写接下来要做的动作，删除重复对白。续拍原文仅本次使用，不会改写原分镜。'
                : continuity
                  ? '用 || 分隔每个窗口的完整提示词。只写一组时，各窗口共享提示词。'
                  : '生成时原样提交。修改后转为手写，切镜暂存草稿。'}
            </small>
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
          {[
            ...new Set([
              ...report.issues,
              ...spec.warn.filter((x) => x.includes('续拍') || x.includes('窗口')),
            ]),
          ].map((t) => (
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
              extending
                ? '在上方编辑本次续拍专用原文。'
                : values.prompt
                  ? '已使用手写原文。恢复自动后英文动作才会生效。'
                  : continuity
                    ? '无对白时，用 || 分隔动作阶段，各阶段按模式编排提示。'
                    : '改动会实时写入上方提示词。'
            }
          >
            <textarea
              disabled={extending}
              rows={3}
              value={v.english}
              onChange={(e) => update({ english: e.target.value })}
            />
          </Field>
          <div className="row">
            <button onClick={() => show('创作请求')}>
              <WandSparkles />
              交给 AI 扩写
            </button>
            {state.config.apiBase && !extending && (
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
            {s.takes.length > 0 && (
              <ManageTakes blocked={changed ? '保存或撤销本镜修改后，可删除版本。' : undefined} />
            )}
            <button className="link" onClick={() => go('素材准备')}>
              {mode}
              <ArrowRight />
            </button>
          </div>
          <ContinuityControls
            p={p}
            s={v}
            value={continuity}
            onChange={(next) => {
              if (next?.mode !== continuity?.mode) setOptions({})
              setMethod(next)
            }}
            plan={plan}
            error={error}
            dirty={changed}
          />
          <InferenceOptions
            value={options}
            set={setOptions}
            continuity={continuity}
            size={size}
            blocked={!!split || !!v.tuning?.control}
          />
          {extending ? (
            <small>
              {s.mode === 'frames'
                ? '续拍用剪辑出点前的视频替代原首尾帧。'
                : s.mode === 'reference'
                  ? '沿用视频历史、已绑定的角色与音色。'
                  : '用剪辑出点前的视频和当前提示词续拍。'}
            </small>
          ) : (
            <ModeHint mode={s.mode} />
          )}
          <Field name="模型">
            <select disabled={extending} value={v.model} onChange={(e) => update({ model: e.target.value })}>
              <option value="auto">跟随工作台 · {videoModel(s.mode, 'auto', state.config).model}</option>
              {Object.keys(precisions).map((key) => (
                <option key={key} value={key}>
                  {videoModel(s.mode, key, state.config).model}
                </option>
              ))}
            </select>
          </Field>
          <small>
            {size.replace('x', ' × ')}　·　预算 {state.config.budget.toUpperCase()}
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
            <Field name={extending ? '原分镜 · 秒' : '时长 · 秒'}>
              <input
                disabled={extending}
                type="number"
                min={2}
                max={30}
                value={v.seconds}
                onChange={(e) => update({ seconds: +e.target.value })}
              />
            </Field>
            <Field name="采样步数 · 修改用旧档">
              <input
                disabled={extending}
                type="number"
                min={1}
                max={50}
                value={resolved}
                onChange={(e) =>
                  update({ steps: +e.target.value, tuning: { ...v.tuning, preset: 'legacy' } })
                }
              />
            </Field>
            <Field name="随机种子">
              <input
                disabled={extending}
                type="number"
                value={v.seed}
                onChange={(e) => update({ seed: +e.target.value })}
              />
            </Field>
          </div>
          <Quality
            shot={v}
            size={size}
            blocked={blocked}
            split={split}
            update={update}
            count={extending ? 1 : count}
            setCount={setCount}
            locked={extending}
            renderFrames={plan?.renderFrames}
          />
          <Field name="自动组装风格">
            <select
              disabled={extending || !!v.prompt}
              value={v.style}
              onChange={(e) => update({ style: e.target.value })}
            >
              {presets.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </Field>
          <div className="line" />
          {(!extending || s.mode !== 'frames') && <SentRefs refs={report.sentRefs} />}
          {!extending && <MotionStatus key={s.id} disablePose={changed || !!continuity || !!split} />}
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
            disabled={posting || !!active || !!report.errors.length || !!error || conflict || !prompt.trim()}
            onClick={generate}
          >
            <Clapperboard />
            {active
              ? active.state === 'running'
                ? '生成中 ' + Math.round(active.progress * 100) + '%'
                : '排队中 · ' + active.position
              : extending
                ? '生成续拍候选'
                : count > 1
                  ? '生成 ' + count + ' 条候选'
                  : changed
                    ? '保存并生成视频'
                    : '生成视频'}
          </button>
        </footer>
      </aside>
    </div>
  )
}
