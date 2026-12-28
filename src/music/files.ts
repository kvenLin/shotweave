export function fileTitle(title: string) {
  return (
    title
      .replace(/[<>:"/\\|?*]/g, '-')
      .trim()
      .slice(0, 100) || 'lyrics'
  )
}
export function downloadText(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content + '\n'], { type: 'text/plain;charset=utf-8' }))
  const a = document.createElement('a')
  a.download = name
  a.href = url
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
