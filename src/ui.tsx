import { createContext, useContext, useRef, useState, type ReactNode } from 'react'
import { Check, RefreshCw, X, Upload, Music2, Plus } from 'lucide-react'
import type { Project, Asset, Config, Entry, Job, Review, Shot } from '../studio/types'
export type State = {
  projects: Pick<Project, 'id' | 'title' | 'ratio'>[]
  project: Project | null
  config: Config
  guide: string[][]
  audit: Entry[]
  jobs: Job[]
}
export type Page = '剧本' | '分镜' | '素材库' | '剪辑'
export type Panel =
  | '新建项目'
  | '环境中心'
  | '工作目录'
  | 'AI 接入'
  | '任务队列'
  | '导出成片'
  | '提示词'
  | '配乐'
  | '素材详情'
  | '创作请求'
  | '经验库'
  | ''
export type Context = {
  state: State
  p: Project
  s: Shot
  panel: Panel
  page: Page
  act: (name: string, args?: any, msg?: string) => Promise<any>
  read: (name: string, args?: any) => Promise<any>
  show: (name: Panel) => void
  go: (page: Page) => void
  select: (id: string) => void
  inspect: (id: string) => void
  refresh: () => Promise<void>
  notify: (v: string) => void
}
export const Studio = createContext<Context>(null!)
export const useStudio = () => useContext(Studio)
export const media = (p: Project, id: string, thumb = false) =>
  '/media/' + p.id + '/' + id + (thumb ? '?thumb' : '')
export const pad = (x: number) => String(x).padStart(2, '0')
export const num = (n: number) => +n.toFixed(3)
export async function request(route: string, body?: BodyInit) {
  const res = await fetch(
    route,
    body ? { method: 'POST', headers: { 'X-ShotWeave': '1' }, body } : { cache: 'no-store' },
  )
  const result = await res.json()
  if (!res.ok) throw Error(result.error)
  return result
}
export const api = (name: string, args: any = {}) => request('/api', JSON.stringify({ name, args }))
export function Field({ name, children, hint }: { name: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span>{name}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  )
}
export function Modal({
  title,
  children,
  wide = false,
}: {
  title: string
  children: ReactNode
  wide?: boolean
}) {
  const { show } = useStudio()
  return (
    <div
      className="shade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) show('')
      }}
    >
      <div role="dialog" aria-label={title} className={'dialog ' + (wide ? 'wide' : '')}>
        <header>
          <h2>{title}</h2>
          <button className="icon" title="关闭" onClick={() => show('')}>
            <X />
          </button>
        </header>
        <div className="body">{children}</div>
      </div>
    </div>
  )
}
export const status = { pending: '待审核', approved: '已通过', changes: '需修改' }
export function Badge({ value }: { value: Review }) {
  return (
    <span className={'badge ' + value}>
      <i />
      {status[value]}
    </span>
  )
}
export function ReviewBar({ shot, media: target }: { shot?: Shot; media?: Asset }) {
  const { act, p } = useStudio()
  const current = shot?.review || target?.review || p.scriptReview
  const note = shot ? shot.feedback : target ? target.note : p.scriptNote
  const [editing, set] = useState(false)
  const [value, change] = useState(note)
  async function review(decision: Review) {
    if (
      await act(
        'review',
        {
          project: p.id,
          shot: shot?.id,
          asset: target?.id,
          decision,
          note: decision === 'changes' ? value : '',
        },
        decision === 'changes' ? '修改意见已发送至项目' : '审核已更新',
      )
    )
      set(false)
  }
  return (
    <div className="review">
      {editing ? (
        <>
          <textarea
            placeholder="写下调整意见，接入的 AI 可以读取"
            rows={3}
            autoFocus
            value={value}
            onChange={(e) => change(e.target.value)}
          />
          <div className="row">
            <button onClick={() => set(false)}>取消</button>
            <button className="primary" onClick={() => review('changes')}>
              提交意见
            </button>
          </div>
        </>
      ) : (
        <>
          {note && <p className="warn">{note}</p>}
          <div className="row">
            <button
              className="grow"
              onClick={() => {
                change(note)
                set(true)
              }}
            >
              <RefreshCw />
              退回修改
            </button>
            {current === 'approved' ? (
              <button className="grow" onClick={() => review('pending')}>
                撤销通过
              </button>
            ) : (
              <button
                className="primary grow"
                disabled={!!shot && !shot.take}
                onClick={() => review('approved')}
              >
                <Check />
                审核通过
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}
export function UploadButton({
  shot,
  label = '导入素材',
  audio = false,
  onDone,
}: {
  shot?: string
  label?: string
  audio?: boolean
  onDone?: (a: Asset) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const { p, refresh, notify } = useStudio()
  const [busy, set] = useState(false)
  return (
    <>
      <input
        type="file"
        hidden
        multiple={!audio}
        accept={audio ? 'audio/*' : 'image/*,audio/*,video/*'}
        ref={input}
        onChange={async (e) => {
          const files = Array.from(e.currentTarget.files || [])
          set(true)
          try {
            for (const f of files) {
              const a = await request(
                '/upload?' + new URLSearchParams({ project: p.id, name: f.name, shot: shot || '' }),
                f,
              )
              await refresh()
              onDone?.(a)
            }
            notify('已导入 ' + files.length + ' 份素材')
          } catch (e) {
            notify((e as Error).message)
          } finally {
            set(false)
            if (input.current) input.current.value = ''
          }
        }}
      />
      <button disabled={busy} onClick={() => input.current?.click()}>
        {audio ? <Music2 /> : <Upload />}
        {busy ? '导入中…' : label}
      </button>
    </>
  )
}
export function Add() {
  const { p, act, select, go } = useStudio()
  return (
    <button
      title="添加镜头"
      className="icon"
      onClick={async () => {
        const r = await act('add_shot', {
          project: p.id,
          values: { title: '镜头 ' + pad(p.shots.length + 1) },
        })
        if (r) {
          select(r.shot)
          go('剪辑')
        }
      }}
    >
      <Plus />
    </button>
  )
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}
