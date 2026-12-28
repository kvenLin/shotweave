import { memo, useState } from 'react'
import { ChevronRight, Clapperboard } from 'lucide-react'
import { asset, tc, type Mode } from '../../studio/types'
import { cutFrames, planMusic, type MusicTimeline } from '../../studio/music'
import { Field, useStudio } from '../ui'
import { seconds } from './format'

export const ShotPlan = memo(function ShotPlan({
  mv,
  change,
  dirty,
  plan,
  error,
  seek,
}: {
  mv: MusicTimeline
  change: (v: Partial<MusicTimeline>) => void
  dirty: boolean
  plan?: ReturnType<typeof planMusic>
  error?: string
  seek: (n: number) => void
}) {
  const { p, act, go, select } = useStudio()
  const [mode, set] = useState<Mode>('text'),
    [image, pick] = useState(''),
    [working, start] = useState(false)
  const approved = asset(p, p.music)?.review === 'approved'
  let frame = 0
  const starts = p.shots.map((s) => {
    const start = frame
    frame += cutFrames(s)
    return start
  })
  return (
    <>
      <div className="stack scroll grow">
        <header>
          <h3>
            <Clapperboard /> 分镜预览
          </h3>
          <small>24 fps</small>
        </header>
        <Field name="按什么切镜">
          <select
            value={mv.split}
            onChange={(e) => change({ split: e.target.value as MusicTimeline['split'] })}
          >
            <option value="beats">节拍与段落</option>
            <option value="lyrics">歌词行与段落</option>
            <option value="sections">音乐结构</option>
          </select>
        </Field>
        <Field
          name="全片英文画面描述"
          hint="留空按歌词和创意匹配本地场景，未匹配时用纸船示范。段落画面优先。"
        >
          <textarea
            value={mv.visual}
            maxLength={1000}
            rows={3}
            onChange={(e) => change({ visual: e.target.value })}
            placeholder="A white paper boat drifts along a winding stream at sunrise."
          />
        </Field>
        <Field name="镜头起始模式">
          <select value={mode} onChange={(e) => set(e.target.value as Mode)}>
            <option value="text">文生 · FL2VA</option>
            <option value="frames">首帧 · FL2VA</option>
            <option value="reference">多参考 · Ref2VA</option>
          </select>
        </Field>
        {mode !== 'text' && (
          <Field name="起始图片 · 生成分镜后可逐镜改">
            <select value={image} onChange={(e) => pick(e.target.value)}>
              <option value="">从本项目选择图片</option>
              {p.assets
                .filter((a) => a.kind === 'image' && !a.archived && a.review !== 'changes')
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
            </select>
          </Field>
        )}
        <label className="row left">
          <input type="checkbox" checked={mv.guide} onChange={(e) => change({ guide: e.target.checked })} />
          将主音乐切片送入 H3
        </label>
        <small>可选。仅常规单采，不适用于对白、潜变量续拍、重绘和桥接。不保证演唱口型同步。</small>
        {error ? (
          <div className="notice error">{error}</div>
        ) : (
          plan && (
            <>
              <div className="line" />
              <div className="row">
                <strong>待追加 {plan.shots.length} 镜</strong>
                <small>已编排 {seconds(plan.start / 24)}</small>
              </div>
              {!plan.shots.length && (
                <p className="notice">
                  {plan.start > plan.end
                    ? '已有画面长于主音乐，请缩短剪辑或使用空白 MV 项目。'
                    : '画面已覆盖整首歌曲。可在分镜中编辑镜头。'}
                </p>
              )}
              {plan.shots.map((s, i) => (
                <button
                  className="mv-shot"
                  key={s.start}
                  title={s.english}
                  onClick={() => seek(s.start / 24)}
                >
                  <span>
                    {String(i + 1 + p.shots.length).padStart(2, '0')}　{tc(s.start / 24)} – {tc(s.end / 24)}
                  </span>
                  <strong>{s.title}</strong>
                  <small>{s.description.split('。歌词')[0]}</small>
                </button>
              ))}
              {p.shots.map((s, i) => (
                <button
                  className="mv-shot existing"
                  key={s.id}
                  onClick={() => {
                    select(s.id)
                    go('分镜')
                  }}
                >
                  <span>
                    已有 {String(i + 1).padStart(2, '0')}　{tc(starts[i] / 24)}
                    {s.mv ? ' · ' + s.mv.section : ''}
                  </span>
                  <strong>{s.title}</strong>
                </button>
              ))}
            </>
          )
        )}
      </div>
      <footer className="stack">
        {!approved ? (
          <small>主音乐需先通过人工审核。</small>
        ) : (
          dirty && <small>请先保存时间轴，再写入分镜。</small>
        )}
        <button
          className="primary"
          disabled={!approved || working || dirty || !plan?.shots.length || (mode !== 'text' && !image)}
          onClick={async () => {
            start(true)
            try {
              const result = await act(
                'create_mv_shots',
                { project: p.id, mode, image: mode === 'text' ? undefined : image },
                '已追加分镜，尚未开始拍摄',
              )
              if (result) {
                select(result.shots[0])
                go('分镜')
              }
            } finally {
              start(false)
            }
          }}
        >
          追加 {plan?.shots.length ?? 0} 镜 <ChevronRight />
        </button>
      </footer>
    </>
  )
})
