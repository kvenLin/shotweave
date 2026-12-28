import { useRef, useState } from 'react'
import { Clock3, Plus, Trash2 } from 'lucide-react'
import { tc, type Asset } from '../../studio/types'
import { lyricStamp, writeLrc, type MusicTimeline } from '../../studio/music'
import { Field, useStudio } from '../ui'
import { downloadText, fileTitle } from './files'
import { seconds } from './format'

export function Timeline({
  mv,
  change,
  item,
  time,
  position,
}: {
  mv: MusicTimeline
  change: (v: Partial<MusicTimeline>) => void
  item: Asset
  time: number
  position: (n: number) => void
}) {
  const { p, read, notify, ask } = useStudio()
  const input = useRef<HTMLInputElement>(null)
  const importLyrics = async (file: File) => {
    try {
      if (file.size > 96000) throw Error('歌词文件过大，请选择 24,000 字以内的 UTF-8 文本')
      const lyrics = (await file.text()).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
      if (!lyrics.trim() || lyrics.length > 24000 || /[\u0000\uFFFD]/.test(lyrics))
        throw Error('请检查歌词长度和 UTF-8 编码')
      if (
        mv.lyrics.trim() &&
        !(await ask('替换当前歌词？', '文件将载入时间轴草稿，保存后才会写入项目。', '载入歌词'))
      )
        return
      change({ lyrics })
      notify('已载入歌词草稿，请试听打点并保存时间轴')
    } catch (e) {
      notify((e as Error).message)
    }
  }
  const exportLyrics = () => {
    try {
      const content = writeLrc(mv.lyrics, item.duration)
      if (!content.trim()) throw Error('没有可导出的歌词行')
      downloadText(fileTitle(item.name.replace(/\.[^.]+$/, '')) + '.lrc', content)
    } catch (e) {
      notify((e as Error).message)
    }
  }
  const [estimating, estimate] = useState(false)
  const [suggestion, suggest] = useState<{ bpm: number; offset: number }>()
  const at = +Math.min(time, item.duration - 0.001).toFixed(3)
  const add = () =>
    change({
      sections: [...mv.sections, { at, label: '乐段 ' + (mv.sections.length + 1) }].sort(
        (a, b) => a.at - b.at,
      ),
    })
  const patch = (i: number, key: 'at' | 'label' | 'english', value: string | number) =>
    change({ sections: mv.sections.map((s, k) => (k === i ? { ...s, [key]: value } : s)) })
  const stamp = () => {
    const field = document.getElementById('mv-lyrics') as HTMLTextAreaElement
    const index = mv.lyrics.lastIndexOf('\n', field.selectionStart - 1) + 1
    const after = mv.lyrics.slice(index).replace(/^\[\d+:\d+(?:\.\d+)?\]/, '')
    const label = lyricStamp(at)
    const pos = after.indexOf('\n')
    change({ lyrics: mv.lyrics.slice(0, index) + label + after })
    requestAnimationFrame(() => {
      field.focus()
      const caret = index + label.length + (pos < 0 ? after.length : pos + 1)
      field.setSelectionRange(caret, caret)
    })
  }
  return (
    <section className="mv-block stack">
      <header>
        <h3>
          <Clock3 /> 节拍与歌词
        </h3>
        <button
          disabled={estimating}
          onClick={async () => {
            estimate(true)
            try {
              const result = await read('inspect_music', { project: p.id, asset: item.id })
              if (result?.estimate) suggest(result.estimate)
              else if (result) notify('节拍不够明显，请手动设置 BPM 和第一拍')
            } finally {
              estimate(false)
            }
          }}
        >
          {estimating ? '分析中…' : '估算节拍'}
        </button>
      </header>
      {suggestion && (
        <div className="notice row wrap">
          <span>
            估算 {suggestion.bpm} BPM · 首拍 {seconds(suggestion.offset)}，请试听核对
          </span>
          <button
            onClick={() => {
              change({ bpm: suggestion.bpm, offset: suggestion.offset })
              suggest(undefined)
            }}
          >
            采用估算
          </button>
        </div>
      )}
      <div className="mv-params">
        <Field name="速度 BPM">
          <input
            type="number"
            value={mv.bpm || ''}
            min={40}
            max={240}
            step={0.1}
            onChange={(e) => change({ bpm: +e.target.value })}
          />
        </Field>
        <Field name="第一拍（秒）">
          <input
            type="number"
            min={0}
            max={60}
            step={0.01}
            value={mv.offset}
            onChange={(e) => change({ offset: +e.target.value })}
          />
        </Field>
        <Field name="每镜拍数">
          <input
            type="number"
            min={1}
            max={64}
            disabled={mv.split !== 'beats'}
            value={mv.beats || ''}
            onChange={(e) => change({ beats: +e.target.value })}
          />
        </Field>
      </div>
      <div className="row wrap">
        <label htmlFor="mv-lyrics">歌词文本或 LRC</label>
        <button className="link" onClick={stamp}>
          给光标所在行标记 {seconds(at)}
        </button>
      </div>
      <textarea
        id="mv-lyrics"
        rows={5}
        maxLength={24000}
        value={mv.lyrics}
        placeholder={'[Verse]\n[00:00.00]第一句\n[00:04.50]下一句'}
        onChange={(e) => change({ lyrics: e.target.value })}
      />
      <div className="row wrap">
        <input
          ref={input}
          type="file"
          hidden
          accept=".lrc,.txt,text/plain"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (file) void importLyrics(file)
          }}
        />
        <div className="row">
          <button onClick={() => input.current?.click()}>导入 LRC / TXT</button>
          <button onClick={exportLyrics} disabled={!mv.lyrics.trim()}>
            导出 LRC
          </button>
        </div>
        <small>未打点的歌词按区间估排，导出含估排时间。</small>
      </div>
      <small>支持 UTF-8 文本和 [Verse]、[Chorus] 段落标签。可在试听时逐行打点。</small>
      <header>
        <h3>音乐结构</h3>
        <button
          onClick={add}
          disabled={
            mv.sections.length >= 300 ||
            mv.sections.some((s) => Math.round(s.at * 24) === Math.round(at * 24))
          }
        >
          <Plus />在 {seconds(at)} 分段
        </button>
      </header>
      {mv.sections.map((s, i) => (
        <div key={i} className="mv-mark">
          <button className="link" onClick={() => position(s.at)}>
            {tc(s.at)}
          </button>
          <input
            type="number"
            min={0}
            step={0.01}
            aria-label={'第 ' + (i + 1) + ' 段起点'}
            value={s.at}
            onChange={(e) => patch(i, 'at', +e.target.value)}
          />
          <input
            aria-label={'第 ' + (i + 1) + ' 段名称'}
            maxLength={60}
            placeholder="主歌 / 副歌"
            value={s.label}
            onChange={(e) => patch(i, 'label', e.target.value)}
          />
          <button
            className="icon"
            aria-label={'移除第 ' + (i + 1) + ' 段'}
            onClick={() => change({ sections: mv.sections.filter((x) => x !== s) })}
          >
            <Trash2 />
          </button>
          <input
            aria-label={'第 ' + (i + 1) + ' 段画面'}
            placeholder="本段英文画面描述，可选"
            maxLength={1000}
            value={s.english ?? ''}
            onChange={(e) => patch(i, 'english', e.target.value)}
          />
        </div>
      ))}
    </section>
  )
}
