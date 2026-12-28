import { Download, AudioLines, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useStudio } from '../ui'
import './relyric.css'

export type AceStatus = Awaited<ReturnType<typeof import('../../studio/ace').inspectAce>>

export function Transcription({ ace, refresh }: { ace?: AceStatus; refresh: () => void }) {
  const { act, ask, state, show } = useStudio()
  const [sending, setSending] = useState(false)
  const installing = state.jobs.find((j) => j.action === 'install' && ['running', 'queued'].includes(j.state))
  const available = ace?.transcription?.ready
  const cli = ace?.installed
  const label = !ace
    ? '检查中…'
    : ace.error
      ? '连接异常'
      : available
        ? '就绪 · ' + (ace.transcription?.device || '本机')
        : ace.service && !ace.service.local
          ? '需要本机 Flash'
          : ace.service?.warming
            ? '预热中'
            : ace.transcription
              ? '转谱未就绪'
              : cli
                ? '服务未加载'
                : '未检测到 ACE'
  async function setup() {
    if (
      !(await ask(
        '安装转谱环境？',
        '将由本机 ACE 下载 MERT、SheetSage2 和 Python 依赖，模型约 2.8 GB，另需依赖和缓存空间。两款转谱模型采用 CC BY-NC 4.0，请确认用途符合许可。',
        '安装转谱环境',
      ))
    )
      return
    setSending(true)
    try {
      if (await act('install_relyric', { confirm: true }, '转谱环境已加入安装队列')) show('任务队列')
    } finally {
      setSending(false)
    }
  }
  return (
    <section className="rw-env">
      <header>
        <strong>
          <AudioLines /> 转谱环境
        </strong>
        <button className="icon" aria-label="刷新转谱环境" onClick={refresh}>
          <RefreshCw />
        </button>
      </header>
      <div className="rw-state">
        <span>MERT + SheetSage2</span>
        <small className={available ? 'ok' : ''}>{label}</small>
      </div>
      {ace?.error && <small>{ace.error}</small>}
      {!available &&
        ace &&
        (!cli ? (
          <div className="stack">
            <small>请先安装 ACE Music Flash，并在工作目录中选择 acemusic.exe。</small>
            <div className="row">
              <a
                href="https://github.com/ACE-Music/ACE-Music-V1-Flash/releases/latest"
                target="_blank"
                rel="noreferrer"
              >
                下载 ACE Music
              </a>
              <button className="link" onClick={() => show('工作目录')}>
                指定 CLI
              </button>
            </div>
          </div>
        ) : (
          <>
            {!ace.service && <small>加载 Flash 时会复查本机转谱模型。已有环境可直接转谱。</small>}
            <button
              disabled={
                sending ||
                !!installing ||
                !!ace.error ||
                !!(ace.service && (!ace.service.local || ace.service.busy || ace.service.warming))
              }
              onClick={setup}
            >
              <Download />
              {installing ? '安装队列工作中' : '安装或校验转谱环境'}
            </button>
          </>
        ))}
      <small>
        <a href="https://huggingface.co/m-a-p/MERT-v2-FullSong" target="_blank" rel="noreferrer">
          MERT
        </a>{' '}
        和{' '}
        <a href="https://huggingface.co/m-a-p/SheetSage2" target="_blank" rel="noreferrer">
          SheetSage2
        </a>{' '}
        采用 CC BY-NC 4.0，仅限非商业用途。
      </small>
    </section>
  )
}
