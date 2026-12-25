import { useState, useRef } from 'react'
import { Upload } from 'lucide-react'
import { PublishDesk, PublishButton, PublicationDots } from './PublishDesk'
import { held, ongoing } from '../studio/publication'
import { request } from './ui'
import {
  Archive,
  CheckCheck,
  Clapperboard,
  Copy,
  FileVideo,
  FolderOpen,
  HardDrive,
  NotebookPen,
  Star,
  Undo2,
  ArrowUpRight,
} from 'lucide-react'
import { Empty, Field, pad, useStudio } from './ui'
import { Find } from './Board'
import { Overlay } from './Overlay'
import type { LibraryItem } from '../studio/types'

const title = (v: LibraryItem) => v.label || v.projectTitle + ' · V' + pad(v.version)
const size = (v: LibraryItem) =>
  v.width ? v.width + ' × ' + v.height : v.name.match(/[0-9]+P-/)?.[0].slice(0, -1) || 'MP4'
const stamp = (v: LibraryItem) => new Date(v.when).toLocaleString('zh-CN', { hour12: false })
export function Films() {
  const { p, state, show, act, go, ask, notify, refresh } = useStudio()
  const file = useRef<HTMLInputElement>(null)
  const [publishing, publish] = useState<{ film: LibraryItem; records: boolean; coverFirst?: boolean }>()
  const [busy, load] = useState(false)
  async function add(files: File[]) {
    load(true)
    try {
      for (const f of files) {
        const item = await request(
          '/upload?' + new URLSearchParams({ project: p.id, film: '1', name: f.name }),
          f,
        )
        pick(item.id)
        set('')
        search('')
        select('')
      }
      notify('作品已复制到导出目录，原片保留')
    } catch (e) {
      notify((e as Error).message)
    } finally {
      await refresh()
      load(false)
      if (file.current) file.current.value = ''
    }
  }
  const [filter, set] = useState(''),
    [scope, select] = useState(''),
    [q, search] = useState(''),
    [id, pick] = useState(''),
    [form, edit] = useState<{ label: string; note: string }>()
  const all = state.films
  const reports = state.publications || []
  const pending = reports.filter((t) => ongoing(t.step) || held(t.step))
  const items = all.filter(
    (f) =>
      (!scope || scope === f.project) &&
      [f.name, f.projectTitle, f.label, f.note].join(' ').toLowerCase().includes(q.toLowerCase().trim()) &&
      (filter === '发布中与待接手'
        ? pending.some((t) => t.film === f.id && t.project === f.project)
        : filter === '归档'
          ? f.archived
          : !f.archived && (filter === '定稿' ? f.final : filter === '文件缺失' ? !f.available : true)),
  )
  const film = items.find((f) => f.id === id) || items[0]
  function index(n: string) {
    set(n)
    pick('')
  }
  async function update(values: Partial<LibraryItem>) {
    const v = await act(
      'edit_film',
      { project: film.project, revision: film.projectRevision, film: film.id, ...values },
      '作品已更新',
    )
    if (v) edit(undefined)
  }
  return (
    <div className="page scroll film-page">
      <div className="content">
        <div className="headline">
          <div>
            <small>FILM LIBRARY</small>
            <h1>
              作品库{' '}
              <em>
                {all.filter((x) => !x.archived).length} 个版本 · {all.filter((x) => x.final).length} 部定稿
              </em>
            </h1>
          </div>
          <div className="row">
            <input
              hidden
              ref={file}
              type="file"
              multiple
              accept="video/mp4"
              onChange={(e) => add(Array.from(e.target.files || []))}
            />
            <button
              disabled={busy}
              data-hint={'复制 MP4 到当前项目「' + p.title + '」的作品库'}
              onClick={() => file.current?.click()}
            >
              <Upload />
              {busy ? '正在导入' : '导入已有作品'}
            </button>
            <button onClick={() => act('open_folder', { place: 'exports' })}>
              <HardDrive />
              导出目录
            </button>
            <button className="primary" onClick={() => show('导出成片')}>
              导出当前项目
              <ArrowUpRight />
            </button>
          </div>
        </div>
        <div className="row board-tools">
          <div className="row">
            {[
              '',
              '定稿',
              '归档',
              '文件缺失',
              ...(pending.length || filter === '发布中与待接手' ? ['发布中与待接手'] : []),
            ].map((f) => (
              <button className={'tag ' + (filter === f ? 'active' : '')} key={f} onClick={() => index(f)}>
                {f || '全部作品'}
              </button>
            ))}
          </div>
          <div className="row">
            <select aria-label="作品项目" value={scope} onChange={(e) => select(e.target.value)}>
              <option value="">全部项目</option>
              {state.projects.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.title}
                </option>
              ))}
            </select>
            <Find label="搜索片名、文件或备注" q={q} set={search} />
          </div>
        </div>
        {film ? (
          <div className="film-grid">
            <div className="stack film-list scroll">
              {items.map((f) => (
                <button
                  className={'film-row ' + (film.id === f.id ? 'chosen' : '')}
                  key={f.id}
                  onClick={() => pick(f.id)}
                >
                  <div className="film-cover">
                    {f.imported ? (
                      <img src={'/film/' + f.project + '/' + f.id + '?thumb'} />
                    ) : f.cover ? (
                      <img src={'/media/' + f.project + '/' + f.cover + '?thumb'} />
                    ) : (
                      <FileVideo />
                    )}
                    <span>V{pad(f.version)}</span>
                  </div>
                  <div className="grow">
                    <strong className="ell">
                      {f.final && <Star />}
                      {title(f)}
                    </strong>
                    <small className="ell">
                      {f.available ? size(f) + ' · ' + f.duration.toFixed(2) + ' 秒' : '文件缺失'}
                    </small>
                    <small>
                      {f.importedBy === 'agent' ? 'AI 入库 · ' : f.imported ? '导入 · ' : ''}
                      {stamp(f)}
                    </small>
                    <PublicationDots
                      rows={reports.filter((t) => t.film === f.id && t.project === f.project)}
                    />
                  </div>
                </button>
              ))}
            </div>
            <section className="film-view stack">
              <div className="row">
                <h2 className="ell">{title(film)}</h2>
                <span className={film.final ? 'mint' : 'dim'}>
                  {film.final ? '★ 定稿' : 'V' + pad(film.version)}
                </span>
              </div>
              {film.available ? (
                <video
                  key={film.id}
                  src={'/film/' + film.project + '/' + film.id}
                  controls
                  preload="metadata"
                />
              ) : (
                <Empty>
                  <FileVideo />
                  文件已移动或删除，记录已保留。
                </Empty>
              )}
              <div className="row wrap">
                <span>
                  {size(film)}　·　{film.duration.toFixed(2)} 秒　·　{(film.bytes / 1048576).toFixed(1)} MB　
                  {film.count ? film.count + ' 镜' : ''}
                </span>
                <small>{stamp(film)}</small>
              </div>
              <div className="row wrap">
                <PublishButton
                  film={film}
                  open={(records, coverFirst) => publish({ film, records, coverFirst })}
                />
                <button onClick={() => edit({ label: title(film), note: film.note || '' })}>
                  <NotebookPen />
                  改名与备注
                </button>
                {!film.archived && (
                  <button
                    disabled={!film.available && !film.final}
                    onClick={async () => {
                      if (
                        !film.final &&
                        all.some((f) => f.project === film.project && f.final) &&
                        !(await ask(
                          '更换定稿版本？',
                          '原定稿会保留在作品库中，此版本将成为该项目的定稿。',
                          '更换定稿',
                        ))
                      )
                        return
                      await update({ final: !film.final })
                    }}
                  >
                    <CheckCheck />
                    {film.final ? '取消定稿' : '标记定稿'}
                  </button>
                )}
                <button
                  disabled={!film.available}
                  onClick={() => act('reveal', { project: film.project, export: film.id })}
                >
                  <FolderOpen />
                  定位文件
                </button>
                <button
                  onClick={async () => {
                    if (
                      film.archived ||
                      (await ask(
                        '归档此版本？',
                        '将从作品列表中移出，可随时在「归档」中恢复。磁盘上的 MP4 会保留。' +
                          (film.final ? '同时取消定稿标记。' : ''),
                        '归档版本',
                      ))
                    )
                      await update({ archived: !film.archived })
                  }}
                >
                  {film.archived ? <Undo2 /> : <Archive />}
                  {film.archived ? '恢复' : '归档'}
                </button>
              </div>
              {film.note && <blockquote>{film.note}</blockquote>}
              <div className="row">
                <small className="filepath">{film.path}</small>
                <button
                  className="icon"
                  aria-label="复制路径"
                  onClick={() =>
                    navigator.clipboard
                      .writeText(film.path)
                      .then(() => notify('路径已复制'))
                      .catch(() => notify('请选中路径复制'))
                  }
                >
                  <Copy />
                </button>
              </div>
              <button
                className="link"
                onClick={async () => {
                  if (p.id !== film.project) await act('switch_project', { project: film.project })
                  go('剪辑')
                }}
              >
                <Clapperboard />
                打开当前剪辑 · {film.projectTitle}
              </button>
            </section>
            {form && (
              <Overlay title="作品信息" onClose={() => edit(undefined)}>
                <Field name="展示名称" hint="保留原 MP4 文件名和保存位置。">
                  <input
                    value={form.label}
                    maxLength={100}
                    onChange={(e) => edit({ ...form, label: e.target.value })}
                  />
                </Field>
                <Field name="版本备注">
                  <textarea
                    placeholder="例如，第二版减弱了配乐，保留开头的环境声。"
                    rows={5}
                    value={form.note}
                    onChange={(e) => edit({ ...form, note: e.target.value })}
                  />
                </Field>
                <div className="end">
                  <button onClick={() => edit(undefined)}>取消</button>
                  <button className="primary" disabled={!form.label.trim()} onClick={() => update(form)}>
                    保存作品信息
                  </button>
                </div>
              </Overlay>
            )}
          </div>
        ) : (
          <Empty>
            <FileVideo />
            <h2>{all.length ? '没有符合条件的作品' : '第一部成片将在导出后出现'}</h2>
            <p>这里按项目保存每次导出的独立版本，可以回看、标记定稿或归档。</p>
            <button onClick={() => go('剪辑')}>
              <Clapperboard />
              回到剪辑
            </button>
          </Empty>
        )}
      </div>
      {publishing && (
        <PublishDesk
          key={publishing.film.id}
          film={
            all.find((f) => f.id === publishing.film.id && f.project === publishing.film.project) ||
            publishing.film
          }
          initialRecords={publishing.records}
          coverFirst={publishing.coverFirst}
          close={() => publish(undefined)}
        />
      )}
    </div>
  )
}
