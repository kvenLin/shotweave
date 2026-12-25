import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { BrowserContext, Page, Frame, Locator } from 'playwright-core'
import { home, guard } from './base'
import { sites, type Channel, type Account, type Post, type Step } from './publication'
import { fillBiliEditor } from './bili-cover'

export type Run = {
  id: string
  post: Post
  file: string
  cover?: string
  coverWide?: string
  account?: string
  signal: AbortSignal
  progress: (step: Step, message: string) => void
  verify: () => void
}
const selectors = {
  bilibili: {
    path: /^\/(?:platform\/(?:v2\/)?upload(?:\/|$)|upload\/video)/,
    video: '.upload-wrp input[type="file"],.upload-btn input[type="file"],.bcc-upload input[type="file"]',
    title:
      'input[placeholder*="稿件标题"],input[placeholder*="输入标题"],.video-title input,.title-input-wrp input,.title-input input',
    desc: '.desc-textarea,.desc-wrp [contenteditable="true"],.desc-textarea-wrap [contenteditable="true"],.ql-editor[contenteditable="true"],textarea[placeholder*="简介"]',
    submit: /^(立即投稿|投稿|提交稿件)$/,
  },
  douyin: {
    path: /^\/creator-micro\/content\/(upload|publish|post\/video)(?:\/|$)/,
    video:
      'input[type=file].upload-btn-input,input[type=file].upload-input,[class^=container] input[type=file]',
    title: 'input[placeholder*="填写作品标题"],input[placeholder*="输入作品标题"]',
    desc: 'div.zone-container[contenteditable="true"],div[contenteditable="true"][data-placeholder*="作品描述"],.editor-kit-container [contenteditable="true"]',
    submit: /^发布$/,
  },
  xiaohongshu: {
    path: /^\/publish\/publish\/?$/,
    video: 'input[type=file].upload-input,[class^="upload-content"] input[type=file]',
    title: 'input[placeholder*="填写标题"],input[placeholder*="输入标题"]',
    desc: 'div.ProseMirror[contenteditable="true"],[contenteditable="true"][data-placeholder*="正文"]',
    submit: /^(发布|发布笔记)$/,
  },
}
type Gate = { state: 'login' | 'manual'; message: string }
const loginText = /^(扫码登录|手机号登录|登录后投稿|登录后发布|手机扫码登录|请先登录|APP扫一扫登录|短信登录)$/
const challenge = /请完成(?:下列)?验证|安全验证|请拖动滑块|身份验证|扫码验证|输入验证码|拼图验证/
const receipt =
  /^(投稿成功|稿件投递成功|发布成功|笔记发布成功|作品发布成功|视频发布成功|提交成功|您的稿件已提交)[！!。～]?$/
const errorText = /上传失败|文件类型不支持|视频格式不支持|文件过大|转码失败|视频处理失败/
const waiting = /上传中|正在上传|转码中|正在处理|校验中|正在检测/
const complete = /重新上传|上传成功|已上传|上传完成|更换视频|替换视频|重新选择视频|100%/
const required =
  /请(?:先)?(完成|选择|设置|勾选|添加|填写|确认).{0,10}(封面|分区|声明|验证码|协议|标签|内容类型|稿件类型)|必填项未填写/
const norm = (v: string) => v.replace(/[\s\u200b\ufeff]+/gu, ' ').trim()
const visible = async (l: Locator) =>
  l
    .filter({ visible: true })
    .first()
    .isVisible()
    .catch(() => false)
async function one(l: Locator) {
  const candidates = l.filter({ visible: true })
  return (await candidates.count()) === 1 ? candidates.first() : undefined
}
function originOf(c: Channel, url: string) {
  try {
    return new URL(url).origin === new URL(sites[c].entry).origin
  } catch {
    return false
  }
}
function creator(c: Channel, url: string) {
  if (!originOf(c, url)) return false
  const u = new URL(url)
  return (
    selectors[c].path.test(u.pathname) && !(c === 'xiaohongshu' && u.searchParams.get('target') === 'image')
  )
}
function check(page: Page, c: Channel, frame: Frame) {
  guard(
    !page.isClosed() && !frame.isDetached() && creator(c, page.url()) && creator(c, frame.url()),
    '创作页已变化',
  )
}
function frames(page: Page, c: Channel) {
  if (!creator(c, page.url())) return []
  return page.frames().filter((f) => creator(c, f.url()))
}
async function gate(page: Page, c: Channel): Promise<Gate | undefined> {
  const url = page.url()
  if (/passport\.|\/login(?:\/|[?#]|$)|\/signin(?:\/|[?#]|$)/i.test(url))
    return { state: 'login', message: '请在专用窗口登录，登录后重新检查' }
  if (!originOf(c, url))
    return url === 'about:blank'
      ? undefined
      : { state: 'manual', message: '创作页跳转到其他站点，已停止操作' }
  for (const f of [page.mainFrame(), ...frames(page, c).filter((f) => f !== page.mainFrame())]) {
    if (
      (await visible(f.getByText(challenge))) ||
      (await visible(f.locator('iframe[src*="captcha"],[class*="captcha-verify"]')))
    )
      return { state: 'manual', message: '平台要求本人验证，请到原窗口处理' }
    if (await visible(f.getByText(loginText)))
      return { state: 'login', message: '请在专用窗口完成登录，再重新检查' }
  }
}
async function displayName(page: Page, c: Channel) {
  if (!originOf(c, page.url())) return
  const names = new Set<string>()
  for (const frame of frames(page, c)) {
    const l = await one(
      frame.locator(
        '.header-user-name,.user-info .nickname,.user-info .user-name,[class*="userInfo"] [class*="nickName"],.creator-header [class*="user-name"]',
      ),
    )
    if (!l) continue
    const name = (await l.innerText({ timeout: 900 }).catch(() => '')).trim()
    if (name && name.length <= 60 && !name.includes('\n')) names.add(name)
  }
  if (names.size === 1) return [...names][0]
}
async function uploadField(page: Page, c: Channel) {
  const choices: { frame: Frame; field: Locator }[] = []
  for (const frame of frames(page, c)) {
    const list = frame.locator(
      'input[type=file][accept*="video" i],input[type=file][accept*="mp4" i],' + selectors[c].video,
    )
    const candidates = await list.evaluateAll(
      (nodes, channel) =>
        nodes.flatMap((n, i) => {
          const el = n as HTMLInputElement
          if (
            !el.isConnected ||
            el.disabled ||
            el.webkitdirectory ||
            el.files?.length ||
            (el.accept && !/mp4|video|m4v|mov/i.test(el.accept))
          )
            return []
          if (channel === 'bilibili') {
            // The real input is display:none inside the drop zone. Bilibili also mounts
            // an MP4 picker in a 1px helper outside the zone, sometimes before it.
            const zone = el.closest('.upload-wrp,.bcc-upload,.upload-btn')
            if (!zone && el.closest('micro-app,micro-app-body,.microapp-container,.york_videoup_wrapper'))
              return []
            const surface = zone ?? el
            const rect = surface.getBoundingClientRect()
            const style = getComputedStyle(surface)
            if (
              rect.width <= 2 ||
              rect.height <= 2 ||
              style.visibility !== 'visible' ||
              style.opacity === '0'
            )
              return []
            // Legacy forms can still have a bare, visible file picker.
            if (!zone && el.parentElement) {
              const parent = el.parentElement.getBoundingClientRect()
              if (parent.width <= 2 || parent.height <= 2) return []
            }
          }
          return [i]
        }),
      c,
    )
    for (const index of candidates) choices.push({ frame, field: list.nth(index) })
  }
  if (choices.length === 1) return choices[0]
}
// Resolve a concrete element before the last origin check. A redirect must not retarget a file picker.
async function attach(
  page: Page,
  r: Run,
  frame: Frame,
  field: Locator,
  kind: 'video' | 'cover' | 'coverWide',
) {
  const file = kind === 'video' ? r.file : r[kind]
  guard(file, '文件不可用')
  const handle = await field.elementHandle({ timeout: 3000 })
  guard(handle && (await handle.ownerFrame()) === frame, '文件入口已变化')
  guard(
    await handle.evaluate((el, type) => {
      if (!(el instanceof HTMLInputElement) || el.type !== 'file' || el.disabled || el.webkitdirectory)
        return false
      if (type !== 'video') return /image|\.jpe?g/i.test(el.accept)
      return !el.files?.length && (!el.accept || /video|mp4|m4v|mov/i.test(el.accept))
    }, kind),
    '文件入口已变化',
  )
  if (kind === 'video' && r.post.channel === 'bilibili') {
    // A framework remount can change what nth(index) means during the preflight.
    const current = await uploadField(page, 'bilibili')
    guard(
      current?.frame === frame &&
        (await current.field.evaluate((el, pinned) => el.isConnected && el === pinned, handle)),
      '文件入口已变化',
    )
  }
  check(page, r.post.channel, frame)
  r.signal.throwIfAborted()
  r.verify()
  if (kind === 'video') r.progress('uploading', '正在把选定的 MP4 交给创作页')
  await handle.setInputFiles(file, { timeout: 25000 })
}
async function readField(field: Locator) {
  return norm(
    await field.evaluate((n) =>
      n instanceof HTMLInputElement || n instanceof HTMLTextAreaElement
        ? n.value
        : (n as HTMLElement).innerText,
    ),
  )
}
async function writeField(field: Locator, value: string) {
  if ((await readField(field)) === norm(value)) return true
  if (!(await field.isEditable()) || !(await field.isVisible())) return false
  await field.fill(value, { timeout: 3600 })
  await field.blur({ timeout: 1200 })
  return (await readField(field)) === norm(value)
}
async function biliOptions(frame: Frame, page: Page, r: Run) {
  const { post } = r
  const missing: string[] = []
  const field = await one(
    frame.locator(
      'input[placeholder*="标签"],.tag-input-wrp input,.tag-input input,#tag-container input[type=text]',
    ),
  )
  const hasTag = async (t: string) =>
    (
      await frame
        .locator(
          '.tag-item,.label-item,.bcc-tag,.tag-list span,.tag-input-wrp .tag,#tag-container [class*="tag-item"]',
        )
        .filter({ visible: true })
        .allInnerTexts()
    ).some(
      (v) =>
        norm(v)
          .replace(/[×\ue000-\uf8ff]$/u, '')
          .trim() === t,
    )
  for (const t of post.tags) {
    if (await hasTag(t)) continue
    if (!field) {
      missing.push('标签')
      break
    }
    check(page, post.channel, frame)
    r.signal.throwIfAborted()
    await field.fill(t)
    check(page, post.channel, frame)
    r.signal.throwIfAborted()
    await field.press('Enter')
    await delay(160)
    if (!(await hasTag(t))) {
      missing.push('标签')
      break
    }
  }
  // Rights and optional declarations belong to the creator, never silently guess them.
  if (await visible(frame.getByText(/^创作声明$/))) missing.push('创作声明')
  else if (post.rights !== 'original') missing.push('稿件类型')
  else if (
    !(await visible(
      frame
        .locator('input[type=radio]:checked')
        .locator('..')
        .filter({ hasText: '自制' })
        .or(
          frame
            .locator(
              '[aria-checked=true],.check-radio-v2-container-active,.bcc-radio-checked,.radio-item.active',
            )
            .filter({ hasText: '自制' }),
        ),
    ))
  )
    missing.push('自制选项')
  if (post.category) {
    const selector = await one(
      frame.locator(
        '.type-selected,.type-picker .select-item,.type-container .select-item,.video-type .bcc-select-selection',
      ),
    )
    if (selector && norm(await selector.innerText()) !== post.category) {
      check(page, post.channel, frame)
      r.signal.throwIfAborted()
      await selector.click({ timeout: 1800 })
      const target = await one(frame.getByText(post.category, { exact: true }))
      check(page, post.channel, frame)
      r.signal.throwIfAborted()
      if (target) await target.click({ timeout: 1800 })
    }
    const category = await one(frame.getByText(/^分区$/))
    const selected = selector
      ? norm(await selector.innerText()) === post.category
      : category &&
        (await category.evaluate((n, expected) => {
          let row = n.parentElement
          for (let level = 0; row && level < 4; level++, row = row.parentElement)
            if (row.innerText.replace(/^[\s*]*分区\s*/, '').trim() === expected) return true
          return false
        }, post.category))
    if (!selected) missing.push('分区')
  } else missing.push('分区')
  return missing
}
// A Bilibili page can expose two pickers in either order. Never infer a ratio from DOM order.
async function biliPickers(fields: Locator) {
  return fields.evaluateAll((nodes) =>
    nodes.map((node) => {
      const input = node as HTMLInputElement
      const labels = Array.from(input.labels || [])
        .map((label) => label.textContent)
        .join(' ')
      let el: Element | null = input
      for (let level = 0; el && level <= 4; level++, el = el.parentElement) {
        if (
          el !== input &&
          el.querySelectorAll('input[type=file][accept*="image" i],input[type=file][accept*=".jpg" i]')
            .length > 1
        )
          break
        const label = [
          el.getAttribute('aria-label'),
          el.getAttribute('data-ratio'),
          el.getAttribute('data-aspect-ratio'),
          el.getAttribute('title'),
          level === 0 ? labels : el.textContent,
        ].join(' ')
        const main = /\b4\s*[:：/]\s*3\b/.test(label),
          wide = /\b16\s*[:：/]\s*9\b/.test(label)
        if (main || wide) return main && wide ? 'ambiguous' : wide ? 'coverWide' : 'cover'
      }
      return ''
    }),
  )
}
async function putCover(frame: Frame, page: Page, r: Run) {
  const c = r.post.channel
  const specific = frame.locator(
    '[class*="cover" i] input[type=file][accept*="image" i],[class*="cover" i] input[type=file][accept*=".jpg" i],input[type=file][aria-label*="封面"]',
  )
  for (const name of [
    /^(选择封面|设置封面|编辑封面|更换封面)$/,
    /^(本地上传|上传封面|本地封面|自定义封面)$/,
  ]) {
    if ((await specific.count()) > 0) break
    const trigger = await one(frame.getByText(name))
    if (trigger) {
      check(page, c, frame)
      await trigger.click({ timeout: 2200 })
      await delay(400)
    }
  }
  const kinds = (['cover', 'coverWide'] as const).filter((k) => r[k])
  const count = await specific.count()
  if (!count || count < kinds.length) return false
  if (c === 'bilibili') {
    const labels = await biliPickers(specific)
    if (count > 1 || r.coverWide || labels[0]) {
      if (!kinds.every((kind) => labels.filter((label) => label === kind).length === 1)) return false
      const verified: string[] = []
      for (const kind of kinds) {
        // Uploading can remount the entire form. Re-identify the picker and scope the receipt to it.
        const live = await biliPickers(specific)
        if (live.filter((k) => k === kind).length !== 1) return false
        const field = specific.nth(live.indexOf(kind))
        const container = field.locator('xpath=..')
        if (
          (await container
            .locator('input[type=file][accept*="image" i],input[type=file][accept*=".jpg" i]')
            .count()) !== 1
        )
          return false
        const preview = container.locator('img[src^="blob:"],img[src^="data:"]').filter({ visible: true })
        const before = await preview.evaluateAll((nodes) => nodes.map((n) => (n as HTMLImageElement).src))
        await attach(page, r, frame, field, kind)
        await delay(1000, undefined, { signal: r.signal })
        if (await visible(frame.locator('[role=dialog],.d-modal,.semi-modal'))) return false
        const next = await preview.evaluateAll((nodes) => nodes.map((n) => (n as HTMLImageElement).src))
        if (next.length !== 1 || before.includes(next[0]) || verified.includes(next[0])) return false
        verified.push(next[0])
      }
      const final = await biliPickers(specific)
      for (const [i, kind] of kinds.entries()) {
        if (final.filter((k) => k === kind).length !== 1) return false
        const image = specific
          .nth(final.indexOf(kind))
          .locator('xpath=..')
          .locator('img')
          .filter({ visible: true })
        if ((await image.count()) !== 1 || (await image.getAttribute('src')) !== verified[i]) return false
      }
      return true
    }
  }
  if (count !== 1 || r.coverWide || !r.cover) return false
  const preview = frame
    .locator('[class*="cover" i] img[src^="blob:"],[class*="cover" i] img[src^="data:"]')
    .filter({ visible: true })
  const before = await preview.evaluateAll((nodes) => nodes.map((n) => (n as HTMLImageElement).src))
  await attach(page, r, frame, specific, 'cover')
  // A crop dialog can change the submitted picture. Leave that choice to the user.
  await delay(1000)
  return (
    (await preview.evaluateAll(
      (nodes, old) => nodes.some((n) => !old.includes((n as HTMLImageElement).src)),
      before,
    )) && !(await visible(frame.locator('[role=dialog],.d-modal,.semi-modal')))
  )
}
async function receiptVisible(page: Page, c: Channel) {
  if (!originOf(c, page.url())) return false
  if (c === 'xiaohongshu' && /^\/publish\/success\/?$/.test(new URL(page.url()).pathname)) return true
  for (const f of page.frames()) {
    if (originOf(c, f.url()) && (await visible(f.getByText(receipt)))) return true
  }
  return false
}
export async function preparePage(page: Page, r: Run) {
  const { post, signal, progress } = r,
    c = post.channel,
    form = selectors[c]
  let attached = false
  let coverReceipt = ''
  const stop = (message: string) => progress(attached ? 'attention' : 'failed', coverReceipt + message)
  const blocked = async () => {
    signal.throwIfAborted()
    const g = await gate(page, c)
    if (g) {
      stop(g.message)
      return true
    }
    return false
  }
  let input: Awaited<ReturnType<typeof uploadField>>
  for (let i = 0; i < 24; i++) {
    if (await blocked()) return
    input = await uploadField(page, c)
    if (input && c === 'bilibili') {
      await delay(350, undefined, { signal })
      if (await blocked()) return
      const stable = await uploadField(page, c)
      input = stable?.frame === input.frame ? stable : undefined
    }
    if (input) break
    await delay(500, undefined, { signal })
  }
  if (!input)
    return stop(
      c === 'bilibili'
        ? '未识别到唯一可用的 B站视频上传区，未选择文件。请检查投稿页是否加载完整'
        : '没有找到唯一的视频入口，请在官网核对账号或手动选择文件',
    )
  check(page, c, input.frame)
  const who = await displayName(page, c)
  if (r.account && who !== r.account) return stop('账号信息已变化，请重新核对账号')
  for (const f of frames(page, c)) {
    for (const field of await f
      .locator(form.title + ',' + form.desc)
      .filter({ visible: true })
      .all()) {
      if (await readField(field)) return stop('页面已有编辑内容，请先在官网处理原稿')
    }
    if (await visible(f.locator('[role=dialog],.semi-modal,.d-modal'))) return stop('请在官网处理弹窗后重试')
  }
  if (await blocked()) return
  await attach(page, r, input.frame, input.field, 'video')
  attached = true
  let frame: Frame | undefined, title: Locator | undefined
  const until = Date.now() + 15 * 60_000
  let lastActivity = Date.now()
  while (Date.now() < until) {
    if (await blocked()) return
    if (page.isClosed()) return stop('窗口已关闭，请到创作中心核对草稿')
    for (const f of frames(page, c)) {
      if (await visible(f.getByText(errorText))) return stop('官网提示上传异常，请检查文件与平台限制')
      if (
        (await visible(f.getByText(waiting))) ||
        (await visible(f.locator('[role="progressbar"]:not([aria-valuenow="100"])')))
      ) {
        lastActivity = Date.now()
        continue
      }
      const field = await one(f.locator(form.title))
      if (
        field &&
        (await field.isEditable()) &&
        ((await visible(f.getByText(complete))) || (await visible(f.locator('video[src],video source[src]'))))
      ) {
        frame = f
        title = field
        break
      }
    }
    if (frame) break
    if (Date.now() - lastActivity > 30000) return stop('未识别到上传进度或填写入口，请在官网检查')
    await delay(850, undefined, { signal })
  }
  if (!frame || !title) return stop('未确认上传完成，请在官网查看进度，避免重复上传')
  check(page, c, frame)
  progress('filling', '核对视频，填写并回读各项内容')
  const problems: string[] = []
  const desc = await one(frame.locator(form.desc))
  if (!(await writeField(title, post.title))) problems.push('标题')
  check(page, c, frame)
  if (desc) {
    if (!(await writeField(desc, post.body))) problems.push('正文')
  } else if (post.body || (await visible(frame.locator(form.desc)))) problems.push('正文')
  signal.throwIfAborted()
  check(page, c, frame)
  if (r.cover || r.coverWide) {
    r.verify()
    signal.throwIfAborted()
    const cover =
      c === 'bilibili'
        ? await fillBiliEditor(frame, page, r, async () => {
            check(page, c, frame)
            guard(!(await gate(page, c)), '请核对创作页')
            if (who || r.account) guard((await displayName(page, c)) === (who || r.account), '请核对账号')
            check(page, c, frame)
            signal.throwIfAborted()
            r.verify()
          })
        : 'legacy'
    if (typeof cover === 'object') return stop(cover.attention + '。视频已上传，镜织未点投稿')
    if (cover === 'applied') {
      const ratios = [r.cover && '4:3', r.coverWide && '16:9'].filter(Boolean).join(' 和 ')
      coverReceipt = '已核对 B站 ' + ratios + ' 封面。'
    }
    if (cover === 'legacy' && !(await putCover(frame, page, r)))
      return stop('请在创作页核对' + (r.coverWide ? 'B站封面比例与裁切' : '封面与裁切') + '，镜织未点提交')
  }
  if (c === 'bilibili') problems.push(...(await biliOptions(frame, page, r)))
  await delay(550, undefined, { signal })
  if (await blocked()) return
  check(page, c, frame)
  if (post.mode === 'prepare')
    return stop(
      '已按要求停在创作页，请核对' + (problems.length ? problems.join('、') : '稿件') + '后自行提交',
    )
  if (problems.length) return stop('请在创作页核对' + problems.join('、') + '，镜织未点提交')
  if ((await visible(frame.getByText(errorText))) || (await visible(frame.getByText(waiting))))
    return stop('视频尚未就绪，请在官网检查上传结果')
  if (
    (await visible(frame.getByText(required))) ||
    (await visible(frame.locator('[role=dialog],.semi-modal,.d-modal,[aria-invalid=true]')))
  )
    return stop('请处理平台弹窗、必填项或创作声明')
  if (
    await visible(
      frame.getByText(/自主声明|创作声明|内容类型声明|内容声明|AI生成声明|AI 创作声明|声明.*AI|是否含有AI/),
    )
  )
    return stop('需要本人确认创作声明，请核对后手动提交')
  if (
    await visible(
      frame
        .locator('[aria-checked=true],.selected,.active')
        .filter({ hasText: /仅自己可见|私密|定时发布|粉丝可见/ }),
    )
  )
    return stop('请核对可见范围与定时设置')
  if ((await readField(title)) !== norm(post.title) || (desc && (await readField(desc)) !== norm(post.body)))
    return stop('网页实际文字与预览不符，请核对后再提交')
  const submit = await one(
    frame
      .getByRole('button', { name: form.submit })
      .or(frame.locator('.submit-add,.submit-btn,.publishBtn').filter({ hasText: form.submit })),
  )
  if (!submit || !(await submit.isEnabled()) || (await receiptVisible(page, c)))
    return stop('无法确认唯一可用的提交按钮，请在官网完成')
  if ((who || r.account) && (await displayName(page, c)) !== (who || r.account))
    return stop('当前账号无法确认，请在官网核对')
  const button = await submit.elementHandle({ timeout: 2400 })
  if (!button || (await button.ownerFrame()) !== frame) return stop('发布按钮已变化，请在官网核对')
  if (await blocked()) return
  r.verify()
  signal.throwIfAborted()
  check(page, c, frame)
  // Persist this boundary before the only click. No retries after an ambiguous receipt.
  progress('submitting', '已进入最终提交，等待官网回执')
  await button.click({ timeout: 4000 })
  for (let i = 0; i < 38; i++) {
    if (await receiptVisible(page, c)) return progress('submitted', '官网已确认提交，公开状态以平台审核为准')
    if (page.isClosed() || (await gate(page, c)) || (await visible(frame.getByText(required)))) break
    await delay(650)
  }
  progress('unknown', '提交后未读到明确回执，请到内容管理核对。不会自动重发。')
}

function installed() {
  for (const [vendor, exe, label] of [
    ['Google\\Chrome', 'chrome.exe', 'Chrome'],
    ['Microsoft\\Edge', 'msedge.exe', 'Edge'],
  ]) {
    for (const root of [
      process.env.ProgramFiles,
      process.env['ProgramFiles(x86)'],
      process.env.LOCALAPPDATA,
    ]) {
      if (root) {
        const file = path.join(root, vendor, 'Application', exe)
        if (fs.existsSync(file)) return { file, label }
      }
    }
  }
}
export class CreatorBrowser {
  private context?: Promise<BrowserContext>
  private tabs = new Map<string, Page>()
  private accounts = new Map<Channel, Account>()
  private checking = new Map<Channel, symbol>()
  get hasWindow() {
    return this.context !== undefined
  }
  get browser() {
    return installed()?.label || ''
  }
  status(c: Channel): Account {
    return this.accounts.get(c) ?? { state: 'idle' }
  }
  private async start() {
    const chrome = installed()
    guard(chrome, '请先安装 Chrome 或 Edge')
    const driver: typeof import('playwright-core') = require(path.join(__dirname, 'creator.cjs'))
    const ctx = await driver.chromium.launchPersistentContext(
      path.join(home, 'creator-profile', chrome.label),
      {
        executablePath: chrome.file,
        headless: false,
        viewport: null,
        acceptDownloads: false,
        chromiumSandbox: true,
        ignoreHTTPSErrors: false,
        timeout: 25000,
      },
    )
    ctx.setDefaultTimeout(4000)
    ctx.on('close', () => {
      this.context = undefined
      this.tabs.clear()
      this.accounts.clear()
    })
    return ctx
  }
  private async open(id: string, c: Channel, manage = false) {
    this.context ??= this.start().catch(() => {
      this.context = undefined
      throw Error('无法启动专用浏览器，请关闭先前的镜织投稿窗口后重试')
    })
    const ctx = await this.context
    const page =
      ctx.pages().find((p) => p.url() === 'about:blank' && ![...this.tabs.values()].includes(p)) ??
      (await ctx.newPage())
    this.tabs.set(id, page)
    page.once('close', () => {
      if (this.tabs.get(id) === page) this.tabs.delete(id)
    })
    await page.goto(manage ? sites[c].manage : sites[c].entry, {
      waitUntil: 'domcontentloaded',
      timeout: 35000,
    })
    return page
  }
  async connect(c: Channel) {
    const existing = this.tabs.get(c)
    if (
      this.checking.has(c) &&
      this.status(c).state === 'login' &&
      existing &&
      !existing.isClosed() &&
      (await gate(existing, c))?.state === 'login'
    ) {
      await existing.bringToFront()
      return
    }
    const token = Symbol()
    this.checking.set(c, token)
    this.accounts.set(c, { state: 'opening' })
    try {
      const page =
        existing && !existing.isClosed() && creator(c, existing.url()) ? existing : await this.open(c, c)
      await page.bringToFront()
      for (let n = 0; n < 180 && !page.isClosed(); n++) {
        const status = await gate(page, c)
        if (this.checking.get(c) !== token) return
        if (!status && (await uploadField(page, c))) {
          this.accounts.set(c, { state: 'ready', label: await displayName(page, c) })
          return
        }
        if (status) this.accounts.set(c, { state: status.state })
        else if (n > 8) this.accounts.set(c, { state: 'manual' })
        await delay(1400)
      }
      if (this.checking.get(c) === token) this.accounts.set(c, { state: 'idle' })
    } catch {
      if (this.checking.get(c) === token) this.accounts.set(c, { state: 'manual' })
    } finally {
      if (this.checking.get(c) === token) this.checking.delete(c)
    }
  }
  async focus(id: string, c: Channel, manage: boolean) {
    const page = this.tabs.get(id)
    if (!manage && page && !page.isClosed()) return page.bringToFront()
    await this.open('view:' + id, c, manage)
  }
  async send(run: Run) {
    let page: Page
    try {
      page = await this.open(run.id, run.post.channel)
    } catch (error) {
      // Never copy Playwright exceptions (URLs, profile paths) into the journal.
      const message = error instanceof Error ? error.message : ''
      return run.progress(
        'failed',
        message.startsWith('无法启动专用浏览器')
          ? '专用浏览器启动失败，未选择文件。请关闭先前的镜织投稿窗口后重试'
          : error instanceof Error && error.name === 'TimeoutError'
            ? '官方创作页加载超时，未选择文件。请检查网络后重试'
            : '无法打开官方创作页，未选择文件。请检查网络和投稿窗口',
      )
    }
    run.progress('opening', '已打开官方创作页，正在核对账号和视频上传区')
    await preparePage(page, run)
  }
}
