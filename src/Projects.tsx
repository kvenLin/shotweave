import { useState } from 'react'
import { CircleCheck, Film, Folders, History, ListVideo, Pencil, Plus, Trash2 } from 'lucide-react'
import type { ProjectSummary } from '../studio/project-manager'
import { Empty, Field, Modal, useStudio } from './ui'
import { Overlay } from './Overlay'
import { ProjectSearch, byRecent, searchFor, usePage } from './ProjectList'
import { Queue } from './Queue'

export function QuickProjects({ close }: { close: () => void }) {
  const { state, p, act } = useStudio()
  const [query, search] = useState('')
  const matches = searchFor(query)
  const projects = state.projects.filter((v) => matches(v.title, v.id, v.ratio)).sort(byRecent)
  if (!state.projects.length) return null
  return (
    <div className="quick-projects" onClick={(e) => e.stopPropagation()}>
      <ProjectSearch label="搜索项目" value={query} change={search} autoFocus />
      <div className="scroll">
        {!projects.length && <small>没有符合条件的项目</small>}
        {projects.map((v) => (
          <button
            className={v.id === p?.id ? 'current' : ''}
            key={v.id}
            title={v.title}
            onClick={() => {
              close()
              if (v.id !== p?.id) void act('switch_project', { project: v.id })
            }}
          >
            {v.id === p?.id ? <CircleCheck /> : <Film />}
            <span className="ell grow">{v.title}</span>
            <small>{v.ratio}</small>
          </button>
        ))}
      </div>
    </div>
  )
}

const keyOf = (v: ProjectSummary) => v.storage + '/' + v.id
const selectionOf = (v: ProjectSummary) => ({ project: v.id, revision: v.rev, storage: v.storage })
type Removal = { items: ProjectSummary[]; hidden: Set<string> }

function RenameProject({ item, close }: { item: ProjectSummary; close: () => void }) {
  const { act, state } = useStudio()
  const [title, change] = useState(item.title)
  const [busy, setBusy] = useState(false)
  const latest = state.projects.find((v) => v.id === item.id)
  const stale = latest?.rev !== item.rev || latest.storage !== item.storage
  const valid = !!title.trim() && title.trim() !== item.title
  async function submit() {
    if (busy || !valid || stale) return
    setBusy(true)
    try {
      if (await act('rename_project', { ...selectionOf(item), title: title.trim() }, '项目已重命名')) close()
    } finally {
      setBusy(false)
    }
  }
  return (
    <Overlay title="重命名项目" onClose={() => !busy && close()}>
      <small>项目编号 {item.id}</small>
      {stale ? (
        <p className="warn">项目已更改，请关闭后重新核对。</p>
      ) : (
        <Field name="项目名称">
          <input
            autoFocus
            maxLength={100}
            autoComplete="off"
            disabled={busy}
            value={title}
            onFocus={(e) => e.target.select()}
            onChange={(e) => change(e.target.value)}
          />
        </Field>
      )}
      <div className="end">
        <button disabled={busy} onClick={close}>
          取消
        </button>
        <button className="primary" disabled={busy || stale || !valid} onClick={submit}>
          {busy ? '正在处理…' : '保存名称'}
        </button>
      </div>
    </Overlay>
  )
}

function ConfirmDelete({ items, hidden, close }: Removal & { close: () => void }) {
  const { act, notify, p, state } = useStudio()
  const [deleteExports, alsoRemove] = useState(false)
  const [busy, setBusy] = useState(false)
  const latest = new Map(state.projects.map((v) => [keyOf(v), v]))
  const stale = items.some((v) => latest.get(keyOf(v))?.rev !== v.rev)
  const blocked = items.filter((v) => latest.get(keyOf(v))?.pendingCount)
  const sum = (field: 'count' | 'assetCount' | 'filmCount' | 'jobCount' | 'auditCount') =>
    items.reduce((n, item) => n + item[field], 0)
  const batch = items.length > 1
  async function submit() {
    if (busy || stale || blocked.length) return
    setBusy(true)
    try {
      const opts = { confirm: true, deleteExports }
      const result = batch
        ? await act('delete_projects', { ...opts, projects: items.map(selectionOf) })
        : await act('delete_project', { ...opts, ...selectionOf(items[0]) })
      if (!result) return
      const notes = [batch ? '已删除 ' + items.length + ' 个项目' : '项目已删除']
      if (result.deletedExports) notes.push('已清理 ' + result.deletedExports + ' 份成片')
      if (result.keptExports) notes.push(result.keptExports + ' 份作品未执行文件清理')
      if (result.cleanupPending?.length)
        notes.push('仍有文件被占用，待清理目录 ' + result.cleanupPending.join('、'))
      notify(notes.join('。'))
      close()
    } finally {
      setBusy(false)
    }
  }
  return (
    <Overlay
      title={batch ? '永久删除 ' + items.length + ' 个项目' : '永久删除项目'}
      onClose={() => !busy && close()}
    >
      <div className="project-confirm">
        <div className="project-removals scroll">
          {items.map((v) => (
            <div key={v.id}>
              <div className="row left wrap">
                <strong>{v.title}</strong>
                {v.id === p?.id && <span className="badge approved">当前</span>}
                {hidden.has(v.id) && <span className="badge pending">筛选范围外</span>}
                {!!latest.get(keyOf(v))?.pendingCount && <span className="badge pending">任务进行中</span>}
              </div>
              <small>项目编号 {v.id}</small>
            </div>
          ))}
        </div>
        <small className="removal-totals">
          <span>共 {sum('count')} 个分镜</span>
          <span>{sum('assetCount')} 份素材</span>
          <span>{sum('filmCount')} 份作品</span>
          <span>{sum('jobCount')} 项任务</span>
          <span>{sum('auditCount')} 条操作记录</span>
        </small>
      </div>
      <p className="warn">
        {hidden.size > 0 && <strong>包含筛选范围外的 {hidden.size} 个项目。</strong>}
        将永久删除上述项目的全部文件，包括收件箱、剧本、素材和拍摄版本。同时清除相关任务、缓存、操作记录和作品索引。此操作无法撤销。
      </p>
      {sum('filmCount') > 0 && (
        <label className="switch">
          <input
            type="checkbox"
            checked={deleteExports}
            disabled={busy}
            onChange={(e) => alsoRemove(e.target.checked)}
          />
          同时删除导出目录中仅供所选项目使用的受管成片
        </label>
      )}
      <small>保留全局素材库、目录外的原始素材和其他项目正在使用的成片。</small>
      {stale ? (
        <p className="warn">项目或工作目录已更改，请关闭后重新核对。</p>
      ) : blocked.length ? (
        <p className="warn">
          有 {blocked.length} 个项目的任务正在执行或排队。请等待完成或从选择中移除这些项目。
        </p>
      ) : null}
      <div className="end">
        <button autoFocus disabled={busy} onClick={close}>
          取消
        </button>
        <button className="red" disabled={busy || stale || !!blocked.length} onClick={submit}>
          {busy ? '正在处理…' : batch ? '永久删除 ' + items.length + ' 个项目' : '永久删除'}
        </button>
      </div>
    </Overlay>
  )
}

export function Projects() {
  const { state, p, act, show } = useStudio()
  const [query, search] = useState('')
  const [filter, choose] = useState('all')
  const [order, sort] = useState('recent')
  const [edit, editing] = useState<ProjectSummary>()
  const [removal, confirm] = useState<Removal>()
  const [checked, select] = useState(() => new Set<string>())
  const [history, inspect] = useState<{ project: string; logs: boolean }>()
  const matches = searchFor(query)
  const projects = state.projects
    .filter((v) => matches(v.title, v.id, v.ratio))
    .filter((v) =>
      filter === 'busy'
        ? v.pendingCount
        : filter === 'films'
          ? v.filmCount
          : filter === 'empty'
            ? !v.count
            : true,
    )
    .sort(order === 'title' ? (a, b) => a.title.localeCompare(b.title, 'zh-CN', { numeric: true }) : byRecent)
  const { rows, list, pager } = usePage(projects, 12, JSON.stringify([query, filter, order]))
  // Scope a selection to this storage generation, including across search and page changes.
  const available = projects.filter((v) => !v.pendingCount)
  const marked = (v: ProjectSummary) => checked.has(keyOf(v))
  const all = available.length > 0 && available.every(marked)
  const visible = new Set(projects.map((v) => v.id))
  const selected = state.projects.filter(marked)
  const hidden = new Set(selected.filter((v) => !visible.has(v.id)).map((v) => v.id))
  function mark(items: ProjectSummary[], on: boolean) {
    const next = new Set(checked)
    for (const item of items) {
      if (on) next.add(keyOf(item))
      else next.delete(keyOf(item))
    }
    select(next)
  }
  function removeSelected() {
    // Surface any off-filter selections at the top of the confirmation list.
    const items = selected.sort(
      (a, b) => Number(hidden.has(b.id)) - Number(hidden.has(a.id)) || byRecent(a, b),
    )
    confirm({ items, hidden })
  }
  if (history) return <Queue project={history.project} logs={history.logs} back={() => inspect(undefined)} />
  return (
    <>
      <Modal title="项目管理" wide>
        <div className="project-desk">
          <div className="project-toolbar">
            <ProjectSearch label="搜索项目名、编号或画幅" value={query} change={search} autoFocus />
            <select aria-label="筛选项目" value={filter} onChange={(e) => choose(e.target.value)}>
              <option value="all">全部项目</option>
              <option value="busy">排队或执行中</option>
              <option value="films">已有作品</option>
              <option value="empty">暂无分镜</option>
            </select>
            <select aria-label="项目排序" value={order} onChange={(e) => sort(e.target.value)}>
              <option value="recent">最近更新</option>
              <option value="title">按名称</option>
            </select>
            <button className="primary" onClick={() => show('新建项目')}>
              <Plus />
              新建项目
            </button>
          </div>
          <div className="project-selection row wrap">
            <label className="switch">
              <input
                type="checkbox"
                aria-label="全选筛选结果"
                checked={all}
                ref={(el) => {
                  if (el) el.indeterminate = !all && available.some(marked)
                }}
                disabled={!available.length}
                onChange={(e) => mark(available, e.target.checked)}
              />
              全选筛选结果（{available.length}）
            </label>
            <small aria-live="polite">
              {selected.length
                ? '已选 ' + selected.length + ' 项'
                : available.length < projects.length
                  ? '跳过有任务进行中的项目'
                  : '可跨页选择'}
              {hidden.size > 0 && <span> · 含筛选范围外 {hidden.size} 项</span>}
            </small>
            {selected.length > 0 && (
              <div className="row">
                <button className="link" onClick={() => select(new Set())}>
                  清空选择
                </button>
                <button className="remove-selected" onClick={removeSelected}>
                  <Trash2 />
                  删除所选（{selected.length}）
                </button>
              </div>
            )}
          </div>
          <div className="project-list scroll" ref={list}>
            {!rows.length && (
              <Empty>
                <Folders />
                {state.projects.length ? '没有符合条件的项目' : '还没有项目'}
              </Empty>
            )}
            {rows.map((v) => (
              <article
                key={v.id}
                className={
                  'project-item' + (v.id === p?.id ? ' selected' : '') + (marked(v) ? ' marked' : '')
                }
              >
                <label
                  className="project-check"
                  title={v.pendingCount ? '项目有任务进行中' : '选择 ' + v.title}
                >
                  <input
                    type="checkbox"
                    aria-label={'选择 ' + v.title}
                    checked={marked(v)}
                    disabled={!!v.pendingCount && !marked(v)}
                    onChange={(e) => mark([v], e.target.checked)}
                  />
                </label>
                <div className="project-summary">
                  <div className="row left">
                    <strong title={v.title} className="ell">
                      {v.title}
                    </strong>
                    {v.id === p?.id && <span className="badge approved">当前</span>}
                    {!!v.pendingCount && <span className="badge pending">{v.pendingCount} 项进行中</span>}
                  </div>
                  <small>
                    {v.ratio}　{v.count} 个分镜 · {v.assetCount} 份素材 · {v.filmCount} 份作品
                  </small>
                  <small>
                    {new Date(v.updated).toLocaleString()} 更新 · {v.id.slice(0, 8)}
                  </small>
                </div>
                <div className="row project-actions">
                  <button className="link" onClick={() => inspect({ project: v.id, logs: false })}>
                    <ListVideo />
                    任务 {v.jobCount}
                  </button>
                  <button className="link" onClick={() => inspect({ project: v.id, logs: true })}>
                    <History />
                    操作记录 {v.auditCount}
                  </button>
                  <button
                    className="icon"
                    data-hint="重命名项目"
                    aria-label={'重命名 ' + v.title}
                    onClick={() => editing(v)}
                  >
                    <Pencil />
                  </button>
                  <button
                    className="icon remove-project"
                    data-hint="删除项目"
                    aria-label={'删除 ' + v.title}
                    onClick={() => confirm({ items: [v], hidden: new Set() })}
                  >
                    <Trash2 />
                  </button>
                  <button
                    onClick={async () => {
                      if (v.id === p?.id || (await act('switch_project', { project: v.id }))) show('')
                    }}
                  >
                    打开
                  </button>
                </div>
              </article>
            ))}
          </div>
          {pager}
        </div>
      </Modal>
      {edit && <RenameProject item={edit} close={() => editing(undefined)} />}
      {removal && <ConfirmDelete {...removal} close={() => confirm(undefined)} />}
    </>
  )
}
