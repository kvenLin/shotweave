import type { Project, Shot } from '../studio/types'
import type { Acting } from '../studio/contracts'
import { directionNotes, facialActions, scales, skinStates, moves } from '../studio/acting'
import { linesOf } from '../studio/prep'
import { Field } from './ui'

export function ActingEditor({
  shot,
  project,
  change,
}: {
  shot: Shot
  project: Project
  change: (a: Acting | null) => void
}) {
  const a = shot.acting
  const beats = a?.beats ?? []
  const lines = linesOf(shot.dialogue).filter((l) => l.text)
  const roles = [...new Set([...(shot.roles || []), ...lines.map((l) => l.role).filter(Boolean)])]
  const set = (patch: Acting) => change({ ...a, ...patch })
  type Beat = (typeof beats)[number]
  const update = (i: number, patch: Partial<Beat>) =>
    set({ beats: beats.map((b, j) => (i === j ? { ...b, ...patch } : b)) })
  const options = (list: Record<string, string>) =>
    Object.entries(list).map(([key, label]) => (
      <option key={key} value={key}>
        {label}
      </option>
    ))
  const text = (
    k: 'intent' | 'motive' | 'scene' | 'propIn' | 'propOut' | 'blocking' | 'light',
    label: string,
  ) => (
    <Field key={k} name={label}>
      <input maxLength={180} value={a?.[k] ?? ''} onChange={(e) => set({ [k]: e.target.value })} />
    </Field>
  )
  return (
    <details className="direction-note acting-editor">
      <summary>真人表演与调度 · {a ? beats.length + ' 拍' : '可选'}</summary>
      <p>自动组装按说话顺序匹配人物。目的、动机和持物只供导演核对。英文动作会进入提示词，避免重复台词。</p>
      <div className="acting-grid">
        {text('intent', '人物目的与掩饰')}
        {text('motive', '运镜动机')}
        <Field name="景别">
          <select
            value={a?.scale ?? ''}
            onChange={(e) => set({ scale: (e.target.value as Acting['scale']) || undefined })}
          >
            <option value="">沿用画面描述</option>
            {options(scales)}
          </select>
        </Field>
        <Field name="写实肤质">
          <select
            value={a?.skin ?? ''}
            onChange={(e) => set({ skin: (e.target.value as Acting['skin']) || undefined })}
          >
            <option value="">沿用参考</option>
            {options(skinStates)}
          </select>
        </Field>
        <Field name="摄影机">
          <select
            value={a?.move ?? ''}
            onChange={(e) => set({ move: (e.target.value as Acting['move']) || undefined })}
          >
            <option value="">沿用画面描述</option>
            {Object.entries(moves).map(([key, [name]]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </Field>
        {text('scene', '场景标识 · 同场接戏检查')}
        {text('propIn', '入镜持物')}
        {text('propOut', '出镜持物')}
        {text('blocking', '走位与视线轴 · 英文')}
        {text('light', '主光方向 · 英文')}
        {lines.length > 1 && (
          <Field name="短暂打断上一句">
            <select
              value={a?.interrupt ?? ''}
              onChange={(e) => set({ interrupt: Number(e.target.value) || undefined })}
            >
              <option value="">自然轮换</option>
              {lines.map((l, i) =>
                i > 0 && l.role !== lines[i - 1].role ? (
                  <option key={i} value={i + 1}>
                    {i + 1} · {l.role} {l.text.slice(0, 12)}
                  </option>
                ) : null,
              )}
            </select>
          </Field>
        )}
      </div>
      {beats.map((b, i) => (
        <div className="acting-beat" key={i}>
          <div className="row">
            <b className="grow">第 {i + 1} 拍</b>
            <button className="link" onClick={() => set({ beats: beats.filter((_, j) => i !== j) })}>
              移除本拍
            </button>
          </div>
          <div className="acting-grid">
            <Field name="反应者">
              <input
                value={b.role}
                maxLength={32}
                list="acting-roles"
                onChange={(e) => update(i, { role: e.target.value })}
              />
            </Field>
            <Field name="触发对白">
              <select
                value={b.line ?? ''}
                onChange={(e) =>
                  update(i, { line: Number(e.target.value) || undefined, word: undefined, at: undefined })
                }
              >
                <option value="">按事件或秒数</option>
                {lines.map((l, j) => (
                  <option key={j} value={j + 1}>
                    {j + 1} · {l.role} {l.text.slice(0, 15)}
                  </option>
                ))}
              </select>
            </Field>
            {b.line ? (
              <Field name="触发词 · 原句片段">
                <input
                  value={b.word ?? ''}
                  maxLength={180}
                  onChange={(e) => update(i, { word: e.target.value })}
                />
              </Field>
            ) : (
              <Field name="触发秒数">
                <input
                  type="number"
                  step="0.1"
                  min={0}
                  max={30}
                  value={b.at ?? ''}
                  onChange={(e) =>
                    update(i, { at: e.target.value === '' ? undefined : Number(e.target.value) })
                  }
                />
              </Field>
            )}
            {(['event', 'gaze', 'action', 'breath', 'exit'] as const).map((key, j) => (
              <Field
                key={key}
                name={['触发事件', '视线落点', '可见动作', '气息与念法', '切出状态'][j] + ' · 英文'}
              >
                <input
                  maxLength={180}
                  value={b[key] ?? ''}
                  onChange={(e) => update(i, { [key]: e.target.value })}
                />
              </Field>
            ))}
          </div>
          <details>
            <summary>面部动作 · {b.au?.join('、') || '可选，最多三项'}</summary>
            <div className="row wrap">
              {(Object.keys(facialActions) as (keyof typeof facialActions)[]).map((k) => {
                const selected = b.au?.includes(k)
                return (
                  <button
                    key={k}
                    aria-pressed={!!selected}
                    className={selected ? 'tag active' : 'tag'}
                    disabled={!selected && b.au?.length === 3}
                    onClick={() =>
                      update(i, { au: selected ? b.au?.filter((x) => x !== k) : [...(b.au || []), k] })
                    }
                  >
                    {k} {facialActions[k][0]}
                  </button>
                )
              })}
            </div>
          </details>
        </div>
      ))}
      <datalist id="acting-roles">
        {roles.map((r) => (
          <option key={r} value={r} />
        ))}
      </datalist>
      {directionNotes(project, shot).map((t) => (
        <p key={t}>{t}</p>
      ))}
      <div className="row">
        <button
          disabled={beats.length >= 8}
          onClick={() => set({ beats: [...beats, { role: roles[0] || '' }] })}
        >
          添加表演节拍
        </button>
        {a && (
          <button className="link" onClick={() => change(null)}>
            清除本镜表演设计
          </button>
        )}
      </div>
    </details>
  )
}
