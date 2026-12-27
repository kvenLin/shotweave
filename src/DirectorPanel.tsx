import { useRef, useState } from 'react'
import { ArrowRight, Clapperboard, ScanEye, LockKeyhole } from 'lucide-react'
import { asset, takeNumber, type Asset, type Shot, type TakeReview } from '../studio/types'
import { allowance, coaching, issueNames, lessonFor, retakeDraft, takeDialogue } from '../studio/practice'
import type { Lesson } from '../studio/contracts'
import type { screen } from '../studio/screening'
import { Field, Modal, media, useStudio } from './ui'
import { FrameReview } from './FrameReview'
import './director.css'

const tabs = ['拍前检查', '自动审片', '导演记忆', '智能补拍'] as const
type Tab = (typeof tabs)[number]
type Coach = ReturnType<typeof coaching>
const version = (s: Shot, id: string) => 'V' + String(takeNumber(s, id)).padStart(2, '0')
const advice = { use: '建议选用', trim: '建议裁剪', check: '需要复核', retake: '建议补拍' }
const stamp = (t: number) => t.toFixed(2) + 's'
export function DirectorLink({ pause, disabled }: { pause?: () => void; disabled?: boolean }) {
  const { p, s, show } = useStudio()
  const count = s.takes.filter((id) => !s.takeReviews?.[id] && !asset(p, id)?.archived).length
  return (
    <button
      className="director-launch"
      title={disabled ? '先保存或撤销正在编辑的内容' : '查看拍法、审片证据和补拍预算'}
      disabled={disabled}
      onClick={() => {
        pause?.()
        show('导演助手')
      }}
    >
      <Clapperboard />
      导演助手<small>{disabled ? '请先保存' : count ? count + ' 条待看' : '记忆与补拍'}</small>
      <ArrowRight />
    </button>
  )
}
export function DirectorPanel() {
  const { p, s, state, page } = useStudio()
  const ids = s.takes.filter((id) => !asset(p, id)?.archived)
  const [tab, set] = useState<Tab>(page === '剪辑' && ids.length ? '自动审片' : '拍前检查')
  const [selected, choose] = useState(ids.find((id) => !s.takeReviews?.[id]) || s.take || ids[0])
  const a = asset(p, ids.includes(selected) ? selected : ids[0])
  const library =
    (p.shareGlobal ?? state.config.shareGlobalByDefault) ? state.shelf.playbook || [] : undefined
  const coach = coaching(p, s, library)
  const item = a && s.takeReviews?.[a.id]
  const delta = coach.deltas.find((d) => d.take === a?.id)
  return (
    <Modal wide title={'导演助手 · ' + s.title}>
      <section className="coach">
        <nav>
          {tabs.map((t) => (
            <button className={tab === t ? 'chosen' : ''} key={t} onClick={() => set(t)}>
              {t}
            </button>
          ))}
        </nav>
        {tab === '拍前检查' && <Preflight coach={coach} open={() => set('导演记忆')} />}
        {tab === '导演记忆' && <Memories coach={coach} library={library} />}
        {tab === '智能补拍' && <Budget />}
        {(tab === '自动审片' || tab === '智能补拍') &&
          (a ? (
            <>
              <div className="coach-row">
                <select aria-label="审片版本" value={a.id} onChange={(e) => choose(e.target.value)}>
                  {ids.map((id) => (
                    <option key={id} value={id}>
                      {version(s, id)}
                      {s.take === id ? ' · 当前剪辑' : ''} ·{' '}
                      {s.takeReviews?.[id] ? advice[s.takeReviews[id].recommendation] : '待看样'}
                    </option>
                  ))}
                </select>
                <small>
                  {delta && '相对 ' + version(s, delta.base) + ' 改动了 ' + (delta.fields.join('、') || '无')}{' '}
                  {delta?.goal}
                </small>
              </div>
              {tab === '自动审片' ? (
                <Screen key={a.id} a={a} review={item} shared={!!library} retry={() => set('智能补拍')} />
              ) : (
                <Retry key={a.id} a={a} review={item} back={() => set('自动审片')} />
              )}
            </>
          ) : (
            <p>生成或导入视频后，可逐条核对原声和表演。</p>
          ))}
      </section>
    </Modal>
  )
}
function Preflight({ coach, open }: { coach: Coach; open: () => void }) {
  const { s, p, select, show } = useStudio()
  const scenes = [coach.previous, coach.anchor?.id === coach.previous?.id ? undefined : coach.anchor]
  return (
    <>
      <div className="coach-card">
        <small>推荐拍法 · 仅建议，保留当前生成设置</small>
        <h3>{coach.route.label}</h3>
        {coach.route.reason}
      </div>
      <div className="coach-split">
        <div>
          <h3>开拍前核对</h3>
          {coach.risks.map((t) => (
            <p className="coach-risk" key={t}>
              {t}
            </p>
          ))}
          {!coach.risks.length && <p>暂无额外提醒。提交前仍需核对实发原文、素材和参数。</p>}
          <h3>相似经验</h3>
          {coach.memory.slice(0, 2).map(({ lesson, status }, i) => (
            <p key={i}>
              {status} · {lesson.adjust}
            </p>
          ))}
          <button onClick={open}>查看导演记忆 · {coach.memory.length}</button>
        </div>
        <div>
          <h3>接戏依据</h3>
          {scenes.map(
            (v, i) =>
              v && (
                <div className="coach-card" key={v.id}>
                  <small>
                    {i ? '同参考上一次出镜' : s.acting?.scene ? '同场前镜' : '相邻前镜'} · {v.title}
                  </small>
                  {v.cut && v.cut.lastTime != null && (
                    <video controls preload="metadata" src={media(p, v.cut.take) + '#t=' + v.cut.lastTime} />
                  )}
                  {[v.blocking, v.light, v.prop, v.exit, v.observation].filter(Boolean).map((x, k) => (
                    <p key={k}>{x}</p>
                  ))}
                  <button
                    className="link"
                    onClick={() => {
                      show('')
                      select(v.id)
                    }}
                  >
                    查看该镜 <ArrowRight />
                  </button>
                </div>
              ),
          )}
          {!coach.previous && <p>本场暂无前镜。记录人物站位、光向和道具状态，供后续镜头核对。</p>}
        </div>
      </div>
    </>
  )
}
function Memories({
  coach,
  library,
}: {
  coach: Coach
  library?: NonNullable<ReturnType<typeof useStudio>['p']['playbook']>
}) {
  const { p, act, state, ask } = useStudio()
  return (
    <>
      <small>优先看人工意见、已选版本及同参考、同场、同角色的观察。试拍结论仅供本项目参考。</small>
      {coach.memory.length === 0 && <p>暂无匹配经验。在「自动审片」里记录要保留和要调整的部分。</p>}
      {coach.memory.map(({ source, status, shot, take, lesson }, i) => {
        const x = p.shots.find((v) => v.id === shot)
        return (
          <div key={i} className="coach-card">
            <small>
              {status} · {source} {x && take && version(x, take)} · {issueNames[lesson.issue]}{' '}
              {lesson.at != null && stamp(lesson.at)}
            </small>
            <p>保留　{lesson.keep}</p>
            <p>调整　{lesson.adjust}</p>
          </div>
        )
      })}
      <details>
        <summary>{library ? '管理全局经验 · ' + library.length : '本项目未启用全局库'}</summary>
        {library?.map((v) => (
          <div key={v.id} className="coach-card">
            {issueNames[v.lesson.issue]} · {v.lesson.keep} / {v.lesson.adjust}
            <button
              className="link"
              onClick={async () => {
                if (
                  await ask(
                    '移除全局经验？',
                    '以后其他项目也将不再匹配此条。原项目审片记录保留。',
                    '移除',
                    true,
                  )
                )
                  await act(
                    'director_memory',
                    { project: p.id, libraryRevision: state.shelf.rev, remove: v.id },
                    '已移除全局经验',
                  )
              }}
            >
              移除
            </button>
          </div>
        ))}
      </details>
    </>
  )
}
function Screen({
  a,
  review,
  shared,
  retry,
}: {
  a: Asset
  review?: TakeReview
  shared: boolean
  retry: () => void
}) {
  const { p, s, read, act, ask, state } = useStudio()
  const video = useRef<HTMLVideoElement>(null)
  const [data, load] = useState<Awaited<ReturnType<typeof screen>>>()
  const [busy, wait] = useState(false)
  const [choice, set] = useState<TakeReview['recommendation']>(review?.recommendation || 'check')
  const old = review && lessonFor(review)
  const [lesson, edit] = useState<Lesson>(old || { issue: 'other', keep: '', adjust: '' })
  const [perf, see] = useState(review?.performance || '')
  const [sound, hear] = useState(review?.sound || '')
  const [start, left] = useState(review?.range?.start ?? 0)
  const [end, right] = useState(review?.range?.end ?? a.duration)
  const args = { project: p.id, shot: s.id, take: a.id }
  const scan = data?.report.screening ?? a.screening
  const spoken = takeDialogue(s, a.recipe)
  const lessonReady = !!(lesson.keep.trim() && lesson.adjust.trim())
  const seek = (t: number) => {
    if (video.current) {
      video.current.pause()
      video.current.currentTime = t
    }
  }
  const loadPage = async (start = 0) => {
    wait(true)
    try {
      const r = await read('get_direction', { project: p.id, shot: s.id, screen: { take: a.id, start } })
      if (r) load(r)
    } finally {
      wait(false)
    }
  }
  const [last, setLast] = useState(review?.at)
  const changed = review?.at !== last
  async function save() {
    if (changed) return
    const r = await act(
      'record_take_review',
      {
        ...args,
        performance: perf,
        sound,
        recommendation: choice,
        range: choice === 'trim' ? { start, end } : undefined,
        lesson: lessonReady ? lesson : null,
      },
      '已保存项目观察，剪辑和人工审核不变',
    )
    if (r) setLast(r.reviewedAt)
  }
  return (
    <>
      <div className="coach-split">
        <div>
          <video ref={video} controls preload="metadata" src={media(p, a.id)} />
          <FrameReview key={a.id} p={p} source={a} player={video} />
          {spoken && spoken.lines.length > 0 && (
            <div>
              <small>本版实发台词 · 请对照原声</small>
              <p>{spoken.lines.join(' / ')}</p>
            </div>
          )}
          {spoken?.notes.map((note) => (
            <p className="coach-risk" key={note}>
              {note}
            </p>
          ))}
          <div className="coach-row">
            <button onClick={() => loadPage()} disabled={busy}>
              <ScanEye />
              {busy ? '正在抽帧…' : data ? '从头复看' : '提取关键画面'}
            </button>
            {data?.report.next != null && (
              <button disabled={busy} onClick={() => loadPage(data.report.next)}>
                再看 10 秒
              </button>
            )}
          </div>
          {scan ? (
            <>
              <p>
                {scan.incomplete
                  ? '请重新提取画面'
                  : stamp(scan.checked) +
                    ' 已检查 · ' +
                    (scan.sound ? '原声峰值 ' + (scan.peakDbfs ?? '—') + ' dBFS' : '无原声')}
              </p>
              {!!scan.quiet.length && (
                <details>
                  <summary>低声区间 · {scan.quiet.length}</summary>
                  <div className="coach-row">
                    {scan.quiet.map((r) => (
                      <button key={r.start} onClick={() => seek(r.start)}>
                        {stamp(r.start)} – {stamp(r.end)}
                      </button>
                    ))}
                  </div>
                </details>
              )}
              {scan.warnings.map((t) => (
                <p className="coach-risk" key={t}>
                  {t}
                </p>
              ))}
              <div className="coach-row">
                {[
                  ...scan.black.map((t) => ['极暗', t] as const),
                  ...scan.holds.map((t) => ['静止', t] as const),
                  ...(scan.cadence?.frames ?? []).map((f: number) => ['近似帧', f / 24] as const),
                  ...scan.peaks.map((t) => ['变化', t] as const),
                ].map(([k, t]) => (
                  <button key={k + t} onClick={() => seek(t)}>
                    {k} {stamp(t)}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <p>旧版本可按需提取画面并进行本地检查。</p>
          )}
          <small>本地自动定位画面与声音异常。表情、说话人和接戏请看原片，或交给当前接入的 AI 复核。</small>
          {data && (
            <div className="coach-frames">
              {data.images.map((im, i) => (
                <button key={i} onClick={() => seek(data.report.times[i])}>
                  <img src={'data:image/jpeg;base64,' + im} />
                  {stamp(data.report.times[i])}
                </button>
              ))}
            </div>
          )}
        </div>
        <div>
          <Field name="表演与动作">
            <textarea
              rows={2}
              value={perf}
              placeholder="何时出现了什么变化"
              onChange={(e) => see(e.target.value)}
            />
          </Field>
          <Field name="原声">
            <textarea
              rows={2}
              value={sound}
              onChange={(e) => hear(e.target.value)}
              placeholder="台词、音色、气口或环境声"
            />
          </Field>
          <div className="coach-row">
            <select aria-label="建议" value={choice} onChange={(e) => set(e.target.value as typeof choice)}>
              {Object.entries(advice).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <select
              aria-label="经验类别"
              value={lesson.issue}
              onChange={(e) => edit({ ...lesson, issue: e.target.value as Lesson['issue'] })}
            >
              {Object.entries(issueNames).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          {choice === 'trim' && (
            <div className="coach-row">
              {[start, end].map((n, i) => (
                <Field key={i} name={i ? '出点 · 秒' : '入点 · 秒'}>
                  <input
                    type="number"
                    min={0}
                    max={a.duration}
                    step={1 / 24}
                    value={n}
                    onChange={(e) => (i ? right : left)(+e.target.value)}
                  />
                </Field>
              ))}
            </div>
          )}
          <Field name="导演记忆 · 保留">
            <input
              maxLength={280}
              value={lesson.keep}
              onChange={(e) => edit({ ...lesson, keep: e.target.value })}
            />
          </Field>
          <Field name="下次只调整">
            <textarea
              rows={2}
              maxLength={420}
              value={lesson.adjust}
              onChange={(e) => edit({ ...lesson, adjust: e.target.value })}
            />
          </Field>
          <div className="coach-row">
            <button
              onClick={() =>
                edit({
                  ...lesson,
                  at: Math.max(0, Math.min(a.duration - 1 / 24, video.current?.currentTime || 0)),
                })
              }
            >
              标记播放位置
            </button>
            {lesson.at != null && <button onClick={() => seek(lesson.at!)}>{stamp(lesson.at)}</button>}
          </div>
          {changed && <p className="coach-risk">这条观察已更新，请重新打开后核对。</p>}
        </div>
      </div>
      <div className="coach-row">
        <button
          className="primary"
          disabled={
            changed || !perf.trim() || !sound.trim() || (!lessonReady && !!(lesson.keep || lesson.adjust))
          }
          onClick={save}
        >
          保存项目观察
        </button>
        {review?.recommendation === 'retake' && <button onClick={retry}>查看补拍方案</button>}
        {shared && lessonReady && (
          <button
            className="link"
            onClick={async () => {
              if (
                await ask(
                  '将这条经验收录至全局？',
                  '仅共享类别及以下文字。所有开启全局库的项目与获授权的 AI 均可读取。请先去掉私人信息。\n保留　' +
                    lesson.keep +
                    '\n调整　' +
                    lesson.adjust,
                  '收录',
                )
              )
                await act(
                  'director_memory',
                  {
                    project: p.id,
                    libraryRevision: state.shelf.rev,
                    entry: { issue: lesson.issue, keep: lesson.keep, adjust: lesson.adjust },
                  },
                  '已收录至全局导演记忆',
                )
            }}
          >
            收录全局
          </button>
        )}
      </div>
    </>
  )
}

function Budget() {
  const { p, s, state, act, ask } = useStudio()
  const [limit, setLimit] = useState(p.budgetPlan?.limit || 1)
  const [minutes, time] = useState(p.budgetPlan?.minutes || 30)
  const cap = allowance(p, s, state.jobs)
  async function change(off = false) {
    if (
      !off &&
      !(await ask(
        '为本项目开启新一轮补拍？',
        '本轮每镜最多 ' +
          limit +
          ' 次，全项目累计 ' +
          minutes +
          ' 分钟。允许有拍摄权限的 AI 在此范围内提交补拍。重新开启会重置本轮额度。',
        '开启新一轮',
      ))
    )
      return
    await act(
      'director_budget',
      { project: p.id, limit: off ? 0 : limit, minutes: off ? 30 : minutes },
      off ? '已关闭智能补拍' : '本轮补拍已开启',
    )
  }
  return (
    <details className="coach-card" open={!p.budgetPlan}>
      <summary>
        {p.budgetPlan
          ? '本镜还可拍 ' +
            cap.remaining +
            ' 次 · 项目还剩 ' +
            Math.floor(cap.seconds / 60) +
            ' 分钟　调整预算'
          : '智能补拍已关闭 · 设置本轮预算'}
      </summary>
      <p>只计算智能补拍，排队时按基准用时预留。失败也占一次。新版本只进候选，保留当前剪辑。</p>
      <div className="coach-row">
        <Field name="单镜次数">
          <select value={limit} onChange={(e) => setLimit(+e.target.value)}>
            {[1, 2, 3].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </Field>
        <Field name="全项目分钟">
          <input
            min={1}
            max={180}
            type="number"
            value={minutes || ''}
            onChange={(e) => time(+e.target.value)}
          />
        </Field>
        <button
          disabled={minutes < 1 || minutes > 180 || !Number.isInteger(minutes)}
          onClick={() => change()}
        >
          {p.budgetPlan ? '重设一轮' : '开启本轮'}
        </button>
        {p.budgetPlan && (
          <button className="link" onClick={() => change(true)}>
            关闭补拍
          </button>
        )}
      </div>
    </details>
  )
}
function Retry({ a, review, back }: { a: Asset; review?: TakeReview; back: () => void }) {
  const { p, s, state, act, read, show } = useStudio()
  const draft = retakeDraft(p, s, a.id)
  const [goal, set] = useState(draft?.stop ? '' : draft?.reason.slice(0, 240) || '')
  const [isSeed, toggle] = useState(false)
  const [seed, change] = useState(((a.generation?.seed || 0) + 1) >>> 0)
  const [prompt, edit] = useState(draft?.prompt || a.recipe || '')
  const [busy, wait] = useState(false)
  const [preview, save] = useState<{ revision: number; prompt: string; key: string; messages: string[] }>()
  const cap = allowance(p, s, state.jobs)
  if (!review || review.recommendation !== 'retake')
    return (
      <div>
        <p>先检查本条画面与原声。若能靠裁剪解决，优先试剪。仅「建议补拍」版本可以继续。</p>
        <button onClick={back}>回到审片</button>
      </div>
    )
  if (!draft || draft.stop || a.review === 'approved' || s.review === 'approved')
    return <p>{draft?.stop ? draft.reason : '仅支持未通过审核且有生成记录的版本。'}</p>
  const args = {
    project: p.id,
    shot: s.id,
    retake: { take: a.id, goal, ...(isSeed ? { seed } : { prompt }) },
  }
  const key = JSON.stringify(args)
  const ready = preview && preview.key === key && preview.revision === p.rev
  async function submit() {
    wait(true)
    try {
      if (ready && preview) {
        if (
          await act(
            'generate_shot',
            { ...args, revision: preview.revision, expectedPrompt: preview.prompt, kind: 'video' },
            '已提交独立候选',
          )
        )
          show('任务队列')
      } else {
        const r = await read('inspect_prompt', args)
        if (r)
          save({
            prompt: r.prompt,
            revision: r.revision,
            key,
            messages: [...(r.checks.errors || []), ...(r.warn || [])],
          })
      }
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <div className="coach-card">
        <div className="coach-row">
          <LockKeyhole />
          锁定参考、模型、采样和时长 · {a.generation?.frames} 帧 · {a.generation?.budget}
        </div>
        <p>保留　{lessonFor(review)?.keep}</p>
        <p>调整　{lessonFor(review)?.adjust}</p>
      </div>
      <div className="coach-row">
        <button className={!isSeed ? 'chosen' : ''} onClick={() => toggle(false)}>
          仅改原文
        </button>
        <button className={isSeed ? 'chosen' : ''} onClick={() => toggle(true)}>
          仅换种子
        </button>
      </div>
      <Field name="本次验证的唯一变化">
        <input maxLength={240} value={goal} onChange={(e) => set(e.target.value)} />
      </Field>
      {isSeed ? (
        <Field name={'新种子 · 原值 ' + a.generation?.seed}>
          <input
            type="number"
            min="0"
            max="4294967295"
            value={seed}
            onChange={(e) => change(+e.target.value)}
          />
        </Field>
      ) : (
        <>
          <details>
            <summary>查看基准原文</summary>
            <p>{a.recipe}</p>
          </details>
          <Field
            name={
              draft.prompt
                ? '补拍原文 · 已填入建议，请核对动作与对白'
                : '补拍原文 · 请手动修改一项，台词保持不变'
            }
          >
            <textarea rows={8} maxLength={12000} value={prompt} onChange={(e) => edit(e.target.value)} />
          </Field>
        </>
      )}
      {ready && (
        <div className="coach-card">
          <h3>将实际发给 H3 的原文</h3>
          <p>{preview.prompt}</p>
          {preview.messages.map((t, i) => (
            <p className="coach-risk" key={i}>
              {t}
            </p>
          ))}
        </div>
      )}
      <div className="coach-row">
        <button
          className="primary"
          disabled={
            busy ||
            !cap.remaining ||
            !goal.trim() ||
            (isSeed ? seed === a.generation?.seed : !prompt.trim() || prompt === a.recipe)
          }
          onClick={submit}
        >
          {ready ? '确认补拍一条' : '核对实发参数与原文'}
        </button>
        <small>{!cap.remaining ? '请先配置预算或检查已生成的候选。' : '保留已选片和人工审核状态。'}</small>
      </div>
    </>
  )
}
