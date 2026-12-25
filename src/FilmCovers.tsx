import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Crop, Download, Image as ImageIcon, RotateCcw, Scaling, WandSparkles } from 'lucide-react'
import {
  chosenCover,
  coverSlot,
  ratioFor,
  biliRatios,
  type BiliRatio,
  coverSizes,
  coverUrl,
  sites,
  type Channel,
  type CoverChoice,
  type CoverRatio,
  type Draft,
  type Framing,
  type Post,
} from '../studio/publication'
import type { LibraryItem } from '../studio/types'
import { api, useStudio } from './ui'
import './film-covers.css'

const clamp = (n: number) => Math.max(0, Math.min(1, n))
const centered = (c: Channel, biliRatio?: BiliRatio): Framing => ({
  ratio: ratioFor(c, biliRatio),
  x: 0.5,
  y: 0.5,
  zoom: 1,
})
function bounds(img: HTMLImageElement, f: Framing) {
  const [w, h] = coverSizes[f.ratio]
  const fit = Math.max(w / img.naturalWidth, h / img.naturalHeight) * f.zoom
  const dx = img.naturalWidth * fit - w,
    dy = img.naturalHeight * fit - h
  return { w, h, dx, dy, fit }
}
function paint(canvas: HTMLCanvasElement, img: HTMLImageElement, f: Framing) {
  const { w, h, dx, dy, fit } = bounds(img, f)
  const ctx = canvas.getContext('2d')!
  canvas.width = w
  canvas.height = h
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, (dx * f.x) / fit, (dy * f.y) / fit, w / fit, h / fit, 0, 0, w, h)
}
async function loadImage(project: string, id: string) {
  const img = new Image()
  img.src = coverUrl(project, id)
  try {
    await img.decode()
  } catch {
    throw Error('无法读取原封面，请重新选择图片')
  }
  return img
}
export async function renderCover(
  film: LibraryItem,
  original: string,
  framing: Framing,
): Promise<CoverChoice> {
  const canvas = document.createElement('canvas')
  paint(canvas, await loadImage(film.project, original), framing)
  for (const quality of [0.94, 0.88, 0.8]) {
    const jpeg = canvas.toDataURL('image/jpeg', quality).split(',')[1]
    if (!jpeg || jpeg.length > 2796200) continue
    const saved = await api('publish_cover', { project: film.project, film: film.id, jpeg })
    return { id: saved.cover, original, framing }
  }
  throw Error('图片过大，请换一张图')
}
export function BiliFormats({
  film,
  draft,
  ratio,
  select,
  update,
  busy,
  working,
}: Pick<Props, 'film' | 'draft' | 'update' | 'busy' | 'working'> & {
  ratio: BiliRatio
  select: (ratio: BiliRatio) => void
}) {
  const { notify } = useStudio()
  const main = chosenCover(draft, 'bilibili'),
    wide = draft.covers?.bilibiliWide
  const adaptMain = !!main && ratio === '4:3' && draft.covers?.bilibili?.framing?.ratio !== '4:3'
  const target: BiliRatio | undefined =
    adaptMain || (wide && !main) ? '4:3' : main && !wide ? '16:9' : undefined
  const copy = () =>
    working(async () => {
      if (!target) return
      const original = main ? draft.covers?.bilibili?.original || main : wide?.original || wide?.id
      if (!original) return
      const value = await renderCover(film, original, centered('bilibili', target))
      update({ covers: { ...draft.covers, [coverSlot('bilibili', target)]: value } })
      select(target)
      notify('已从原图裁出 ' + target + '，请核对人物和文字位置')
    })
  return (
    <div className="bili-formats">
      <div className="art-heading">
        <b>B站封面</b>
        {target ? (
          <button className="link" disabled={busy} onClick={copy}>
            <Crop />
            {adaptMain ? '裁成 4:3' : '补一张 ' + target}
          </button>
        ) : (
          <small>{main && wide ? '两版独立保存，一次投稿' : '每次生成所选比例，可从原图补另一版'}</small>
        )}
      </div>
      <div>
        {biliRatios.map((r) => {
          const id = chosenCover(draft, 'bilibili', r)
          const stored = draft.covers?.[coverSlot('bilibili', r)]?.framing?.ratio
          return (
            <button
              key={r}
              aria-label={'B站 ' + r}
              disabled={busy}
              aria-pressed={ratio === r}
              onClick={() => select(r)}
            >
              {id ? (
                <img alt="" src={coverUrl(film.project, id)} />
              ) : (
                <i style={{ aspectRatio: r.replace(':', '/') }} />
              )}
              <span>
                {r} · {r === '4:3' ? '首页推荐' : '个人空间'}
                <small>
                  {id && !stored
                    ? draft.covers?.[coverSlot('bilibili', r)]
                      ? '已选图片'
                      : '共用原图'
                    : stored && stored !== r
                      ? '已有 ' + stored + ' · 可重新裁切'
                      : coverSizes[r].join(' × ')}
                </small>
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
export function ReviewCover({ project, post }: { project: string; post: Post }) {
  if (post.channel === 'bilibili' && post.coverWide)
    return (
      <div className="bili-review">
        {post.cover && <ReviewImage project={project} post={post} />}
        <ReviewImage project={project} post={{ ...post, cover: post.coverWide }} wide />
      </div>
    )
  return <ReviewImage project={project} post={post} />
}
function ReviewImage({ project, post, wide }: { project: string; post: Post; wide?: boolean }) {
  const [size, measure] = useState('')
  if (!post.cover)
    return (
      <small>
        <ImageIcon />
        平台默认封面
      </small>
    )
  const src = coverUrl(project, post.cover)
  return (
    <a
      className="art-review"
      href={src}
      download={
        sites[post.channel].short +
        (post.channel === 'bilibili' ? (wide ? '-16x9' : '-列表') : '') +
        '-封面.jpg'
      }
    >
      <img
        alt={sites[post.channel].short + (wide ? '个人空间' : '') + '投稿封面'}
        src={src}
        onLoad={(e) => measure(e.currentTarget.naturalWidth + ' × ' + e.currentTarget.naturalHeight)}
      />
      <span>
        {post.channel === 'bilibili' && (wide ? '个人空间 · ' : '首页推荐 · ')}
        {size}
        <small>
          <Download />
          保存该版封面
        </small>
      </span>
    </a>
  )
}
type Props = {
  film: LibraryItem
  biliRatio: BiliRatio
  draft: Draft
  channel?: Channel
  choose: (c: Channel) => void
  update: (v: Partial<Draft>) => void
  working: (task: () => Promise<void>) => Promise<void>
  busy: boolean
}
export function FilmCovers({ film, draft, channel, choose, update, working, busy, biliRatio }: Props) {
  const { notify } = useStudio()
  const [editing, edit] = useState(false)
  const common = draft.cover
  const slots = draft.channels.filter((c) => draft.covers?.[coverSlot(c, biliRatio)] === undefined)
  const set = (c: Channel, value?: CoverChoice | null) => {
    update({ covers: { ...draft.covers, [coverSlot(c, biliRatio)]: value } })
    edit(false)
  }
  useEffect(() => edit(false), [channel, biliRatio])
  if (!draft.channels.length) return null
  if (!channel) {
    const adapt = () =>
      working(async () => {
        if (!common) return
        const result = { ...draft.covers }
        for (const c of slots)
          result[coverSlot(c, biliRatio)] = await renderCover(film, common, centered(c, biliRatio))
        update({ covers: result })
        notify('已按平台居中裁切，请检查人物与文字位置')
      })
    return (
      <div className="art-group">
        <div className="art-heading">
          <b>平台封面</b>
          {common && slots.length > 0 ? (
            <button
              className="link"
              disabled={busy}
              onClick={adapt}
              title="只裁切仍在共用的封面，保留单独设置的版本"
            >
              <WandSparkles />
              一键适配 {slots.length} 张
            </button>
          ) : (
            <small>点平台单独设置</small>
          )}
        </div>
        <div className="art-grid">
          {draft.channels.map((c) => {
            const id = chosenCover(draft, c, biliRatio)
            return (
              <button
                className="art-tile"
                key={c}
                disabled={busy}
                aria-label={'设置' + sites[c].short + '封面'}
                onClick={() => choose(c)}
              >
                {id ? <img alt="" src={coverUrl(film.project, id)} /> : <ImageIcon />}
                <span>
                  {sites[c].short}
                  <small>
                    {!id ? '默认' : draft.covers?.[coverSlot(c, biliRatio)] ? '单独' : '共用'} ·{' '}
                    {draft.covers?.[coverSlot(c, biliRatio)]?.framing?.ratio || ratioFor(c, biliRatio)}
                  </small>
                </span>
              </button>
            )
          })}
        </div>
      </div>
    )
  }
  const custom = draft.covers?.[coverSlot(channel, biliRatio)]
  const current = chosenCover(draft, channel, biliRatio)
  const ratio = ratioFor(channel, biliRatio)
  const original = custom?.original || current
  return (
    <div className="art-group">
      <div className="art-heading">
        <b>{sites[channel].short}封面</b>
        <small>
          建议 {ratio} · {coverSizes[ratio].join(' × ')}
        </small>
      </div>
      <div className="art-options">
        {current ? (
          <img src={coverUrl(film.project, current)} alt={sites[channel].short + '封面预览'} />
        ) : (
          <ImageIcon />
        )}
        <div>
          <b>{!current ? '由平台选取' : custom ? '已单独设置' : '跟随共用封面'}</b>
          <small>{current ? '可在成片下方换图或截帧' : '在成片下方上传图片或截帧'}</small>
        </div>
        {current && (
          <button disabled={busy} onClick={() => edit(!editing)}>
            <Crop />
            {editing ? '取消裁切' : '调整裁切'}
          </button>
        )}
        {custom !== undefined && (
          <button disabled={busy} className="link" onClick={() => set(channel)}>
            {channel === 'bilibili' && biliRatio === '16:9' ? '移除个人空间封面' : '恢复共用封面'}
          </button>
        )}
        {current && !(channel === 'bilibili' && biliRatio === '16:9') && (
          <button disabled={busy} className="link" onClick={() => set(channel, null)}>
            用平台默认
          </button>
        )}
      </div>
      {editing && original && (
        <Framer
          key={original + channel + ratio}
          fixed={channel === 'bilibili'}
          original={original}
          film={film}
          initial={
            custom?.framing && (channel !== 'bilibili' || custom.framing.ratio === ratio)
              ? custom.framing
              : centered(channel, biliRatio)
          }
          busy={busy}
          apply={(value) => working(async () => set(channel, await renderCover(film, original, value)))}
        />
      )}
    </div>
  )
}
function Framer({
  fixed,
  film,
  initial,
  original,
  busy,
  apply,
}: {
  fixed: boolean
  film: LibraryItem
  initial: Framing
  original: string
  busy: boolean
  apply: (f: Framing) => void
}) {
  const [value, set] = useState(initial)
  const [image, show] = useState<HTMLImageElement>()
  const [error, fail] = useState('')
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ x: number; y: number; from: Framing } | undefined>(undefined)
  useEffect(() => {
    let active = true
    loadImage(film.project, original).then(
      (img) => {
        if (active) show(img)
      },
      (e) => {
        if (active) fail(e.message)
      },
    )
    return () => {
      active = false
    }
  }, [original, film.project])
  useEffect(() => {
    if (image && canvas.current) paint(canvas.current, image, value)
  }, [image, value])
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!image || !drag.current || busy || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    const { from, x, y } = drag.current
    const { dx, dy, w, h } = bounds(image, from)
    const area = e.currentTarget.getBoundingClientRect()
    set({
      ...from,
      x: dx > 0 ? clamp(from.x - ((e.clientX - x) * w) / area.width / dx) : 0.5,
      y: dy > 0 ? clamp(from.y - ((e.clientY - y) * h) / area.height / dy) : 0.5,
    })
  }
  return (
    <div className="art-framer">
      <div className="art-stage">
        <canvas
          aria-label="拖动调整封面构图"
          ref={canvas}
          onPointerDown={(e) => {
            if (!busy) {
              drag.current = { x: e.clientX, y: e.clientY, from: value }
              e.currentTarget.setPointerCapture(e.pointerId)
            }
          }}
          onPointerMove={move}
          onLostPointerCapture={() => {
            drag.current = undefined
          }}
        />
      </div>
      <div className="art-controls">
        <small>
          <Scaling />
          拖动画面调整构图
        </small>
        <div className="art-ratios">
          {(fixed ? [initial.ratio] : (Object.keys(coverSizes) as CoverRatio[])).map((ratio) => (
            <button
              key={ratio}
              disabled={busy}
              aria-pressed={ratio === value.ratio}
              onClick={() => set({ ...value, ratio })}
            >
              {ratio}
            </button>
          ))}
        </div>
        {(['zoom', 'x', 'y'] as const).map((k) => (
          <label key={k}>
            {k === 'zoom' ? '缩放' : k === 'x' ? '水平' : '垂直'}
            <input
              disabled={busy}
              type="range"
              min={k === 'zoom' ? 1 : 0}
              max={k === 'zoom' ? 3 : 1}
              step=".01"
              value={value[k]}
              onChange={(e) => set({ ...value, [k]: Number(e.target.value) })}
            />
          </label>
        ))}
        <small>{error || coverSizes[value.ratio].join(' × ') + ' px'}</small>
        <div className="art-actions">
          <button disabled={busy} onClick={() => set({ ...value, x: 0.5, y: 0.5, zoom: 1 })}>
            <RotateCcw />
            居中
          </button>
          <button className="primary" disabled={!image || busy} onClick={() => apply(value)}>
            应用裁切
          </button>
        </div>
      </div>
    </div>
  )
}
