import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowUpRight,
  Settings2,
  ListVideo,
  ChevronDown,
  Plus,
  PlugZap,
  Film,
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
import { Studio, request, api, Empty, Add, type Page, type State, type Panel } from './ui'
import { Editor } from './Editor'
import { AssetInfo, Create, Script, Gallery, Welcome, Music } from './Pages'
import { Prompt } from './Generator'
import { Settings, Export, Queue } from './Settings'
import './style.css'
import './pages.css'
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
  const [state, set] = useState<State>(),
    [page, go] = useState<Page>('剪辑'),
    [panel, show] = useState<Panel>(''),
    [sid, select] = useState(''),
    [aid, open] = useState(''),
    [message, setMsg] = useState(''),
    [menu, toggle] = useState(false),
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
    const loop = setInterval(refresh, 2400)
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        show('')
        toggle(false)
      }
    }
    window.addEventListener('keydown', key)
    return () => {
      clearInterval(loop)
      window.removeEventListener('keydown', key)
    }
  }, [])
  const p = state?.project!
  useEffect(() => {
    select('')
    show('')
    if (p && !p.shots.length) go('剧本')
    else go('剪辑')
  }, [p?.id])
  if (!state) return <Empty>{offline ? '服务未连接，请重新启动镜织。' : '正在载入工作台…'}</Empty>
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
    const version = args.project === p?.id && p ? { revision: p.rev } : {}
    const result = await read(name, { ...version, ...args })
    await refresh()
    if (result && msg) notify(msg)
    return result
  }
  const inspect = (id: string) => {
    open(id)
    show('素材详情')
  }
  const count = state.jobs.filter((j) => ['queued', 'running'].includes(j.state)).length
  const target = p && asset(p, aid)
  const icon = { 剧本: <FileText />, 分镜: <Layers />, 素材库: <Images />, 剪辑: <Clapperboard /> }
  const mcp = state.config.agent && (!p || p.rights.includes('read'))
  return (
    <Studio.Provider
      value={{ state, p, s, page, panel, read, act, notify, show, go, select, inspect, refresh }}
    >
      <div className="shell">
        <div className="bar">
          <div className="left row">
            <Logo />
            <span className="divider" />
            <button className="switcher" onClick={() => toggle(!menu)}>
              <span className="ell">{p?.title || '项目'}</span>
              <ChevronDown />
            </button>
          </div>
          {menu && (
            <>
              <div className="dismiss" onClick={() => toggle(false)} />
              <div className="menu" onClick={() => toggle(false)}>
                <button onClick={() => show('新建项目')}>
                  <Plus />
                  新建项目
                </button>
                <div className="line" />
                {state.projects.map((v) => (
                  <button
                    className={v.id === p?.id ? 'current' : ''}
                    key={v.id}
                    onClick={() => act('switch_project', { project: v.id })}
                  >
                    <Film />
                    <span className="ell grow">{v.title}</span>
                    <small>{v.ratio}</small>
                  </button>
                ))}
                <div className="line" />
                <button onClick={() => show('工作目录')}>
                  <FolderOpen />
                  工作目录
                </button>
                <button
                  onClick={async () => {
                    if (confirm('退出本机镜织服务？项目已保存在本地。') && (await act('shutdown'))) down(true)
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
            <button
              className={'mcp ' + (mcp ? 'ok' : '')}
              title="配置 MCP 权限"
              onClick={() => show('AI 接入')}
            >
              {mcp ? <PlugZap /> : <LockKeyhole />}MCP <i />
            </button>
            <button title="任务队列" className="icon" onClick={() => show('任务队列')}>
              <ListVideo />
              {count > 0 && <b>{count}</b>}
            </button>
            <button title="设置" className="icon" onClick={() => show('环境中心')}>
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
        ) : page !== '剪辑' ? (
          <Gallery assets={page === '素材库'} key={page} />
        ) : s ? (
          <Editor key={p.id} />
        ) : (
          <Empty>
            <Clapperboard />
            还没有镜头。添加镜头或从剧本拆分。
            <Add />
          </Empty>
        )}
        {['环境中心', '工作目录', 'AI 接入'].includes(panel) && <Settings />}
        {panel === '新建项目' && <Create />}
        {panel === '任务队列' && <Queue />}
        {panel === '导出成片' && p && <Export />}
        {['提示词', '经验库', '创作请求'].includes(panel) && p && <Prompt />}
        {panel === '素材详情' && target && <AssetInfo a={target} />}
        {panel === '配乐' && <Music />}
        {message && (
          <div role="alert" className="toast" onClick={() => setMsg('')}>
            {message}
            <X />
          </div>
        )}
        {offline && <div className="toast">本地服务已断开，请重新启动镜织。</div>}
      </div>
    </Studio.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
