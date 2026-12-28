import { Download, Mic2, NotebookPen } from 'lucide-react'
import { lyricStamp, type Lyric } from '../../studio/music'
import { asset, type Asset } from '../../studio/types'
import { media, useStudio } from '../ui'
import { downloadText, fileTitle } from './files'

export function RelyricResult({
  item,
  lines,
  time,
  seek,
  variation,
}: {
  item: Asset
  lines: Lyric[]
  time: number
  seek: (n: number) => void
  variation: () => void
}) {
  const { p } = useStudio()
  const song = item.ace!
  const trace = song.relyric!
  const active = lines.findLastIndex((l) => l.at <= time + 0.001)
  const name = fileTitle(song.name || item.name)
  const original = asset(p, trace.source)
  return (
    <div className="scroll stack rw-aside">
      <section className="rw-latest stack">
        <h3>
          <Mic2 />
          换词候选
        </h3>
        <small>原曲 · {original?.name ?? '源素材已移除'}</small>
        {trace.direction && <p>{trace.direction.persona}</p>}
        <div className="row rw-wrap">
          <a className="rw-save" href={media(p, item.id)} download={name + '.wav'}>
            <Download />
            下载 WAV
          </a>
          <button
            className="link"
            onClick={() => downloadText(name + (trace.timed ? '.lrc' : '.txt'), trace.timed || song.lyrics)}
          >
            <Download />
            {trace.timed ? '参考 LRC' : '保存歌词'}
          </button>
        </div>
        <button onClick={variation}>修改唱词或读音</button>
      </section>
      <section className="rw-guide stack">
        <h3>
          <NotebookPen />
          对照试听
        </h3>
        <small>点击歌词跳到参考位置。请试听核对实际演唱。</small>
        {trace.warnings.length > 0 && (
          <details>
            <summary>建议核对 {trace.warnings.length} 处</summary>
            {trace.warnings.map((text, i) => (
              <p key={i}>{text}</p>
            ))}
          </details>
        )}
        <div className="rw-slots rw-lyric-list">
          {lines.map((line, i) => (
            <button key={i} aria-current={i === active ? 'true' : undefined} onClick={() => seek(line.at)}>
              <time>{lyricStamp(line.at).slice(1, 6)}</time>
              <span>{line.text || '间奏'}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}
