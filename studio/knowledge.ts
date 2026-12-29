// Only these reviewed, versioned documents are compiled into the server.
// Never resolve a caller's search text or document id as a filesystem path.
import index from './docs-index.json'
import guide from '../docs/guide.md'
import workflows from '../docs/workflows.md'
import art from '../docs/art-direction.md'
import quality from '../docs/quality.md'
import music from '../docs/music.md'
import relyric from '../docs/relyric.md'
import publishing from '../docs/publishing.md'
import { version } from '../package.json'
const sources: Record<string, string> = {
  guide,
  workflows,
  'art-direction': art,
  quality,
  music,
  relyric,
  publishing,
}
const clean = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()
function sections(text: string) {
  const out: { section: number; heading: string; text: string }[] = []
  let fence = '',
    lines: string[] = [],
    heading = '开头'
  const flush = () => {
    const body = lines.join('\n').trim()
    if (body) out.push({ section: out.length + 1, heading, text: body })
    lines = []
  }
  for (const line of text.replaceAll('\r\n', '\n').split('\n')) {
    const token = line.match(/^\s{0,3}([~`]{3,})/)?.[1]
    if (token) {
      if (!fence) fence = token
      else if (token.startsWith(fence)) fence = ''
    }
    const title = !fence && line.match(/^#{1,4}\s+(.+)$/)
    if (title) {
      flush()
      heading = title[1].trim()
    }
    lines.push(line)
  }
  flush()
  return out
}
const collection = index.map((meta) => ({ ...meta, parts: sections(sources[meta.id]) }))
export const listDocs = () => ({
  version,
  docs: collection.map(({ parts, ...meta }) => ({
    ...meta,
    sections: parts.map(({ section, heading }) => ({ section, heading })),
  })),
})
export function readDoc({
  id,
  section,
  offset = 0,
  limit = 3600,
}: {
  id: string
  section?: number
  offset?: number
  limit?: number
}) {
  const doc = collection.find((d) => d.id === id)
  if (!doc) throw Error('文档不存在，请用 list_docs 查看目录')
  const selected = section === undefined ? undefined : doc.parts[section - 1]
  if (section !== undefined && !selected) throw Error('章节不存在')
  const full = selected?.text ?? sources[id].replaceAll('\r\n', '\n')
  if (offset > full.length) throw Error('超出文档长度')
  let end = Math.min(offset + limit, full.length)
  if (/[\uD800-\uDBFF]/.test(full.charAt(end - 1))) end++
  return {
    version,
    id,
    title: doc.title,
    section,
    heading: selected?.heading,
    text: full.slice(offset, end),
    offset,
    nextOffset: end < full.length ? end : null,
    total: full.length,
  }
}
export function searchDocs(query: string, limit = 8) {
  const q = clean(query)
  if (!q) throw Error('请输入要搜索的内容')
  const words = Array.from(new Set(q.split(/[\s，、,。？?]+/gu).filter(Boolean))).slice(0, 12)
  const bigrams = [...new Set([...q.matchAll(/(?=(\p{Script=Han}{2}))/gu)].map((m) => m[1]))].slice(0, 30)
  const hits = collection
    .flatMap((d) =>
      d.parts.map((p) => {
        const head = clean(p.heading),
          body = clean(p.text),
          label = clean(d.title + ' ' + d.tags)
        let score = (head === q ? 60 : 0) + (body.includes(q) ? 24 : 0)
        let at = body.indexOf(q)
        for (const word of words) {
          const i = body.indexOf(word)
          if (i >= 0) {
            score += 6
            if (at < 0) at = i
          }
          if (head.includes(word)) score += 15
          if (p.section === 1 && label.includes(word)) score += 5
        }
        for (const pair of bigrams) {
          const i = body.indexOf(pair)
          if (i >= 0) {
            score += head.includes(pair) ? 2 : 0.5
            if (at < 0) at = i
          }
        }
        const original = p.text.replace(/\s+/gu, ' ')
        const start = Math.max(0, at - 50)
        return {
          id: d.id,
          title: d.title,
          section: p.section,
          heading: p.heading,
          score,
          excerpt: (start ? '…' : '') + original.slice(start, start + 190),
        }
      }),
    )
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score)
  return { version, query, items: hits.slice(0, limit) }
}
