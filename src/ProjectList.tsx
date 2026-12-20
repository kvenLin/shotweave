import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react'
import type { ProjectSummary } from '../studio/project-manager'

export const byRecent = (a: ProjectSummary, b: ProjectSummary) => b.updated.localeCompare(a.updated)
export function searchFor(query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/)
  return (...fields: (string | undefined)[]) => {
    const value = fields.join(' ').toLowerCase()
    return terms.every((term) => value.includes(term))
  }
}

export function ProjectSearch({
  value,
  change,
  label,
  autoFocus,
}: {
  value: string
  change: (text: string) => void
  label: string
  autoFocus?: boolean
}) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <div className="project-search">
      <Search />
      <input
        ref={ref}
        autoFocus={autoFocus}
        placeholder={label}
        aria-label={label}
        value={value}
        onChange={(event) => change(event.target.value)}
      />
      {value && (
        <button
          className="icon"
          aria-label="清空搜索"
          onClick={() => {
            change('')
            ref.current?.focus()
          }}
        >
          <X />
        </button>
      )}
    </div>
  )
}

export function usePage<T>(items: T[], size: number, filter: string) {
  const [cursor, set] = useState({ filter, page: 1 })
  const list = useRef<HTMLDivElement>(null)
  const pages = Math.max(1, Math.ceil(items.length / size))
  const page = cursor.filter !== filter ? 1 : Math.min(cursor.page, pages)
  useEffect(() => {
    list.current?.scrollTo(0, 0)
    if (cursor.page !== page || cursor.filter !== filter) set({ filter, page })
  }, [filter, page, cursor])
  const pager = (
    <div className="row project-pager">
      <small aria-live="polite">共 {items.length} 项</small>
      {pages > 1 && (
        <div className="row">
          <button
            className="icon"
            aria-label="上一页"
            disabled={page === 1}
            onClick={() => set({ filter, page: page - 1 })}
          >
            <ChevronLeft />
          </button>
          <span>
            {page} / {pages}
          </span>
          <button
            className="icon"
            aria-label="下一页"
            disabled={page === pages}
            onClick={() => set({ filter, page: page + 1 })}
          >
            <ChevronRight />
          </button>
        </div>
      )}
    </div>
  )
  return { rows: items.slice((page - 1) * size, page * size), list, pager }
}
