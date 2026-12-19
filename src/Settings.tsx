import { useState, useEffect } from 'react'
import {
  Cpu,
  Download,
  FolderOpen,
  HardDrive,
  Plug,
  RefreshCw,
  Shield,
  Check,
  Pause,
  Play,
  ChevronRight,
  Clock3,
  ArrowUpRight,
  X,
} from 'lucide-react'
import { useStudio, Field, Modal, Empty } from './ui'
import { CopyText } from './Generator'
import { EngineManager } from './EngineManager'
import { ImageLink } from './ImageDesk'
import { precisions, videoModel } from '../studio/video'
import { activeImageTasks, availableImageTask } from '../studio/prep'
import { blocks, type Config, type Scope, type Job } from '../studio/types'
import type { diagnostics } from '../studio/environment'
import type { bridgeInfo } from '../studio/tela'
const setup = ['环境中心', '工作目录', 'AI 接入'] as const
const titles = {
  ffmpeg: 'FFmpeg 8.0.1 · 媒体处理',
  ref: '多参考视频 · INT4',
  ref_nv: '多参考视频 · NVFP4',
  ref_int8: '多参考视频 · INT8',
  fl: '首尾帧 / 文生 · INT4',
  nv: '首尾帧 / 文生 · NVFP4',
  int8: '首尾帧 / 文生 · INT8',
  sr: 'Real-ESRGAN x2plus',
  relay: '视频超分 · RelayVSR ×2',
  seedvr: '视频超分 · SeedVR2 3B',
  control: '骨骼与深度控制 · Union 2 + Ref2VA INT8',
  refvsr: '参考图超分 · TaoMate + Ref2VA INT8',
  decoder: '精细解码 · 视频 VAE FP16',
  selflift: '双采 · H3 三维潜空间放大 BF16',
  pose: '动作修复 · RTMPose-M（CPU）',
}
const labels = {
  data: '项目数据',
  models: '模型目录',
  cache: '缓存与安装包',
  exports: '导出目录',
  ffmpeg: 'FFmpeg 程序',
  python: '超分 Python',
}
const size = (v: number) => (v > 1e9 ? (v / 1e9).toFixed(2) + ' GB' : (v / 1e6).toFixed(1) + ' MB')
type Info = Awaited<ReturnType<typeof diagnostics>> & { bridge: Awaited<ReturnType<typeof bridgeInfo>> }
export function Settings() {
  const { state, p, act, read, panel: target, show } = useStudio()
  const panel = target === '双采权重' ? '环境中心' : target
  const [c, set] = useState<Config>(state.config)
  const [diag, info] = useState<Info>()
  const [rights, permit] = useState<Scope[]>(p?.rights || [])
  const [shareGlobal, share] = useState<boolean | null>(p?.shareGlobal ?? null)
  const [profile, choose] = useState<keyof typeof titles>(() =>
    target === '双采权重'
      ? 'selflift'
      : videoModel(p?.shots.some((s) => s.mode === 'reference') ? 'reference' : 'text', 'auto', c).selected,
  )
  const plan = diag?.plans.find((x) => x.profile === profile)
  const [loading, busy] = useState(false)
  const change = (key: keyof Config, value: any) => set((old) => ({ ...old, [key]: value }))
  async function test(checkUpdates = false) {
    busy(true)
    try {
      const next: Info | null = await read('inspect_environment', { checkUpdates })
      if (next) info(next)
      return next
    } finally {
      busy(false)
    }
  }
  useEffect(() => {
    if (panel === '环境中心') test()
  }, [panel, state.config.engineVersion, state.config.version])
  async function save() {
    const updates = Object.fromEntries(
      Object.entries(c).filter(
        ([k, v]) =>
          v !== state.config[k as keyof Config] && !['paused', 'version', 'engineVersion'].includes(k),
      ),
    )
    if (Object.keys(updates).length && !(await act('config', updates, '设置已保存'))) return false
    if (
      p &&
      (JSON.stringify(p.rights) !== JSON.stringify(rights) || shareGlobal !== (p.shareGlobal ?? null)) &&
      !(await act('rights', { project: p.id, rights, shareGlobal }, '权限已更新'))
    )
      return false
    return true
  }
  function check(k: keyof Config, name: string) {
    return (
      <label className="switch">
        <input type="checkbox" checked={!!c[k]} onChange={(e) => change(k, e.target.checked)} />
        {name}
      </label>
    )
  }
  const gpu = diag?.gpu
  return (
    <Modal title="工作台设置" wide>
      <div className="tabs">
        {setup.map((n, i) => (
          <button key={n} className={n === panel ? 'on' : ''} onClick={() => show(n)}>
            {[<Cpu />, <FolderOpen />, <Shield />][i]}
            {n}
          </button>
        ))}
      </div>
      {panel === '环境中心' ? (
        <>
          <div className="row">
            <h3 className="grow">01　检查本机环境</h3>
            <button disabled={loading} onClick={() => test()}>
              <RefreshCw className={loading ? 'spin' : ''} />
              {loading ? '检测中' : '重新检测'}
            </button>
          </div>
          {diag && (
            <>
              <div className="diagnosis">
                <Cpu />
                <div className="grow">
                  <strong>{gpu ? gpu.name : '没有识别到 NVIDIA 显卡'}</strong>
                  <p>
                    {gpu
                      ? '空闲 ' +
                        (gpu.free / 1024).toFixed(1) +
                        ' / ' +
                        (gpu.total / 1024).toFixed(1) +
                        ' GiB　驱动 ' +
                        gpu.driver +
                        '　已保存预算 ' +
                        state.config.budget.toUpperCase()
                      : '先安装显卡驱动'}
                  </p>
                </div>
                {!gpu && (
                  <a href={diag.driverUrl} target="_blank" rel="noreferrer">
                    打开驱动下载页 ↗
                  </a>
                )}
              </div>
              <div className="row wrap">
                {[
                  [diag.cli, c.engine === 'managed' ? '本地引擎' : 'Tela CLI'],
                  [diag.ffmpeg, 'FFmpeg'],
                  [diag.sr, 'x2plus'],
                ].map(([ready, t]) => (
                  <span key={String(t)} className={'check ' + (ready ? 'ok' : '')}>
                    <i />
                    {t} · {ready ? '可用' : '未就绪'}
                  </span>
                ))}
              </div>
              <small>{diag.next}</small>
            </>
          )}
          {diag && <EngineManager info={diag} loading={loading} check={() => test(true)} save={save} />}
          <details className="engine-advanced">
            <summary>高级设置 · {c.engine === 'managed' ? '使用镜织独立引擎' : '自定义接入'}</summary>
            <Field name="生成路径">
              <select value={c.engine} onChange={(e) => change('engine', e.target.value)}>
                <option value="managed">镜织独立引擎（默认）</option>
                <option value="cli">自定义 Tela 程序</option>
                <option value="auto">外部 Tela MCP 优先，允许本地执行</option>
                <option value="mcp">仅使用外部 Tela MCP</option>
              </select>
            </Field>
            {(c.engine === 'auto' || c.engine === 'cli') && (
              <Field name="自定义程序，留空使用镜织已安装版本">
                <div className="row">
                  <input
                    aria-label="自定义 Tela 程序"
                    value={c.tela}
                    onChange={(e) => change('tela', e.target.value)}
                  />
                  <button
                    onClick={async () => {
                      const file = await read('pick', { file: true })
                      if (file) change('tela', file)
                    }}
                  >
                    <FolderOpen />
                    选择
                  </button>
                </div>
              </Field>
            )}
            {(c.engine === 'auto' || c.engine === 'mcp') && (
              <>
                <Field name="外部 Tela MCP 端口">
                  <input type="number" value={c.port} onChange={(e) => change('port', +e.target.value)} />
                </Field>
                <small>
                  仅此兼容方式需启动外部桥接。
                  {state.config.engine === c.engine
                    ? diag?.bridge.online
                      ? '桥接已连接'
                      : '桥接未连接'
                    : '保存后重新检测。'}
                </small>
              </>
            )}
          </details>
          <div className="line" />
          <h3>02　模型与显存</h3>
          <div className="two">
            <Field name="默认精度 · 所有视频模式">
              <select
                value={c.profile}
                onChange={(e) => {
                  change('profile', e.target.value)
                  choose(
                    videoModel(p?.shots.some((s) => s.mode === 'reference') ? 'reference' : 'text', 'auto', {
                      profile: e.target.value,
                    }).selected,
                  )
                }}
              >
                {(['fl', 'nv', 'int8'] as const).map((k) => (
                  <option key={k} value={k}>
                    {precisions[k]} · 文生 / 首尾帧 / 多参考
                  </option>
                ))}
              </select>
            </Field>
            <Field name="显存预算">
              <select value={c.budget} onChange={(e) => change('budget', e.target.value)}>
                {['6gb', '8gb', '12gb', '16gb', 'auto'].map((v) => (
                  <option key={v} value={v}>
                    {v === 'auto' ? '自动' : v.toUpperCase()}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="row wrap">
            {(['text', 'reference'] as const).map((mode) => {
              const { selected, model } = videoModel(mode, 'auto', c)
              const matched = diag?.plans.find((v) => v.profile === selected)
              return (
                <button
                  key={mode}
                  className={profile === selected ? 'primary' : ''}
                  onClick={() => choose(selected)}
                >
                  {model} ·{' '}
                  {!matched ? '检查中' : matched.items.some((item) => !item.ready) ? '需补齐' : '已就绪'}
                </button>
              )
            })}
          </div>
          <small>NVFP4 需要支持该精度的显卡。选择默认精度不会自动下载模型。</small>
          <h3>03　下载或校验所需文件</h3>
          <select aria-label="安装版本" value={profile} onChange={(e) => choose(e.target.value as any)}>
            {Object.entries(titles).map(([k, title]) => (
              <option key={k} value={k}>
                {title}
              </option>
            ))}
          </select>
          {plan && (
            <div className="checklist">
              {plan.items.map((v: any) => (
                <div className="row" key={v.id} data-hint={v.location} aria-label={v.location}>
                  {v.ready ? <Check /> : <Download />}
                  <span className="grow">{v.name}</span>
                  <small>
                    {v.ready ? '已检测到' : v.cached ? '已缓存' : '待下载'} · {size(v.size)}
                  </small>
                </div>
              ))}
            </div>
          )}
          {profile === 'selflift' && (
            <small>双采专用。与已有 H3 主模型共用，单采无需安装。不会更改当前精度。</small>
          )}
          {profile === 'pose' && (
            <small>
              姿态环境{diag?.pose ? '已就绪' : '待安装或校验'}。另装独立的 ONNX Runtime、OpenCV 和
              NumPy，必要时下载 Python。保留当前 H3 和显存预算。
            </small>
          )}
          {profile === 'sr' && (
            <small>首次安装可能额外下载数 GB 的 PyTorch CUDA 环境。安装包与权重会验证 SHA-256。</small>
          )}
          <div className="row wrap">
            {check('mirror', '权重使用 hf-mirror.com 镜像')}
            <button
              disabled={!plan || loading}
              onClick={async () => {
                if ((await save()) && (await act('install_profile', { profile, confirm: true })))
                  show('任务队列')
              }}
            >
              <Download />
              {plan?.bytes
                ? '安装 ' + size(plan.bytes)
                : plan?.items.some((item) => !item.ready)
                  ? '从缓存安装'
                  : '校验与配置'}
            </button>
          </div>
          {check('allowSetup', '允许已连接的 AI 安装上述清单中的版本')}
          <details>
            <summary>交给 Codex 配置</summary>
            <CopyText
              display
              text={
                '使用 shotweave MCP 的 inspect_environment 和 setup_plan 检查环境。请为我配置 ' +
                titles[profile] +
                '，核对适配与下载空间后调用 install_profile，完成后用 list_jobs 和 inspect_environment 复查。不要改动已有工程。'
              }
            />
          </details>
        </>
      ) : panel === '工作目录' ? (
        <>
          <p>项目数据目录可以切换。原目录中的项目会保留，切回后即可继续。切换目录不会自动复制大文件。</p>
          {(Object.keys(labels) as (keyof typeof labels)[]).map((k, i) => (
            <div className="path" key={k}>
              <span>{labels[k]}</span>
              <input aria-label={labels[k]} value={c[k]} onChange={(e) => change(k, e.target.value)} />
              <button
                data-hint="选择路径"
                aria-label="选择路径"
                onClick={async () => {
                  const value = await read('pick', { file: i >= 4 })
                  if (value) change(k, value)
                }}
              >
                <FolderOpen />
              </button>
            </div>
          ))}
          {p && (
            <button onClick={() => act('open_folder', { place: 'inbox', project: p.id })}>
              <FolderOpen />
              打开本项目 AI 素材收件箱
            </button>
          )}
        </>
      ) : (
        <>
          <h3>
            <Plug /> MCP 控制
          </h3>
          {check('agent', '允许 MCP 访问工作台')}
          {check('activeOnly', '只允许访问当前项目')}
          {check('shareGlobalByDefault', '允许 AI 跨项目查询全局素材库，按剧本复用已确认角色')}
          <small>
            本数据目录中的现有项目和新项目默认继承，跨对话有效。仅有读取权限时可查阅，有编辑权限时可复制。更换项目数据目录后需重新开启。
          </small>
          {check('allowSetup', '允许 AI 安装清单内的工具和权重')}
          <details>
            <summary>Codex 插件 · 常规创作一次授权</summary>
            <p>
              在安装目录运行 Connect-Codex.cmd，选 Y
              后打开新对话。读写剧本和分镜、导入素材、生成、超分及剪辑等操作共用一次授权。
              安装和导出仍逐次请求确认。选择 N 会保留现有设置。
            </p>
            <small>
              也可请 Codex 从已安装的镜织插件目录运行 node approvals.mjs，使用 --status 查看授权、--enable
              授权常规创作或 --prompt 恢复逐次询问。这里的工作台权限仍然有效。
            </small>
          </details>
          {p && (
            <>
              <div className="line" />
              <h3>{p.title} · 项目权限</h3>
              <div className="row wrap">
                {(['read', 'write', 'generate', 'export'] as Scope[]).map((k, i) => (
                  <label className="switch" key={k}>
                    <input
                      type="checkbox"
                      checked={rights.includes(k)}
                      onChange={(e) =>
                        permit(e.target.checked ? [...rights, k] : rights.filter((x) => x !== k))
                      }
                    />
                    {['读取', '编辑', '生成', '明确要求后导出'][i]}
                  </label>
                ))}
              </div>
              <Field
                name="本项目的全局库权限"
                hint="项目单独设置优先。禁用后保留已复制的素材，不再匹配全局库。"
              >
                <select
                  aria-label="本项目的全局库权限"
                  value={shareGlobal === null ? 'inherit' : shareGlobal ? 'allow' : 'deny'}
                  onChange={(e) => share(e.target.value === 'inherit' ? null : e.target.value === 'allow')}
                >
                  <option value="inherit">跟随工作台 · {c.shareGlobalByDefault ? '允许' : '关闭'}</option>
                  <option value="deny">此项目禁用</option>
                  <option value="allow">此项目单独允许</option>
                </select>
              </Field>
              <small>
                生图由接入的 AI 领取。Codex 默认用内置 ImageGen，其他客户端使用你已授权的生图
                API。工作台不会自动启动对话。
              </small>
            </>
          )}
          <small>
            AI 无权通过审核、切换目录或修改权限。取消读取会禁止访问本项目。已运行的任务需在队列中单独取消。
          </small>
          <div className="line" />
          <h3>可选文本模型</h3>
          <p>
            默认使用接入 MCP 的 AI。仅点击 API
            创作或扩写时，才将对应的文本发送到下方地址。密钥从服务端环境变量读取。
          </p>
          <Field name="兼容 OpenAI 的 API 地址">
            <input
              value={c.apiBase}
              placeholder="https://host/v1"
              onChange={(e) => change('apiBase', e.target.value)}
            />
          </Field>
          <div className="two">
            <Field name="模型">
              <input value={c.apiModel} onChange={(e) => change('apiModel', e.target.value)} />
            </Field>
            <Field name="密钥环境变量名">
              <input value={c.keyEnv} onChange={(e) => change('keyEnv', e.target.value)} />
            </Field>
          </div>
        </>
      )}
      <div className="end">
        <button onClick={() => show('')}>取消</button>
        <button
          className="primary"
          onClick={async () => {
            if (await save()) show('')
          }}
        >
          保存设置
        </button>
      </div>
    </Modal>
  )
}
function duration(seconds: number) {
  const s = Math.max(0, Math.round(seconds))
  return (s >= 60 ? Math.floor(s / 60) + ' 分 ' : '') + (s % 60) + ' 秒'
}
function bytes(n: number) {
  return n > 1e9 ? (n / 1e9).toFixed(2) + ' GB' : (n / 1e6).toFixed(1) + ' MB'
}
function TaskStatus({ j }: { j: Omit<Job, 'recipe' | 'actor' | 'updated' | 'project' | 'shot' | 'action'> }) {
  const { video: v, gpu, download: d } = j
  const live = j.state === 'running'
  return (
    <>
      {v && (
        <div className="job-spec">
          <span>{v.model}</span>
          <span>{v.size.replace('x', ' × ')}</span>
          <span>{v.split ? '双采 ' + v.split.mode : '单采 ' + v.steps + ' 步'}</span>
          {v.sampling && (
            <span>
              {v.sampling.sampler.toUpperCase()} · {v.sampling.decoder.toUpperCase()} 解码
            </span>
          )}
          {!v.continuity && v.frames && <span>{v.frames} 帧</span>}
          {j.batch && (
            <span>
              候选 {j.batch.index}/{j.batch.count}
            </span>
          )}
          {v.continuity && <span>{v.continuity.outputFrames} 帧</span>}
          {v.windowCount && <span>{v.windowCount} 个窗口</span>}
          <span>预算 {v.budget.toUpperCase()}</span>
          <span>
            {v.engine === 'managed'
              ? '本机 Tela ' + (v.engineVersion || '')
              : v.route
                ? 'Tela ' + v.route.toUpperCase()
                : v.engine === 'auto'
                  ? '自动调度'
                  : v.engine.toUpperCase()}
          </span>
        </div>
      )}
      {live && <progress aria-label="任务进度" max="1" value={j.progress} />}
      <div className="job-line">
        <p>{j.message}</p>
        {live && <strong className="mint">{Math.round(100 * j.progress)}%</strong>}
      </div>
      {live && gpu && (
        <small>
          GPU {gpu.load}%　·　显存 {(gpu.used / 1024).toFixed(1)} / {(gpu.total / 1024).toFixed(1)} GiB
        </small>
      )}
      {live && d && (
        <small>
          {bytes(d.bytes)} / {bytes(d.total)}　·　{bytes(d.rate)}/s
        </small>
      )}
      <div className="job-line">
        <small>{new Date(j.created).toLocaleString()}</small>
        <small>
          {j.elapsedSeconds != null && (live ? '已用 ' : '用时 ') + duration(j.elapsedSeconds)}
          {live && j.etaSeconds != null
            ? ' · ' + (d ? '当前文件' : v?.route === 'cli' ? '采样' : '') + '约剩 ' + duration(j.etaSeconds)
            : ''}
        </small>
      </div>
      {v?.routeReason && <small>CLI 调度原因 · {v.routeReason}</small>}
      {v?.seamCheckFailed && <small className="warn">画面变化检查未完成，请回看接点。</small>}
      {v?.seams?.some((x) => x.check) && (
        <small className="warn">
          建议回看画面变化较大的位置 ·{' '}
          {v.seams
            .filter((x) => x.check)
            .map((x) => (x.frame / 24).toFixed(2) + 's')
            .join('、')}
        </small>
      )}
      {v && (
        <details className="job-trace">
          <summary>执行参数</summary>
          <div>{v.checkpoint}</div>
          {v.peakGiB && <div>引擎峰值 {v.peakGiB} GiB</div>}
          {v.split && (
            <div>
              {v.split.firstSize} · {v.split.firstSteps} 步 → {v.size} · {v.split.secondSteps} 步<br />
              {v.split.upscaler}
            </div>
          )}
          {!!v.references?.length && (
            <div>参考校验 · {v.references.map((x) => x.sha256.slice(0, 10)).join(' / ')}</div>
          )}
          {v.sampling && (
            <div>
              预设 {v.sampling.preset} · CFG {v.sampling.cfg} · Shift {v.sampling.shift}
              {v.sampling.knots && ' · 曲线 ' + v.sampling.knots}
            </div>
          )}
          {v.framePlan?.csv && <div>固定帧 · {v.framePlan.csv}</div>}
          {v.framePlan?.control && (
            <div>
              结构控制 · {v.framePlan.control.kind} · 强度 {v.framePlan.control.strength} ·{' '}
              {v.framePlan.control.start}–{v.framePlan.control.end}
            </div>
          )}
          {v.frames && (
            <div>
              推理 {v.frames} 帧 · {(v.frames / 24).toFixed(2)} 秒
            </div>
          )}
          {v.pose && (
            <div>
              局部重绘 · {v.pose.role} · 原片 {v.pose.start}–{v.pose.end - 1} 帧 · 姿态{' '}
              {Math.round(100 * v.pose.align)}% · 重绘 {Math.round(100 * v.pose.denoise)}% · H3 占比{' '}
              {Math.round(100 * (v.pose.mix ?? 1))}%
            </div>
          )}
          {v.poseCheck && (
            <div>
              同帧可比关节 {v.poseCheck.samples} 个 · {v.poseCheck.frames} 帧{' '}
              {v.poseCheck.samples > 0 &&
                '· 中位偏差 ' + v.poseCheck.beforePx + ' → ' + v.poseCheck.afterPx + ' 像素'}
            </div>
          )}
          {v.poseReport && (
            <div>
              移动遮罩平均 {(100 * v.poseReport.meanArea).toFixed(1)}% · 关节不足{' '}
              {v.poseReport.weakFrames.length} 个原片帧 · 保留底片原声
            </div>
          )}
          {v.continuity?.window && (
            <div>
              窗口 {v.continuity.window.frames} 帧 · 重叠 {v.continuity.window.overlap} 帧 ·{' '}
              {v.continuity.window.blend}
            </div>
          )}
          {v.continuity?.mode === 'extend' && (
            <div>
              {v.continuity.source === 'current' ? '本镜' : '前镜'}出点 {v.continuity.trimOut.toFixed(2)}s ·
              参考 {v.continuity.history} 帧 · {v.historyAudio ? '含原声' : '仅画面'} · 新增{' '}
              {v.continuity.added} 帧
            </div>
          )}
          <div>
            种子 {v.seed} · {Number(v.seconds.toFixed(2))} 秒 · {v.quant}{' '}
            {v.step != null ? '· 采样 ' + v.step + '/' + v.totalSteps : ''}
          </div>
          {v.engineVersion && (
            <div>
              独立引擎 · Tela {v.engineVersion} · {v.build}
            </div>
          )}
          {v.lora && <div>LoRA · {v.lora}</div>}
          {v.workflow && <div>预设 · {v.workflow}</div>}
          {v.batch && <div>批次 · {v.batch}</div>}
          <div>任务 · {j.id}</div>
        </details>
      )}
    </>
  )
}
function LinkedQueue() {
  const { state } = useStudio()
  const link = state.linkedQueue
  if (!link) return null
  const active = link.jobs.filter((j) => j.state === 'running' || j.state === 'queued')
  const rest = link.jobs.filter((j) => !active.includes(j))
  const row = (j: (typeof link.jobs)[number]) => (
    <article key={j.id} className={'queue-job ' + (link.stale ? '' : j.state)}>
      <div className="row">
        <strong className="grow">{j.title}</strong>
        <small>
          {
            {
              running: '执行中',
              queued: `排队第 ${j.position} 位`,
              done: '已完成',
              failed: '失败',
              cancelled: '已取消',
            }[j.state]
          }
        </small>
      </div>
      <TaskStatus j={j} />
    </article>
  )
  return (
    <section className="linked-queue">
      <div className="row">
        <strong className="grow">
          补拍队列 · 已完成 {rest.filter((j) => j.state === 'done').length}/{link.jobs.length}
        </strong>
        <a target="_blank" rel="noreferrer" href={`http://127.0.0.1:${link.port}/?page=queue`}>
          打开补拍工作区 ↗
        </a>
      </div>
      {link.stale ? (
        <small className="warn">进度同步中断，请打开补拍工作区核对。</small>
      ) : (
        <>
          <small>来自独立工作区，在此只显示进度。暂停和取消请在补拍工作区操作。</small>
          {active.map(row)}
        </>
      )}
      {!!rest.length && (
        <details>
          <summary>已结束的补拍 · {rest.length}</summary>
          {rest.map(row)}
        </details>
      )}
    </section>
  )
}
export function Queue() {
  const { state, act, show, go, p, select } = useStudio()
  const [logs, tab] = useState(false)
  const paused = state.config.paused
  const images = p ? activeImageTasks(p) : []
  const queued = state.jobs.filter((j) => j.state === 'queued').length
  return (
    <Modal title="任务队列">
      {p && (
        <div className="row">
          <ImageLink />
          <small>
            本机队列{paused ? '已暂停取新任务' : '串行执行'} · {queued} 项等待
          </small>
        </div>
      )}
      <div className="row">
        <button className={!logs ? 'primary' : ''} onClick={() => tab(false)}>
          任务
        </button>
        <button className={logs ? 'primary' : ''} onClick={() => tab(true)}>
          操作记录
        </button>
        <button className="link" onClick={() => act('config', { paused: !paused })}>
          {paused ? <Play /> : <Pause />}
          {paused ? '继续排队' : '暂停取新任务'}
        </button>
      </div>
      {!logs && <LinkedQueue />}
      {!logs && images.length > 0 && (
        <details className="image-queue">
          <summary>当前项目 · {images.length} 项图片任务</summary>
          {images.map((t) => (
            <button className="job-line" key={t.id} onClick={() => show('生图任务')}>
              <span>
                {t.role || p.shots.find((s) => s.id === t.shot)?.title || '素材'} ·{' '}
                {{ first: '首帧', last: '尾帧', portrait: '定妆照', reference: '参考图' }[t.target]}
              </span>
              <small>{availableImageTask(t) ? '待 AI 领取' : 'AI 制作中'}</small>
            </button>
          ))}
        </details>
      )}
      {logs ? (
        state.audit.map((e, i) => (
          <article key={i}>
            <span>
              {{ agent: 'AI', human: '用户', worker: '工作台' }[e.actor]} · {e.action}
            </span>
            <p>{e.detail}</p>
            <small>{new Date(e.at).toLocaleString()}</small>
          </article>
        ))
      ) : state.jobs.length ? (
        state.jobs.map((j) => (
          <article key={j.id} className={'queue-job ' + j.state}>
            <div className="row">
              <strong className="grow">{j.title}</strong>
              <small className={j.state === 'failed' ? 'danger' : ''}>
                {
                  {
                    done: '已完成',
                    failed: '失败',
                    cancelled: '已取消',
                    running: '执行中',
                    queued: '排队第 ' + j.position + ' 位',
                  }[j.state]
                }
              </small>
              {['running', 'queued'].includes(j.state) && (
                <button
                  className="icon"
                  data-hint="取消"
                  aria-label="取消"
                  onClick={() => act('cancel_job', { job: j.id })}
                >
                  <X />
                </button>
              )}
            </div>
            <TaskStatus j={j} />
            {(j.state === 'failed' || j.state === 'cancelled') && (j.action === 'enhance' || j.video) && (
              <button className="link" onClick={() => act('retry_job', { job: j.id }, '已重新加入队列')}>
                <RefreshCw />
                按当前预算重试
              </button>
            )}
            {j.action === 'export' && j.state === 'done' && (
              <div className="row">
                <button
                  className="primary"
                  onClick={() => {
                    show('')
                    go('作品库')
                  }}
                >
                  查看作品
                </button>
                <button onClick={() => act('reveal', { project: j.project, export: j.result })}>
                  定位文件
                </button>
              </div>
            )}
            {j.shot && j.state === 'done' && p?.id === j.project && p.shots.some((s) => s.id === j.shot) && (
              <button
                className="link"
                onClick={() => {
                  select(j.shot)
                  show('')
                  go(j.action === 'image' ? '素材准备' : '剪辑')
                }}
              >
                {j.action === 'image' ? '查看候选图' : '查看镜头版本'}
                <ChevronRight />
              </button>
            )}
            {j.action === 'install' && (
              <button className="link" onClick={() => show('环境中心')}>
                检查环境
                <ChevronRight />
              </button>
            )}
          </article>
        ))
      ) : (
        <Empty>
          <Clock3 />
          {images.length ? '没有本机渲染任务' : '还没有任务'}
        </Empty>
      )}
    </Modal>
  )
}
export function Export() {
  const { p, act, show, go } = useStudio()
  const [size, set] = useState(1080)
  const blocked = blocks(p)
  return (
    <Modal title="导出成片">
      <h3>{p.title}</h3>
      <p>
        {p.ratio}　·　H.264 / AAC　·　24 fps　·　{p.shots.length} 个镜头
      </p>
      <Field name="输出规格">
        <select value={size} onChange={(e) => set(+e.target.value)}>
          <option value={1080}>1080P · 高清原比例</option>
          <option value={720}>720P · 小文件</option>
        </select>
      </Field>
      {blocked.length > 0 ? (
        <div className="warn">
          {blocked.map((t) => (
            <div key={t}>{t}</div>
          ))}
        </div>
      ) : (
        <p>所有镜头已审核通过。确认后才会渲染整条时间线，与原素材分开保存。</p>
      )}
      <div className="row">
        <button onClick={() => act('open_folder', { place: 'exports' })}>
          <HardDrive />
          导出目录
        </button>
        <button
          className="primary"
          disabled={!!blocked.length}
          onClick={async () => {
            if (await act('export_film', { project: p.id, size, confirm: true })) show('任务队列')
          }}
        >
          确认导出
          <ArrowUpRight />
        </button>
      </div>
      {p.exports.length > 0 && (
        <button
          onClick={() => {
            show('')
            go('作品库')
          }}
        >
          <FolderOpen />
          管理已保存的作品 · {p.exports.length}
        </button>
      )}
    </Modal>
  )
}
