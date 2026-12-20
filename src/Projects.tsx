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

type Change = { item: ProjectSummary; remove: boolean }

function EditProject({ item, remove, close }: Change & { close: () => void }) {
  const { act, notify, state } = useStudio()
  const [title, change] = useState(remove ? '' : item.title)
  const [deleteExports, alsoRemove] = useState(false)
  const [busy, setBusy] = useState(false)
  const latest = state.projects.find((v) => v.id === item.id)
  const stale = latest?.rev !== item.rev || latest.storage !== item.storage
  const blocked = remove && !!latest?.pendingCount
  const valid = remove ? title === item.title : !!title.trim() && title.trim() !== item.title
  async function submit() {
    if (busy || !valid || stale || blocked) return
    setBusy(true)
    try {
      const args = { project: item.id, revision: item.rev, storage: item.storage }
      if (!remove) {
        if (await act('rename_project', { ...args, title: title.trim() }, '项目已重命名')) close()
        return
      }
      const result = await act('delete_project', { ...args, confirmTitle: title, deleteExports })
      if (!result) return
      const notes = ['项目已删除']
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
    <Overlay title={remove ? '永久删除项目' : '重命名项目'} onClose={() => !busy && close()}>
      <div className="project-confirm">
        <strong>{item.title}</strong>
        <small>
          {item.count} 个分镜 · {item.assetCount} 份素材 · {item.filmCount} 份作品 · {item.jobCount} 项任务 ·{' '}
          {item.auditCount} 条操作记录
        </small>
        <small>项目编号 {item.id}</small>
      </div>
      {remove && (
        <>
          <p className="warn">
            将永久删除项目目录内的全部文件，包括收件箱、剧本、素材和拍摄版本。同时清除该项目的任务、操作记录和作品索引。此操作无法撤销。
          </p>
          {item.filmCount > 0 && (
            <label className="switch">
              <input
                type="checkbox"
                checked={deleteExports}
                disabled={busy}
                onChange={(e) => alsoRemove(e.target.checked)}
              />
              同时删除导出目录中仅供该项目使用的受管成片
            </label>
          )}
          <small>保留全局素材库、目录外的原始素材和其他项目共享的成片。</small>
        </>
      )}
      {stale ? (
        <p className="warn">项目已更改，请关闭后重新核对。</p>
      ) : blocked ? (
        <p className="warn">还有 {latest.pendingCount} 项任务正在执行或排队。请先等待完成或取消任务。</p>
      ) : (
        <Field name={remove ? '输入完整项目名确认删除' : '项目名称'}>
          <input
            autoFocus
            maxLength={100}
            autoComplete="off"
            disabled={busy}
            value={title}
            onFocus={(e) => !remove && e.target.select()}
            onChange={(e) => change(e.target.value)}
          />
        </Field>
      )}
      <div className="end">
        <button disabled={busy} onClick={close}>
          取消
        </button>
        <button
          className={remove ? 'red' : 'primary'}
          disabled={busy || stale || blocked || !valid}
          onClick={submit}
        >
          {busy ? '正在处理…' : remove ? '永久删除' : '保存名称'}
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
  const [edit, editing] = useState<Change>()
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
          <div className="project-list scroll" ref={list}>
            {!rows.length && (
              <Empty>
                <Folders />
                {state.projects.length ? '没有符合条件的项目' : '还没有项目'}
              </Empty>
            )}
            {rows.map((v) => (
              <article key={v.id} className={'project-item' + (v.id === p?.id ? ' selected' : '')}>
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
                    onClick={() => editing({ item: v, remove: false })}
                  >
                    <Pencil />
                  </button>
                  <button
                    className="icon remove-project"
                    data-hint="删除项目"
                    aria-label={'删除 ' + v.title}
                    onClick={() => editing({ item: v, remove: true })}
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
      {edit && <EditProject {...edit} close={() => editing(undefined)} />}
    </>
  )
}
