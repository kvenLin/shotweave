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
    label: /^\s*首页推荐封面\s*[（(]\s*4\s*[:：]\s*3\s*[）)]\s*$/,
    preview: /^\s*4\s*[:：]\s*3\s*封面预览\s*$/,
    unchanged: /检测到首页推荐封面[（(]4[:：]3[）)]未修改/,
    editor: '#editor_4_3',
    aspect: 4 / 3,
  },
  {
    key: 'coverWide',
    ratio: '16:9',
    label: /^\s*个人空间封面\s*[（(]\s*16\s*[:：]\s*9\s*[）)]\s*$/,
    preview: /^\s*16\s*[:：]\s*9\s*封面预览\s*$/,
    unchanged: /检测到个人空间封面[（(]16[:：]9[）)]未修改/,
    editor: '#editor_16_9',
    aspect: 16 / 9,
  },
] as const
type Slot = (typeof slots)[number]

async function unique(locator: Locator, timeout = 4200) {
  const visible = locator.filter({ visible: true })
  await visible.first().waitFor({ state: 'visible', timeout })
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

// The main editor has a shared hidden image input. A separate compact layout
// builds the input when clicked. Never use a page-wide file input or a global
// "完成" control, and never retry a file selection through a second route.
async function pictureField(panel: Locator, native: boolean, page: Page) {
  if (native) {
    const group = await unique(panel.locator('.cover-editor-panel-select .cover-upload'))
    await unique(group.locator('.upload-area'))
    const field = group.locator('input[type=file]')
    guard((await field.count()) === 1, '封面输入框不唯一')
    return field.elementHandle({ timeout: 2000 })
  }

  const captions = 'contains(., "上传封面") and contains(., "拖拽图片或点击上传")'
  const picker = await unique(
    panel.locator('xpath=.//*[' + captions + ' and not(.//*[' + captions + ']) and not(.//canvas)]'),
  )
  guard(
    await picker.evaluate(
      (el) => !el.closest('#editor_4_3,#editor_16_9') && !el.querySelector('button[type="submit"]'),
    ),
    '封面按钮范围不明确',
  )
  const child = picker.getByText('拖拽图片或点击上传', { exact: true }).filter({ visible: true })
  const trigger = (await child.count()) ? await unique(child) : picker
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 3800 }),
    trigger.click({ timeout: 2700 }),
  ])
  guard(chooser.page() === page, '文件入口已变化')
  return chooser.element()
}

async function preview(area: Locator, slot: Slot, signal: AbortSignal) {
  return sample(await area.screenshot({ timeout: 2600, scale: 'css' }), slot.aspect, signal)
}

async function snapshot(panel: Locator, slot: Slot, signal: AbortSignal) {
  const root = await unique(panel.locator(slot.editor))
  // Fabric stacks its input canvas above its drawing canvas. Capture the
  // composited viewport including both, not either canvas's backing pixels.
  return preview(root, slot, signal)
}

async function verifyAll(panel: Locator, images: Map<Slot, Buffer>, signal: AbortSignal) {
  for (const [slot, expected] of images) {
    guard(distance(await snapshot(panel, slot, signal), expected) < 18, '封面预览已变化')
  }
}

async function verifyActive(panel: Locator, native: boolean, slot: Slot) {
  await unique(panel.getByText(slot.preview))
  if (native) await unique(panel.locator('.cover-editor-panel-canvas > .active ' + slot.editor))
  const sync = native ? panel.locator('.cover-editor-panel-canvas') : panel
  guard(
    !(await sync
      .locator(
        'input[type=checkbox]:checked,[role=checkbox][aria-checked=true],.sync-checkbox.checked,.sync-checkbox.bcc-checkbox-checked',
      )
      .count()),
    '双比例联动未关闭',
  )
}

// A single-ratio edit can trigger a second modal. Opt out only when the
// destination is the *other* ratio and the full directional question matches.
// Never confirm a crop, a declaration or a generic site prompt.
async function keepIndependent(modal: Locator, slot: Slot, recheck: () => Promise<void>) {
  const other = slot === slots[0] ? slots[1] : slots[0]
  const dialog = await unique(modal)
  const content = (await dialog.innerText({ timeout: 1500 })).replace(/\s/g, '').replace(/：/g, ':')
  guard(
    other.unchanged.test(content) &&
      content.includes('是否将「' + slot.ratio + '封面」的改动同步到「' + other.ratio + '封面」'),
    '同步画幅不明确',
  )
  const footer = dialog.locator('.bcc-dialog__footer')
  const decline = await unique(footer.getByRole('button', { name: /^不同步[，,]\s*手动编辑$/ }))
  await unique(footer.getByRole('button', { name: '确认同步', exact: true }))
  await recheck()
  await decline.click({ timeout: 2200 })
  await dialog.waitFor({ state: 'hidden', timeout: 3500 })
  return other
}

export async function fillBiliEditor(
  frame: Frame,
  page: Page,
  run: Run,
  recheck: () => Promise<void>,
): Promise<'legacy' | 'applied' | { attention: string }> {
  const entry = frame.getByText('添加封面', { exact: true }).filter({ visible: true })
  const home = frame.locator('#editor_4_3').filter({ visible: true })
  const dialog = frame.locator('.cover-editor.bcc-dialog__wrap .bcc-dialog').filter({ visible: true })
  const opened = (await home.count()) || (await dialog.count())
  if (!opened && !(await entry.count())) return 'legacy'
  const { signal } = run
  let issue = '未能点击添加封面，请在官网检查封面入口'
  try {
    if (!opened) {
      const button = await unique(entry)
      await recheck()
      await button.click({ timeout: 2500 })
    }
    // The title is a bare text node with leading spaces next to a close icon.
    // Identify the actual editor instead of matching the title's raw text.
    issue = '封面制作已打开，未能定位两种画幅的编辑区'
    await unique(home, 12000)
    const native = (await dialog.count()) > 0
    const panel = native
      ? await unique(dialog)
      : home.locator('xpath=ancestor::*[.//*[@id="editor_16_9"] and contains(., "封面制作")][1]')
    guard(
      (await panel.count()) === 1 &&
        (await panel.evaluate((n) => !['HTML', 'BODY', 'MICRO-APP-BODY', 'MICRO-APP'].includes(n.tagName))),
      '封面范围不明确',
    )
    for (const slot of slots) await unique(panel.locator(slot.editor))
    const targets = slots.filter((s) => run[s.key])
    guard(targets.length, '未选择封面')
    const verified = new Map<Slot, Buffer>()
    let lastFile = ''
    for (const slot of targets) {
      issue = '请核对 ' + slot.ratio + ' 画幅并关闭双比例同步改动'
      const label = await unique(panel.getByText(slot.label))
      const active = panel.getByText(slot.preview).filter({ visible: true })
      await recheck()
      if (!(await active.count())) await label.click({ timeout: 2400 })
      await verifyActive(panel, native, slot)
      run.progress('filling', '正在设置 B站 ' + slot.ratio + ' 封面')
      const file = run[slot.key]!
      run.verify()
      const buffer = fs.readFileSync(file)
      guard(buffer.length <= 2 * 1024 * 1024 && buffer.readUInt16BE(0) === 0xffd8, '封面无效')
      issue = '无法比对 ' + slot.ratio + ' 封面，请检查本地媒体工具和官网预览'
      const expected = await sample(buffer, slot.aspect, signal)
      const before = await snapshot(panel, slot, signal)
      issue = '未能确认 ' + slot.ratio + ' 图片上传入口，请在封面制作面板选择图片'
      await recheck()
      const field = await pictureField(panel, native, page)
      issue = slot.ratio + ' 文件选择框的来源或图片格式无法确认'
      guard(field && (await field.ownerFrame()) === frame, '文件入口已变化')
      guard(
        await field.evaluate((el, previous) => {
          if (
            !(el instanceof HTMLInputElement) ||
            el.type !== 'file' ||
            el.disabled ||
            el.webkitdirectory ||
            (el.files?.length && (!previous || el.files.length !== 1 || el.files[0].name !== previous))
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
        }, lastFile),
        '请选择图片入口',
      )
      await verifyActive(panel, native, slot)
      await recheck()
      issue = slot.ratio + ' 图片未能交给封面编辑器，请检查文件选择框'
      lastFile = path.basename(file)
      await field.setInputFiles({ name: lastFile, mimeType: 'image/jpeg', buffer }, { timeout: 8000 })
      issue = slot.ratio + ' 封面已交给官网，但预览尚未核实，请核对裁切'
      for (let attempt = 0; attempt < 12; attempt++) {
        await delay(320, undefined, { signal })
        const current = await snapshot(panel, slot, signal)
        if (distance(current, expected) < 18 && distance(before, current) > 2) {
          verified.set(slot, expected)
          break
        }
      }
      if (!verified.has(slot)) return { attention: issue }
    }
    const modal = frame.locator('.videoup-confirm-modal.bcc-dialog__wrap').filter({ visible: true })
    const done = native
      ? panel
          .locator('.cover-editor-button .button.submit')
          .filter({ hasText: /^\s*完成[\s\u200b\ue000-\uf8ff]*$/u })
      : panel.getByText(/^\s*完成[\s\u200b\ue000-\uf8ff]*$/u)
    const finish = async () => {
      issue = '封面预览与选用图片不一致，请检查同步改动和裁切'
      await delay(400, undefined, { signal })
      await verifyAll(panel, verified, signal)
      issue = '封面已预览，请在官网检查并完成封面设置'
      const accept = await unique(done)
      await recheck()
      await accept.click({ timeout: 2500 })
      issue = '已点击封面完成，尚未确认回填，请在创作页核对'
      await Promise.race([
        home.waitFor({ state: 'hidden', timeout: 10000 }),
        modal.first().waitFor({ state: 'visible', timeout: 10000 }),
      ])
    }
    await finish()
    if (await modal.count()) {
      issue = '请在官网核对封面画幅提示，镜织未选择同步裁切'
      if (!native || targets.length !== 1) return { attention: issue }
      const other = await keepIndependent(modal, targets[0], recheck)
      if (await home.count()) {
        // Bilibili returns to the other canvas after "不同步，手动编辑".
        // Keep that image intact and finish once more, without selecting a file.
        await verifyActive(panel, native, other)
        await finish()
      }
      if (await modal.count()) return { attention: '官网再次要求核对封面，请手动完成设置' }
    }
    await home.waitFor({ state: 'hidden', timeout: 5000 })
    await entry.waitFor({ state: 'hidden', timeout: 4500 })
    await recheck()
    // Only the main (4:3) cover is visible after returning to the form. Never
    // treat an AI suggestion or the mere closure of the editor as its receipt.
    const main = verified.get(slots[0])
    if (native && main) {
      issue = '填写页的四比三封面缩略图尚未匹配选图，请在原稿核对'
      const thumb = await unique(
        frame.locator('.cover-content .cover-main .cover-module-main .cover-slot .cover-img'),
      )
      for (let i = 0; i < 10; i++) {
        await delay(300, undefined, { signal })
        if (distance(await preview(thumb, slots[0], signal), main) < 18) {
          await recheck()
          return 'applied'
        }
      }
      return { attention: issue }
    }
    return 'applied'
  } catch {
    signal.throwIfAborted()
    return { attention: issue }
  }
}
