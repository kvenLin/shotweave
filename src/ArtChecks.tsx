import { useState, useEffect } from 'react'
import { Check, ScanEye, Eye, RotateCcw, AlertTriangle, ArrowRight } from 'lucide-react'
import { type ArtInfo } from './ArtDesk'
import { errorLabels } from '../studio/art-model'
import { asset } from '../studio/types'
import { media, useStudio } from './ui'

const labels = {
  pass: '检查通过',
  pending: '待检查',
  fix: '需修正',
  uncertain: '需要复看',
  missing: '图片缺失',
}
export function ArtChecks({ info, shot }: { info: ArtInfo; shot: string }) {
  const { p, state, act, show, ask, select, notify } = useStudio()
  const [enabled, set] = useState(p.art!.autoCheck)
  const [limit, setLimit] = useState<number>(p.art!.retries)
  const [busy, lock] = useState(false)
  const [picked, pick] = useState('')
  const [note, write] = useState('')
  const [only, filter] = useState(false)
  const available = state.config.agent && p.rights.includes('generate_image') && p.rights.includes('read')
  const bound = info.shots.flatMap((s) =>
    s.checks.map((i) => ({ ...i, title: s.title, bound: true, attempt: 0 })),
  )
  const extras = info.candidates
    .filter((c) => !bound.some((b) => b.shot === c.shot && b.asset === c.asset))
    .map((c) => ({
      ...c,
      title: info.shots.find((s) => s.shot === c.shot)?.title || '项目候选',
      bound: false,
    }))
  const rows = [...bound, ...extras].filter((r) => !only || r.status !== 'pass')
  const key = (row: (typeof rows)[number]) => (row.shot || '') + ':' + row.asset
  const row =
    rows.find((i) => key(i) === picked) ||
    rows.find((i) => i.shot === shot && i.status !== 'pass') ||
    rows.find((i) => i.shot === shot) ||
    rows[0]
  useEffect(() => write(''), [row?.shot, row?.asset])
  const a = row && asset(p, row.asset)
  const current = info.revision === p.rev
  const save = async () => {
    if (
      enabled &&
      !(await ask(
        '开启出图后检查？',
        '工作台直接生成后，将图片预览、相关定妆对照及本镜要求交给 Codex。' +
          (limit ? '每张原图最多额外生成 ' + limit + ' 次，可能消耗生图额度。' : '只检查，不额外生图。'),
        '确认设置',
      ))
    )
      return
    await act(
      'art_options',
      { project: p.id, autoCheck: enabled, retries: enabled ? limit : 0 },
      '检查设置已更新',
    )
  }
  const run = async () => {
    if (
      !(await ask(
        '检查当前图片？',
        '将这张图片与最多四张相关定妆对照图的预览、镜头要求和美术设定交给 Codex。检查通过后，已排队的拍摄可能自动继续。本次手动检查不会重画。',
        '开始检查',
      ))
    )
      return
    lock(true)
    const result = await act('art_check', {
      project: p.id,
      revision: info.revision,
      asset: row.asset,
      shot: row.shot,
    })
    if (result) notify(labels[result.row.verdict as keyof typeof labels])
    lock(false)
  }
  const manual = async () => {
    if (
      !(await ask(
        '确认已经看过原图？',
        '将留下本人复核记录，符合条件的拍摄将自动续排。其他人工审核要求仍然保留。',
        '记录复核',
      ))
    )
      return
    if (
      await act(
        'art_manual',
        { project: p.id, revision: info.revision, asset: row.asset, shot: row.shot, evidence: note },
        '已记录本人复核',
      )
    )
      write('')
  }
  return (
    <section className="art-checks">
      <div className="art-options">
        <div className="row wrap">
          <label className="row">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => {
                set(e.target.checked)
                if (!e.target.checked) setLimit(0)
              }}
            />
            直接出图后自动检查
          </label>
          <select
            aria-label="每张图额外返工"
            disabled={!enabled}
            value={limit}
            onChange={(e) => setLimit(Number(e.target.value))}
          >
            <option value={0}>只检查，不返工</option>
            <option value={1}>最多返工 1 次</option>
            <option value={2}>最多返工 2 次</option>
          </select>
          <div className="grow" />
          <button
            disabled={
              busy ||
              !current ||
              (!available && enabled) ||
              (p.art!.autoCheck === enabled && p.art!.retries === limit)
            }
            onClick={save}
          >
            保存检查设置
          </button>
        </div>
        <small>适用于工作台「立即生成」。未知结果不重试，返工保留原图。对话领取的任务由原会话检查。</small>
        {!available && (
          <button className="link" onClick={() => show('AI 接入')}>
            使用 Codex 视觉分析需启用生图权限 <ArrowRight />
          </button>
        )}
      </div>
      <div className="row wrap">
        <strong>
          实发参考 {bound.length}　·　其他候选 {extras.length}
        </strong>
        <div className="grow" />
        <label className="row">
          <input
            type="checkbox"
            checked={only}
            onChange={(e) => {
              filter(e.target.checked)
              write('')
            }}
          />
          仅看待处理
        </label>
      </div>
      {!row ? (
        <div className="art-empty">
          <ScanEye />
          <b>{only ? '当前没有待处理图片' : '还没有候选或绑定的静帧'}</b>
          <span>生成图片或为分镜选择参考图后，在这里按镜头检查。</span>
          <button onClick={() => show('生图任务')}>查看生图任务</button>
        </div>
      ) : (
        <div className="art-audit">
          <div className="art-picks">
            {rows.map((r) => (
              <button
                key={key(r)}
                disabled={busy}
                aria-pressed={key(r) === key(row)}
                onClick={() => {
                  pick(key(r))
                  write('')
                }}
              >
                <img src={media(p, r.asset, true)} alt="" loading="lazy" />
                <span className="ell">
                  {r.title}
                  <small className={'art-status ' + r.status}>
                    {r.bound ? '实发' : r.attempt ? '返工 ' + r.attempt : '候选'} · {labels[r.status]}
                  </small>
                </span>
              </button>
            ))}
          </div>
          <div className="art-result" key={key(row)}>
            <a target="_blank" rel="noreferrer" href={media(p, row.asset)} title="打开原图">
              <img src={media(p, row.asset)} alt={a?.name} />
            </a>
            <div className="row">
              <b className="grow ell">{a?.name}</b>
              <strong className={'art-status ' + row.status}>{labels[row.status]}</strong>
            </div>
            {row.review && (
              <div className="art-notes">
                <small>
                  {row.review.actor === 'human' ? '本人复核' : 'AI 检查'} ·{' '}
                  {new Date(row.review.at).toLocaleString()}
                </small>
                <p>{row.review.evidence}</p>
                {!!row.review.issues.length && (
                  <b className="warn">
                    <AlertTriangle />
                    {row.review.issues.map((i) => errorLabels[i]).join('、')}
                  </b>
                )}
                {row.review.fix && <p>{row.review.fix}</p>}
              </div>
            )}
            <div className="row wrap">
              <button className="primary" disabled={busy || !current || !available || !a} onClick={run}>
                {row.review ? <RotateCcw /> : <ScanEye />}
                {busy ? '检查中…' : row.review ? '重新检查' : '检查图片'}
              </button>
              <button
                onClick={() => {
                  if (row.shot) select(row.shot!)
                  show('生图任务')
                }}
              >
                生图任务
                <ArrowRight />
              </button>
            </div>
            {(row.status === 'pending' || row.status === 'uncertain') && (
              <details className="art-manual">
                <summary>
                  <Eye />
                  本人已查看原图
                </summary>
                <p>核对人物、站位、道具接触和光影后，写下实际看到的依据。</p>
                <textarea
                  aria-label="本人复核依据"
                  maxLength={600}
                  value={note}
                  onChange={(e) => write(e.target.value)}
                />
                <button onClick={manual} disabled={busy || !current || note.trim().length < 4}>
                  <Check />
                  记录本人复核
                </button>
              </details>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
