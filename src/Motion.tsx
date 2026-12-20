import { useEffect, useRef, useState } from 'react'
import { ScanLine, Plus, X } from 'lucide-react'
import { asset, takeNumber } from '../studio/types'
import type { MotionInput, MotionCheck } from '../studio/motion'
import { beatError, beatPlan, phases, phaseLabels, type Beat } from '../studio/action-timing'
import type { analyzeMotion, inspectMotion } from '../studio/motion-media'
import { useStudio, Field, Modal, media } from './ui'
import { CopyText } from './Generator'
import { Overlay } from './Overlay'
import { PosePanel } from './Pose'
import './motion.css'

type Scan = Awaited<ReturnType<typeof analyzeMotion>>
type Result = Awaited<ReturnType<typeof inspectMotion>>
const picture = (r: Scan | Result) => 'data:image/png;base64,' + r.image

export function MotionDesk() {
  const { p, show, select, go, read, act } = useStudio()
  const videos = p.assets.filter((a) => a.kind === 'video' && !a.archived && a.review !== 'changes')
  const [source, pick] = useState(videos.find((v) => !v.parent && !v.generation)?.id || videos[0]?.id || '')
  const [start, from] = useState(0),
    [end, to] = useState(0)
  const [scan, setScan] = useState<Scan>()
  const [busy, setBusy] = useState(false)
  const [cut, choose] = useState({ start: 0, end: 0 }),
    [wide, setWide] = useState(false)
  const [people, cast] = useState<MotionInput['people']>([])
  const [mode, route] = useState<MotionInput['mode']>('auto')
  const [action, describe] = useState('')
  const [beats, setBeats] = useState<Beat[]>([])
  const [foreground, setForeground] = useState<MotionInput['foreground']>()
  const invalid = beatError({ ...cut, beats, foreground, people, mode })
  function selectRange(start: number, end: number) {
    if (scan && start === cut.start && end === cut.end) return
    choose({ start, end })
    setBeats([])
    setForeground(undefined)
    describe('')
  }
  const total = Math.round((asset(p, source)?.duration || 0) * 24)
  const stop = end || Math.min(start + 1440, total)
  async function analyze(offset = 0) {
    setBusy(true)
    const next: Scan = await read('analyze_motion', { project: p.id, source, start, end: stop, offset })
    if (next) {
      setScan(next)
      selectRange(next.report.shots[offset].start, next.report.shots[offset].end)
    }
    setBusy(false)
  }
  async function add() {
    setBusy(true)
    const result = await act(
      'prepare_motion',
      {
        project: p.id,
        revision: scan?.report.revision,
        source,
        ...cut,
        wide,
        people,
        mode,
        english: action,
        beats,
        foreground,
      },
      '已追加动作分镜，原镜头保留',
    )
    setBusy(false)
    if (result) {
      select(result.shot)
      show('')
      go('视频生成')
    }
  }
  const length = cut.end - cut.start
  return (
    <Modal title="动作拆镜" wide>
      {!videos.length ? (
        <div className="motion-box">
          <h3>先导入原片或动作示范</h3>
          <p>逐镜提取无声动作视频和起落画面，原片与已选版本均保留。</p>
          <button className="primary" onClick={() => show('素材库')}>
            打开素材库
          </button>
        </div>
      ) : (
        <div className="motion-desk">
          <fieldset disabled={busy} className="motion-fields">
            <Field name="项目视频">
              <select
                value={source}
                onChange={(e) => {
                  pick(e.target.value)
                  from(0)
                  to(0)
                  setScan(undefined)
                  cast([])
                }}
              >
                {videos.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field name="起帧">
              <input
                type="number"
                min={0}
                max={total - 3}
                value={start}
                onChange={(e) => {
                  from(+e.target.value)
                  setScan(undefined)
                }}
              />
            </Field>
            <Field name="止帧（不含）">
              <input
                type="number"
                min={start + 3}
                max={total}
                value={end || ''}
                placeholder={String(stop)}
                onChange={(e) => {
                  to(+e.target.value)
                  setScan(undefined)
                }}
              />
            </Field>
            <button
              className="primary"
              disabled={stop - start > 1440 || stop - start < 3}
              onClick={() => analyze()}
            >
              <ScanLine />
              {busy ? '处理中…' : '分析切点'}
            </button>
          </fieldset>
          <small>全片 {total} 帧 · 24 fps · 每次分析最多 60 秒。快速摇镜和闪白可能误切，可手动微调。</small>
          <details className="motion-box">
            <summary>交给已连接的 AI 自动拆镜、绑定角色</summary>
            <CopyText
              display
              text={
                '使用镜织处理项目 ' +
                p.id +
                ' 的视频 ' +
                source +
                '，区间 [' +
                start +
                ', ' +
                stop +
                ')，24 fps。先查 pending_work 和 get_cast。用 analyze_motion 分页看图，核实真实切点和 wipes，遮满时可拆拍。按人和造型跨镜匹配，缺图从清晰单人位置裁取。用 prepare_motion 逐镜写入 people、换位前后 marks、keyframes、原片帧号 beats、前景方向 foreground、英文分阶段动作和远景 focus。检查 inspect_prompt 返回的 actionBeats。按我的拍摄授权入队，生成后 inspect_motion 比较接触前后和远景，逐条听原声并写入评片意见。保留原版，不代审。'
              }
            />
          </details>
          {scan && (
            <>
              <div className="row">
                <strong className="grow">找到 {scan.report.shots.length} 段 · 每行一镜</strong>
                <button
                  disabled={busy || !scan.report.offset}
                  onClick={() => analyze(scan.report.offset - 5)}
                >
                  上一页
                </button>
                <button
                  disabled={busy || scan.report.next === undefined}
                  onClick={() => analyze(scan.report.next)}
                >
                  下一页
                </button>
              </div>
              <div className="motion-strip">
                <img src={picture(scan)} alt="每行一镜，按原片时间顺序抽取的起势、运动峰值和收势" />
                <div>
                  {scan.report.shots.slice(scan.report.offset, scan.report.offset + 5).map((v, i) => (
                    <button
                      key={v.start}
                      aria-pressed={v.start === cut.start && v.end === cut.end}
                      onClick={() => {
                        selectRange(v.start, v.end)
                      }}
                    >
                      <strong>
                        {scan.report.offset + i + 1} · {v.dynamic ? '动作' : '平稳'}
                      </strong>
                      <small>
                        {v.start}–{v.end - 1} 帧
                      </small>
                    </button>
                  ))}
                </div>
              </div>
              <div className="motion-fields">
                <Field name="拍摄方式">
                  <select value={mode} onChange={(e) => route(e.target.value as MotionInput['mode'])}>
                    <option value="auto">自动选择</option>
                    <option value="reference">多参考</option>
                    <option value="frames" disabled={!!people.length || !!beats.length || !!foreground}>
                      首尾帧
                    </option>
                  </select>
                </Field>
                <Field name="本镜起帧">
                  <input
                    type="number"
                    value={cut.start}
                    onChange={(e) => choose({ ...cut, start: +e.target.value })}
                  />
                </Field>
                <Field name="止帧（不含）">
                  <input
                    type="number"
                    value={cut.end}
                    onChange={(e) => choose({ ...cut, end: +e.target.value })}
                  />
                </Field>
                <label className="row">
                  <input type="checkbox" checked={wide} onChange={(e) => setWide(e.target.checked)} />
                  远景人物
                </label>
              </div>
              <div className="row">
                <strong className="grow">角色与造型</strong>
                <button
                  disabled={people.length >= 6 || mode === 'frames'}
                  onClick={() => cast([...people, { role: '' }])}
                >
                  <Plus />
                  角色
                </button>
              </div>
              <datalist id="motion-cast">
                {p.cast?.map((v) => (
                  <option key={v.role} value={v.role} />
                ))}
              </datalist>
              {people.map((v, i) => {
                const update = (delta: Partial<typeof v>) =>
                  cast(people.map((r, j) => (i === j ? { ...r, ...delta } : r)))
                return (
                  <div className="motion-person" key={i}>
                    <input
                      list="motion-cast"
                      value={v.role}
                      placeholder={'S' + (i + 1) + ' 角色名'}
                      aria-label="角色名"
                      onChange={(e) => update({ role: e.target.value })}
                    />
                    <input
                      value={v.look || ''}
                      placeholder="造型（可选）"
                      aria-label="造型"
                      onChange={(e) => update({ look: e.target.value || undefined })}
                    />
                    <select
                      aria-label="单人造型图"
                      value={v.portrait || ''}
                      onChange={(e) => update({ portrait: e.target.value || undefined })}
                    >
                      <option value="">自动匹配定妆或同造型参考</option>
                      {p.assets
                        .filter((a) => a.kind === 'image' && !a.archived && a.review !== 'changes')
                        .map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                    </select>
                    <button
                      className="icon"
                      aria-label="移除角色"
                      onClick={() => cast(people.filter((_, j) => i !== j))}
                    >
                      <X />
                    </button>
                  </div>
                )
              })}
              <Field name="英文动作与运镜（可选）">
                <input
                  value={action}
                  placeholder="按 S1、S2 顺序描述起势、接触和反应"
                  onChange={(e) => describe(e.target.value)}
                />
              </Field>
              {scan.report.wipes
                .filter((w) => w.end >= cut.start && w.start < cut.end)
                .map((w) => (
                  <div className="wipe-tip" key={w.split}>
                    <strong>
                      短暂全暗 · {w.start}–{w.end - 1} 帧
                    </strong>
                    <span>核对是否遮满。建议在第 {w.split} 帧衔接，前镜止于遮挡，后镜揭开再出招。</span>
                  </div>
                ))}
              {mode !== 'frames' && length >= 3 && length <= 360 && cut.start >= 0 && cut.end <= total && (
                <BeatEditor
                  key={source + cut.start + '-' + cut.end}
                  src={media(p, source)}
                  {...cut}
                  beats={beats}
                  update={setBeats}
                  foreground={foreground}
                  flow={setForeground}
                />
              )}
              {invalid && <p className="warn">{invalid}</p>}
              <div className="row">
                <small className="grow">
                  {length < 3 || length > 360
                    ? '请将单镜控制在 3 至 360 帧内'
                    : length + ' 帧 · ' + (length / 24).toFixed(2) + ' 秒 · 追加新镜，不自动选片'}
                </small>
                <button
                  className="primary"
                  disabled={
                    busy ||
                    !!invalid ||
                    length < 3 ||
                    length > 360 ||
                    cut.start < 0 ||
                    cut.end > total ||
                    people.some((p) => !p.role.trim())
                  }
                  onClick={add}
                >
                  准备本镜参考
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  )
}

function BeatEditor({
  src,
  start,
  end,
  beats,
  update,
  foreground,
  flow,
}: {
  src: string
  start: number
  end: number
  beats: Beat[]
  update: (v: Beat[]) => void
  foreground: MotionInput['foreground']
  flow: (v: MotionInput['foreground']) => void
}) {
  const video = useRef<HTMLVideoElement>(null)
  const [at, seek] = useState(start)
  const [open, toggle] = useState(!!beats.length || !!foreground)
  function sync() {
    if (video.current?.readyState) video.current.currentTime = (at + 0.5) / 24
  }
  useEffect(sync, [at, open])
  const tagged = beats.some((b) => b.frame === at)
  return (
    <details className="motion-box beat-editor" open={open} onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>动作节拍 · {beats.length ? beats.length + ' 个定位点' : '逐帧标注发力、接触与落地'}</summary>
      {open && (
        <>
          <div className="beat-inspector">
            <video ref={video} src={src} muted playsInline preload="auto" onLoadedMetadata={sync} />
            <div className="motion-desk">
              <Field name="前景横移">
                <select
                  value={foreground || ''}
                  onChange={(e) => flow((e.target.value as MotionInput['foreground']) || undefined)}
                >
                  <option value="">不指定</option>
                  <option value="left">← 从右向左</option>
                  <option value="right">→ 从左向右</option>
                </select>
              </Field>
              <small>只标画面中掠过的前景，例如柱子或树干。</small>
              <button
                disabled={tagged || beats.length >= 6}
                onClick={() =>
                  update(
                    [
                      ...beats,
                      {
                        frame: at,
                        phase: beats.length ? ('contact' as const) : ('windup' as const),
                        english: '',
                      },
                    ].sort((a, b) => a.frame - b.frame),
                  )
                }
              >
                <Plus />
                {tagged ? '已标注' : '标记第 ' + at + ' 帧'}
              </button>
            </div>
          </div>
          <div className="beat-seek">
            <button disabled={at <= start} aria-label="前一帧" onClick={() => seek(at - 1)}>
              −
            </button>
            <input
              aria-label="原片定位"
              type="range"
              min={start}
              max={end - 1}
              value={at}
              onChange={(e) => seek(+e.target.value)}
            />
            <button disabled={at >= end - 1} aria-label="后一帧" onClick={() => seek(at + 1)}>
              ＋
            </button>
            <strong>{at} 帧</strong>
          </div>
          <small>最多 6 个节拍。按原片帧号定位，自动换算为动作引导时间。先写出手人，区分打中与闪过。</small>
          {beats.map((b) => {
            const edit = (change: Partial<Beat>) =>
              update(beats.map((v) => (v === b ? { ...b, ...change } : v)))
            return (
              <div className="beat-row" key={b.frame}>
                <button aria-pressed={b.frame === at} onClick={() => seek(b.frame)}>
                  {b.frame}
                </button>
                <select
                  aria-label={'节拍类型 ' + b.frame}
                  value={b.phase}
                  onChange={(e) => edit({ phase: e.target.value as Beat['phase'] })}
                >
                  {phases.map((k) => (
                    <option key={k} value={k}>
                      {phaseLabels[k]}
                    </option>
                  ))}
                </select>
                <input
                  aria-label={'节拍动作 ' + b.frame}
                  value={b.english}
                  maxLength={140}
                  placeholder="英文动作，如 S1 ducks under the kick"
                  onChange={(e) => edit({ english: e.target.value })}
                />
                <button
                  className="icon"
                  aria-label={'移除节拍 ' + b.frame}
                  onClick={() => update(beats.filter((v) => v !== b))}
                >
                  <X />
                </button>
              </div>
            )
          })}
        </>
      )}
    </details>
  )
}

function Risks({ report }: { report: MotionCheck }) {
  return (
    <div>
      {report.flags.length ? (
        report.flags.map((f, i) => (
          <p className="warn" key={i}>
            {(f.frame / 24).toFixed(2)}s · {f.reason}
          </p>
        ))
      ) : (
        <p>未触发自动提示，仍需核对招式与身份。</p>
      )}
    </div>
  )
}
export function MotionStatus({ disablePose = false }: { disablePose?: boolean } = {}) {
  const { p, s, read, inspect } = useStudio()
  const [take, choose] = useState(''),
    [result, show] = useState<Result>(),
    [busy, setBusy] = useState(false)
  const item = asset(
    p,
    (s.takes.includes(take) && take) ||
      s.take ||
      s.takes.find((id) => asset(p, id)?.motionSource) ||
      s.takes[0],
  )
  const m = item?.motionSource ?? s.motion
  if (!m) return null
  async function view(center?: number) {
    setBusy(true)
    const next = await read('inspect_motion', { project: p.id, shot: s.id, take: item?.id, center })
    setBusy(false)
    if (next) show(next)
  }
  return (
    <section className="motion-box">
      <strong>{m.route}</strong>
      <p>
        原片 {m.start}–{m.end - 1} 帧 · 引导 {m.frames} 帧
      </p>
      <button className="link" onClick={() => inspect(m.guide)}>
        查看无声动作引导
      </button>
      {m.foreground && <small>前景 {m.foreground === 'left' ? '← 从右向左' : '→ 从左向右'}</small>}
      {beatPlan(m).map((b) => (
        <button className="beat-link" key={b.frame} disabled={busy || !item} onClick={() => view(b.frame)}>
          <strong>
            {phaseLabels[b.phase]} · {b.frame} 帧
          </strong>
          <small>引导 {b.seconds.toFixed(2)}s</small>
          <span>{b.english}</span>
        </button>
      ))}
      {m.wipes?.map((w) => (
        <button disabled={busy || !item} key={w.split} onClick={() => view(w.split)}>
          核对遮挡 · 原片 {w.split} 帧
        </button>
      ))}
      {m.people.map((r, i) => (
        <p key={i}>
          S{i + 1}　{r.role} {r.look}　
          {r.portrait ? (
            <button className="link" onClick={() => inspect(r.portrait!)}>
              造型图
            </button>
          ) : (
            '缺少单人图'
          )}
        </p>
      ))}
      {item && (
        <>
          <select aria-label="动作对照版本" value={item.id} onChange={(e) => choose(e.target.value)}>
            {s.takes.map((id) => (
              <option key={id} value={id}>
                V{takeNumber(s, id)} · {asset(p, id)?.name}
              </option>
            ))}
          </select>
          <button className="link" onClick={() => inspect(item.id)}>
            查看未剪候选与原声
          </button>
          {item.motionError && <p className="warn">{item.motionError}</p>}
          {item.motionCheck && <Risks report={item.motionCheck} />}
          <button disabled={busy} onClick={() => view()}>
            <ScanLine />
            对照关键动作
          </button>
          {s.motion?.guide === m.guide && s.mode === 'reference' && m.people.length > 0 && (
            <PosePanel item={item} key={item.id + '-' + m.guide} disabled={disablePose} />
          )}
        </>
      )}
      {result && (
        <Overlay title="动作对照" wide onClose={() => show(undefined)}>
          <p>上排为动作引导，下排为候选。选择原片帧号，连看前后动作{m.focus ? '并放大标记区域' : ''}。</p>
          <div className="motion-tags">
            <button disabled={busy} onClick={() => view()}>
              全镜
            </button>
            {m.keyframes.map((f) => (
              <button
                disabled={busy}
                key={f}
                aria-pressed={result.report.center === f}
                onClick={() => view(f)}
              >
                {m.beats?.filter((b) => b.frame === f).map((b) => phaseLabels[b.phase] + ' ')}
                {f}
              </button>
            ))}
          </div>
          <MotionZoom key={result.report.center + '-' + result.report.takeFrames.join(',')} result={result} />
          {item && (item.duration * 24) / (m.end - m.start) <= 16 && (
            <details className="motion-replay">
              <summary>按原片时长预览候选 · {((m.end - m.start) / 24).toFixed(2)} 秒</summary>
              <video
                key={item.id}
                src={media(p, item.id)}
                playsInline
                muted
                loop
                controls
                preload="metadata"
                onLoadedMetadata={(e) => {
                  e.currentTarget.playbackRate = (e.currentTarget.duration * 24) / (m.end - m.start)
                }}
              />
              <small>静音循环播放，仅调整预览速度，保留未剪素材。</small>
            </details>
          )}
          <Risks report={result.report.check} />
          <p>自动提示依据运动、构图与标记区域的颜色变化，不能确认人脸或代替审片。</p>
        </Overlay>
      )}
    </section>
  )
}

function MotionZoom({ result }: { result: Result }) {
  const { sourceFrames, takeFrames } = result.report
  const index = sourceFrames.findIndex((f) => f === result.report.center)
  const [at, pick] = useState(index >= 0 ? index : Math.floor(sourceFrames.length / 2))
  const count = sourceFrames.length
  const url = picture(result)
  return (
    <>
      <div className="motion-columns">
        <img className="motion-sheet" alt="上排引导下排候选" src={url} />
        <div>
          {sourceFrames.map((frame, i) => (
            <button
              key={i}
              aria-label={'放大候选第 ' + takeFrames[i] + ' 帧'}
              aria-pressed={i === at}
              onClick={() => pick(i)}
              onMouseEnter={() => pick(i)}
            >
              {frame}
            </button>
          ))}
        </div>
      </div>
      <div className="motion-zoom">
        {['引导 · 对应原片 ' + sourceFrames[at] + ' 帧', '候选 · ' + takeFrames[at] + ' 帧'].map(
          (label, i) => (
            <div key={i}>
              <div
                style={{
                  backgroundImage: 'url(' + url + ')',
                  backgroundSize: count * 100 + '% 200%',
                  backgroundPosition: (100 * at) / Math.max(1, count - 1) + '% ' + i * 100 + '%',
                  aspectRatio: Math.min(380, Math.floor(2000 / count)) + ' / 210',
                }}
              />
              <small>{label}</small>
            </div>
          ),
        )}
      </div>
    </>
  )
}
