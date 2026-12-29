import { Palette } from 'lucide-react'
import { useState, useMemo, useEffect } from 'react'
import {
  Search,
  ArrowRight,
  NotepadText,
  ImagePlus,
  AudioLines,
  ChevronRight,
  Clapperboard,
  ClipboardCheck,
  Undo2,
  ListFilter,
  AlignJustify,
  LayoutList,
  ArrowUpRight,
  Check,
  MessageSquarePlus,
  RefreshCw,
  BookOpenText,
  ScanLine,
} from 'lucide-react'
import { ActingEditor } from './ActingEditor'
import { assess } from '../studio/assessment'
import { assessmentPlan, filmAssessment, pendingAssessment } from '../studio/assessment-requests'
import { bindingOf } from '../studio/prep'
import { asset, duration, tc, type Shot, type RequestNote } from '../studio/types'
import { musicSpan, sequenceFrames } from '../studio/music'
import { useStudio, media, pad, Empty, Field, Modal, Add } from './ui'
import { CopyText } from './Generator'
import { ImageLink } from './ImageDesk'
export const topics = {
  story: '剧本与分镜',
  first: '首帧',
  last: '尾帧',
  reference: '参考图',
  voice: '角色音色',
  prompt: 'H3 原文',
  video: '视频补拍',
  assessment: '合理性评估',
}
const verdict = { keep: '保留', optional: '可省', redo: '重做', consider: '核对' }
export function Thumb({ shot }: { shot: Shot }) {
  const { p } = useStudio()
  const id = bindingOf(p, shot).first || shot.images[0] || shot.take
  return (
    <div className="still-thumb">
      {id ? <img loading="lazy" src={media(p, id, true)} /> : <Clapperboard />}
    </div>
  )
}
function matches(s: Shot, q: string) {
  return [
    s.title,
    s.description,
    s.dialogue,
    s.notes,
    s.feedback,
    ...(s.requests || []).map((n) => n.body + ' ' + n.answer),
  ]
    .join(' ')
    .toLowerCase()
    .includes(q.trim().toLowerCase())
}
export function Find({ q, set, label }: { q: string; set: (s: string) => void; label: string }) {
  return (
    <label className="find">
      <Search />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={q}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  )
}
export function Board() {
  const { p, select, go, show, act, notify, ask } = useStudio()
  const [q, set] = useState(''),
    [filter, which] = useState('全部'),
    [tight, dense] = useState(false)
  const report = useMemo(() => p.shots.map((s) => assess(p, s)), [p])
  const [handoff, copy] = useState('')
  const { count, batches } = useMemo(() => assessmentPlan(p.shots), [p])
  const rows = report.filter(
    (v) =>
      matches(p.shots[v.index - 1], q) &&
      (filter === '全部' ||
        (filter === '待核对'
          ? v.attention
          : filter === '有备注'
            ? v.requests.length
            : !p.shots[v.index - 1].take)),
  )
  async function evaluate() {
    if (
      !(await ask(
        '请 AI 评估全片？',
        `全片共 ${p.shots.length} 镜，将新增 ${count} 条评估备注，已有相同待办的镜头会跳过。提交后可撤回未回复的请求。此操作不会生成视频。`,
        `添加 ${count} 条备注`,
      ))
    )
      return
    const result = await act('request_changes', {
      project: p.id,
      revision: p.rev,
      area: 'assessment',
      body: filmAssessment,
    })
    if (result?.batch) {
      copy(result.batch)
      notify(`已添加 ${result.added} 条评估备注`)
    }
  }
  async function withdraw(batch: string, size: number) {
    if (
      !(await ask(
        '撤回这批全片评估？',
        `仅移除这批尚未处理的 ${size} 条评估备注。手写意见、单镜请求、已有回复和已关闭的记录都会保留。`,
        `撤回 ${size} 条`,
        true,
      ))
    )
      return
    const result = await act('withdraw_assessment', { project: p.id, revision: p.rev, batch })
    if (result) notify(`已撤回 ${result.removed} 条评估备注`)
  }
  return (
    <div className="page scroll board-page">
      <div className="content">
        <div className="headline">
          <div>
            <small>STORYBOARD</small>
            <h1>
              分镜表{' '}
              <em>
                {p.shots.length} 镜 ·{' '}
                {Number(
                  (p.mv ? sequenceFrames(p.shots) / 24 : p.shots.reduce((a, x) => a + x.seconds, 0)).toFixed(
                    2,
                  ),
                )}{' '}
                秒
              </em>
            </h1>
          </div>
          <div className="row">
            <button onClick={() => go('剧本')}>
              <BookOpenText />
              剧本
            </button>
            <button onClick={() => show('素材库')}>
              <ImagePlus />
              素材库
            </button>
            <button onClick={() => show('动作拆镜')}>
              <ScanLine />
              动作拆镜
            </button>
            <button disabled={!count} onClick={evaluate}>
              <ClipboardCheck />
              {p.shots.length && !count ? '全片已加入评估' : '请 AI 评估全片'}
            </button>
            <button className="primary" disabled={!p.shots.length} onClick={() => go('素材准备')}>
              准备素材
              <ArrowRight />
            </button>
          </div>
        </div>
        <div className="art-entry row">
          <Palette />
          <span className="grow ell">
            {p.art ? '全片美术 · ' + p.art.style.name : '设定全片色调、镜头调度和图片质检'}
          </span>
          {p.art && (
            <span className="art-mini">
              {p.art.style.palette.map((c, i) => (
                <i key={i} style={{ background: c }} />
              ))}
            </span>
          )}
          <button onClick={() => show('美术指导')}>
            美术指导
            <ArrowRight />
          </button>
        </div>
        {batches.map(({ batch, at, pending }) => (
          <div className="row assessment-batch" key={batch}>
            <ClipboardCheck />
            <strong>全片评估</strong>
            <small>
              {new Date(at).toLocaleString()} · {pending.size} 条待处理
            </small>
            <button className="link" onClick={() => copy(handoff === batch ? '' : batch)}>
              {handoff === batch ? '收起' : '查看交接指令'}
            </button>
            <button onClick={() => withdraw(batch, pending.size)}>
              <Undo2 />
              撤回全片评估
            </button>
          </div>
        ))}
        {batches.some((g) => g.batch === handoff) && (
          <div className="handoff">
            <CopyText
              display
              text={
                '用 shotweave 的 pending_work 读取项目 ' +
                p.id +
                '。逐镜调用 assess_shots，结合台本、前后动作和 inspect_frame 返回的已绑定图像，分别判断首尾帧，调用 write_assessment 写回。不要直接生成视频。'
              }
            />
          </div>
        )}
        <div className="row board-tools">
          <div className="row">
            <Find q={q} set={set} label="搜索台词、画面、备注" />
            {['全部', '待核对', '有备注', '未出片'].map((n) => (
              <button key={n} className={filter === n ? 'tag active' : 'tag'} onClick={() => which(n)}>
                {n}
              </button>
            ))}
          </div>
          <div className="row">
            <button className="link" onClick={() => dense(!tight)}>
              {tight ? <LayoutList /> : <AlignJustify />}
              {tight ? '展开' : '紧凑'}
            </button>
            <span className="divider" />
            <span>添加镜头</span>
            <Add />
          </div>
        </div>
        <div className={'sheet ' + (tight ? 'tight' : '')}>
          <div className="sheet-row label">
            <span>镜号</span>
            <span>镜头 / 时长</span>
            <span>画面与对白</span>
            <span>素材准备</span>
            <span>评估与备注</span>
            <span>制作</span>
          </div>
          {rows.map((r) => {
            const s = p.shots[r.index - 1],
              b = bindingOf(p, s)
            return (
              <div key={s.id} className="sheet-row">
                <span className="mono">{pad(r.index)}</span>
                <button
                  className="row shot-name"
                  onClick={() => {
                    select(s.id)
                    show('编辑分镜')
                  }}
                >
                  <Thumb shot={s} />
                  <span className="grow">
                    <strong>{s.title}</strong>
                    <small>
                      {Number((p.mv ? duration(s) : s.seconds).toFixed(2))} s　
                      {{ frames: '首尾帧', reference: '多参考', text: '文生' }[s.mode]}
                    </small>
                  </span>
                </button>
                <button
                  className="cell-text"
                  onClick={() => {
                    select(s.id)
                    show('编辑分镜')
                  }}
                >
                  <span>{s.description || '点击填写画面描述'}</span>
                  <p>{s.dialogue || '无对白'}</p>
                </button>
                <button
                  className="cell-text"
                  onClick={() => {
                    select(s.id)
                    go('素材准备')
                  }}
                >
                  <span className="paired">
                    <i className={b.first ? 'yes' : ''} />
                    首帧
                    <i className={b.last ? 'yes' : ''} />
                    尾帧
                  </span>
                  <small>
                    <AudioLines />
                    {b.voices.filter((v) => v.audio).length} 音色
                  </small>
                </button>
                <button
                  className="cell-text"
                  onClick={() => {
                    select(s.id)
                    show('镜头备注')
                  }}
                >
                  <span className={r.errors.length ? 'danger' : r.attention ? 'amber' : 'mint'}>
                    {r.errors.length
                      ? '需修正'
                      : r.assessment
                        ? 'AI 已评估'
                        : r.attention
                          ? '待核对'
                          : '规则检查通过'}
                    {r.requests.length ? ' · ' + r.requests.length + ' 条待办' : ''}
                  </span>
                  <small>{r.requests[0]?.body || s.feedback || s.notes || '添加备注'}</small>
                </button>
                <button
                  className="link"
                  onClick={() => {
                    select(s.id)
                    go('素材准备')
                  }}
                >
                  备料
                  <ChevronRight />
                </button>
              </div>
            )
          })}
          {!rows.length && (
            <Empty>
              <ListFilter />
              {p.shots.length ? '没有符合条件的镜头' : '先从剧本拆分，或添加第一个镜头'}
            </Empty>
          )}
        </div>
      </div>
    </div>
  )
}
export function EditShot() {
  const { p, s, act, show } = useStudio()
  const span = musicSpan(p, s)
  const [v, set] = useState({
    title: s.title,
    seconds: s.seconds,
    description: s.description,
    english: s.english,
    acting: s.acting,
    dialogue: s.dialogue,
    notes: s.notes,
  })
  const [revision] = useState(p.rev)
  const [roleText, setRoles] = useState((s.roles || []).join('、'))
  const roles =
    roleText === (s.roles || []).join('、')
      ? s.roles
      : [
          ...new Set(
            roleText
              .split(/[、,，\n]/)
              .map((x) => x.trim())
              .filter(Boolean),
          ),
        ]
  return (
    <Modal title={'编辑分镜 · ' + s.title} wide>
      <div className="row">
        <input
          aria-label="镜头标题"
          className="grow"
          value={v.title}
          onChange={(e) => set({ ...v, title: e.target.value })}
        />
        <input
          className="narrow"
          type="number"
          min={2}
          max={30}
          value={v.seconds}
          onChange={(e) => set({ ...v, seconds: +e.target.value })}
        />
        {span ? '生成秒数' : '秒'}
      </div>
      {span && (
        <small>
          MV 剪辑位置　{tc(span.start / 24)} – {tc(span.end / 24)}　·　{span.end - span.start}{' '}
          帧。生成时长可保留余量，实际入出点在剪辑台调整。
        </small>
      )}
      {(['description', 'dialogue', 'english', 'notes'] as const).map((key, i) => (
        <Field
          key={key}
          name={
            [
              '画面与动作',
              '对白 · 每行写「角色名：台词」',
              '英文动作 · 自动组装时优先使用',
              '导演备注 · 保留在镜头中',
            ][i]
          }
        >
          <textarea
            rows={i === 0 ? 4 : 2}
            value={v[key]}
            onChange={(e) => set({ ...v, [key]: e.target.value })}
          />
        </Field>
      ))}
      <Field name="出镜角色 · 含无台词人物，按参考图顺序用顿号分隔">
        <input value={roleText} onChange={(e) => setRoles(e.target.value)} />
      </Field>
      <ActingEditor shot={{ ...s, ...v, roles }} project={p} change={(acting) => set({ ...v, acting })} />
      {s.prompt && <small>本镜使用手写 H3 原文。修改画面或对白后请在视频生成页同步修改。</small>}
      <div className="end">
        <button onClick={() => show('')}>取消</button>
        <button
          className="primary"
          onClick={async () => {
            if (
              await act(
                'edit_shot',
                { project: p.id, shot: s.id, revision, values: roles === s.roles ? v : { ...v, roles } },
                '已保存分镜',
              )
            )
              show('')
          }}
        >
          保存分镜
        </button>
      </div>
    </Modal>
  )
}
export function Notes() {
  const { p, s, act, show, ask } = useStudio()
  const [body, edit] = useState(''),
    [area, choose] = useState<RequestNote['area']>('story')
  const [image, send] = useState(true)
  const visual = ['first', 'last', 'reference'].includes(area)
  const ids = { project: p.id, shot: s.id }
  return (
    <Modal title={'镜头备注 · ' + s.title}>
      <div className="row wrap">
        {Object.entries(topics).map(([k, name]) => (
          <button
            key={k}
            className={area === k ? 'tag active' : 'tag'}
            onClick={() => choose(k as RequestNote['area'])}
          >
            {name}
          </button>
        ))}
      </div>
      <textarea
        rows={4}
        value={body}
        onChange={(e) => edit(e.target.value)}
        placeholder="例如，等她说完最后一个字再举手。首帧中双手应自然下垂。"
      />
      <div className="row">
        {visual ? (
          <label className="switch">
            <input type="checkbox" checked={image} onChange={(e) => send(e.target.checked)} />
            同时请 AI 生图
          </label>
        ) : (
          <small>保存后，接入的 AI 可读取意见。</small>
        )}
        <button
          className="primary"
          disabled={!body.trim()}
          onClick={async () => {
            if (
              await act('request_changes', { ...ids, body, area, image: visual && image }, '已加入 AI 待办')
            ) {
              edit('')
              if (visual && image) show('生图任务')
            }
          }}
        >
          <MessageSquarePlus />
          {visual && image ? '提交生图备注' : '交给 AI'}
        </button>
      </div>
      {p.imageTasks?.some((t) => t.shot === s.id) && <ImageLink shot={s} />}
      {s.requests?.map((n) => (
        <article key={n.id} className={n.closed ? 'closed' : ''}>
          <div className="row">
            <strong>{topics[n.area]}</strong>
            <small>{n.closed ? '已解决' : n.answer ? '待你确认' : '待 AI 处理'}</small>
          </div>
          <p>{n.body}</p>
          {n.answer && <blockquote>{n.answer}</blockquote>}
          {pendingAssessment(n) && (
            <button
              className="link"
              onClick={async () => {
                if (
                  await ask('撤回这条评估？', '只移除当前镜头的这条评估请求，其他备注会保留。', '撤回', true)
                )
                  await act(
                    'withdraw_assessment',
                    { ...ids, revision: p.rev, request: n.id },
                    '已撤回评估请求',
                  )
              }}
            >
              <Undo2 />
              撤回这条评估
            </button>
          )}
          <button
            className="link"
            onClick={() => act('close_note', { ...ids, request: n.id, closed: !n.closed })}
          >
            {n.closed ? '重新打开' : '标记已解决'}
          </button>
        </article>
      ))}
      {s.notes && (
        <article>
          <small>导演备注</small>
          <p>{s.notes}</p>
        </article>
      )}
      <div className="row">
        <button className="link" onClick={() => show('编辑分镜')}>
          修改导演备注
        </button>
        <CopyText
          text={
            '用 shotweave 的 pending_work 读取项目 ' +
            p.id +
            '，处理第 ' +
            (p.shots.indexOf(s) + 1) +
            ' 镜的未回复意见。若有本镜可领取的生图任务，请用 claim_image_task 认领，再用 Codex 内置 image_gen 生图并 complete_image_task 回填。其他意见用 respond_to_note 逐条回复改动。'
          }
        />
      </div>
    </Modal>
  )
}
export function ShotRail() {
  const { p, s, select, state } = useStudio()
  const [q, set] = useState(''),
    [filter, which] = useState('全部')
  const rows = useMemo(() => p.shots.map((x) => assess(p, x)), [p])
  const list = rows.filter(
    (v) =>
      matches(p.shots[v.index - 1], q) &&
      (filter === '全部' || (filter === '待核对' ? v.attention : v.requests.length)),
  )
  useEffect(() => {
    document.querySelector('.flow-rail .chosen')?.scrollIntoView({ block: 'nearest' })
  }, [s.id])
  return (
    <aside className="flow-rail">
      <header>
        <h2>
          分镜 <small>{p.shots.length}</small>
        </h2>
        <Add />
      </header>
      <Find q={q} set={set} label="查找镜头或台词" />
      <div className="filters">
        {['全部', '待核对', '有备注'].map((n) => (
          <button key={n} className={n === filter ? 'active' : ''} onClick={() => which(n)}>
            {n}
          </button>
        ))}
      </div>
      <div className="scroll">
        {list.map((r) => {
          const item = p.shots[r.index - 1]
          const job = state.jobs.find((j) => j.shot === item.id && ['running', 'queued'].includes(j.state))
          return (
            <button
              key={item.id}
              className={'flow-row ' + (item.id === s.id ? 'chosen' : '')}
              onClick={() => select(item.id)}
            >
              <Thumb shot={item} />
              <div className="grow">
                <strong className="ell">
                  {pad(r.index)}　{item.title}
                </strong>
                <small>
                  {job ? (
                    <span className="mint">
                      {job.state === 'running'
                        ? '生成 ' + Math.round(100 * job.progress) + '%'
                        : '排队 ' + (job.position ?? '')}
                    </span>
                  ) : r.requests.length ? (
                    <span className="amber">{r.requests.length} 条备注</span>
                  ) : (
                    <>
                      <i
                        className={
                          'dot ' + (r.errors.length ? 'changes' : r.attention ? 'pending' : 'approved')
                        }
                      />
                      {r.errors.length ? '需修正' : r.attention ? '待核对' : '可试拍'}
                    </>
                  )}{' '}
                  · {Number(item.seconds.toFixed(2))}s
                </small>
              </div>
            </button>
          )
        })}
        {!list.length && <Empty>没有匹配的镜头</Empty>}
      </div>
    </aside>
  )
}
export function ShotHeader() {
  const { p, s, show } = useStudio()
  return (
    <div className="row flow-head">
      <div className="row">
        <span className="mono">{pad(p.shots.indexOf(s) + 1)}</span>
        <h2 className="ell">{s.title}</h2>
        <small>
          {Number((p.mv ? duration(s) : s.seconds).toFixed(2))}s{p.mv ? ' · 剪辑' : ''}
        </small>
      </div>
      <div className="row">
        <button className="link" onClick={() => show('编辑分镜')}>
          编辑分镜
          <ArrowUpRight />
        </button>
        <button onClick={() => show('镜头备注')}>
          <NotepadText />
          备注 {s.requests?.filter((n) => !n.closed).length || ''}
        </button>
      </div>
    </div>
  )
}
export function Assessment() {
  const { p, s, act, show } = useStudio()
  const r = assess(p, s)
  const open = r.requests.find((n) => n.area === 'assessment' && !n.answer)
  const problems = [...r.errors, ...r.issues]
  return (
    <section className="check-section">
      <div className="row">
        <h3>
          <ClipboardCheck />
          拍前评估
        </h3>
        <small>{r.errors.length ? '需修正' : r.attention ? '待核对' : '规则通过'}</small>
      </div>
      <details className="script-peek">
        <summary>对照剧本与前后镜头</summary>
        <small>剧本正文</small>
        <p>{p.script || '未填写'}</p>
        {[p.shots[r.index - 2], s, p.shots[r.index]].map(
          (item, i) =>
            item && (
              <div key={item.id}>
                <small>
                  {['上一镜', '本镜', '下一镜'][i]} · {item.title}
                </small>
                <p>{item.description}</p>
                <blockquote>{item.dialogue}</blockquote>
              </div>
            ),
        )}
      </details>
      {(['first', 'last'] as const).map((key) => {
        const decision = r.assessment?.[key] ?? r[key].action
        return (
          <div key={key} className="evaluation">
            <strong>{key === 'first' ? '首帧' : '尾帧'}</strong>
            <div>
              <b className={decision === 'keep' ? 'mint' : decision === 'optional' ? 'dim' : 'amber'}>
                {verdict[decision as keyof typeof verdict]}
                {r.assessment ? ' · AI 建议' : ''}
              </b>
              {(!r.assessment || r[key].action === 'redo') && <p>{r[key].why}</p>}
            </div>
          </div>
        )
      })}
      {problems.map((issue, i) => (
        <div key={i} className={'notice ' + (i < r.errors.length ? 'error' : '')}>
          {issue}
        </div>
      ))}
      {r.assessment ? (
        <article>
          <strong>AI 评估</strong>
          <p>{r.assessment.reason}</p>
        </article>
      ) : (
        <small>
          {r.stale
            ? '内容已修改，原 AI 评估待更新。'
            : '以上为本地规则检查。画面细节请交给能看图的 AI 或人工核对。'}
        </small>
      )}
      <button
        disabled={!!open}
        onClick={async () => {
          if (
            await act('request_changes', {
              project: p.id,
              shot: s.id,
              area: 'assessment',
              body: '对照剧本与相邻镜头查看图片，分别判断首尾帧的动作、构图与人物是否需要重做。',
            })
          )
            show('镜头备注')
        }}
      >
        {open ? <Check /> : <RefreshCw />}
        {open ? '已加入 AI 待办' : '请 AI 看图评估'}
      </button>
    </section>
  )
}
export function SentRefs({ refs }: { refs?: string[] } = {}) {
  const { p, s } = useStudio()
  const ids = refs ?? s.refs
  return (
    <div className="sent">
      <div className="row">
        <h3>实际提交素材</h3>
        <small>{ids.length} 份</small>
      </div>
      {ids.map((id, i) => {
        const a = asset(p, id)
        return (
          a && (
            <div className="row" key={id}>
              <small>{pad(i + 1)}</small>
              {a.kind === 'audio' ? <AudioLines /> : <img src={media(p, id, true)} />}
              <span className="ell grow">{a.name}</span>
            </div>
          )
        )
      })}
      {!ids.length && <small>纯文字生成，无参考文件</small>}
    </div>
  )
}
export function NoteLink() {
  const { show, s } = useStudio()
  const n = s.requests?.find((n) => !n.closed)
  return n ? (
    <button className="note-link" onClick={() => show('镜头备注')}>
      <NotepadText />
      <span className="ell">{n.body}</span>
      <ChevronRight />
    </button>
  ) : null
}
export function BlankSlot() {
  return (
    <>
      <ImagePlus />
      <small>选择或生成图片</small>
    </>
  )
}
