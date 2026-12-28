import { useCallback, useEffect, useMemo, useState } from 'react'
import { Mic2, Check, Clapperboard, Disc3, ListMusic, Music2, Plus, RefreshCw, Save } from 'lucide-react'
import { asset, type Asset } from '../studio/types'
import { editMusic, planMusic, lyricLines, type MusicTimeline } from '../studio/music'
import { ReviewBar, UploadButton, useStudio } from './ui'
import { Mixer } from './music/Mixer'
import { SongPlayer } from './music/SongPlayer'
import { Timeline } from './music/Timeline'
import { ShotPlan } from './music/ShotPlan'
import { percentage, seconds } from './music/format'
import { AudioComposer, type AudioForm } from './music/AudioComposer'
import { audioLabels } from '../studio/audio-route'
import { RelyricResult } from './music/RelyricResult'
import { RelyricDesk } from './music/RelyricDesk'
import { rewriteForm, type RewriteForm } from './music/relyric-form'
import './music/music.css'

type Status = Awaited<ReturnType<typeof import('../studio/ace').inspectAce>>
const base = (m: MusicTimeline) => {
  const { previous, ...settings } = m
  return settings
}

// Drafts are scoped to one project in this tab and never reach localStorage.
type Session = {
  rewrite?: RewriteForm
  draft?: Draft
  form?: AudioForm
}
const sessions = new Map<string, Session>()
function projectSession(id: string) {
  const value = sessions.get(id) ?? {}
  sessions.delete(id)
  sessions.set(id, value)
  if (sessions.size > 8) sessions.delete(sessions.keys().next().value!)
  return value
}

type Draft = { mv: MusicTimeline; gain: number; saved: string }
export function MusicDesk() {
  const { p, act, read, state, show, go, ask } = useStudio()
  const candidates = p.assets.filter((a) => a.kind === 'audio' && !a.archived)
  const latest = state.jobs.find((j) => j.project === p.id && (j.action === 'music' || j.action === 'sound'))
  const busy = !!latest && ['running', 'queued'].includes(latest.state)
  const [choice, choose] = useState(p.mv ? p.music : (candidates[0]?.id ?? ''))
  const rewriting = choice === 'relyric'
  const [time, position] = useState(0)
  const [ace, status] = useState<Status>()
  const [session] = useState(() => projectSession(p.id))
  const [version, compose] = useState(0)
  const [draft, setDraft] = useState<Draft | undefined>(session.draft)
  const set = useCallback(
    (v: Draft | undefined) => {
      session.draft = v
      setDraft(v)
    },
    [session],
  )
  const [saving, save] = useState(false)
  const item = candidates.find((a) => a.id === choice)
  const main = !!(p.mv && item && p.music === item.id)
  const timed = item?.ace?.relyric?.timed || item?.ace?.lyrics
  const audition = useMemo(() => {
    if (!item?.ace?.relyric || main || !timed) return []
    try {
      return lyricLines(timed, item.duration)
    } catch {
      return []
    }
  }, [timed, item?.id, item?.duration, main])
  const mv = draft?.mv ?? p.mv
  const gain = draft?.gain ?? p.musicGain
  const snapshot = JSON.stringify([p.mv, p.music, p.musicGain])
  const conflict = draft && draft.saved !== snapshot
  const update = useCallback(
    (v: Partial<MusicTimeline>, next = gain) => {
      if (!mv) return
      set({ mv: { ...mv, ...v }, gain: next, saved: draft?.saved ?? snapshot })
    },
    [mv, gain, draft, snapshot, set],
  )
  const preview = useMemo(() => {
    if (!main || !mv) return {}
    try {
      const v = { ...p }
      editMusic(v, { ...base(mv), gain })
      try {
        return { plan: planMusic(v) }
      } catch (e) {
        return { error: (e as Error).message }
      }
    } catch (e) {
      return { error: (e as Error).message, invalid: true }
    }
  }, [p, mv, main, gain])
  async function inspect() {
    const result = await read('inspect_music', { project: p.id })
    if (result) status(result.ace)
  }
  useEffect(() => {
    void inspect()
  }, [p.id, latest?.state, state.config.ace])
  const goTo = (id: string) => {
    choose(id)
    position(0)
  }
  const startRewrite = async (target?: Asset, source?: string) => {
    if (target || (source && source !== session.rewrite?.source)) {
      if (
        (session.rewrite?.lyrics || session.rewrite?.brief) &&
        !(await ask('切换换词素材？', '将替换换词表单。已生成的歌曲和主音乐会保留。', '载入'))
      )
        return
      session.rewrite = rewriteForm(source, target)
    }
    goTo('relyric')
  }
  const variation = async () => {
    if (item?.ace?.relyric) return startRewrite(item)
    const song = item?.ace ?? item?.sound
    if (!song) return
    if (
      (session.form?.caption || session.form?.name || session.form?.lyrics) &&
      !(await ask(
        '载入这份创作记录？',
        '将替换当前的创作表单并留空种子。主音乐、时间轴和已有候选都会保留。',
        '载入记录',
      ))
    )
      return
    session.form = {
      name: song.name ?? '',
      caption: song.caption,
      provider: item?.sound ? 'sound' : 'ace',
      kind: item?.sound?.kind ?? (item?.ace?.lyrics ? 'vocals' : 'instrumental'),
      lyrics: item?.ace?.lyrics ?? '',
      duration: song.duration,
      seed: '',
      tempo: song.bpm ? String(Math.round(song.bpm)) : '',
    }
    compose((v) => v + 1)
    goTo('')
  }
  const service = ace?.service
  const detail = ace?.error
    ? '状态异常'
    : service?.busy
      ? '生成中'
      : service?.warming
        ? '预热中'
        : service?.local
          ? service.ready
            ? '本机已就绪'
            : '本机服务未就绪'
          : service
            ? '非本地 Flash'
            : ace?.installed
              ? '本机可用 · 未加载'
              : ace
                ? '未检测到 CLI'
                : '检查中…'
  const title = item ? (main ? '主音乐与时间轴' : '试听候选') : '创作音频'
  return (
    <div className="flow mv">
      <aside className="mv-rail">
        <header>
          <h3>
            <ListMusic /> 项目音频
          </h3>
          <small>{candidates.length}</small>
        </header>
        <div className="mv-actions">
          <button className={!item && !rewriting ? 'primary' : ''} onClick={() => goTo('')}>
            <Plus />
            创作
          </button>
          <UploadButton audio onDone={(a) => goTo(a.id)} label="导入音乐" />
          <button className="rw-entry" aria-pressed={rewriting} onClick={() => startRewrite()}>
            <Mic2 />
            原曲换词
          </button>
        </div>
        {latest && (
          <button
            className="mv-job"
            onClick={() =>
              latest.state === 'done' && candidates.some((a) => a.id === latest.result)
                ? goTo(latest.result!)
                : latest.state === 'done' && latest.music?.source
                  ? startRewrite(undefined, latest.music.source)
                  : show('任务队列')
            }
          >
            <span>
              {busy
                ? (latest.action === 'sound' ? 'Sound · ' : 'ACE · ') + percentage(latest.progress)
                : latest.state === 'done'
                  ? latest.music?.operation === 'analyze'
                    ? '查看唱句参考'
                    : latest.music?.operation === 'draft'
                      ? '查看新词'
                      : '试听最新候选'
                  : '查看音乐任务'}
            </span>
            <small>{latest.message}</small>
            {busy && <progress max={1} value={latest.progress} />}
          </button>
        )}
        <div className="scroll grow mv-list">
          {!candidates.length && (
            <small>导入已有音频，或选用 Sound 与本机 ACE。生成的候选会保存在项目中。</small>
          )}
          {candidates.map((a) => (
            <button
              className={'mv-entry ' + (choice === a.id ? 'picked' : '')}
              key={a.id}
              onClick={() => goTo(a.id)}
            >
              <Disc3 />
              <span className="grow">
                <strong className="ell">{a.name}</strong>
                <small>
                  {p.mv && a.id === p.music ? '主音乐 · ' : a.ace ? 'ACE · ' : a.sound ? 'Sound · ' : ''}
                  {seconds(a.duration)}
                </small>
              </span>
              {a.review === 'approved' && <Check />}
            </button>
          ))}
        </div>
        <div className="mv-aside stack">
          <div className="row">
            <span>ACE Music Flash</span>
            <button className="icon" aria-label="刷新 ACE 状态" onClick={inspect}>
              <RefreshCw />
            </button>
          </div>
          <small>{detail}</small>
          {service && !service.managed && <small>外部服务由你管理。拍摄前请在 ACE 停止推理服务。</small>}
          {p.mv && !main && (
            <button onClick={() => goTo(p.music)}>{draft ? '返回未保存时间轴' : '返回主音乐'}</button>
          )}
          <button className="link" onClick={() => show('工作目录')}>
            设置 CLI 路径
          </button>
        </div>
      </aside>
      {rewriting ? (
        <RelyricDesk memory={session} open={goTo} />
      ) : (
        <>
          <main className="work-area">
            <header className="mv-head">
              <h3>{title}</h3>
              {main && (
                <div className="row">
                  {draft && (
                    <button className="link" onClick={() => set(undefined)}>
                      撤销修改
                    </button>
                  )}
                  <button
                    className="primary"
                    disabled={!draft || !!conflict || saving || !!preview.invalid}
                    onClick={async () => {
                      if (!mv) return
                      save(true)
                      try {
                        if (await act('edit_music', { project: p.id, ...base(mv), gain }, '已保存音乐时间轴'))
                          set(undefined)
                      } finally {
                        save(false)
                      }
                    }}
                  >
                    <Save />
                    {draft ? '保存时间轴' : '已保存'}
                  </button>
                </div>
              )}
              {item && !main && (
                <button
                  className="primary"
                  onClick={async () => {
                    if (
                      (p.mv || p.music || draft) &&
                      !(await ask(
                        '更换主音乐？',
                        '将重置歌词、节拍和分轨设置，保留已有素材、分镜与剪点。',
                        '更换主音乐',
                      ))
                    )
                      return
                    if (
                      await act(
                        'edit_music',
                        { project: p.id, master: item.id },
                        '已设为主音乐，请试听并确认',
                      )
                    )
                      set(undefined)
                  }}
                >
                  <Music2 />
                  设为主音乐
                </button>
              )}
            </header>
            <div className="scroll grow mv-body">
              {conflict && (
                <p className="notice error">主音乐设置已更新。请先保留草稿内容，再撤销修改以读取新版本。</p>
              )}
              <div hidden={!!item}>
                <AudioComposer key={version} ace={ace} session={session} />
              </div>
              {item && (
                <div className="stack">
                  <SongPlayer
                    key={item.id}
                    item={item}
                    mv={main ? mv : undefined}
                    gain={main ? gain : 1}
                    time={time}
                    position={position}
                    lines={preview.plan?.lines ?? audition}
                  />
                  {item.sound && (
                    <details className="mv-info">
                      <summary>
                        ChatGPT Sound · {audioLabels[item.sound.kind]} · {item.sound.duration} 秒 · 种子{' '}
                        {item.sound.seed ?? '随机'}
                      </summary>
                      <p>{item.sound.caption}</p>
                      <small>{item.sound.continuation ? '已保留续作文件' : '仅保存了 WAV'}</small>
                      <button className="link" onClick={variation}>
                        载入创作记录
                      </button>
                    </details>
                  )}
                  {item.ace && (
                    <details className="mv-info">
                      <summary>
                        创作记录 · {item.ace.bpm ?? '—'} BPM · 种子 {item.ace.seed ?? '随机'}
                      </summary>
                      {item.ace.relyric && (
                        <>
                          <p>
                            原曲换词 · {asset(p, item.ace.relyric.source)?.name ?? '源素材已移除'} ·{' '}
                            {item.ace.relyric.key} · {item.ace.relyric.meter}
                          </p>
                          {!!item.ace.relyric.warnings.length && (
                            <small>有 {item.ace.relyric.warnings.length} 处唱句建议核对，请试听。</small>
                          )}
                        </>
                      )}
                      <p>{item.ace.caption}</p>
                      <p>{item.ace.lyrics}</p>
                      <button className="link" onClick={variation}>
                        {item.ace.relyric ? '载入换词记录，再唱一版' : '载入描述和歌词，再创一版'}
                      </button>
                    </details>
                  )}
                  <ReviewBar media={item} key={item.id} />
                  {main && mv && (
                    <>
                      <Timeline
                        key={item.id}
                        mv={mv}
                        change={update}
                        item={item}
                        time={time}
                        position={position}
                      />
                      <Mixer mv={mv} change={update} gain={gain} level={(n) => update({}, n)} />
                      <button
                        className="link"
                        onClick={async () => {
                          if (
                            await ask(
                              '退出 MV 混音？',
                              '恢复启用 MV 前的配乐。当前歌词、结构和分轨设置将清除，素材和镜头仍保留。',
                              '恢复原配乐',
                              true,
                            )
                          ) {
                            if (await act('leave_mv', { project: p.id }, '已恢复原配乐')) set(undefined)
                          }
                        }}
                      >
                        退出 MV 混音并恢复原配乐
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </main>
          <aside className="flow-detail">
            {main && mv ? (
              <ShotPlan
                mv={mv}
                change={update}
                dirty={!!draft}
                plan={preview.plan}
                error={preview.error}
                seek={position}
              />
            ) : item?.ace?.relyric ? (
              <RelyricResult item={item} lines={audition} time={time} seek={position} variation={variation} />
            ) : (
              <div className="scroll stack mv-steps">
                <h3>
                  <Clapperboard /> 从歌曲到 MV
                </h3>
                <strong>01　选定主音乐</strong>
                <p>先试听候选，再设为主音乐并审核通过。支持 WAV、FLAC、MP3、M4A、OGG 和 Opus。</p>
                <strong>02　安排切点</strong>
                <p>
                  用歌词、节拍或结构分段，预览将追加的分镜。已有 {p.shots.length} 镜会保留，完整编排可从空白
                  MV 项目开始。
                </p>
                <strong>03　拍摄与剪辑</strong>
                <p>逐镜编辑画面，绑定首帧或多参考。导出使用连续主音乐，镜头原声默认静音。</p>
                {p.shots.length > 0 && <button onClick={() => show('新建项目')}>新建空白 MV 项目</button>}
                {p.mv && <button onClick={() => go('剪辑')}>前往剪辑台</button>}
              </div>
            )}
          </aside>
        </>
      )}
    </div>
  )
}
