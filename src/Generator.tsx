import { useEffect, useState } from 'react'
import { Images, Video, ScanLine } from 'lucide-react'
import { useStudio, Modal, Field } from './ui'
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
              {String(i + 1).padStart(2, '0')}　{name}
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
              ' 的 get_project、pending_work 和 get_direction，按导演手册完善剧本和分镜。用 edit_shot 写入每镜忠实的英文动作 english、中文对白和建议时长，保留已有素材。先给我看剧本。获准拍摄后，试听并核对音色、检查 inspect_prompt 中的权重、预算和提示词。视频和超分只用镜织 generate_shot 排队，用 list_jobs 跟踪，生成后逐条看画面、听原声并用 record_take_review 记录建议。未经明确要求不导出。'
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
export function Generator() {
  const { go, p, s, act, show } = useStudio()
  const [strength, set] = useState(0.45)
  return (
    <div className="inspect scroll">
      <h3>补拍与版本</h3>
      <p>先准备图片和音色，再确认原生提示词。新片会作为候选版本保留。</p>
      <button onClick={() => go('素材准备')}>
        <Images />
        准备本镜素材
      </button>
      <button className="primary" onClick={() => go('视频生成')}>
        <Video />
        检查提示词与生成
      </button>
      <div className="line" />
      <h3>Real-ESRGAN x2plus</h3>
      <Field name={'细节强度 · ' + Math.round(strength * 100) + '%'}>
        <input
          type="range"
          min={0.05}
          max={1}
          step={0.05}
          value={strength}
          onChange={(e) => set(+e.target.value)}
        />
      </Field>
      <button
        disabled={!s.take}
        onClick={async () => {
          if (await act('generate_shot', { project: p.id, shot: s.id, kind: 'enhance', strength }))
            show('任务队列')
        }}
      >
        <ScanLine />
        开始超分
      </button>
    </div>
  )
}
