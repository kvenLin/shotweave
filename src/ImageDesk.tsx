import { useState } from 'react'
import { ArrowRight, CircleCheck, Copy, ImagePlus, Images, Sparkles, Workflow } from 'lucide-react'
import { useStudio, media, Field, Modal, UploadButton, Empty, pad } from './ui'
import { Overlay } from './Overlay'
import { activeImageTasks, availableImageTask } from '../studio/prep'
import { picturePlan } from '../studio/assessment'
import { asset, hasRight, type Shot, type ImageTask } from '../studio/types'

export const names = { first: '首帧', last: '尾帧', reference: '参考图', portrait: '定妆照' }
const stages = {
  pending: '等 AI 领取',
  claimed: 'AI 处理中',
  returned: '已回填',
  failed: '需要处理',
  cancelled: '已取消',
}
export function ImageLink({ shot }: { shot?: Shot }) {
  const { p, show } = useStudio()
  const tasks = activeImageTasks(p).filter((t) => !shot || t.shot === shot.id)
  return (
    <button className="link" onClick={() => show('生图任务')}>
      <Sparkles />
      生图任务{tasks.length ? ' · ' + tasks.length : ''}
    </button>
  )
}
function Brief({ input }: { input: Pick<ImageTask, 'target' | 'shot' | 'role' | 'source' | 'note'> }) {
  const { p } = useStudio()
  const { prompt, refs } = picturePlan(p, input)
  return (
    <details className="draw-brief">
      <summary>查看发送内容{refs.length ? ' · ' + refs.length + ' 张参考图' : ''}</summary>
      {refs.length > 0 && (
        <div className="ref-strip">
          {refs.map((id) => (
            <span key={id}>
              <img src={media(p, id, true)} />
              {asset(p, id)?.name || '原图不可用'}
            </span>
          ))}
        </div>
      )}
      <pre>{prompt}</pre>
    </details>
  )
}
export function RequestPicture({
  target,
  shot,
  role,
  source,
  close,
}: {
  target: ImageTask['target']
  shot?: Shot
  role?: string
  source?: string
  close: () => void
}) {
  const { p, act, show, state } = useStudio()
  const [text, edit] = useState(''),
    [busy, set] = useState(false)
  const enabled = state.config.agent && hasRight(p.rights, 'generate_image')
  const hint = {
    first: '例如，双手自然放下，等她问完再抬手。保持原来的构图。',
    last: '例如，动作落在回眸的一瞬，保持光线与首帧一致。',
    portrait: '写明角色年龄、五官、服饰与气质，或指定需要保留和调整的细节。',
    reference: '描述要画的主体，或写下你想调整的细节。',
  }[target]
  const send = async (direct: boolean) => {
    if (busy || !text.trim()) return
    set(true)
    const r = direct
      ? await act('start_imagegen', {
          project: p.id,
          revision: p.rev,
          shot: shot?.id,
          target,
          note: text.trim(),
          role,
          source,
        })
      : shot
        ? await act('request_changes', {
            project: p.id,
            shot: shot.id,
            area: target,
            body: text.trim(),
            image: true,
          })
        : await act('request_image', { project: p.id, target, note: text.trim(), role, source })
    set(false)
    if (r) {
      close()
      show('生图任务')
    }
  }
  return (
    <Overlay
      title={'生成' + names[target] + (shot || role ? ' · ' + (shot?.title || role) : '')}
      onClose={close}
    >
      <div className="image-path">
        <Sparkles />
        <div>
          <b>Codex 内置 ImageGen</b>
          <small>本机 Codex · 使用 ChatGPT 登录</small>
        </div>
        <ArrowRight />
        <Images />
        <b>候选图</b>
      </div>
      <Field
        name="这次要画什么，或改哪里？"
        hint={'工作台会附上' + p.ratio + ' 画幅、项目风格' + (shot ? '、分镜和已确认的角色资料' : '') + '。'}
      >
        <textarea
          autoFocus
          maxLength={2400}
          rows={4}
          value={text}
          onChange={(e) => edit(e.target.value)}
          placeholder={hint}
        />
      </Field>
      <Brief input={{ target, shot: shot?.id, role, source, note: text.trim() }} />
      <small>
        立即生成会将本次画面要求和所示参考图发送给 Codex，使用账号额度。新图自动回填为候选。交给 MCP
        仅登记待办。
      </small>
      {!enabled && (
        <small className="amber">
          可先登记待办。生成前请在「AI 接入」允许 MCP 访问，并开启本项目的「读取」和「图片生成」。
        </small>
      )}
      <div className="end draw-actions">
        <button onClick={close} disabled={busy}>
          取消
        </button>
        <button disabled={!text.trim() || busy} onClick={() => send(false)}>
          <ImagePlus />
          交给 MCP
        </button>
        <button className="primary" disabled={!enabled || !text.trim() || busy} onClick={() => send(true)}>
          <Sparkles />
          立即生成
        </button>
      </div>
    </Overlay>
  )
}
export function ImageDesk() {
  const { p, act, show, select, go, notify, inspect, ask, state } = useStudio()
  const [pending, submit] = useState('')
  const enabled = state.config.agent && hasRight(p.rights, 'generate_image')
  async function generate(task: string) {
    if (pending) return
    submit(task)
    try {
      await act('start_imagegen', { project: p.id, task, revision: p.rev })
    } finally {
      submit('')
    }
  }
  const [view, set] = useState('all')
  const tasks = p.imageTasks || []
  const displayed = tasks.filter(
    (t) =>
      view === 'all' ||
      (view === 'open' ? !['returned', 'cancelled'].includes(t.state) : t.state === 'returned'),
  )
  const instruction = (task?: string) =>
    '请用 shotweave MCP 查项目 ' +
    p.id +
    ' 的 pending_work 和 list_image_tasks。' +
    (task ? '仅认领任务 ' + task : '逐项认领可领取的生图任务') +
    '，核对定妆照和参考图，按备注使用 Codex 内置 image_gen 生成图片，用 complete_image_task 回填，再 inspect_frame 核对。没有内置生图能力时请说明并标记失败。保留原图，等我选用，不生成视频。'
  const [copy, expand] = useState(false)
  const [selected, choose] = useState<string>()
  const send = async (task?: string) => {
    choose(task)
    try {
      await navigator.clipboard.writeText(instruction(task))
      notify('已复制' + (task ? '本张' : '全部待办') + '指令，请发到接入镜织的 Codex 对话')
    } catch {
      expand(true)
    }
  }
  return (
    <Modal title="生图任务" wide>
      <div className="desk-banner">
        <div className="row">
          <h3>
            <Sparkles />
            Codex ImageGen
          </h3>
          <button onClick={() => send()}>
            <Copy />
            复制 MCP 待办
          </button>
        </div>
        <p>
          点击「立即生成」将本项要求和关联图片发送给本机已登录的 Codex，使用账号额度。也可以复制指令交给 MCP
          客户端。图片回填后点击缩略图查看。
        </p>
        {!enabled && (
          <small className="amber">
            请在「AI 接入」允许 MCP 访问，并开启本项目的「读取」和「图片生成」。
          </small>
        )}
        <details open={copy} onToggle={(e) => expand(e.currentTarget.open)}>
          <summary>查看指令</summary>
          <pre>{instruction(selected)}</pre>
        </details>
      </div>
      <div className="row">
        <div className="filters">
          {['all', 'open', 'done'].map((v, i) => (
            <button key={v} className={view === v ? 'active' : ''} onClick={() => set(v)}>
              {['全部', '待处理', '已回填'][i]}
            </button>
          ))}
        </div>
        <small>{displayed.length} 个任务</small>
      </div>
      <div className="image-jobs">
        {displayed.map((t) => {
          const idx = p.shots.findIndex((s) => s.id === t.shot)
          const shot = p.shots[idx]
          const item = t.result && asset(p, t.result)
          const open = t.state === 'claimed' || t.state === 'pending'
          const expired = t.state === 'claimed' && availableImageTask(t)
          const stage = t.direct && (t.scheduled || t.state === 'claimed') && state.imageRuns?.[t.id]
          const manage = async (action: 'cancel' | 'retry') => {
            if (
              action === 'cancel' &&
              t.state === 'claimed' &&
              !(await ask(
                '取消这次回填？',
                t.direct
                  ? '将中断本次请求，已提交的生成可能已使用额度。'
                  : '接入的 AI 可能仍在生成，取消后这次认领会失效。',
                '取消任务',
              ))
            )
              return
            await act('manage_image_task', { project: p.id, task: t.id, action })
          }
          return (
            <section key={t.id} className="image-job">
              <button className="job-picture" disabled={!item} onClick={() => item && inspect(item.id)}>
                {item ? <img src={media(p, item.id, true)} /> : <Workflow />}
              </button>
              <div className="grow">
                <div className="row">
                  <strong>
                    {shot ? pad(idx + 1) + '  ' + shot.title : t.role || '项目素材'} · {names[t.target]}
                  </strong>
                  <span className={'task-state ' + t.state}>
                    {t.state === 'returned' && <CircleCheck />}
                    {expired ? '可重新领取' : stage || stages[t.state]}
                  </span>
                </div>
                <p>{t.note}</p>
                {(availableImageTask(t) || t.state === 'failed') && (!t.shot || shot) && <Brief input={t} />}
                {t.message && <small>{t.message}</small>}
                <div className="row wrap">
                  <small>
                    {new Date(t.created).toLocaleString()}
                    {t.provider ? ' · ' : ''}
                    {t.provider &&
                      { codex_imagegen: 'Codex ImageGen', client_api: '客户端 API', manual: '手动上传' }[
                        t.provider
                      ]}
                  </small>
                  <div className="row wrap">
                    {(availableImageTask(t) || t.state === 'failed') && (!t.shot || shot) && (
                      <button
                        className="primary"
                        disabled={!enabled || !!pending}
                        onClick={() => generate(t.id)}
                      >
                        <Sparkles />
                        {t.state === 'failed' ? '重新生成' : '立即生成'}
                      </button>
                    )}
                    {availableImageTask(t) && (
                      <button className="link" onClick={() => send(t.id)}>
                        <Copy />
                        只复制这张
                      </button>
                    )}
                    {(open || t.state === 'failed') && !(t.direct && t.state === 'claimed') && (
                      <UploadButton task={t.id} label="手动回填" />
                    )}
                    {open && (
                      <button className="link" onClick={() => manage('cancel')}>
                        取消任务
                      </button>
                    )}
                    {['cancelled', 'failed'].includes(t.state) && (!t.shot || shot) && (
                      <button onClick={() => manage('retry')}>重新登记</button>
                    )}
                    {item && (
                      <button
                        className="link"
                        onClick={() => {
                          if (shot) {
                            select(shot.id)
                            go('素材准备')
                            show('')
                          } else show(t.role ? '角色音色' : '素材库')
                        }}
                      >
                        {shot ? '回分镜选用' : t.role ? '去确认定妆' : '查看素材'}
                        <ArrowRight />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </section>
          )
        })}
        {!displayed.length && (
          <Empty>
            <Images />
            在分镜写首尾帧备注，或从素材库提交生图需求。
          </Empty>
        )}
      </div>
    </Modal>
  )
}
