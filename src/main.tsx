import { DirectorPanel } from './DirectorPanel'
import { MotionDesk } from './Motion'
import { Films } from './Films'
import { version } from '../package.json'
import { LibraryBig, Music2 } from 'lucide-react'
import { MusicDesk } from './MusicDesk'
import { Hints, useQuestion } from './Overlay'
import { Board, Notes, EditShot } from './Board'
import { Prepare } from './Prepare'
import { Library } from './Assets'
import { ImageDesk } from './ImageDesk'
import { activeImageTasks } from '../studio/prep'
import { Production } from './Production'
import { ArtDesk } from './ArtDesk'
import { GuideDesk } from './GuideDesk'
import './art-desk.css'
import { Palette, BookOpen } from 'lucide-react'
import { WorkflowDesk } from './WorkflowDesk'
import { Video, ListChecks, SquareArrowOutUpRight } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowUpRight,
  Settings2,
  ListVideo,
  ChevronDown,
  Plus,
  PlugZap,
  Folders,
  Layers,
  FileText,
  Images,
  Clapperboard,
  X,
  LockKeyhole,
  FolderOpen,
  Power,
} from 'lucide-react'
import { asset } from '../studio/types'
import { Studio, request, api, Empty, Add, openConsole, type Page, type State, type Panel } from './ui'
import { Editor } from './Editor'
import { AssetInfo, Create, Script, Welcome, Music } from './Pages'
import { Prompt } from './Generator'
import { Settings, Export } from './Settings'
import { QuickProjects, Projects } from './Projects'
import { Queue } from './Queue'
import './style.css'
import './pages.css'
import './workflow.css'
import './assets.css'
import './projects.css'
import './workflow-desk.css'
function Logo() {
  return (
    <div className="logo">
      <svg viewBox="0 0 34 34" aria-hidden>
        <path
          fill="currentColor"
          d="M4 3h17l9 6-8 5L11 7v7l12 7v8L4 18zM4 22l15 9H4zm26-9v18l-4-2v-9l-7-4 4-2 4 2z"
        />
      </svg>
      <b>镜织</b>
      <span>ShotWeave</span>
    </div>
  )
}
function App() {
  const { ask, question } = useQuestion()
  const [state, set] = useState<State>(),
    [page, go] = useState<Page>('剪辑'),
    [panel, show] = useState<Panel>(''),
    [sid, select] = useState(''),
    [aid, open] = useState(''),
    [message, setMsg] = useState(''),
    [menu, toggle] = useState(false),
    [dismissed, dismiss] = useState(''),
    [offline, down] = useState(false)
  const timer = useRef(0),
    seq = useRef(0)
  const notify = (msg: string) => {
    setMsg(msg)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setMsg(''), 4800)
  }
  const refresh = useCallback(async () => {
    const n = ++seq.current
    try {
      const next: State = await request('/state')
      if (n !== seq.current) return
      down(false)
      set((prev) => (prev && JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
    } catch {
      down(true)
    }
  }, [])
  useEffect(() => {
    refresh()
    // Keep the full snapshot for edits and reconnection. Live ticks only replace active jobs.
    const loop = setInterval(refresh, 2400)
    const events = new EventSource('/queue-events')
    let previous = ''
    events.onmessage = (event) => {
      const live: State['jobs'] = JSON.parse(event.data)
      const keys = live.map((j) => j.id).join(',')
      if (previous !== keys) {
        previous = keys
        void refresh()
        return
      }
      if (live.length)
        set((prev) =>
          prev
            ? {
                ...prev,
                jobs: [...live, ...prev.jobs.filter((j) => j.state !== 'running' && j.state !== 'queued')],
              }
            : prev,
        )
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        show('')
        toggle(false)
      }
    }
    window.addEventListener('keydown', key)
    return () => {
      events.close()
      clearInterval(loop)
      window.removeEventListener('keydown', key)
    }
  }, [])
  const p = state?.project!
  useEffect(() => {
    document.title = p?.title ? p.title + ' · 镜织' : '镜织 · ShotWeave'
  }, [p?.title])
  const entry = useRef(new URLSearchParams(location.search))
  const keepFilms = useRef('')
  useEffect(() => {
    const key = entry.current.get('page') || ''
    const library = {
      workflow: '制作流程',
      art: '美术指导',
      docs: '使用指南',
      assets: '素材库',
      cast: '角色音色',
      global_cast: '全局角色',
      queue: '任务队列',
      projects: '项目管理',
      environment: '环境中心',
    } as const
    const target = Object.hasOwn(library, key) ? library[key as keyof typeof library] : undefined
    if (!p) {
      if (state && target) {
        show(target)
        entry.current = new URLSearchParams()
      }
      return
    }
    const routes: Record<string, Page> = {
      script: '剧本',
      music: '音乐 MV',
      board: '分镜',
      prepare: '素材准备',
      generate: '视频生成',
      edit: '剪辑',
      films: '作品库',
    }
    select(entry.current.get('shot') || '')
    entry.current = new URLSearchParams()
    show((prev) => (!key && prev === '项目管理' ? prev : target || (key === 'images' ? '生图任务' : '')))
    const stay = keepFilms.current === p.id
    keepFilms.current = ''
    if (stay) return
    if (Object.hasOwn(routes, key)) go(routes[key])
    else if (p.mv && !p.shots.some((s) => s.take)) go('音乐 MV')
    else if (!p.shots.some((s) => s.take)) go('剧本')
    else go('剪辑')
  }, [p?.id, !!state])
  if (!state) return <Empty>{offline ? '正在重新连接本地工作台…' : '正在载入工作台…'}</Empty>
  const s = p?.shots.find((x) => x.id === sid) || p?.shots[0]
  const read = async (name: string, args: any = {}) => {
    try {
      return await api(name, args)
    } catch (e) {
      notify((e as Error).message)
      return null
    }
  }
  const act = async (name: string, args: any = {}, msg?: string) => {
    if (name === 'reveal' || name === 'open_folder') {
      const result = await read(name, args)
      if (result) notify(name === 'reveal' ? '已在资源管理器中选中成片' : '已在资源管理器中打开目录')
      return result
    }
    const version = args.project === p?.id && p ? { revision: p.rev } : {}
    const fromCover = name === 'switch_project' && args.fromCover && page === '作品库'
    if (fromCover) keepFilms.current = args.project
    const result = await read(name, { ...version, ...args })
    if (fromCover && !result) keepFilms.current = ''
    if (result && name === 'create_project' && args.shots?.length === 0)
      entry.current = new URLSearchParams({ page: 'music' })
    await refresh()
    if (result?.reviewWait) notify(result.reviewWait + '，通过后自动继续')
    else if (result && msg) notify(msg)
    return result
  }
  const inspect = (id: string) => {
    open(id)
    show('素材详情')
  }
  const shared = state.linkedQueue && !state.linkedQueue.stale ? state.linkedQueue.jobs : []
  const localJobs = state.workspace ? state.jobs.filter((j) => !j.project || j.project === p?.id) : state.jobs
  const running = localJobs.find((j) => j.state === 'running') ?? shared.find((j) => j.state === 'running')
  const count =
    shared.filter((j) => j.state === 'queued').length +
    localJobs.filter((j) => ['queued', 'running'].includes(j.state)).length +
    (p ? activeImageTasks(p).length : 0)
  const target = p && asset(p, aid)
  const icon = {
    剧本: <FileText />,
    '音乐 MV': <Music2 />,
    分镜: <Layers />,
    素材准备: <Images />,
    视频生成: <Video />,
    剪辑: <Clapperboard />,
    作品库: <LibraryBig />,
  }
  const mcp = state.config.agent && (!p || p.rights.includes('read'))
  return (
    <Studio.Provider
      value={{ ask, state, p, s, page, panel, read, act, notify, show, go, select, inspect, refresh }}
    >
      <div className="shell">
        <div className="bar">
          <div className="left row">
            <Logo />
            <span className="divider" />
            <button
              title={state.workspace ? '独立控制台 · ' + state.workspace.slice(0, 6) : '切换项目'}
              className="switcher"
              aria-expanded={menu}
              onClick={() => toggle(!menu)}
            >
              <span className="ell">{p?.title || '项目'}</span>
              <ChevronDown />
            </button>
          </div>
          {menu && (
            <>
              <div className="dismiss" onClick={() => toggle(false)} />
              <div className="menu project-menu" onClick={() => toggle(false)}>
                <div className="row">
                  <button onClick={() => show('项目管理')}>
                    <Folders />
                    项目管理
                    <small>{state.projects.length}</small>
                  </button>
                  <button onClick={() => show('新建项目')}>
                    <Plus />
                    新建项目
                  </button>
                </div>
                {p && (
                  <button onClick={() => void openConsole(p.id).catch((e) => notify(e.message))}>
                    <SquareArrowOutUpRight />
                    在独立控制台打开
                  </button>
                )}
                <div className="row">
                  {p && (
                    <button onClick={() => show('美术指导')}>
                      <Palette />
                      美术指导
                    </button>
                  )}
                  <button onClick={() => show('使用指南')}>
                    <BookOpen />
                    使用指南
                  </button>
                </div>
                <QuickProjects close={() => toggle(false)} />
                <div className="line" />
                <button onClick={() => show('工作目录')}>
                  <FolderOpen />
                  工作目录
                </button>
                <button
                  onClick={async () => {
                    if (
                      (await ask(
                        '退出镜织？',
                        '项目已保存在本地。退出后需要重新启动，Codex 才能继续操作。',
                        '退出工作台',
                        true,
                      )) &&
                      (await act('shutdown'))
                    )
                      down(true)
                  }}
                >
                  <Power />
                  退出工作台
                </button>
              </div>
            </>
          )}
          <nav>
            {p &&
              (Object.keys(icon) as Page[]).map((n) => (
                <button key={n} onClick={() => go(n)} className={page === n ? 'on' : ''}>
                  {icon[n]}
                  {n}
                </button>
              ))}
          </nav>
          <div className="row actions">
            {p && state.workflow && (
              <button
                className="flow-entry"
                data-hint={'制作流程 · ' + state.workflow.next}
                aria-label="制作流程"
                onClick={() => show('制作流程')}
              >
                <ListChecks />
                <span>流程</span>
                {!!state.workflow.pendingCount && <b>{state.workflow.pendingCount}</b>}
              </button>
            )}
            <button
              className="icon"
              data-hint="素材库与角色档案"
              aria-label="素材库与角色档案"
              onClick={() => show('素材库')}
            >
              <FolderOpen />
            </button>
            <button
              className={'mcp ' + (mcp ? 'ok' : '')}
              data-hint="配置 MCP 权限"
              aria-label="配置 MCP 权限"
              onClick={() => show('AI 接入')}
            >
              {mcp ? <PlugZap /> : <LockKeyhole />}MCP <i />
            </button>
            <button
              data-hint="任务队列"
              aria-label="任务队列"
              className={running ? 'live-queue' : 'icon'}
              onClick={() => show('任务队列')}
            >
              <ListVideo />
              {running ? <span>{Math.round(100 * running.progress)}%</span> : count > 0 && <b>{count}</b>}
            </button>
            <button data-hint="设置" aria-label="设置" className="icon" onClick={() => show('环境中心')}>
              <Settings2 />
            </button>
            <button className="primary" disabled={!p} onClick={() => show('导出成片')}>
              导出
              <ArrowUpRight />
            </button>
          </div>
        </div>
        {!p ? (
          <Welcome />
        ) : page === '剧本' ? (
          <Script key={p.id} />
        ) : page === '音乐 MV' ? (
          <MusicDesk key={p.id} />
        ) : page === '分镜' ? (
          <Board />
        ) : s && page === '素材准备' ? (
          <Prepare />
        ) : s && page === '视频生成' ? (
          <Production key={s.id} />
        ) : page === '作品库' ? (
          <Films />
        ) : s ? (
          <Editor key={p.id} />
        ) : (
          <Empty>
            <Clapperboard />
            还没有镜头。添加镜头或从剧本拆分。
            <Add />
          </Empty>
        )}
        {['环境中心', '双采权重', '工作目录', 'AI 接入'].includes(panel) && <Settings />}
        {panel === '使用指南' && <GuideDesk />}
        {panel === '美术指导' && p && <ArtDesk key={p.id} />}
        {panel === '制作流程' && p && state.workflow && <WorkflowDesk key={p.id} />}
        {panel === '动作拆镜' && p && <MotionDesk key={p.id} />}
        {panel === '编辑分镜' && s && <EditShot key={s.id} />}
        {panel === '镜头备注' && s && <Notes key={s.id} />}
        {panel === '素材库' && <Library key={p?.id || 'global'} />}
        {panel === '角色音色' && <Library key={p?.id || 'global'} characters />}
        {panel === '全局角色' && <Library key="global" owner={state.shelf} characters />}
        {panel === '生图任务' && p && <ImageDesk />}
        {panel === '新建项目' && <Create />}
        {panel === '项目管理' && <Projects />}
        {panel === '任务队列' && (
          <Queue key={state.workspace ? p?.id : ''} project={state.workspace ? p?.id : undefined} />
        )}
        {panel === '导演助手' && s && <DirectorPanel key={s.id} />}
        {panel === '导出成片' && p && <Export />}
        {['提示词', '经验库', '创作请求'].includes(panel) && p && <Prompt />}
        {panel === '素材详情' && target && <AssetInfo a={target} />}
        {panel === '配乐' && <Music />}
        {question}
        <Hints />
        {message && (
          <div role="alert" className="toast" onClick={() => setMsg('')}>
            {message}
            <X />
          </div>
        )}
        {offline && (
          <div className="toast" role="status">
            正在重新连接。若已退出，可让 Codex 打开镜织。
          </div>
        )}
        {!offline &&
          !message &&
          state.release &&
          state.release !== version &&
          state.release !== dismissed && (
            <div className="toast" role="status">
              镜织 {state.release} 已就绪，本页保留当前编辑。
              <a href={location.href} target="_blank" rel="noreferrer" className="link">
                打开新版
              </a>
              <button
                type="button"
                className="icon"
                aria-label="关闭版本提示"
                onClick={() => dismiss(state.release!)}
              >
                <X />
              </button>
            </div>
          )}
      </div>
    </Studio.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
