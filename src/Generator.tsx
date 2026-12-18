import { useState, useEffect } from 'react'
import {
  WandSparkles,
  Clapperboard,
  ScanLine,
  ImagePlus,
  AudioLines,
  BookOpen,
  Save,
  FileText,
} from 'lucide-react'
import { presets, type Shot } from '../studio/types'
import { useStudio, Field, media, UploadButton, Modal } from './ui'
export function Generator() {
  const { act, s, p, show, inspect, state } = useStudio()
  const [v, set] = useState(s)
  const [quality, q] = useState('standard'),
    [kind, k] = useState('video'),
    [strength, weight] = useState(0.45)
  const [edited, dirty] = useState(false)
  const [rev, revision] = useState(p.rev)
  const change = (a: Partial<Shot>) => {
    if (!edited) revision(p.rev)
    dirty(true)
    set({ ...v, ...a })
  }
  const ref = (id: string) =>
    change({
      refs: v.refs.includes(id) ? v.refs.filter((x) => x !== id) : [...v.refs, id],
      mode: v.mode === 'text' ? 'reference' : v.mode,
    })
  useEffect(() => {
    if (!edited) set(s)
  }, [s, edited])
  const ids = { project: p.id, shot: s.id }
  async function save() {
    if (!edited) return p.rev
    const {
      title,
      description,
      english,
      dialogue,
      notes,
      style,
      seed,
      steps,
      model,
      mode,
      refs,
      prompt,
      seconds,
    } = v
    const r = await act('edit_shot', {
      ...ids,
      revision: rev,
      values: {
        title,
        description,
        english,
        dialogue,
        notes,
        style,
        seed,
        steps,
        model,
        mode,
        refs,
        prompt,
        seconds,
      },
    })
    if (r) dirty(false)
    return r?.revision
  }
  return (
    <>
      <div className="scroll inspect">
        <div className="filters">
          {[
            ['video', '视频'],
            ['image', '生图'],
            ['enhance', '超分'],
          ].map(([key, text]) => (
            <button key={key} className={kind === key ? 'active' : ''} onClick={() => k(key)}>
              {text}
            </button>
          ))}
        </div>
        {kind === 'enhance' ? (
          <>
            <h3>Real-ESRGAN x2plus</h3>
            <p>将选中视频的宽高放大两倍，保护人脸纹理，保留同期声。完成后作为新版本加入候选。</p>
            <Field name={'细节强度 · ' + Math.round(strength * 100) + '%'}>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.05}
                value={strength}
                onChange={(e) => weight(+e.target.value)}
              />
            </Field>
            <button onClick={() => show('环境中心')}>检查超分环境</button>
          </>
        ) : (
          <>
            <Field name="镜头名称">
              <input value={v.title} onChange={(e) => change({ title: e.target.value })} />
            </Field>
            <Field name="画面描述">
              <textarea
                rows={4}
                placeholder="清晨，白鸭划过平静的湖面，远处有雾…"
                value={v.description}
                onChange={(e) => change({ description: e.target.value })}
              />
            </Field>
            {kind === 'video' && (
              <Field name="人物对白">
                <textarea
                  rows={2}
                  value={v.dialogue}
                  onChange={(e) => change({ dialogue: e.target.value })}
                  placeholder="角色名：台词，每行一句"
                />
              </Field>
            )}
            <div className="row">
              <strong className="grow">参考素材 · {v.refs.length}</strong>
              {!edited && <UploadButton label="导入" shot={s.id} />}
            </div>
            <small>依次选人物图和音色，角标表示顺序。首尾帧仅选图片。</small>
            <div className="bind">
              {[...p.assets]
                .sort((a, b) => +v.images.includes(b.id) - +v.images.includes(a.id))
                .map((a) => (
                  <button
                    key={a.id}
                    title={a.name + ' · 右键预览'}
                    className={v.refs.includes(a.id) ? 'chosen' : ''}
                    onClick={() => ref(a.id)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      inspect(a.id)
                    }}
                  >
                    {a.thumbnail ? (
                      <img src={media(p, a.id, true)} />
                    ) : (
                      <>
                        <AudioLines />
                        <small>{a.name}</small>
                      </>
                    )}
                    {v.refs.includes(a.id) && <b>{v.refs.indexOf(a.id) + 1}</b>}
                  </button>
                ))}
            </div>
            {kind === 'video' && (
              <div className="two">
                <Field name="生成模式">
                  <select value={v.mode} onChange={(e) => change({ mode: e.target.value as Shot['mode'] })}>
                    <option value="text">文生视频</option>
                    <option value="reference">多参考 · 原声</option>
                    <option value="frames">首尾帧</option>
                  </select>
                </Field>
                <Field name="时长 · 秒">
                  <input
                    type="number"
                    min={2}
                    max={15}
                    value={v.seconds}
                    onChange={(e) => change({ seconds: +e.target.value })}
                  />
                </Field>
              </div>
            )}
            <div className="two">
              <Field name="风格">
                <select value={v.style} onChange={(e) => change({ style: e.target.value })}>
                  {presets.map((w) => (
                    <option key={w}>{w}</option>
                  ))}
                </select>
              </Field>
              <Field name="清晰度">
                <select value={quality} onChange={(e) => q(e.target.value)}>
                  <option value="draft">低成本试拍</option>
                  <option value="standard">标准 · 720 级</option>
                  <option value="large">高清 · 1080 级</option>
                </select>
              </Field>
            </div>
            <Field name="英文动作 · 优先使用" hint="留空由本地词库提取。复杂情节建议让 AI 翻译和编排。">
              <textarea rows={3} value={v.english} onChange={(e) => change({ english: e.target.value })} />
            </Field>
            {v.prompt && (
              <div className="warn">
                已启用手写提示词，覆盖视频自动扩写。
                <button className="link" onClick={() => change({ prompt: '' })}>
                  恢复自动
                </button>
              </div>
            )}
            <div className="row">
              <button
                className="grow"
                onClick={async () => {
                  if (await save()) show('提示词')
                }}
              >
                <FileText />
                预览提示
              </button>
              <button
                className="grow"
                onClick={async () => {
                  if (await save()) show('创作请求')
                }}
              >
                <WandSparkles />
                交给 AI
              </button>
            </div>
            {state.config.apiBase && (
              <button
                onClick={async () => {
                  const revision = await save()
                  if (revision)
                    await act('prompt_assist', { ...ids, revision, task: 'rewrite' }, '英文动作已更新')
                }}
              >
                用配置的 API 扩写
              </button>
            )}
            <details className="detail">
              <summary>更多参数与手写提示</summary>
              <div className="stack">
                <Field name="H3 权重">
                  <select
                    value={v.mode === 'reference' || kind === 'image' ? 'ref' : v.model}
                    disabled={v.mode === 'reference' || kind === 'image'}
                    onChange={(e) => change({ model: e.target.value })}
                  >
                    <option value="auto">跟随工作台</option>
                    <option disabled value="ref">
                      Ref2VA INT4
                    </option>
                    <option value="fl">FL2VA INT4</option>
                    <option value="nv">FL2VA NVFP4</option>
                    <option value="int8">FL2VA INT8</option>
                  </select>
                </Field>
                <div className="two">
                  {(['seed', 'steps'] as const).map((key) => (
                    <Field key={key} name={key === 'seed' ? '随机种子' : '采样步数'}>
                      <input
                        type="number"
                        value={v[key]}
                        onChange={(e) => change({ [key]: +e.target.value })}
                      />
                    </Field>
                  ))}
                </div>
                <Field name="导演备注">
                  <textarea value={v.notes} onChange={(e) => change({ notes: e.target.value })} />
                </Field>
                <Field name="视频手写提示词 · 六段英文">
                  <textarea rows={7} value={v.prompt} onChange={(e) => change({ prompt: e.target.value })} />
                </Field>
                <button onClick={() => show('经验库')}>
                  <BookOpen />
                  创作经验
                </button>
              </div>
            </details>
            {edited && rev !== p.rev && (
              <button
                onClick={() => {
                  dirty(false)
                  set(s)
                }}
              >
                放弃草稿，读取最新版本
              </button>
            )}
          </>
        )}
      </div>
      <div className="review row">
        <button disabled={!edited} onClick={save}>
          <Save />
          保存
        </button>
        <button
          className="primary grow"
          disabled={kind === 'enhance' && !s.take}
          onClick={async () => {
            const revision = await save()
            if (
              revision &&
              (await act('generate_shot', { ...ids, revision, kind, quality, strength }, '任务已提交'))
            )
              show('任务队列')
          }}
        >
          {kind === 'video' ? <Clapperboard /> : kind === 'image' ? <ImagePlus /> : <ScanLine />}
          {kind === 'video' ? '生成视频' : kind === 'image' ? '生成图片' : '开始超分'}
        </button>
      </div>
    </>
  )
}
export function Prompt() {
  const { p, s, panel, read, state } = useStudio()
  const [data, set] = useState<{ prompt: string; warn: string[] }>(),
    [image, toggle] = useState(false)
  useEffect(() => {
    if (panel === '提示词') read('inspect_prompt', { project: p.id, shot: s.id, image }).then(set)
  }, [p.rev, s?.id, image])
  return (
    <Modal title={panel} wide>
      {panel === '提示词' ? (
        <>
          <div className="row">
            <button className={!image ? 'primary' : ''} onClick={() => toggle(false)}>
              原声视频
            </button>
            <button className={image ? 'primary' : ''} onClick={() => toggle(true)}>
              静帧
            </button>
          </div>
          {data?.warn.map((v) => (
            <div key={v} className="warn">
              {v}
            </div>
          ))}
          <pre>{data?.prompt}</pre>
          <CopyText text={data?.prompt || ''} />
        </>
      ) : panel === '经验库' ? (
        state.guide.map(([name, body], i) => (
          <article key={i}>
            <h3>
              0{i + 1}　{name}
            </h3>
            <p>{body}</p>
          </article>
        ))
      ) : (
        <>
          <p>将下面的请求发给已连接镜织 MCP 的 Codex。AI 会读取当前项目和审核意见。</p>
          <CopyText
            display
            text={
              '使用 shotweave MCP，读取项目 ' +
              p.id +
              ' 的 get_project 和 pending_work。根据我的创意与反馈，完善剧本和分镜，用 edit_shot 写入每镜忠实的英文动作 english、中文对白和建议时长，保留已有素材，逐镜检查 inspect_prompt。先给我看剧本，未经要求不导出。'
            }
          />
        </>
      )}
    </Modal>
  )
}
export function CopyText({ text, display = false }: { text: string; display?: boolean }) {
  const { notify } = useStudio()
  return (
    <>
      {display && <pre>{text}</pre>}
      <button
        onClick={() =>
          navigator.clipboard
            .writeText(text)
            .then(() => notify('已复制'))
            .catch(() => notify('请选中文字复制'))
        }
      >
        复制到剪贴板
      </button>
    </>
  )
}
