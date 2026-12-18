import { useState } from 'react'
import { ArrowRight, CircleCheck, Copy, ImagePlus, Images, Sparkles, Workflow } from 'lucide-react'
import { useStudio, media, Field, Modal, UploadButton, Empty, pad } from './ui'
import { Overlay } from './Overlay'
import { activeImageTasks, availableImageTask } from '../studio/prep'
import { stillPlan } from '../studio/assessment'
import { asset, type Shot, type ImageTask } from '../studio/types'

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
  const plan = shot && target !== 'portrait' ? stillPlan(p, shot, target) : undefined
  const [text, edit] = useState(''),
    [busy, set] = useState(false)
  const refs = [...new Set([...(source ? [source] : []), ...(plan?.refs || [])])]
  const hint = {
    first: '例如，双手自然放下，等她问完再抬手。保持原来的构图。',
    last: '例如，动作落在回眸的一瞬，保持光线与首帧一致。',
    portrait: '写明角色年龄、五官、服饰与气质，或指定需要保留和调整的细节。',
    reference: '描述要画的主体，或写下你想调整的细节。',
  }[target]
  const send = async () => {
    set(true)
    const r = shot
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
      title={'交给 AI 画' + names[target] + (shot || role ? ' · ' + (shot?.title || role) : '')}
      onClose={close}
    >
      <div className="image-path">
        <Sparkles />
        <div>
          <b>Codex 内置 ImageGen</b>
          <small>其他客户端可调用已授权的生图 API</small>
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
      {refs.length > 0 && (
        <div className="ref-strip">
          {refs.map((id) => (
            <span key={id}>
              <img src={media(p, id, true)} />
              {asset(p, id)?.name}
            </span>
          ))}
        </div>
      )}
      {plan && (
        <details>
          <summary>查看随附的画面要求</summary>
          <pre>{plan.prompt}</pre>
        </details>
      )}
      <small>提交后，请在接入镜织的 AI 对话里让它处理待办。新图单独保存，原图和已选版本都会保留。</small>
      {(!state.config.agent || !p.rights.includes('read') || !p.rights.includes('generate')) && (
        <small className="amber">本项目尚未开放 AI 读取或生成权限。可先登记，再到 MCP 设置中开启。</small>
      )}
      <div className="end">
        <button onClick={close}>取消</button>
        <button className="primary" disabled={!text.trim() || busy} onClick={send}>
          <ImagePlus />
          提交生图备注
        </button>
      </div>
    </Overlay>
  )
}
export function ImageDesk() {
  const { p, act, show, select, go, notify, inspect, ask } = useStudio()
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
            交给接入的 AI
          </h3>
          <button className="primary" onClick={() => send()}>
            <Copy />
            复制全部待办给 Codex
          </button>
        </div>
        <p>Codex 默认用内置 ImageGen。提交不会唤醒空闲对话。让 AI 处理待办后，生成的图片会回到这里。</p>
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
          const manage = async (action: 'cancel' | 'retry') => {
            if (
              action === 'cancel' &&
              t.state === 'claimed' &&
              !(await ask('取消这次回填？', '接入的 AI 可能仍在生成，取消后这次认领会失效。', '取消任务'))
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
                    {expired ? '可重新领取' : stages[t.state]}
                  </span>
                </div>
                <p>{t.note}</p>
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
                  <div className="row">
                    {availableImageTask(t) && (
                      <button className="link" onClick={() => send(t.id)}>
                        <Copy />
                        只复制这张
                      </button>
                    )}
                    {(open || t.state === 'failed') && <UploadButton task={t.id} label="手动回填" />}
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
