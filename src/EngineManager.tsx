import { useState } from 'react'
import { Check, Cpu, Download, RefreshCw } from 'lucide-react'
import type { diagnostics } from '../studio/environment'
import { Field, useStudio } from './ui'
import { CopyText } from './Generator'

type Info = Awaited<ReturnType<typeof diagnostics>>
type Props = { info: Info; loading: boolean; check: () => Promise<Info | null>; save: () => Promise<boolean> }
const cuda = (build: string) => (build === 'cuda134' ? 'CUDA 13.4' : 'CUDA 12.8')
const newer = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true }) > 0

export function EngineManager({ info, loading, check, save }: Props) {
  const { act, state, show, ask } = useStudio()
  const r = info.runtime
  const [build, pickBuild] = useState(r.build)
  const [choice, pick] = useState('')
  const [posting, busy] = useState(false)
  const releases = r.available.filter((item) => item.build === build)
  const target = releases.find((p) => p.version === choice) ?? releases[0]
  if (!target) return <small>没有发现此 CUDA 分支的可用版本。</small>
  const current = r.mode === 'managed' && !!info.cli
  const same = current && r.active === target.version && r.build === build
  const upgrading = current && newer(target.version, r.active)
  const button = same ? '校验与修复' : target.ready ? '切换版本' : upgrading ? '升级并启用' : '安装并启用'
  const amount = target.ready
    ? '已在本机'
    : target.cached
      ? '已缓存，安装前校验'
      : (target.size / 1e6).toFixed(1) + ' MB'
  const job = state.jobs.find((j) => j.action === 'install' && ['queued', 'running'].includes(j.state))
  async function apply() {
    if (
      !(await ask(
        button + ' ' + target.name + '？',
        amount + '。检查通过后切换到镜织独立引擎。保留已有版本、模型、显存预算和项目。',
        button,
      ))
    )
      return
    busy(true)
    try {
      if (
        (await save()) &&
        (await act('install_profile', { profile: build, engineVersion: target.version, confirm: true }))
      )
        show('任务队列')
    } finally {
      busy(false)
    }
  }
  return (
    <section className="engine-manager">
      <div className="row wrap">
        <Cpu className="mint" />
        <div className="grow">
          <h3>镜织独立引擎</h3>
          <small>
            {current
              ? '正在使用 Tela ' + r.active + '  ·  ' + cuda(r.build)
              : r.mode !== 'managed'
                ? '当前使用自定义接入'
                : '安装后即可在本机运行 Tela'}
          </small>
        </div>
        <button
          disabled={loading}
          onClick={async () => {
            const next = await check()
            if (next?.runtime.latest) pick(next.runtime.latest)
          }}
        >
          <RefreshCw className={loading ? 'spin' : ''} />
          检查更新
        </button>
      </div>
      {r.error && <small className="amber">{r.error}</small>}
      {r.latest && (
        <small className="mint">
          {current && r.active === r.latest ? '已是最新正式版' : '可用正式版 · ' + r.latest}
        </small>
      )}
      <div className="engine-controls">
        <Field name="引擎版本">
          <select aria-label="引擎版本" value={target.version} onChange={(e) => pick(e.target.value)}>
            {releases.map((item) => (
              <option key={item.version} value={item.version}>
                {item.version}
                {current && r.active === item.version && build === r.build
                  ? ' · 当前'
                  : item.ready
                    ? ' · 已安装'
                    : item.version === r.stable
                      ? ' · 推荐'
                      : ''}
              </option>
            ))}
          </select>
        </Field>
        <Field name="运行环境">
          <select aria-label="运行环境" value={build} onChange={(e) => pickBuild(e.target.value)}>
            <option value="cuda128">CUDA 12.8</option>
            <option value="cuda134">CUDA 13.4</option>
          </select>
        </Field>
        <button className={same ? '' : 'primary'} disabled={posting || loading || !!job} onClick={apply}>
          {same || target.ready ? <Check /> : <Download />}
          {button}
        </button>
      </div>
      <div className="row wrap">
        <small>{amount}　·　复用现有模型目录</small>
        {job ? (
          <button className="link" onClick={() => show('任务队列')}>
            查看安装进度
          </button>
        ) : (
          <small>正式版来自 sfumato-ai/tela</small>
        )}
      </div>
      <details>
        <summary>安装位置与 AI 配置</summary>
        <p>{current ? r.executable : r.root}</p>
        <CopyText
          display
          text={
            '通过镜织检查环境，先调用 setup_plan 核对 ' +
            build +
            '、engineVersion=' +
            target.version +
            '，经我确认后用 install_profile 安装这个独立引擎。保留现有模型和显存预算，最后用 list_jobs 和 inspect_environment 核实版本、路径及状态。'
          }
        />
      </details>
    </section>
  )
}
