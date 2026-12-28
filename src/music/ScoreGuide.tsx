import { Download, ListMusic, Play, NotebookPen } from 'lucide-react'
import type { RelyricInfo } from '../../studio/relyrics/source'
import type { Anchor } from '../../studio/relyrics/score'
import { lyricStamp } from '../../studio/music'
import { downloadText, fileTitle } from './files'
import { songSheets } from '../../studio/relyrics/sheets'
import { units } from '../../studio/relyrics/words'
const labels: Record<string, string> = {
  Verse: '主歌',
  Chorus: '副歌',
  'Pre-Chorus': '预副歌',
  'Post-Chorus': '后副歌',
  Bridge: '桥段',
  Intro: '前奏',
  Outro: '尾奏',
  Instrumental: '间奏',
}

export function ScoreGuide({
  record,
  anchors,
  seek,
  load,
  lyrics,
}: {
  record?: RelyricInfo
  anchors?: Anchor[]
  seek: (n: number) => void
  load: () => void
  lyrics: string
}) {
  const draft = record?.draft
  const slots = anchors?.filter((a) => a.count > 0) ?? record?.guide.slots
  const guide = record?.guide
  const lines = lyrics
    .split(/\r?\n/)
    .map((line) => line.replace(/^(\[[^\]]+\]\s*)+/, '').trim())
    .filter(Boolean)
  function download(format: 'json' | 'lrc') {
    if (!draft || !guide) return
    const clean = fileTitle(draft.title)
    if (format === 'json')
      downloadText(
        clean + '-创作记录.json',
        JSON.stringify(songSheets(record?.draftGuide ?? guide, draft), null, 2),
      )
    else downloadText(clean + '.lrc', draft.timed)
  }
  return (
    <>
      {draft && (
        <section className="rw-latest stack">
          <h3>
            <NotebookPen />
            最近词稿
          </h3>
          <strong>{draft.title}</strong>
          {draft.direction && <small>{draft.direction.persona}</small>}
          <p>
            {draft.lyrics
              .split('\n')
              .filter((s) => s && !s.startsWith('['))
              .slice(0, 2)
              .join('\n')}
          </p>
          {draft.warnings.length > 0 && (
            <small>{draft.warnings.length} 处字数建议核对，载入后可逐句检查。</small>
          )}
          <button onClick={load}>载入词稿并编辑</button>
          <div className="row rw-wrap">
            <button className="link" onClick={() => download('json')}>
              <Download />
              创作记录
            </button>
            {!!draft.timed && (
              <button className="link" onClick={() => download('lrc')}>
                <Download />
                参考 LRC
              </button>
            )}
          </div>
        </section>
      )}
      <section className="rw-guide stack">
        <h3>
          <ListMusic />
          唱句参考
        </h3>
        {guide && (
          <div className="rw-metrics">
            <div>
              <strong>{guide.bpm}</strong>
              <small>BPM</small>
            </div>
            <div>
              <strong>{guide.key}</strong>
              <small>调性</small>
            </div>
            <div>
              <strong>{guide.meter}</strong>
              <small>拍号</small>
            </div>
          </div>
        )}
        {slots?.length ? (
          <div>
            <small>
              {anchors ? '按 LRC 校准' : '转谱估算'} · {slots.length} 句 · 点击定位原曲
            </small>
            {lines.length > 0 && lines.length !== slots.length && (
              <p>新词有 {lines.length} 句，请核对分句。</p>
            )}
            <div className="rw-slots">
              {slots.map((slot, i) => {
                const raw = guide?.slots[i]
                const notes = [
                  raw?.peak ? '最高音在第 ' + raw.peak + ' 字' : '',
                  raw?.accents?.length ? '重音在第 ' + raw.accents.join('、') + ' 字' : '',
                ]
                  .filter(Boolean)
                  .join('，')
                const different = lines[i] && units(lines[i]) !== slot.count
                return (
                  <button
                    key={i}
                    title={'试听第 ' + (i + 1) + ' 句' + (notes ? ' · ' + notes : '')}
                    aria-label={'试听第 ' + (i + 1) + ' 句'}
                    onClick={() => seek(slot.at)}
                  >
                    <Play />
                    <time>{lyricStamp(slot.at).slice(1, -1)}</time>
                    <span className="ell">
                      {lines[i] ||
                        (raw && (!anchors || guide?.basis === 'timing')
                          ? labels[raw.section] || raw.section
                          : '第 ' + (i + 1) + ' 句')}
                    </span>
                    <small className={different ? 'warn' : ''}>
                      {different ? units(lines[i]) + ' / ' : ''}
                      {slot.count} 字
                    </small>
                  </button>
                )
              })}
            </div>
            <small>一字多音、合唱和间奏可能造成偏差，正式使用前请试听。</small>
          </div>
        ) : (
          <p>
            {guide
              ? '未识别到清晰唱句。可导入带时间的 LRC 或直接写新词。'
              : '转谱后可在这里查看节拍、分句和建议字数。也可以直接生成，镜织会先自动转谱。'}
          </p>
        )}
      </section>
    </>
  )
}
