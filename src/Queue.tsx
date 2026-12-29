import { useEffect, useState } from 'react'
import { ArrowLeft, ChevronRight, Clock3, Pause, Play, RefreshCw, X } from 'lucide-react'
import type { ProjectHistory } from '../studio/project-manager'
import { api, Empty, Modal, useStudio } from './ui'
import { ImageLink, names } from './ImageDesk'
import { TaskStatus, LinkedQueue } from './Settings'
import { ProjectSearch, byRecent, searchFor, usePage } from './ProjectList'

type LocalJob = ProjectHistory['jobs'][number]
type Picture = ProjectHistory['images'][number]
type Task = LocalJob | Picture
const people = { agent: 'AI', human: '用户', worker: '工作台' }
const kinds = {
  video: '视频生成',
  music: '音乐生成',
  sound: 'ChatGPT Sound',
  image: '图片',
  enhance: '超分',
  export: '导出',
  install: '安装',
  repair: '修复',
}
const progress = { running: '执行中', queued: '等待中', failed: '失败', done: '已完成', cancelled: '已取消' }
const stages = { running: 0, queued: 1, failed: 2, done: 2, cancelled: 2 }
function phase(t: Task) {
  if ('action' in t) return t.state
  if (t.scheduled || t.awaitingRenderer) return 'queued'
  if (t.state === 'pending' || t.state === 'claimed') return t.available ? 'queued' : 'running'
  return t.state === 'returned' ? 'done' : t.state
}

function JobRow({ j, owner }: { j: LocalJob; owner: string }) {
  const { act, p, show, go, select, inspect } = useStudio()
  return (
    <article className={'queue-job ' + j.state}>
      <small>
        {owner} · {kinds[j.action]} · {people[j.actor]}
      </small>
      <div className="row">
        <strong className="grow">{j.title}</strong>
        <small className={j.state === 'failed' ? 'danger' : ''}>
          {
            {
              done: '已完成',
              failed: '失败',
              cancelled: '已取消',
              running: '执行中',
              queued: j.reviewWait ? '等待审核' : '排队第 ' + j.position + ' 位',
            }[j.state]
          }
        </small>
        {['running', 'queued'].includes(j.state) && (
          <button
            className="icon"
            data-hint={
              j.action === 'sound' && j.state === 'running' ? '停止本机接收，云端可能继续运行' : '取消'
            }
            aria-label="取消"
            onClick={() => act('cancel_job', { job: j.id })}
          >
            <X />
          </button>
        )}
      </div>
      {j.reviewWait && p?.id === j.project && (
        <button className="link" onClick={() => show('制作流程')}>
          {j.reviewWait} <ChevronRight />
        </button>
      )}
      <TaskStatus j={j} />
      {j.action === 'sound' && p?.id === j.project && j.sound?.recoverable && j.state === 'failed' && (
        <button
          className="link"
          onClick={() => act('recover_sound', { project: p.id, job: j.id }, '已提交原任务查询，不会重新生成')}
        >
          <RefreshCw />
          查询原任务
        </button>
      )}
      {j.action === 'sound' &&
        p?.id === j.project &&
        j.state === 'done' &&
        p.assets.some((a) => a.id === j.result && !a.archived) && (
          <button className="link" onClick={() => inspect(j.result!)}>
            试听 Sound 候选 <ChevronRight />
          </button>
        )}
      {(j.state === 'failed' || j.state === 'cancelled') && (j.action === 'enhance' || j.video) && (
        <button className="link" onClick={() => act('retry_job', { job: j.id }, '已重新加入队列')}>
          <RefreshCw />
          按当前预算重试
        </button>
      )}
      {j.action === 'music' && j.music && (
        <>
          <small>
            {j.music.seconds && j.music.seconds + ' 秒 · '}
            {j.music.bpm && j.music.bpm + ' BPM · '}
            {j.music.peakMiB ? '峰值采样 ' + j.music.peakMiB + ' MiB' : ''}
            {j.music.released === true ? ' · 已释放显存' : j.music.released === false ? ' · 待核对显存' : ''}
          </small>
          {p?.id === j.project &&
            j.state === 'done' &&
            p.assets.some((a) => a.id === j.result && !a.archived) && (
              <button className="link" onClick={() => inspect(j.result!)}>
                试听音乐候选 <ChevronRight />
              </button>
            )}
        </>
      )}
      {j.action === 'export' && j.state === 'done' && (
        <div className="row">
          <button
            className="primary"
            onClick={() => {
              show('')
              go('作品库')
            }}
          >
            查看作品
          </button>
          <button onClick={() => act('reveal', { project: j.project, export: j.result })}>定位文件</button>
        </div>
      )}
      {j.shot &&
        !j.resultRemoved &&
        j.state === 'done' &&
        p?.id === j.project &&
        p.shots.some((s) => s.id === j.shot) && (
          <button
            className="link"
            onClick={() => {
              select(j.shot)
              show('')
              go(j.action === 'image' ? '素材准备' : '剪辑')
            }}
          >
            {j.action === 'image' ? '查看候选图' : '查看镜头版本'}
            <ChevronRight />
          </button>
        )}
      {j.action === 'install' && (
        <button className="link" onClick={() => show('环境中心')}>
          检查环境
          <ChevronRight />
        </button>
      )}
    </article>
  )
}

function PictureRow({ t, owner }: { t: Picture; owner: string }) {
  const { p, show, state } = useStudio()
  return (
    <article className={'queue-job ' + phase(t)}>
      <small>
        {owner} · 生图 · {names[t.target]}
      </small>
      <div className="row">
        <strong className="grow">{t.title}</strong>
        <small className={t.state === 'failed' ? 'danger' : ''}>
          {t.scheduled
            ? '等待审核'
            : t.available
              ? '待 AI 领取'
              : t.state === 'claimed'
                ? state.imageRuns?.[t.id] || 'AI 制作中'
                : t.state === 'returned'
                  ? '已回填'
                  : progress[phase(t)]}
        </small>
      </div>
      {t.note && <p>{t.note}</p>}
      {t.message && <p>{t.message}</p>}
      {t.scheduled && p?.id === t.project && (
        <button className="link" onClick={() => show('制作流程')}>
          查看审核
          <ChevronRight />
        </button>
      )}
      <div className="row wrap">
        <small>{new Date(t.created).toLocaleString()}</small>
        {p?.id === t.project && (
          <button className="link" onClick={() => show('生图任务')}>
            查看生图任务
            <ChevronRight />
          </button>
        )}
      </div>
    </article>
  )
}

// Full history is loaded only for the open panel. Overlay live SSE progress without
// re-fetching all completed jobs for every sample, and never reuse another scope's data.
function useHistory(project: string) {
  const { state } = useStudio()
  const [snapshot, set] = useState<{ project: string; history?: ProjectHistory; error?: string }>()
  const [retry, attempt] = useState(0)
  const revision = JSON.stringify([
    state.config.data,
    state.jobs.map((j) => [j.id, j.state]),
    state.audit[0],
    state.shelf.rev,
    state.projects.filter((v) => !project || v.id === project).map((v) => [v.id, v.rev, v.pendingCount]),
  ])
  useEffect(() => {
    let current = true
    api('project_history', project ? { project } : {})
      .then((history) => {
        if (current) set({ project, history })
      })
      .catch((e) => {
        if (current) set({ project, error: e.message })
      })
    return () => {
      current = false
    }
  }, [project, revision, retry])
  const result = snapshot?.project === project ? snapshot : undefined
  return { ...result, reload: () => attempt(retry + 1) }
}

export function Queue({
  project = '',
  logs = false,
  back,
}: {
  project?: string
  logs?: boolean
  back?: () => void
}) {
  const { state, p, act } = useStudio()
  const [scope, choose] = useState(project)
  const [audit, tab] = useState(logs)
  const [query, search] = useState('')
  const [filter, limit] = useState('')
  const { history, error, reload } = useHistory(scope)
  const { paused } = state.config
  const queued = state.jobs.filter((j) => j.state === 'queued').length
  const titles = new Map<string, number>()
  for (const v of state.projects) titles.set(v.title, (titles.get(v.title) || 0) + 1)
  const owners = new Map(
    state.projects.map((v) => [
      v.id,
      titles.get(v.title)! > 1 ? v.title + ' · ' + v.id.slice(0, 8) : v.title,
    ]),
  )
  const owner = (id: string) =>
    owners.get(id) || (id === 'global' ? '全局素材库' : id ? '项目 ' + id.slice(0, 8) : '工作台')
  const matches = searchFor(query)
  const live = new Map(state.jobs.map((j) => [j.id, j]))
  const tasks: Task[] = [...(history?.jobs || []).map((j) => live.get(j.id) || j), ...(history?.images || [])]
  const rows = audit
    ? (history?.audit || []).filter(
        (e) =>
          (!filter || filter === e.actor) &&
          matches(e.detail, e.action, people[e.actor], owner(e.project), e.project),
      )
    : tasks
        .filter(
          (t) =>
            (!filter || filter === phase(t)) &&
            matches(
              owner(t.project),
              t.project,
              t.title,
              t.message,
              t.id,
              t.shot,
              ...('action' in t
                ? [kinds[t.action], t.video?.model, people[t.actor]]
                : ['生图', names[t.target], t.note, t.role]),
            ),
        )
        .sort((a, b) => {
          const stage = stages[phase(a)]
          return stage - stages[phase(b)] || (stage === 2 ? b.created.localeCompare(a.created) : 0)
        })
  const {
    list,
    rows: items,
    pager,
  } = usePage<Task | ProjectHistory['audit'][number]>(rows, 20, JSON.stringify([scope, query, filter, audit]))
  const current = !scope || scope === p?.id
  const inactive = state.projects.filter((v) => v.id !== p?.id).sort(byRecent)
  return (
    <Modal title="任务队列" wide>
      <div className="project-desk">
        <div className="row wrap history-heading">
          {back && (
            <button className="link" onClick={back}>
              <ArrowLeft />
              项目管理
            </button>
          )}
          <div className="row history-tabs">
            <button
              aria-pressed={!audit}
              onClick={() => {
                tab(false)
                limit('')
                search('')
              }}
            >
              任务
            </button>
            <button
              aria-pressed={audit}
              onClick={() => {
                tab(true)
                limit('')
                search('')
              }}
            >
              操作记录
            </button>
          </div>
          <select aria-label="查看项目" value={scope} onChange={(e) => choose(e.target.value)}>
            <option value="">全部项目（含工作台）</option>
            {p && <option value={p.id}>当前项目 · {owner(p.id)}</option>}
            {!!scope && !owners.has(scope) && <option value={scope}>项目已移除</option>}
            {inactive.map((v) => (
              <option value={v.id} key={v.id}>
                {v.title} · {v.id.slice(0, 8)}
              </option>
            ))}
          </select>
        </div>
        <div className="project-toolbar">
          <ProjectSearch
            value={query}
            change={search}
            label={audit ? '搜索操作、详情或项目' : '搜索任务、编号或项目'}
          />
          <select
            aria-label={audit ? '筛选操作人' : '筛选任务状态'}
            value={filter}
            onChange={(e) => limit(e.target.value)}
          >
            <option value="">{audit ? '所有操作人' : '全部状态'}</option>
            {Object.entries(audit ? people : progress).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {!audit && (
          <div className="row wrap history-machine">
            <small>
              {paused ? '已暂停取新任务' : '本机串行 · Sound 可并行'} · 共 {queued} 项排队
            </small>
            {current && p && <ImageLink />}
            <button className="link" onClick={() => act('config', { paused: !paused })}>
              {paused ? <Play /> : <Pause />}
              {paused ? '继续全局队列' : '暂停全局队列'}
            </button>
          </div>
        )}
        <div className="project-list scroll" ref={list}>
          {!audit && current && !query && !filter && <LinkedQueue />}
          {error ? (
            <Empty>
              {error}
              <button onClick={reload}>重新加载</button>
            </Empty>
          ) : !history ? (
            <Empty>正在加载记录…</Empty>
          ) : !items.length ? (
            <Empty>
              <Clock3 />
              {query || filter ? '没有符合条件的记录' : audit ? '还没有操作记录' : '还没有任务'}
            </Empty>
          ) : (
            items.map((row, i) =>
              'at' in row ? (
                <article key={row.at + i} className="history-entry">
                  <div className="row wrap">
                    <small>
                      {owner(row.project)} · {people[row.actor]}
                    </small>
                    <small>{new Date(row.at).toLocaleString()}</small>
                  </div>
                  <strong>{row.action}</strong>
                  <p>{row.detail}</p>
                </article>
              ) : 'action' in row ? (
                <JobRow key={row.id} j={row} owner={owner(row.project)} />
              ) : (
                <PictureRow key={row.id} t={row} owner={owner(row.project)} />
              ),
            )
          )}
        </div>
        {pager}
      </div>
    </Modal>
  )
}
