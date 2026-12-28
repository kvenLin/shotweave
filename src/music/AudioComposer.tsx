import { useEffect, useState } from 'react'
import { Cloud, Cpu, Music2, Radio, Sparkles, RefreshCw, Waves, Mic2 } from 'lucide-react'
import {
  aceReady,
  audioKinds,
  audioLabels,
  selectAudio,
  type AudioKind,
  type Provider,
} from '../../studio/audio-route'
import type { SoundStatus } from '../../studio/codex-sound'
import { Field, useStudio } from '../ui'

export type AudioForm = {
  name: string
  caption: string
  lyrics: string
  duration: number
  seed: string
  tempo: string
  kind: AudioKind
  provider: Provider
}
type Props = {
  ace?: Awaited<ReturnType<typeof import('../../studio/ace').inspectAce>>
  session: { form?: AudioForm }
}
const icons = { instrumental: Music2, vocals: Mic2, effect: Waves, ambience: Radio }
const examples = {
  instrumental: '清晨的水面，竹木打击乐与柔和的电钢琴，轻盈而有推进感，纯器乐',
  vocals: '描述嗓音、演唱情绪、乐器与编曲走向',
  effect: '近处两声清脆的金属碰撞，第二声略轻，室外短尾音',
  ambience: '远处的松林风声，近处溪水流动，平缓连续，适合循环',
}
const providers = [
  ['auto', '自动选择', Sparkles],
  ['sound', 'ChatGPT Sound', Cloud],
  ['ace', '本机 ACE', Cpu],
] as const

export function AudioComposer({ ace, session }: Props) {
  const { p, act, read, show, state } = useStudio()
  const [form, set] = useState<AudioForm>(
    () =>
      session.form ?? {
        name: '',
        caption: '',
        lyrics: '',
        duration: 30,
        seed: '',
        tempo: '',
        kind: 'instrumental',
        provider: 'auto',
      },
  )
  const { name, caption, lyrics, duration, seed, tempo, provider, kind } = form
  const patch = (fields: Partial<AudioForm>) => set((current) => ({ ...current, ...fields }))
  const [sound, status] = useState<SoundStatus>()
  const [checking, probe] = useState(false)
  const [sending, send] = useState(false)
  useEffect(() => {
    session.form = form
  }, [session, form])
  const route = selectAudio(
    { kind, provider, duration },
    {
      ace: { allowed: true, ready: aceReady(ace) },
      sound: { allowed: true, ready: sound?.ready },
    },
  )
  const cloud = route.provider === 'sound'
  const fx = kind === 'effect' || kind === 'ambience'
  const singing = kind === 'vocals'
  const busy = state.jobs.some(
    (j) =>
      j.project === p.id &&
      j.action === (cloud ? 'sound' : 'music') &&
      ['queued', 'running'].includes(j.state),
  )
  const disabled =
    checking ||
    sending ||
    busy ||
    !route.ready ||
    !caption.trim() ||
    (!cloud && !ace) ||
    (singing && !lyrics.trim())
  async function check() {
    probe(true)
    try {
      const result = await read('inspect_music', { project: p.id, checkSound: true })
      status(result?.sound ?? { ready: false, detail: '连接检查未完成。' })
      return result?.sound?.ready === true
    } finally {
      probe(false)
    }
  }
  return (
    <form
      className="mv-compose stack"
      onSubmit={async (e) => {
        e.preventDefault()
        if (disabled) return
        const formElement = e.currentTarget
        send(true)
        try {
          // Never turn a button labelled Sound into a local GPU dispatch.
          // Show the new recommendation before accepting another click.
          if (cloud && provider === 'auto' && !sound) {
            if (!(await check()) || !formElement.isConnected || session.form !== form) return
          }
          const common = {
            project: p.id,
            name: name.trim() || undefined,
            caption,
            duration,
            seed: seed === '' ? undefined : +seed,
            bpm: fx || tempo === '' ? undefined : +tempo,
          }
          await act(
            route.tool,
            cloud ? { ...common, kind } : { ...common, lyrics: singing ? lyrics : '' },
            cloud ? '已加入 Sound 队列，完成后可在左侧试听' : '已加入本机队列，完成后可在左侧试听',
          )
        } finally {
          send(false)
        }
      }}
    >
      <div className="mv-purpose" role="group" aria-label="音频用途">
        {audioKinds.map((k) => {
          const Icon = icons[k]
          return (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => patch({ kind: k })}>
              <Icon />
              {audioLabels[k]}
            </button>
          )
        })}
      </div>
      <section className="mv-picker">
        <div className="mv-provider" role="group" aria-label="生成工具">
          {providers.map(([key, label, Icon]) => (
            <button
              type="button"
              key={key}
              aria-pressed={provider === key}
              onClick={() => patch({ provider: key })}
            >
              <Icon />
              {label}
            </button>
          ))}
        </div>
        <div className="mv-route" data-ready={route.ready} role="status">
          <strong>{cloud ? 'ChatGPT Sound' : 'ACE Music Flash'}</strong>
          <small>{route.reason}</small>
        </div>
        {provider !== 'ace' && (
          <div className="row wrap mv-probe">
            <small>
              {checking
                ? '正在检查 Sound 连接…'
                : sound?.detail || '通过已登录的 Codex 使用 Sound，生成时会校验连接。'}
            </small>
            <button type="button" className="link" disabled={checking || sending} onClick={check}>
              <RefreshCw />
              检测 Sound
            </button>
          </div>
        )}
        {!cloud && ace && !aceReady(ace) && (
          <button type="button" className="link" onClick={() => show('工作目录')}>
            设置 ACE 路径
          </button>
        )}
      </section>
      <Field name="候选名称 · 可选">
        <input
          maxLength={80}
          value={name}
          onChange={(e) => patch({ name: e.target.value })}
          placeholder="例如，晨光 · 木琴版"
        />
      </Field>
      <Field
        name={fx ? '声音描述' : '音乐描述'}
        hint={
          '仅使用原创或已获授权的内容。' +
          (fx ? '描述声源、距离、出现时间和空间感。' : '描述风格、乐器、节奏与情绪变化。')
        }
      >
        <textarea
          required
          rows={3}
          maxLength={1600}
          value={caption}
          onChange={(e) => patch({ caption: e.target.value })}
          placeholder={examples[kind]}
        />
      </Field>
      {singing && (
        <Field name="原创歌词" hint="仅用于本机 ACE。切换到其他用途时保留草稿，不发送歌词。">
          <textarea
            required
            rows={5}
            maxLength={12000}
            value={lyrics}
            onChange={(e) => patch({ lyrics: e.target.value })}
            placeholder={'[Verse]\n在这里写下主歌\n\n[Chorus]\n在这里写下副歌'}
          />
        </Field>
      )}
      <div className="mv-params">
        <Field name="目标秒数">
          <input
            required
            type="number"
            min={0.1}
            max={600}
            step={0.1}
            value={duration || ''}
            onChange={(e) => patch({ duration: +e.target.value })}
          />
        </Field>
        {!fx && (
          <Field name="BPM">
            <input
              type="number"
              min={40}
              max={240}
              placeholder="自动"
              value={tempo}
              onChange={(e) => patch({ tempo: e.target.value })}
            />
          </Field>
        )}
        <Field name="随机种子">
          <input
            type="number"
            min={0}
            max={4294967295}
            value={seed}
            placeholder="随机"
            onChange={(e) => patch({ seed: e.target.value })}
          />
        </Field>
      </div>
      <div className="mv-footer">
        <small>
          {cloud
            ? '提交后将声音描述、用途和生成参数发给 ChatGPT Sound，可能使用账号额度。不上传项目素材。'
            : '与 H3 共用本机显卡，按顺序生成。'}
        </small>
        <button className="primary" disabled={disabled}>
          {cloud ? <Cloud /> : <Music2 />}
          {busy ? '任务进行中' : sending ? '提交中…' : cloud ? '用 Sound 生成' : '加入生成队列'}
        </button>
      </div>
    </form>
  )
}
