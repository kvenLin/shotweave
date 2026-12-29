import { useEffect, useRef, useState } from 'react'
import { BookOpen, ChevronLeft, ChevronRight, Search, X } from 'lucide-react'
import { Modal, useStudio } from './ui'
type Guide = ReturnType<typeof import('../studio/knowledge').listDocs>
type Hit = ReturnType<typeof import('../studio/knowledge').searchDocs>['items'][number]
type Topic = { id: string; section: number }
function RichText({ text }: { text: string }) {
  const chunks = text.split(/^```[^\n]*$/gm)
  return (
    <>
      {chunks.map((block, k) =>
        k % 2 ? (
          <pre key={k}>{block.trim()}</pre>
        ) : (
          <div key={k}>
            {block
              .replace(/^#{1,4}\s+[^\n]*/, '')
              .trim()
              .split('\n')
              .map((s, i) => {
                if (!s.trim()) return null
                const line = s.replace(/^[-*] /, '• ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
                return (
                  <p key={i}>
                    {line
                      .split(/(\x60[^\x60]+\x60|\*\*[^*]+\*\*)/g)
                      .map((piece, j) =>
                        piece.startsWith('`') ? (
                          <code key={j}>{piece.slice(1, -1)}</code>
                        ) : piece.startsWith('**') ? (
                          <b key={j}>{piece.slice(2, -2)}</b>
                        ) : (
                          piece
                        ),
                      )}
                  </p>
                )
              })}
          </div>
        ),
      )}
    </>
  )
}
export function GuideDesk() {
  const { read } = useStudio()
  const [guide, setGuide] = useState<Guide>()
  const [q, set] = useState('')
  const query = q.trim()
  const [hits, found] = useState<Hit[]>()
  const [topic, pick] = useState<Topic>({ id: 'art-direction', section: 1 })
  const initial = useRef(new URLSearchParams(location.search))
  const [content, load] = useState<string>()
  const [fail, failed] = useState(false)
  const page = useRef<HTMLElement>(null)
  const doc = guide?.docs.find((d) => d.id === topic.id)
  const section = doc?.sections[topic.section - 1]
  useEffect(() => {
    let active = true
    void read('list_docs').then((r: Guide | null) => {
      if (!active) return
      if (!r) {
        failed(true)
        return
      }
      setGuide(r)
      const id = initial.current.get('doc'),
        section = Number(initial.current.get('section') || 1)
      if (
        id &&
        initial.current.get('page') === 'docs' &&
        r.docs.find((d) => d.id === id)?.sections.some((s) => s.section === section)
      )
        pick({ id, section })
    })
    return () => {
      active = false
    }
  }, [])
  useEffect(() => {
    let active = true
    found(undefined)
    if (!query) return
    const tid = window.setTimeout(async () => {
      const result = await read('search_docs', { query, limit: 18 })
      if (!active) return
      const rows: Hit[] = result?.items || []
      found(rows)
      if (rows.length) pick({ id: rows[0].id, section: rows[0].section })
    }, 180)
    return () => {
      window.clearTimeout(tid)
      active = false
    }
  }, [query])
  useEffect(() => {
    let active = true
    load(undefined)
    void (async () => {
      let body = '',
        offset = 0
      while (active) {
        const r = await read('read_doc', { id: topic.id, section: topic.section, limit: 8000, offset })
        if (!active) return
        if (!r) {
          load('暂时无法读取本章节，请重新选择。')
          return
        }
        body += r.text
        if (r.nextOffset === null || r.nextOffset <= offset) break
        offset = r.nextOffset
      }
      if (active) {
        load(body)
        page.current?.scrollTo(0, 0)
      }
    })()
    return () => {
      active = false
    }
  }, [topic.id, topic.section])
  const open = (s: Topic) => pick({ id: s.id, section: s.section })
  return (
    <Modal title="使用指南" wide>
      <div className="guide-desk">
        <div className="guide-search row">
          <Search />
          <input
            autoFocus
            placeholder="搜索指南、功能或工具名"
            aria-label="搜索插件文档"
            maxLength={120}
            value={q}
            onChange={(e) => set(e.target.value)}
          />
          {q && (
            <button className="icon" aria-label="清空搜索" onClick={() => set('')}>
              <X />
            </button>
          )}
          <small>本地文档　v{guide?.version || '…'}</small>
        </div>
        <div className="guide-columns">
          <nav aria-label="指南目录">
            {fail && <p className="warn">文档目录加载失败</p>}
            {query ? (
              <>
                <small>{hits ? hits.length + ' 条结果' : '检索中…'}</small>
                {hits?.map((h) => (
                  <button
                    key={h.id + h.section}
                    onClick={() => open(h)}
                    aria-pressed={h.id === topic.id && h.section === topic.section}
                  >
                    <small>{h.title}</small>
                    <b>{h.heading}</b>
                    <span>{h.excerpt.replace(/^[# ]+/, '')}</span>
                  </button>
                ))}
                {hits?.length === 0 && <p>试试「个人风格库」「审核」或「H3」。</p>}
              </>
            ) : (
              guide?.docs.map((d) => (
                <div key={d.id}>
                  <button
                    className="guide-index"
                    aria-expanded={d.id === topic.id}
                    onClick={() => open({ id: d.id, section: 1 })}
                  >
                    <BookOpen />
                    {d.title}
                    <ChevronRight />
                  </button>
                  {d.id === topic.id &&
                    d.sections.map((s) => (
                      <button
                        key={s.section}
                        aria-pressed={s.section === topic.section}
                        onClick={() => open({ id: d.id, section: s.section })}
                      >
                        {s.heading}
                      </button>
                    ))}
                </div>
              ))
            )}
          </nav>
          <article ref={page}>
            <small>
              {doc?.title}　·　{topic.section} / {doc?.sections.length || '…'}
            </small>
            <h2>{section?.heading}</h2>
            <RichText text={content ?? '读取中…'} />
            <footer className="row">
              <button
                disabled={topic.section <= 1}
                onClick={() => open({ id: topic.id, section: topic.section - 1 })}
              >
                <ChevronLeft />
                上一节
              </button>
              <div className="grow" />
              <button
                disabled={!doc || topic.section >= doc.sections.length}
                onClick={() => open({ id: topic.id, section: topic.section + 1 })}
              >
                下一节
                <ChevronRight />
              </button>
            </footer>
          </article>
        </div>
      </div>
    </Modal>
  )
}
