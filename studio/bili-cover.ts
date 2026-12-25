import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Frame, Page, Locator } from 'playwright-core'
import { cfg, exec, guard } from './base'
import type { Run } from './creator'

const slots = [
  {
    key: 'cover',
    ratio: '4:3',
    label: /^首页推荐封面\s*[（(]\s*4\s*[:：]\s*3\s*[）)]$/,
    preview: /^4\s*[:：]\s*3\s*封面预览$/,
    editor: '#editor_4_3',
    aspect: 4 / 3,
  },
  {
    key: 'coverWide',
    ratio: '16:9',
    label: /^个人空间封面\s*[（(]\s*16\s*[:：]\s*9\s*[）)]$/,
    preview: /^16\s*[:：]\s*9\s*封面预览$/,
    editor: '#editor_16_9',
    aspect: 16 / 9,
  },
] as const
type Slot = (typeof slots)[number]

async function unique(locator: Locator) {
  const visible = locator.filter({ visible: true })
  await visible.first().waitFor({ state: 'visible', timeout: 4200 })
  guard((await visible.count()) === 1, '封面入口不唯一')
  return visible
}

// The editor already contains a video still. A visible canvas, a new blob URL or
// a successful file selection alone cannot prove that the requested cover stuck.
// Compare the visible crop against the local JPEG. No screenshot leaves RAM.
async function sample(data: Buffer, aspect: number, signal: AbortSignal) {
  const crop = "crop='min(iw,ih*" + aspect + ")':'min(ih,iw/" + aspect + ")'"
  const job = exec(
    cfg.ffmpeg,
    [
      '-v',
      'error',
      '-nostdin',
      '-f',
      'image2pipe',
      '-i',
      'pipe:0',
      '-frames:v',
      '1',
      '-vf',
      crop + ',scale=24:18:flags=area',
      '-pix_fmt',
      'rgb24',
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    { encoding: 'buffer', windowsHide: true, timeout: 4000, signal, maxBuffer: 128 * 1024 },
  )
  job.child.stdin?.on('error', () => {}).end(data)
  const { stdout } = await job
  guard(stdout.length === 24 * 18 * 3, '无法读取封面预览')
  return stdout
}
function distance(a: Buffer, b: Buffer) {
  let sum = 0
  // Ignore the crop outline and corner controls.
  for (let y = 1; y < 17; y++)
    for (let x = 3; x < 69; x++) {
      const i = y * 72 + x
      sum += Math.abs(a[i] - b[i])
    }
  return sum / (16 * 66)
}

export async function fillBiliEditor(
  frame: Frame,
  page: Page,
  run: Run,
  recheck: () => Promise<void>,
): Promise<'legacy' | 'applied' | { attention: string }> {
  const entry = frame.getByText(/^添加封面$/).filter({ visible: true })
  const heading = frame.getByText(/^封面制作$/).filter({ visible: true })
  if (!(await entry.count()) && !(await heading.count())) return 'legacy'
  const { signal } = run
  let issue = '未能打开唯一的封面制作面板'
  try {
    if (!(await heading.count())) {
      const button = await unique(entry)
      await recheck()
      await button.click({ timeout: 2500 })
    }
    await unique(heading)
    // Restrict every action including “完成” to the common editor panel.
    const panel = await unique(
      heading.locator(
        'xpath=ancestor::*[.//*[@id="editor_4_3"] and .//*[@id="editor_16_9"] and .//*[normalize-space(.)="完成"]][1]',
      ),
    )
    guard(
      await panel.evaluate((n) => !['HTML', 'BODY', 'MICRO-APP-BODY'].includes(n.tagName)),
      '封面范围不明确',
    )
    const targets = slots.filter((s) => run[s.key])
    const verified = new Map<Slot, Buffer>()
    const snapshot = async (s: Slot) => {
      const area = await unique(panel.locator(s.editor))
      return sample(await area.screenshot({ timeout: 2400, scale: 'css' }), s.aspect, signal)
    }
    for (const slot of targets) {
      issue = '未能确认 ' + slot.ratio + ' 封面编辑区'
      const label = await unique(panel.getByText(slot.label))
      const active = panel.getByText(slot.preview).filter({ visible: true })
      await recheck()
      if (!(await active.count())) await label.click({ timeout: 2400 })
      await unique(active)
      if (
        targets.length > 1 &&
        (await panel.locator('input[type=checkbox]:checked,[role=checkbox][aria-checked=true]').count())
      ) {
        issue = '请先检查双比例同步改动，再分别核对两张封面'
        return { attention: issue }
      }
      run.progress('filling', '正在设置 B站 ' + slot.ratio + ' 封面')
      const file = run[slot.key]!
      run.verify()
      const buffer = fs.readFileSync(file)
      guard(buffer.length <= 2 * 1024 * 1024 && buffer.readUInt16BE(0) === 0xffd8, '封面无效')
      issue = '无法比对 ' + slot.ratio + ' 封面，请检查本地媒体工具和官网预览'
      const expected = await sample(buffer, slot.aspect, signal)
      const before = await snapshot(slot)
      // The two ratios share a single picker. Its input may be created off DOM
      // only for the duration of the native chooser event.
      issue = '未能确认 ' + slot.ratio + ' 图片上传入口，请在封面制作面板选择图片'
      const upload = await unique(panel.getByText(/^上传封面$/))
      const area = upload.locator('xpath=ancestor::*[.//*[normalize-space(.)="拖拽图片或点击上传"]][1]')
      const trigger = await unique(area.getByText('拖拽图片或点击上传', { exact: true }))
      await recheck()
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser', { timeout: 3800 }),
        trigger.click({ timeout: 2700 }),
      ])
      const field = chooser.element()
      guard(chooser.page() === page && (await field.ownerFrame()) === frame, '文件入口已变化')
      guard(
        await field.evaluate((el) => {
          if (
            !(el instanceof HTMLInputElement) ||
            el.type !== 'file' ||
            el.disabled ||
            el.webkitdirectory ||
            el.files?.length
          )
            return false
          const types = el.accept
            .toLowerCase()
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean)
          return (
            types.some((t) => /^(image\/(\*|jpe?g)|\.jpe?g)$/.test(t)) &&
            types.every((t) => /^(image\/[\w+*.-]+|\.(jpe?g|png|webp|gif|bmp|avif))$/.test(t))
          )
        }),
        '请选择图片入口',
      )
      await unique(active)
      await recheck()
      issue = slot.ratio + ' 封面已交给官网，但预览尚未核实，请核对裁切'
      await chooser.setFiles({ name: path.basename(file), mimeType: 'image/jpeg', buffer }, { timeout: 8000 })
      let matched = false
      for (let attempt = 0; attempt < 12; attempt++) {
        await delay(320, undefined, { signal })
        const current = await snapshot(slot)
        if (distance(current, expected) < 18 && distance(before, current) > 2) {
          matched = true
          break
        }
      }
      if (!matched) return { attention: issue }
      verified.set(slot, expected)
    }
    // A later upload may also replace the other ratio. Do not accept such a pair.
    await delay(400, undefined, { signal })
    for (const [slot, expected] of verified) {
      issue = slot.ratio + ' 封面预览与选用图片不一致，请检查同步改动和裁切'
      if (distance(await snapshot(slot), expected) >= 18) return { attention: issue }
    }
    issue = '封面已预览，请在官网检查并完成封面设置'
    const done = await unique(panel.getByText('完成', { exact: true }))
    await recheck()
    await done.click({ timeout: 2500 })
    await heading.waitFor({ state: 'hidden', timeout: 7500 })
    await entry.waitFor({ state: 'hidden', timeout: 4000 })
    await recheck()
    return 'applied'
  } catch {
    signal.throwIfAborted()
    return { attention: issue }
  }
}
