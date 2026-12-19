import { useRef, useState } from 'react'
import { ScanLine, X } from 'lucide-react'
import { parts, type Pose } from '../studio/pose'
import type { inspectPose } from '../studio/pose-media'
import { indexAt } from '../studio/motion'
import { asset, type Asset } from '../studio/types'
import { qualities, videoSize } from '../studio/video'
import { useStudio, Field, media } from './ui'
import { Overlay } from './Overlay'
import { CopyText } from './Generator'

type Result = Awaited<ReturnType<typeof inspectPose>>
type Mark = NonNullable<Pose['marks']>[number]
export function PosePanel({ item, disabled }: { item: Asset; disabled?: boolean }) {
  const { p, s, show, read, act, state } = useStudio()
  const m = s.motion!
  const [open, setOpen] = useState(false)
  const history = s.takes.map((id) => asset(p, id)?.generation?.pose).find((x) => x?.take === item.id)
  const [pose, set] = useState<Pose>(() =>
    history
      ? {
          take: item.id,
          role: history.role,
          part: history.part,
          start: history.start,
          end: history.end,
          denoise: history.denoise,
          padding: history.padding,
          align: history.align,
          mix: history.mix ?? 1,
          beats: history.beats,
          pins: history.pins,
          marks: history.manualMarks ? history.marks : undefined,
        }
      : {
          take: item.id,
          role: m.people[0].role,
          part: 'body',
          start: m.start,
          end: m.end,
          align: 0.8,
          padding: 0.1,
          denoise: 0.5,
          mix: 1,
        },
  )
  const [frame, seek] = useState(m.start)
  const [busy, working] = useState(false)
  const [preview, display] = useState<Result>()
  const video = useRef<HTMLVideoElement>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const [draw, box] = useState<Mark>()
  const selected = m.people.find((x) => x.role === pose.role)
  const marks: Mark[] = pose.marks ?? selected?.marks ?? []
  const mark = marks.find((x) => x.frame === frame)
  const quality = qualities.find(
    (k) =>
      !(k === 'wide' && !['16:9', '9:16'].includes(p.ratio)) &&
      videoSize(p.ratio, k) === item.width + 'x' + item.height,
  )
  const opts = { project: p.id, shot: s.id, quality, pose }
  const active = state.jobs.some(
    (j) => j.action === 'video' && j.shot === s.id && ['queued', 'running'].includes(j.state),
  )
  function edit(patch: Partial<Pose>) {
    set((v) => ({ ...v, ...patch }))
    display(undefined)
  }
  function put(pos: Mark) {
    edit({ marks: [...marks.filter((v) => v.frame !== frame), pos].sort((a, b) => a.frame - b.frame) })
  }
  function go(value: number) {
    seek(value)
    if (video.current) video.current.currentTime = (indexAt(m, value) + 0.2) / 24
  }
  async function inspect(center?: number) {
    working(true)
    try {
      display(await read('inspect_pose', { ...opts, center }))
    } finally {
      working(false)
    }
  }
  async function submit() {
    working(true)
    try {
      const plan = await read('inspect_prompt', { ...opts, revision: preview?.report.revision })
      if (!plan || plan.revision !== preview?.report.revision) return
      if (
        await act(
          'generate_shot',
          { ...opts, kind: 'video', revision: plan.revision, expectedPrompt: plan.prompt },
          '已加入局部重绘队列，保留旧版与原声',
        )
      ) {
        setOpen(false)
        show('任务队列')
      }
    } finally {
      working(false)
    }
  }
  const pos = draw || mark
  const result = preview?.report
  const point = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const clamp = (v: number) => Math.max(0, Math.min(1, v))
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) }
  }
  const ai =
    '使用镜织 inspect_pose 检查项目 ' +
    p.id +
    ' 分镜 ' +
    s.id +
    ' 的动作。参数 ' +
    JSON.stringify({ quality, pose }) +
    '。看原片、角色和候选的对应帧，补 marks（倒置时补 angle）、必要的 pins 和 beats。复看低置信度帧和红色区域。仅按我的拍摄授权用相同 pose、quality 预览原文并入队，检查新版本画面与原声，不替我选片或审核。'
  return (
    <>
      {item.generation?.pose && (
        <small>
          已局部重绘 · {item.generation.pose.role} · {parts[item.generation.pose.part]} · 保留底片原声
        </small>
      )}
      {item.generation?.poseCheck && (
        <small>
          同帧关节可比 {item.generation.poseCheck.frames} / {item.generation.poseReport?.activeFrames} 帧
          {item.generation.poseCheck.samples > 0 &&
            ' · 中位偏差 ' +
              item.generation.poseCheck.beforePx +
              ' → ' +
              item.generation.poseCheck.afterPx +
              ' 像素'}
          。仅供复核。
        </small>
      )}
      {item.generation?.poseCheckFailed && <small className="warn">关节复核未完成，请手动对照。</small>}
      {!!item.generation?.poseReport?.weakFrames.length && (
        <small className="warn">
          关节不足，需复查原片帧 {item.generation.poseReport.weakFrames.join('、')}
        </small>
      )}
      <button onClick={() => setOpen(true)}>
        <ScanLine />
        姿态与局部重绘
      </button>
      {open && (
        <Overlay title="姿态与局部重绘" wide onClose={() => setOpen(false)}>
          <div className="motion-desk">
            <p>
              {s.title}　·　{item.name}　·　{item.width} × {item.height}　·　{m.frames} 帧
            </p>
            <fieldset className="pose-controls" disabled={busy}>
              <Field name="跟踪角色">
                <select
                  value={pose.role}
                  onChange={(e) =>
                    edit({ role: e.target.value, marks: undefined, pins: undefined, beats: undefined })
                  }
                >
                  {m.people.map((x) => (
                    <option key={x.role}>{x.role}</option>
                  ))}
                </select>
              </Field>
              <Field name="重绘区域">
                <select value={pose.part} onChange={(e) => edit({ part: e.target.value as Pose['part'] })}>
                  {Object.entries(parts).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </Field>
              <Field name="原片起帧">
                <input
                  type="number"
                  min={m.start}
                  max={m.end - 2}
                  value={pose.start}
                  onChange={(e) => edit({ start: +e.target.value })}
                />
              </Field>
              <Field name="结束帧（不含）">
                <input
                  type="number"
                  min={m.start + 2}
                  max={m.end}
                  value={pose.end}
                  onChange={(e) => edit({ end: +e.target.value })}
                />
              </Field>
              {(
                [
                  ['align', '姿态与对时', 0, 1],
                  ['denoise', 'H3 重绘强度', 0.1, 0.85],
                  ['padding', '遮罩扩边', 0.04, 0.35],
                  ['mix', '遮罩内 H3 占比', 0.1, 1],
                ] as const
              ).map(([key, title, min, max]) => (
                <Field key={key} name={title + ' · ' + Math.round(pose[key] * 100) + '%'}>
                  <input
                    type="range"
                    min={min}
                    max={max}
                    step=".01"
                    value={pose[key]}
                    onChange={(e) => edit({ [key]: +e.target.value })}
                  />
                </Field>
              ))}
            </fieldset>
            <details open={!marks.length} className="pose-editor">
              <summary>
                校正人物位置 · {marks.length} 个定位框
                {pose.beats?.length ? ' · ' + pose.beats.length + ' 个对时点' : ''}
                {pose.pins?.length ? ' · ' + pose.pins.length + ' 个关节标记' : ''}
              </summary>
              <p>
                拖动滑块选原片帧，在画面上拖框圈住一个人。头朝上为 0°，顺时针转到倒立为 180°，一整圈为
                360°。换位时跟着同一个人标记。
              </p>
              <div
                className="pose-crop"
                aria-label="角色定位画面"
                onPointerDown={(e) => {
                  if (busy || e.button !== 0) return
                  start.current = point(e)
                  e.currentTarget.setPointerCapture(e.pointerId)
                }}
                onPointerMove={(e) => {
                  const a = start.current
                  if (!a) return
                  const b = point(e)
                  box({
                    frame,
                    angle: mark?.angle || 0,
                    x: Math.min(a.x, b.x),
                    y: Math.min(a.y, b.y),
                    w: Math.abs(a.x - b.x),
                    h: Math.abs(a.y - b.y),
                  })
                }}
                onPointerUp={() => {
                  if (draw && draw.w >= 0.02 && draw.h >= 0.02) put(draw)
                  start.current = null
                  box(undefined)
                }}
                onPointerCancel={() => {
                  start.current = null
                  box(undefined)
                }}
              >
                <video muted ref={video} src={media(p, m.guide)} onLoadedMetadata={() => go(frame)} />
                {pos && (
                  <span
                    style={{
                      left: pos.x * 100 + '%',
                      top: pos.y * 100 + '%',
                      width: pos.w * 100 + '%',
                      height: pos.h * 100 + '%',
                    }}
                  />
                )}
              </div>
              <fieldset className="pose-timeline" disabled={busy}>
                <strong>{frame}</strong>
                <input
                  aria-label="原片帧号"
                  type="range"
                  min={m.start}
                  max={m.end - 1}
                  value={frame}
                  onChange={(e) => go(+e.target.value)}
                />
                <label>
                  角度{' '}
                  <input
                    type="number"
                    disabled={!mark}
                    min={-720}
                    max={720}
                    value={mark?.angle || 0}
                    onChange={(e) => mark && put({ ...mark, angle: +e.target.value })}
                  />
                </label>
                <button
                  aria-label="删除此定位框"
                  disabled={!mark}
                  onClick={() => edit({ marks: marks.filter((v) => v.frame !== frame) })}
                >
                  <X />
                </button>
              </fieldset>
              <div className="motion-tags">
                {marks.map((b) => (
                  <button key={b.frame} aria-pressed={frame === b.frame} onClick={() => go(b.frame)}>
                    {b.frame} · {b.angle || 0}°
                  </button>
                ))}
              </div>
            </details>
            <div className="row wrap">
              <button disabled={!marks.length || busy || !quality} onClick={() => inspect()}>
                {busy ? '处理中…' : '预览姿态与遮罩'}
              </button>
              <button disabled={!marks.length || busy || !quality} onClick={() => inspect(frame)}>
                查看 {frame} 帧附近
              </button>
              <button
                disabled={busy}
                onClick={() => edit({ marks: undefined, pins: undefined, beats: undefined })}
              >
                恢复自动跟踪
              </button>
              <small>CPU 预览 · 姿态为 0 时仅做遮罩重绘</small>
            </div>
            {!quality && <p className="warn">当前版本尺寸与原分镜不匹配，请选择原始 H3 候选。</p>}
            {preview && result && (
              <>
                <img
                  src={'data:image/png;base64,' + preview.image}
                  className="motion-sheet"
                  alt="引导骨架、原候选、拟重绘区域"
                />
                <p>
                  上排为动作引导，中排为候选和对时帧号，下排为校正底片。红色是拟重绘区域，平均占画面{' '}
                  {(result.meanArea * 100).toFixed(1)}%。
                </p>
                {result.weakFrames.length > 0 && (
                  <p className="warn">关节不足，请检查遮挡与错位 · {result.weakFrames.join('、')}</p>
                )}
                {result.blocked && <p className="warn">{result.blocked}</p>}
                {result.revision !== p.rev && <p className="warn">项目已更新，请重新预览。</p>}
              </>
            )}
            {disabled && <small>请先保存生成参数，并切回单镜模式。</small>}
            <div className="row wrap">
              <span>交给 AI 校正</span>
              <CopyText text={ai} />
              <button
                className="primary"
                disabled={
                  busy || disabled || active || !result || !!result.blocked || result.revision !== p.rev
                }
                onClick={submit}
              >
                生成重绘候选
              </button>
            </div>
            <small>
              使用当前分镜原文和参考，保留原声和已选版本。首次使用请到环境中心安装「动作修复 · RTMPose-M」。
            </small>
          </div>
        </Overlay>
      )}
    </>
  )
}
