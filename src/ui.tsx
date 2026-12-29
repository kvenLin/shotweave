import { Overlay, type Ask } from './Overlay'
import { createContext, useContext, useRef, useState, type ReactNode } from 'react'
import { Check, RefreshCw, Upload, Music2, Plus } from 'lucide-react'
import type { Project, Asset, LibraryItem, Config, Entry, Job, Review, Shot } from '../studio/types'
import type { ProjectSummary } from '../studio/project-manager'
export type State = {
  release?: string
  workspace?: string
  workflow?: ReturnType<typeof import('../studio/workflow').workflowView>['summary']
  shelf: Project
  films: LibraryItem[]
  publications?: import('../studio/publication').PublishSummary[]
  projects: ProjectSummary[]
  project: Project | null
  config: Config
  selfliftReady: boolean
  imageRuns?: Record<string, string>
  guide: string[][]
  audit: Entry[]
  jobs: Job[]
  linkedQueue?: import('../studio/linked-queue').LinkedQueue
}
export type Page = '剧本' | '音乐 MV' | '分镜' | '素材准备' | '视频生成' | '剪辑' | '作品库'
export type Panel =
  | '制作流程'
  | '美术指导'
  | '使用指南'
  | '动作拆镜'
  | '素材库'
  | '镜头备注'
  | '编辑分镜'
  | '角色音色'
  | '全局角色'
  | '生图任务'
  | '新建项目'
  | '项目管理'
  | '环境中心'
  | '双采权重'
  | '工作目录'
  | 'AI 接入'
  | '任务队列'
  | '导出成片'
  | '提示词'
  | '配乐'
  | '素材详情'
  | '创作请求'
  | '经验库'
  | '导演助手'
  | ''
export type Context = {
  ask: Ask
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
const space = new URLSearchParams(location.search).get('space') || ''
export async function openConsole(project: string) {
  const key = crypto.randomUUID().replaceAll('-', '')
  const tab = window.open('about:blank', '_blank')
  if (!tab) throw Error('请允许工作台打开新标签页')
  try {
    tab.opener = null
    await request('/api', JSON.stringify({ name: 'switch_project', args: { project }, space: key }))
    tab.location.replace('/?page=workflow&space=' + key)
  } catch (err) {
    tab.close()
    throw err
  }
}
export async function request(route: string, body?: BodyInit) {
  if (space && route === '/state') route += '?space=' + encodeURIComponent(space)
  const res = await fetch(
    route,
    body ? { method: 'POST', headers: { 'X-ShotWeave': '1' }, body } : { cache: 'no-store' },
  )
  const result = await res.json()
  if (!res.ok) throw Error(result.error)
  return result
}
export const api = (name: string, args: any = {}) => request('/api', JSON.stringify({ name, args, space }))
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
    <Overlay title={title} wide={wide} onClose={() => show('')}>
      {children}
    </Overlay>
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
export function ReviewBar({ shot, media: target, owner }: { shot?: Shot; media?: Asset; owner?: Project }) {
  const { act, p: project, s, show } = useStudio()
  const p = owner || project
  const current = shot?.review || target?.review || p.scriptReview
  const note = shot ? shot.feedback : target ? target.note : p.scriptNote
  const [editing, set] = useState(false)
  const [value, change] = useState(note)
  const canRedraw = p.id !== 'global' && target?.kind === 'image' && !target.archived
  const [redraw, enable] = useState(false)
  async function review(decision: Review) {
    const image = canRedraw && redraw && decision === 'changes'
    if (
      await act(
        'review',
        {
          project: p.id,
          revision: p.rev,
          shot: shot?.id,
          asset: target?.id,
          decision,
          redraw: image,
          sourceShot:
            image && s && [...s.refs, ...s.images, s.binding?.first, s.binding?.last].includes(target?.id)
              ? s.id
              : undefined,
          note: decision === 'changes' ? value : '',
        },
        decision === 'changes' ? '修改意见已发送至项目' : '审核已更新',
      )
    ) {
      set(false)
      if (image) show('生图任务')
    }
  }
  return (
    <div className="review">
      {editing ? (
        <>
          <textarea
            placeholder="写下调整意见，接入的 AI 可以读取"
            maxLength={canRedraw ? 2400 : 12000}
            rows={3}
            autoFocus
            value={value}
            onChange={(e) => change(e.target.value)}
          />
          {canRedraw && (
            <label className="switch">
              <input type="checkbox" checked={redraw} onChange={(e) => enable(e.target.checked)} />
              把原图和意见交给 AI 重画
            </label>
          )}
          <div className="row">
            <button onClick={() => set(false)}>取消</button>
            <button
              className="primary"
              disabled={canRedraw && redraw && !value.trim()}
              onClick={() => review('changes')}
            >
              {canRedraw && redraw ? '退回并提交生图' : '提交意见'}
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
  owner,
  task,
  shot,
  label = '导入素材',
  audio = false,
  imagesOnly = false,
  songSource = false,
  onDone,
}: {
  owner?: Project
  task?: string
  shot?: string
  label?: string
  audio?: boolean
  imagesOnly?: boolean
  songSource?: boolean
  onDone?: (a: Asset) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const { p: project, refresh, notify } = useStudio()
  const p = owner || project
  const [busy, set] = useState(false)
  return (
    <>
      <input
        type="file"
        hidden
        multiple={!audio && !task && !songSource}
        accept={
          task || imagesOnly
            ? 'image/png,image/webp,image/jpeg'
            : songSource
              ? 'audio/*,video/*'
              : audio
                ? 'audio/*'
                : 'image/*,audio/*,video/*'
        }
        ref={input}
        onChange={async (e) => {
          const files = Array.from(e.currentTarget.files || [])
          set(true)
          try {
            for (const f of files) {
              const a = await request(
                '/upload?' +
                  new URLSearchParams({
                    project: p.id,
                    name: f.name,
                    shot: shot || '',
                    ...(task ? { task } : {}),
                  }),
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
  const { p, act, select, go, show } = useStudio()
  return (
    <button
      data-hint="添加镜头"
      aria-label="添加镜头"
      className="icon"
      onClick={async () => {
        const r = await act('add_shot', {
          project: p.id,
          values: { title: '镜头 ' + pad(p.shots.length + 1) },
        })
        if (r) {
          select(r.shot)
          go('分镜')
          show('编辑分镜')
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
