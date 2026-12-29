import { shotArtText } from '../studio/art-model'
import { Palette, BookOpen } from 'lucide-react'
import { useState } from 'react'
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Clock3,
  Layers3,
  Plus,
  Settings2,
  Trash2,
  Undo2,
} from 'lucide-react'
import {
  anchors,
  checkpoints,
  enabled,
  modes,
  type Anchor,
  type FlowSettings,
  type Gate,
  type ModeName,
  type ReviewItem,
} from '../studio/workflow-model'
import { asset, type Review } from '../studio/types'
import { media, Modal, status, useStudio, type State } from './ui'

type Summary = NonNullable<State['workflow']>
const descriptions: Record<ModeName, string> = {
  collaborative: '关键节点停下，试拍通过后继续整批制作。',
  auto: '已委托的任务连续执行，交付前集中验收。',
  director: '逐镜核对参考图和选片，按审核顺序推进。',
}
const gateKeys = Object.keys(checkpoints) as Gate[]
function labels(w: FlowSettings) {
  return gateKeys
    .filter((g) => enabled(w, g))
    .map<string>((g) => checkpoints[g])
    .concat(
      w.milestones.map((m) => m.title),
      '最终验收',
    )
    .join('、')
}
function Preferences({ flow, done }: { flow: Summary; done: () => void }) {
  const { p, act, ask } = useStudio()
  const [initial] = useState(flow)
  const [v, set] = useState<FlowSettings>(() => ({
    mode: flow.mode,
    suspended: flow.suspended,
    checkpoints: flow.checkpoints,
    pilots: flow.pilots,
    milestones: flow.milestones,
    brief: flow.brief,
  }))
  const [busy, lock] = useState(false)
  const change = (delta: Partial<FlowSettings>) => set({ ...v, ...delta })
  const stale = initial.revision !== p.rev
  const save = async () => {
    if (stale || busy) return
    if (
      (gateKeys.some((g) => enabled(initial, g) && !enabled(v, g)) ||
        initial.milestones.some(
          (m) => !v.milestones.some((n) => n.title === m.title && n.before === m.before),
        )) &&
      !(await ask(
        '调整审核范围？',
        '取消的节点将不再拦截任务，已排队的工作可能立即继续。最终验收仍由你完成。',
        '保存设置',
      ))
    )
      return
    lock(true)
    if (
      await act('configure_workflow', { project: p.id, revision: initial.revision, ...v }, '制作流程已保存')
    )
      done()
    lock(false)
  }
  return (
    <div className="flow-settings">
      <div className="flow-options">
        {(Object.keys(modes) as ModeName[]).map((key) => (
          <button
            key={key}
            aria-pressed={v.mode === key}
            onClick={() => change({ mode: key, checkpoints: {} })}
          >
            <strong>
              {modes[key]}
              {v.mode === key && <Check />}
            </strong>
            <small>{descriptions[key]}</small>
          </button>
        ))}
      </div>
      <section>
        <h3>审核节点</h3>
        <small>勾选后在相应环节等待人工决定。未使用的素材会跳过，试拍默认选用首镜。</small>
        <div className="flow-checks">
          {gateKeys.map((g) => (
            <label key={g}>
              <input
                type="checkbox"
                checked={enabled(v, g)}
                onChange={(e) => change({ checkpoints: { ...v.checkpoints, [g]: e.target.checked } })}
              />
              {checkpoints[g]}
            </label>
          ))}
          <label>
            <input type="checkbox" checked disabled />
            最终验收
          </label>
        </div>
        <button className="link" onClick={() => change({ checkpoints: {} })}>
          恢复此模式预设
        </button>
      </section>
      {(enabled(v, 'pilot') || v.milestones.some((m) => m.before === 'batch')) && p.shots.length > 0 && (
        <section>
          <h3>
            试拍镜头 <small>{v.pilots.length ? '已指定 ' + v.pilots.length + ' 镜' : '自动选择首镜'}</small>
          </h3>
          <div className="flow-pilots">
            {p.shots.map((s, i) => (
              <label key={s.id}>
                <input
                  type="checkbox"
                  checked={v.pilots.includes(s.id)}
                  disabled={v.pilots.length >= 12 && !v.pilots.includes(s.id)}
                  onChange={(e) =>
                    change({
                      pilots: e.target.checked ? [...v.pilots, s.id] : v.pilots.filter((id) => id !== s.id),
                    })
                  }
                />
                <span className="ell">
                  {String(i + 1).padStart(2, '0')}　{s.title}
                </span>
              </label>
            ))}
          </div>
        </section>
      )}
      <section>
        <div className="row">
          <h3 className="grow">自定义审核</h3>
          <button
            disabled={v.milestones.length >= 20}
            onClick={() => change({ milestones: [...v.milestones, { title: '', before: 'video' }] })}
          >
            <Plus />
            添加节点
          </button>
        </div>
        {v.milestones.map((m, i) => {
          const patch = (d: Partial<typeof m>) =>
            change({ milestones: v.milestones.map((n, k) => (k === i ? { ...m, ...d } : n)) })
          return (
            <div className="flow-milestone" key={i}>
              <select
                aria-label="审核时机"
                value={m.before}
                onChange={(e) => patch({ before: e.target.value as Anchor })}
              >
                {Object.entries(anchors).map(([key, label]) => (
                  <option value={key} key={key}>
                    {label}
                  </option>
                ))}
              </select>
              <input
                aria-label="节点名称"
                placeholder="例如，核对人物站位"
                maxLength={60}
                value={m.title}
                onChange={(e) => patch({ title: e.target.value })}
              />
              <button
                className="icon"
                aria-label="移除节点"
                onClick={() => change({ milestones: v.milestones.filter((_, k) => k !== i) })}
              >
                <Trash2 />
              </button>
              <textarea
                aria-label="审核要求"
                rows={2}
                value={m.detail || ''}
                placeholder="补充检查要求"
                maxLength={1000}
                onChange={(e) => patch({ detail: e.target.value })}
              />
            </div>
          )
        })}
        <small>同一时间点可设多项。修改节点内容后需要重新审核。</small>
      </section>
      <section>
        <h3>给 Codex 的制作要求</h3>
        <textarea
          rows={3}
          aria-label="制作要求"
          value={v.brief}
          onChange={(e) => change({ brief: e.target.value })}
          maxLength={4000}
          placeholder="例如，只试拍第 3 镜。人物站位确认后再拍其余镜头。"
        />
        <small>要求保存在本项目，便于下次对话接手。也可以直接让 Codex 设置节点。</small>
      </section>
      {stale && <p className="warn">项目已更新，请返回并重新打开设置，避免覆盖新内容。</p>}
      <footer>
        <button onClick={done}>返回审核</button>
        <button
          className="primary"
          disabled={busy || stale || v.milestones.some((m) => !m.title.trim())}
          onClick={save}
        >
          保存设置
        </button>
      </footer>
    </div>
  )
}
function Preview({ item: r }: { item: ReviewItem }) {
  const { p, go, show, select } = useStudio()
  const shot = p.shots.find((s) => s.id === r.shot)
  return (
    <div className="flow-preview">
      <p>{r.detail}</p>
      {r.gate === 'script' && p.look && <p>视觉风格　{p.look}</p>}
      {r.gate === 'board' &&
        p.shots.map((s, i) => (
          <section key={s.id}>
            <strong>
              {i + 1}　{s.title} · {s.seconds} 秒
            </strong>
            <p>
              {[
                s.description,
                s.dialogue,
                s.acting?.blocking,
                p.art && shotArtText(s),
                s.notes,
                s.english,
                s.prompt,
              ]
                .filter(Boolean)
                .join('\n')}
            </p>
          </section>
        ))}
      {r.assets.map((id) => {
        const a = asset(p, id)
        if (!a) return null
        return (
          <figure key={id}>
            {a.kind === 'video' ? (
              <video
                preload="metadata"
                src={media(p, id) + (shot ? '#t=' + shot.trimIn + ',' + shot.trimOut : '')}
                controls
              />
            ) : a.kind === 'audio' ? (
              <audio preload="none" src={media(p, id)} controls />
            ) : (
              <img src={media(p, id)} alt={a.name} />
            )}
            <figcaption>{a.name}</figcaption>
          </figure>
        )
      })}
      {r.note && <blockquote>意见　{r.note}</blockquote>}
      {r.gate !== 'custom' && (
        <button
          className="link"
          onClick={() => {
            if (shot) select(shot.id)
            if (r.gate === 'art') show('美术指导')
            else if (r.gate === 'cast') show('角色音色')
            else {
              show('')
              go(
                r.gate === 'music'
                  ? '音乐 MV'
                  : r.gate === 'board'
                    ? '分镜'
                    : r.gate === 'frames'
                      ? '素材准备'
                      : r.gate === 'script'
                        ? '剧本'
                        : '剪辑',
              )
            }
          }}
        >
          打开对应页面 <ArrowUpRight />
        </button>
      )}
    </div>
  )
}
const states = { ...status, missing: '待准备' }
function preselection(flow: Summary) {
  const pick = new URLSearchParams(location.search).get('pick')
  if (!pick) return []
  const [pid, rev, id, index] = pick.split('.')
  if (pid !== flow.project || Number(rev) !== flow.revision || id !== flow.selectionId || !index) return []
  const keys = index
    .split(',')
    .map((i) => flow.items[Number(i)])
    .filter((r) => r && r.state !== 'missing')
    .map((r) => r.key)
  return [...new Set(keys)]
}
function ReviewList({ flow }: { flow: Summary }) {
  const { p, state, act, show, ask, notify } = useStudio()
  const [picked, choose] = useState<string[]>(() => preselection(flow))
  const [opened, expand] = useState('')
  const [note, write] = useState('')
  const [busy, lock] = useState(false)
  const [rev, mark] = useState([p.rev, flow.selectionId].join('.'))
  const [filter, setFilter] = useState<'all' | 'todo' | 'done'>('all')
  const selection = (keys: string[]) => {
    choose(keys)
    mark([p.rev, flow.selectionId].join('.'))
  }
  const stale = !!picked.length && [p.rev, flow.selectionId].join('.') !== rev
  const ready = filter === 'done' ? [] : flow.items.filter((r) => r.state === 'pending').map((r) => r.key)
  const jobs = state.jobs.filter((j) => j.project === p.id && (j.state === 'queued' || j.state === 'running'))
  const images = p.imageTasks?.filter((t) => t.state === 'claimed' || t.scheduled) || []
  const held = jobs.filter((j) => j.reviewWait).length + images.filter((t) => t.scheduled).length
  const rows = flow.items.filter(
    (r) => filter === 'all' || (filter === 'todo' ? r.state !== 'approved' : r.state === 'approved'),
  )
  const decide = async (keys: string[], decision: Review) => {
    if (!keys.length || busy) return
    if (decision === 'changes' && !note.trim()) {
      notify('请先填写退回意见')
      return
    }
    const revision = p.rev
    const all = decision === 'approved' && keys.length > 1
    const proceeds = decision === 'approved' && (held || keys.some((k) => k.startsWith('audio:')))
    if (
      (all || proceeds) &&
      !(await ask(
        '确认通过 ' + keys.length + ' 项？',
        '只审核当前版本中选定的内容。' +
          (proceeds ? '满足条件的已提交任务会自动继续，可能使用生成额度。' : '') +
          '不会审核未来的结果、导出或发布。',
        '通过并继续',
      ))
    )
      return
    lock(true)
    if (await act('review_workflow', { project: p.id, revision, keys, decision, note }, '已保存审核决定')) {
      selection([])
      write('')
    }
    lock(false)
  }
  return (
    <>
      {flow.proposal && (
        <div className="flow-proposal">
          <b>Codex 建议调整制作设置</b>
          <p>
            {modes[flow.proposal.mode]}　·　{flow.proposal.suspended ? '暂停本项目' : '继续本项目'}　·　
            {labels(flow.proposal)}
          </p>
          <p>
            试拍　
            {flow.proposal.pilots.map((id) => p.shots.find((s) => s.id === id)?.title).join('、') || '首镜'}
          </p>
          {flow.proposal.milestones.map((m) => (
            <p key={m.title}>
              {anchors[m.before]}　{m.title}　{m.detail}
            </p>
          ))}
          <p>{flow.proposal.brief}</p>
          <small>采纳后，满足条件的排队任务将继续。</small>
          <div className="end">
            {[false, true].map((accept) => (
              <button
                key={String(accept)}
                className={accept ? 'primary' : ''}
                onClick={() => act('decide_workflow', { project: p.id, accept })}
              >
                {accept ? '采纳设置' : '保留原设置'}
              </button>
            ))}
          </div>
        </div>
      )}
      {!!picked.length && !!new URLSearchParams(location.search).get('pick') && (
        <small>已预选 {picked.length} 项，请展开核对后再决定。勾选不会自动通过。</small>
      )}
      {flow.brief && (
        <details className="flow-brief">
          <summary>制作要求与交接</summary>
          <p>{flow.brief}</p>
        </details>
      )}
      <div className="flow-tools">
        <div>
          {(['all', 'todo', 'done'] as const).map((key, i) => (
            <button
              aria-pressed={filter === key}
              key={key}
              onClick={() => {
                setFilter(key)
                selection([])
              }}
            >
              {['全部', '待处理', '已通过'][i]}
            </button>
          ))}
        </div>
        <button className="link" onClick={() => show('任务队列')}>
          {state.config.paused
            ? '全局队列暂停'
            : flow.suspended
              ? '本项目已暂停'
              : held
                ? held + ' 个任务等待审核'
                : jobs.length + images.length + ' 个进行中'}
          <ChevronRight />
        </button>
      </div>
      <div className="flow-items">
        {rows.map((r) => (
          <div key={r.key} className={'flow-item ' + r.state}>
            <div className="flow-line">
              <input
                type="checkbox"
                aria-label={'选择 ' + r.title}
                disabled={r.state === 'missing' || stale}
                checked={picked.includes(r.key)}
                onChange={(e) =>
                  selection(e.target.checked ? [...picked, r.key] : picked.filter((x) => x !== r.key))
                }
              />
              <button
                className="flow-name"
                aria-expanded={opened === r.key}
                onClick={() => expand(opened === r.key ? '' : r.key)}
              >
                <span className="ell">{r.title}</span>
                <small>
                  {r.pilot
                    ? '试拍'
                    : r.gate === 'custom'
                      ? anchors[r.before]
                      : !r.required
                        ? '最终验收'
                        : r.gate === 'shots'
                          ? '逐镜确认'
                          : r.gate === 'frames'
                            ? '参考图'
                            : r.gate === 'cast'
                              ? '角色'
                              : r.gate === 'music'
                                ? '音轨'
                                : anchors[r.before]}
                </small>
                <em>{states[r.state]}</em>
                <ChevronRight />
              </button>
              {r.state === 'approved' ? (
                <button
                  className="icon"
                  aria-label={'撤回 ' + r.title}
                  data-hint="撤回审核"
                  disabled={busy}
                  onClick={() => decide([r.key], 'pending')}
                >
                  <Undo2 />
                </button>
              ) : (
                <button
                  className="link"
                  disabled={busy || r.state === 'missing'}
                  onClick={() => decide([r.key], 'approved')}
                >
                  通过
                </button>
              )}
            </div>
            {opened === r.key && <Preview item={r} />}
          </div>
        ))}
        {!rows.length && <p className="dim">此分组暂无审核项。</p>}
      </div>
      <details className="flow-brief">
        <summary>最近的流程记录</summary>
        {flow.history.map((v, i) => (
          <p key={i}>
            <small>{new Date(v.at).toLocaleString()}</small>　{v.detail}
          </p>
        ))}
        {!flow.history.length && <small>暂无审核记录</small>}
      </details>
      <footer>
        {stale && <p className="warn">项目内容已更新，请清空勾选后重新核对。</p>}
        {picked.length > 0 && (
          <textarea
            rows={2}
            aria-label="审核意见"
            placeholder="写下修改要求，退回时必填"
            maxLength={1600}
            value={note}
            onChange={(e) => write(e.target.value)}
          />
        )}
        <div className="row">
          <button
            className="link"
            disabled={!picked.length && !ready.length}
            onClick={() => selection(picked.length ? [] : ready)}
          >
            {picked.length ? '清空勾选' : '全选待审核'}
          </button>
          <div className="grow" />
          {!!picked.length && (
            <button disabled={busy || stale} onClick={() => decide(picked, 'changes')}>
              退回修改
            </button>
          )}
          {!picked.length && !flow.blockers.length ? (
            <button className="primary" onClick={() => show('导出成片')}>
              查看导出 <ArrowUpRight />
            </button>
          ) : (
            <button
              className="primary"
              disabled={busy || stale || !(picked.length || ready.length)}
              onClick={() => decide(picked.length ? picked : ready, 'approved')}
            >
              <Check />
              {picked.length ? '通过所选 · ' + picked.length : '一键通过待审核 · ' + ready.length}
            </button>
          )}
        </div>
        <small>
          仅处理当前已有内容。一键通过会跳过未就绪和已退回的项目。已提交任务在条件满足后自动继续。
        </small>
      </footer>
    </>
  )
}
export function WorkflowDesk() {
  const { state, p, act, show } = useStudio()
  const flow = state.workflow!
  const [setup, toggle] = useState(false)
  const done = flow.items.filter((r) => r.state === 'approved').length
  return (
    <Modal title="制作流程" wide>
      <div className="flow-desk">
        <div className="flow-head">
          <div className="flow-summary">
            <strong className="ell">{p.title}</strong>
            <small>
              <Layers3 /> {modes[flow.mode]}　·　
              {state.workspace ? '独立控制台 ' + state.workspace.slice(0, 6) : '主控制台'}
            </small>
          </div>
          {!setup && (
            <button
              className="flow-pause"
              disabled={!!flow.proposal}
              data-hint="只影响本项目的排队任务，已开始的任务继续执行"
              onClick={() => act('configure_workflow', { project: p.id, suspended: !flow.suspended })}
            >
              {flow.suspended ? '继续本项目' : '暂停本项目'}
            </button>
          )}
          <button aria-pressed={setup} onClick={() => toggle(!setup)}>
            {setup ? (
              <>
                <Clock3 />
                返回审核
              </>
            ) : (
              <>
                <Settings2 />
                流程设置
              </>
            )}
          </button>
        </div>
        {!setup && (
          <div className="flow-meter">
            <div className="art-workflow row wrap">
              <button className="link" onClick={() => show('美术指导')}>
                <Palette />
                美术指导
              </button>
              {p.art && (
                <span className="ell">
                  {p.art.style.name} · {Object.keys(flow.artWait || {}).length} 镜待查
                </span>
              )}
              <div className="grow" />
              <button className="link" onClick={() => show('使用指南')}>
                <BookOpen />
                使用指南
              </button>
            </div>
            <p>
              <span className="ell">{flow.next}</span>
              <small>
                已通过 {done} / {flow.items.length}
              </small>
            </p>
            <progress value={done} max={flow.items.length || 1} />
          </div>
        )}
        {setup ? <Preferences flow={flow} done={() => toggle(false)} /> : <ReviewList flow={flow} />}
      </div>
    </Modal>
  )
}
