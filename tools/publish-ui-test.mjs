// Runs the production bundle with an offline test browser. No network, real profiles or credentials.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'
const home = fs.mkdtempSync(path.resolve('.test-publisher-'))
const project = randomUUID(),
  film = randomUUID()
const variants = [
  'challenge',
  'uncertain',
  'prepare',
  'unsafe',
  'login',
  'noIdentity',
  'crop',
  'draft',
  'ambiguous',
  'bili-late',
  'bili-duplicate',
  'bili-helper',
  'bili-unreachable',
  'bili-editor',
  'bili-editor-pair',
  'bili-editor-wide',
  'bili-editor-stale',
  'bili-editor-wrong',
  'bili-editor-replace',
  'bili-editor-duplicate',
  'bili-editor-done',
  'bili-editor-compact',
  'bili-editor-mismatch',
  'bili-editor-repeated',
  'bili-editor-unrelated',
  'bili-editor-linked',
  'bili-editor-no-receipt',
]
const other = Object.fromEntries(variants.map((name) => [name, randomUUID()]))
const root = path.join(home, 'projects', project)
const name = 'sample-import-' + film.slice(0, 8) + '.mp4'
const media = path.join(home, name)
const driver = path.join(home, 'bundle')
const built = path.resolve(process.argv[2] || 'dist')
const proof = path.join(home, 'events.log')
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const write = (file, v) => fs.writeFileSync(file, JSON.stringify(v))
const events = () => (fs.existsSync(proof) ? fs.readFileSync(proof, 'utf8').trim().split('\n') : [])
const screenshot = async (page, step) => {
  if (process.env.SHOTWEAVE_TEST_SCREENSHOTS) {
    const out = path.resolve('.test-publish')
    fs.mkdirSync(out, { recursive: true })
    await page.screenshot({ path: path.join(out, step + '.png'), animations: 'disabled' })
  }
}
function fixture(host, variant) {
  const b = host === 'member.bilibili.com',
    d = host === 'creator.douyin.com'
  const title = b ? '请输入稿件标题' : d ? '填写作品标题' : '填写标题'
  const editor = b ? 'ql-editor' : d ? 'zone-container' : 'ProseMirror'
  const desc = b
    ? '<span class="tag-list"></span><input id="tag" placeholder="请输入标签"><span class="radio-item active">自制</span><span class="type-selected">短片</span>'
    : ''
  const gate =
    variant === 'challenge' && d
      ? '<h2>请完成验证</h2>'
      : variant === 'login'
        ? '<h2>请先登录</h2>'
        : variant === 'unsafe'
          ? '<input type="file" accept="video/mp4">'
          : ''
  const prompt =
    variant === 'challenge' && !d
      ? '<p>创作声明</p>'
      : variant === 'normal' && b
        ? '<div class="cover" data-ratio="16:9"><input id="wide" type="file" accept="image/jpeg" aria-label="16:9封面"></div><div class="cover" data-ratio="4:3"><input id="cover" type="file" accept="image/jpeg" aria-label="4:3封面"></div><p role="dialog" id="crop" hidden>裁切</p>'
        : variant === 'crop' || variant === 'normal' || variant === 'ambiguous'
          ? '<div class="cover"><input type="file" accept="image/jpeg" id="cover"><input type="file" accept="text/plain" id="other"></div><p role="dialog" id="crop" hidden>裁切</p>'
          : ''
  // The site renders a raw text node before the close control, two stacked
  // canvases per ratio, one hidden file input, and a separate sync dialog.
  // Keep the compact, chooser-only layout as a separate regression case.
  const compact = variant === 'bili-editor-compact'
  const surface = (id, key, label) => `
    <div class="${id === 'home' ? 'active' : 'inactive'}">
      <div class="cover-editor-panel-canvas-title">
        <span class="text" id="${id}">${label}</span>
        <label class="sync-checkbox bcc-checkbox">双比例同步改动<input type="checkbox" ${variant === 'bili-editor-linked' ? 'checked' : ''}></label>
      </div>
      <div id="editor_${id === 'home' ? '4_3' : '16_9'}" style="position:relative;width:320px;height:180px">
        <canvas class="lower-canvas" id="${key}" width="320" height="180"></canvas>
        <canvas class="upper-canvas" style="position:absolute;inset:0" width="320" height="180"></canvas>
      </div>
    </div>`
  const coverUpload = compact
    ? '<div id="picker">上传封面<i></i>拖拽图片或点击上传</div>'
    : `<div class="bcc-upload cover-upload"><div class="bcc-upload-wrapper">
        <div class="upload-area" id="picker"><div class="main-text">上传封面<i></i></div><span class="sub-text"> 拖拽图片或点击上传 </span></div>
        <input id="jpeg" style="display:none" accept="${variant === 'bili-editor-wrong' ? 'video/mp4' : 'image/png, image/jpeg'}" type="file">
      </div></div>`
  const modern = variant.startsWith('bili-editor')
    ? `
    <input type="file" hidden class="decoy" accept="image/jpeg" onchange="console.log('test-wrong-target')">
    <div class="cover-content">
      <div class="cover-main"><div class="cover-module-main"><div class="cover-slot">
        <button id="add">添加封面</button>
        <div class="cover-img" id="thumbnail" hidden style="width:144px;height:108px;background-size:cover;background-position:center"></div>
      </div></div></div>
      <div class="cover-ai"><div class="cover-img" style="width:144px;height:108px"></div></div>
    </div>
    <button onclick="console.log('test-wrong-target')">完成</button>
    <div id="designer" class="${compact ? '' : 'cover-editor bcc-dialog__wrap'}" hidden>
      <div class="bcc-dialog">
        <div class="bcc-dialog__header">
          <div class="cover-editor-head"> 封面制作 <div class="cover-editor-head-close">×</div></div>
        </div>
        <div class="bcc-dialog__body">
          ${compact ? '' : '<label>预览辅助线<input type="checkbox" checked hidden></label>'}
          <div class="cover-editor-panel-canvas">
            ${surface('home', 'list', '首页推荐封面（4:3）')}
            ${surface('space', 'screen', '个人空间封面（16:9）')}
          </div>
          <div class="cover-editor-panel-select">${coverUpload}${variant === 'bili-editor-duplicate' ? coverUpload : ''}</div>
          <div class="cover-app-preview-tips"><span id="ratio">4:3封面预览</span><span>预览仅供参考</span></div>
          <div class="cover-editor-button">
            <div class="button">取消</div>
            <div class="button submit" id="accept"> 完成 ${compact ? '<i aria-hidden="true">&#xE60B;</i>' : ''}</div>
            ${variant === 'bili-editor-done' ? '<div class="button submit" onclick="console.log(\'test-wrong-target\')">完成</div>' : ''}
          </div>
        </div>
        <div class="bcc-dialog__footer"></div>
      </div>
    </div>
    <div class="videoup-confirm-modal bcc-dialog__wrap" hidden id="sync">
      <div class="bcc-dialog__body"><div id="question"></div><div id="sync-body"></div></div>
      <div class="bcc-dialog__footer">
        <button id="separate"><span> 不同步，手动编辑 </span></button>
        <button onclick="console.log('test-wrong-target')">确认同步</button>
      </div>
    </div>
    ${variant === 'bili-editor' ? '<h3>创作声明</h3>' : ''}
    <script>
      const view=id=>document.getElementById(id), mode=${JSON.stringify(variant)};
      const compact=mode==='bili-editor-compact'
      let activeCover='list',separate=false
      const pictures={}
      const showCover=(id, ratio)=>{
        activeCover=id
        view('ratio').textContent=ratio+'封面预览'
        for(const key of ['list','screen'])view(key).parentElement.parentElement.className=key===id?'active':'inactive'
      }
      view('add').onclick=()=>{view('designer').hidden=false; if(compact)view('designer').style.display='contents'};
      view('home').onclick=()=>showCover('list','4:3');
      view('space').onclick=()=>showCover('screen','16:9');
      const input=view('jpeg')||document.createElement('input')
      if(compact){input.type='file';input.accept='.png,.jpg,.jpeg'}
      view('picker').onclick=()=>input.click()
      input.onchange=()=>{
        const target=activeCover, file=input.files[0];
        console.log('test-designer '+target+' '+file.name)
        if(mode==='bili-editor-stale')return
        const img=new Image()
        img.onload=()=>setTimeout(()=>{
          const ctx=view(target).getContext('2d')
          const w=target==='screen'?320:240
          ctx.drawImage(img,(320-w)/2,0,w,180)
          pictures[target]=img.src
          view('picker').classList.add('has-image')
          if(mode==='bili-editor-replace'&&target==='screen')view('list').getContext('2d').clearRect(0,0,320,180)
        },410)
        img.src=URL.createObjectURL(file)
      }
      view('separate').onclick=()=>{
        console.log('test-independent')
        view('sync').hidden=true
        separate=true
        if(pictures.list)showCover('screen','16:9')
        else showCover('list','4:3')
        if(mode==='bili-editor-mismatch') view('list').getContext('2d').clearRect(0,0,320,180)
      }
      view('accept').onclick=()=>{
        console.log('test-finish')
        if(!compact && Object.keys(pictures).length===1 && (!separate||mode==='bili-editor-repeated')){
          const from=pictures.list?'4:3':'16:9',to=pictures.list?'16:9':'4:3'
          view('question').textContent=mode==='bili-editor-unrelated'?'请核对投稿设置':'检测到'+(pictures.list?'个人空间':'首页推荐')+'封面（'+to+'）未修改'
          view('sync-body').textContent='未修改可能导致不同场景封面展示不一致。是否将「'+from+'封面」的改动同步到「'+to+'封面」？下方是同步后的效果预览。'
          setTimeout(()=>{view('sync').hidden=false},170)
          return
        }
        view('designer').style.display='none';view('designer').hidden=true;view('add').hidden=true
        view('thumbnail').hidden=false
        if(pictures.list){
          document.querySelector('.cover-ai .cover-img').style.backgroundImage='url('+pictures.list+')'
          if(mode!=='bili-editor-no-receipt')setTimeout(()=>{view('thumbnail').style.backgroundImage='url('+pictures.list+')'},210)
        }
        console.log('test-applied')
      }
    </script>`
    : ''
  const identity = variant === 'challenge' && b ? '另一账号' : variant === 'noIdentity' ? '' : '测试创作者'
  const receipt = variant === 'uncertain' ? '请完成验证' : b ? '投稿成功' : '发布成功'
  let upload = '<input type="file" accept="video/mp4" id="upload">'
  if (b && (variant === 'normal' || variant.startsWith('bili-'))) {
    // The auxiliary input can arrive before the real drop zone. The latter is
    // visible, but its file input is not. Exercise both DOM orders.
    const helper = '<div style="width:1px;height:1px"><input type="file" accept=".mp4,.mov" multiple></div>'
    const primary =
      '<div class="upload-wrp"><div class="bcc-upload upload" style="width:320px;height:120px"><div class="bcc-upload-wrapper"><input id="upload" hidden type="file" accept=".mp4,.mov" multiple></div></div></div>'
    const second = variant === 'bili-duplicate' ? primary.replace('id="upload"', '') : ''
    upload =
      '<micro-app><micro-app-body>' +
      (variant === 'normal' ? primary + helper : helper + primary) +
      second +
      '<input type="file" accept=".txt"></micro-app-body></micro-app>'
    if (variant === 'bili-late' || variant === 'bili-helper') {
      upload +=
        '<script>const zone=document.querySelector(".upload-wrp");zone.remove();' +
        (variant === 'bili-late'
          ? 'setTimeout(()=>document.querySelector("micro-app-body").append(zone),900);'
          : '') +
        '</script>'
    }
  }
  return (
    '<!doctype html><meta charset="utf-8"><div class="creator-header"><span class="user-name">' +
    identity +
    '</span></div>' +
    gate +
    (variant === 'draft' ? '<input placeholder="输入作品标题" value="已有草稿">' : '') +
    upload +
    '<div hidden id="content"><strong>上传成功</strong>' +
    '<input id="title" placeholder="' +
    title +
    '"><div id="desc" contenteditable="true" class="' +
    editor +
    '"></div>' +
    desc +
    prompt +
    modern +
    '<button id="submit">' +
    (b ? '立即投稿' : '发布') +
    '</button></div>' +
    '<script>const el=id=>document.getElementById(id);document.addEventListener("change",e=>{const n=e.target;if(n.type!=="file"||!/mp4/i.test(n.accept))return;if(n.id!=="upload")return console.log("test-wrong-target");el("content").hidden=false;console.log("test-upload "+n.files[0].name)});' +
    'if(el("wide"))el("wide").onchange=()=>{const file=el("wide").files[0],img=new Image();img.src=URL.createObjectURL(file);el("wide").parentNode.appendChild(img);console.log("test-wide "+file.name)};' +
    'if(el("cover"))el("cover").onchange=()=>{const file=el("cover").files[0],img=new Image();img.src=URL.createObjectURL(file);el("cover").parentNode.appendChild(img);el("crop").hidden=' +
    String(variant !== 'crop') +
    ';console.log("test-cover "+file.name)};' +
    'if(el("tag"))el("tag").onkeydown=e=>{if(e.key==="Enter"){let n=document.createElement("span");n.textContent=e.target.value;document.querySelector(".tag-list").appendChild(n);e.target.value=""}};' +
    'el("submit").onclick=()=>{console.log("test-click "+el("title").value+" "+el("desc").textContent);document.body.innerHTML="<p>' +
    receipt +
    '</p>"};</script>'
  )
}
function shim() {
  const driver = require('./core.cjs')
  const fs = require('node:fs')
  const path = require('node:path')
  const file = path.join(__dirname, '..', 'events.log')
  const record = (value) => fs.appendFileSync(file, value.replace(/\s+/g, ' ') + '\n')
  const hosts = ['creator.douyin.com', 'creator.xiaohongshu.com', 'member.bilibili.com']
  module.exports = {
    chromium: {
      launchPersistentContext: async (dir, options) => {
        if (!dir.startsWith(path.dirname(__dirname) + path.sep)) throw Error('Profile outside test workspace')
        const ctx = await driver.chromium.launchPersistentContext(dir, {
          ...options,
          headless: true,
          serviceWorkers: 'block',
          args: ['--host-resolver-rules=MAP * ~NOTFOUND'],
        })
        await ctx.route('**/*', async (route) => {
          const req = route.request(),
            url = new URL(req.url())
          if (!hosts.includes(url.hostname) || req.resourceType() !== 'document' || req.method() !== 'GET')
            return route.abort()
          const variant = fs.readFileSync(path.join(__dirname, '..', 'variant'), 'utf8')
          if (variant === 'bili-unreachable') return route.abort('connectionfailed')
          const body =
            url.pathname.endsWith('/frame') && !variant.startsWith('bili-')
              ? '<iframe src="/platform/upload/video/form"></iframe>'
              : fixture(url.hostname, variant)
          await route.fulfill({ contentType: 'text/html;charset=utf-8', body })
        })
        ctx.on('page', (p) =>
          p.on('console', (m) => {
            if (m.text().startsWith('test-')) record(new URL(p.url()).hostname + ' ' + m.text())
          }),
        )
        return ctx
      },
    },
  }
}
let service, browser, page
try {
  fs.mkdirSync(root, { recursive: true })
  fs.cpSync(built, driver, { recursive: true })
  fs.copyFileSync(path.join(built, 'creator.cjs'), path.join(driver, 'core.cjs'))
  fs.writeFileSync(path.join(driver, 'creator.cjs'), fixture.toString() + '\n(' + shim.toString() + ')()')
  fs.writeFileSync(path.join(home, 'variant'), 'normal')
  execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=640x360:r=24:d=2',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      media,
    ],
    { windowsHide: true },
  )
  const draws = path.join(home, 'draw.jsonl')
  execFileSync('ffmpeg', ['-v', 'error', '-i', media, '-frames:v', '1', path.join(home, 'mock.jpg')], {
    windowsHide: true,
  })
  const projectFile = path.join(root, 'project.json')
  write(projectFile, {
    id: project,
    rev: 4,
    title: '海边的约定',
    idea: '',
    script: '',
    scriptReview: 'pending',
    scriptNote: '',
    look: '',
    ratio: '16:9',
    shots: [],
    assets: [],
    rights: ['read', 'generate_image'],
    music: '',
    musicGain: 0,
    updated: new Date().toISOString(),
    exports: [
      {
        id: film,
        label: '海边的约定',
        path: media,
        name,
        width: 640,
        height: 360,
        duration: 2,
        final: true,
        when: new Date().toISOString(),
      },
      ...Object.values(other).map((id) => ({
        id,
        label: '模拟稿件',
        path: media,
        name,
        width: 640,
        height: 360,
        duration: 2,
        when: '2025-06-11T00:00:00.000Z',
      })),
    ],
  })
  const original = fs.readFileSync(projectFile, 'utf8')
  const active = randomUUID()
  fs.mkdirSync(path.join(home, 'projects', active))
  write(path.join(home, 'projects', active, 'project.json'), {
    ...read(projectFile),
    id: active,
    title: '其他项目',
    exports: [],
  })
  write(path.join(home, 'active.json'), active)
  service = spawn(
    process.execPath,
    ['--require', path.resolve('tools/cover-image-fixture.cjs'), path.join(driver, 'main.cjs'), 'serve'],
    {
      stdio: ['ignore', 'ignore', 'inherit'],
      windowsHide: true,
      env: {
        ...process.env,
        SHOTWEAVE_HOME: home,
        SHOTWEAVE_CODEX: path.join(home, 'offline-codex'),
        SHOTWEAVE_PORT: String(32000 + Math.floor(Math.random() * 12000)),
      },
    },
  )
  const ticket = path.join(home, 'bridge.json')
  for (let i = 0; i < 100 && !fs.existsSync(ticket); i++) await delay(100)
  const { url, pid, token } = read(ticket)
  assert.equal(pid, service.pid)
  const invoke = (name, args = {}, headers = {}, route = '/api') =>
    fetch(url + route, {
      method: 'POST',
      headers: { 'X-ShotWeave': '1', ...headers },
      body: JSON.stringify({ name, args }),
    })
  const local = async (name, args) => {
    const response = await invoke(name, args, { origin: url })
    assert(response.ok, await response.clone().text())
    return response.json()
  }
  const data = (target = film) => local('publish_state', { project, film: target })
  assert.equal((await invoke('publish_state', { project, film })).status, 400)
  assert.equal(
    (
      await invoke(
        'publish_connect',
        { channel: 'douyin' },
        { origin: url, authorization: 'Bearer ' + token },
        '/agent',
      )
    ).status,
    400,
  )
  assert.equal((await invoke('publish_start', {}, { origin: 'https://example.invalid' })).status, 400)
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  page = await browser.newPage({ viewport: { width: 1440, height: 980 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(10000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const input = (label) => page.getByLabel(label, { exact: true })
  await page.goto(url + '/?page=films')
  await button('多平台发布').click()
  await button('全选可用').click()
  await input('发布标题').fill('这是一个超过二十个字需要为小红书精简的长标题')
  await input('发布简介').fill('海风很轻。')
  await input('发布标签').fill('剧情 #短片 剧情')
  await page.locator('.pub-options select').selectOption('original')
  await page.locator('.pub-options input').fill('短片')
  assert(await page.locator('.pub-desk footer .primary').isDisabled())
  await page.locator('.pub-tabs').getByText('小红书').click()
  await input('发布标题').fill('海边的约定')
  await button('共用文案').click()
  await page
    .locator('.pub-film video')
    .evaluate(
      (v) =>
        v.readyState >= 2 ||
        new Promise((resolve) => v.addEventListener('loadeddata', resolve, { once: true })),
    )
  const drawButton = button('ImageGen 生成封面')
  await drawButton.click()
  await button('手动指定').click()
  assert(await button('生成 3 张封面').isDisabled())
  await input('封面提示词').fill('海面的夕阳，渡船渐渐驶向海平线')
  await input('封面大字').fill('最后一班船')
  await button('参考当前帧').click()
  await page.getByAltText('将发送给 ImageGen 的参考图').waitFor()
  assert(await button('生成 3 张封面').isDisabled())
  await button('切换到作品项目').click()
  await button('切换到作品项目').waitFor({ state: 'detached' })
  assert.equal(read(path.join(home, 'active.json')), project)
  assert.equal(await input('封面提示词').inputValue(), '海面的夕阳，渡船渐渐驶向海平线')
  assert(await page.getByAltText('将发送给 ImageGen 的参考图').isVisible())
  const details = page.getByText('查看实际提示词', { exact: true })
  await details.click()
  const previewed = await page.locator('.cover-ai-prompt p').allTextContents()
  assert.equal(new Set(previewed).size, 3)
  assert.match(previewed[0], /4:3/)
  assert.doesNotMatch(previewed[0], /16:10/)
  assert(previewed.every((v) => v.includes('最后一班船') && !v.includes(home)))
  assert(!fs.existsSync(draws))
  await details.click()
  await button('生成 3 张封面').click()
  await button('采用本批 3 张').waitFor({ timeout: 28000 })
  const turns = fs
    .readFileSync(draws, 'utf8')
    .trim()
    .split('\n')
    .map((v) => JSON.parse(v))
  assert.equal(turns.length, 3)
  assert.deepEqual(
    turns.map((v) => JSON.parse(v[0].text.split('\n')[1]).prompt),
    previewed,
  )
  assert(
    turns.every(
      (v) =>
        v.length === 2 &&
        v[1].type === 'localImage' &&
        path.dirname(v[1].path) === path.join(root, 'publication-covers'),
    ),
  )
  const size = await page.locator('.cover-ai-grid article > a img').evaluateAll((images) =>
    Promise.all(
      images.map(async (img) => {
        await img.decode()
        return [img.naturalWidth, img.naturalHeight]
      }),
    ),
  )
  assert.deepEqual(size, [
    [1440, 1080],
    [1080, 1440],
    [1080, 1440],
  ])
  assert.equal(events().length, 0)
  assert.equal((await data()).draft, undefined)
  await page.locator('.cover-ai-send').evaluate((e) => e.scrollIntoView({ block: 'center' }))
  await screenshot(page, 'pub-imagegen')
  await button('采用本批 3 张').click()
  assert.equal(await page.locator('.cover-ai-grid').getByText('已采用', { exact: true }).count(), 3)
  await drawButton.click()
  for (const platform of ['B站', '抖音', '小红书']) {
    await button('设置' + platform + '封面').click()
    await button('恢复共用封面').click()
    await button('共用文案').click()
  }
  await button('当前帧').click()
  await page.locator('.pub-thumb img').waitFor()
  const cover = (await page.locator('.pub-thumb img').getAttribute('src')).split('/').at(-1)
  assert.equal(
    await page.locator('.pub-thumb img').evaluate((img) => img.decode().then(() => img.naturalWidth)),
    640,
  )
  await button('裁成 4:3').click()
  await button('补一张 16:9').waitFor()
  const adapted = await page.locator('[aria-label="B站 4:3"] img').evaluate(async (img) => {
    await img.decode()
    return [img.naturalWidth, img.naturalHeight]
  })
  assert.deepEqual(adapted, [1440, 1080])
  assert.equal((await page.locator('.pub-thumb img').getAttribute('src')).split('/').at(-1), cover)
  await button('设置B站封面').click()
  await button('恢复共用封面').click()
  await button('共用文案').click()
  await button('移除封面').click()
  await button('当前帧').click()
  await button('一键适配 3 张').click()
  await page.locator('.art-tile img').nth(2).waitFor()
  await button('补一张 16:9').click()
  await page.locator('[aria-label="B站 16:9"] img').waitFor()
  await button('B站 4:3').click()
  await button('设置小红书封面').click()
  await button('调整裁切').click()
  await button('9:16').click()
  await page.locator('.art-controls input[type=range]').first().fill('1.25')
  await page.waitForFunction(() => document.querySelector('.art-stage canvas')?.height === 1920)
  await screenshot(page, 'pub-crop')
  await button('应用裁切').click()
  await button('调整裁切').waitFor()
  await button('共用文案').click()
  await button('保存草稿').click()
  await page.getByText('已保存到本机，未上传视频').waitFor()
  await button('检查所选账号').click()
  await page.getByText('测试创作者', { exact: true }).nth(2).waitFor({ timeout: 23000 })
  for (const width of [1440, 1024, 475]) {
    await page.setViewportSize({ width, height: width === 1024 ? 768 : 950 })
    const metric = await page.locator('.pub-main').evaluate((el) => [el.scrollWidth, el.clientWidth])
    assert(metric[0] <= metric[1] + 1, JSON.stringify(metric))
    await screenshot(page, 'pub-' + width)
  }
  await page.setViewportSize({ width: 1440, height: 980 })
  await page.locator('.pub-desk footer .primary').click()
  await button('确认并发布到 3 个平台').waitFor()
  const widths = await page.locator('.art-final img').evaluateAll((nodes) =>
    Promise.all(
      nodes.map(async (img) => {
        await img.decode()
        return [img.naturalWidth, img.naturalHeight]
      }),
    ),
  )
  assert.deepEqual(widths, [
    [1440, 1080],
    [1920, 1080],
    [1080, 1440],
    [1080, 1920],
  ])
  assert.deepEqual(events(), [])
  await screenshot(page, 'pub-final')
  await button('确认并发布到 3 个平台').click()
  const waitTerminal = async (count, target = film) => {
    for (let i = 0; i < 115; i++) {
      const v = await data(target)
      if (
        v.history.length >= count &&
        v.history.every((t) =>
          ['attention', 'submitted', 'unknown', 'manual', 'withdrawn', 'failed', 'cancelled'].includes(
            t.step,
          ),
        )
      )
        return v.history
      await delay(300)
    }
    throw Error('Workflow timeout')
  }
  const tasks = await waitTerminal(3)
  console.log(tasks.map((t) => [t.post.channel, t.step, t.message]))
  assert(tasks.every((t) => t.step === 'submitted'))
  assert.equal(events().filter((v) => v.includes('test-click')).length, 3)
  assert.equal(events().filter((v) => v.includes('test-upload ' + name)).length, 3)
  assert(!events().some((v) => v.includes('test-wrong-target')))
  assert(events().some((v) => v.startsWith('creator.xiaohongshu.com test-click 海边的约定 ')))
  await page.getByText('已提交', { exact: true }).first().waitFor()
  await screenshot(page, 'pub-done')
  const saved = (await data()).draft
  assert.equal(saved.covers.bilibili.framing.ratio, '4:3')
  assert.equal(saved.covers.bilibiliWide.framing.ratio, '16:9')
  assert.equal(saved.covers.bilibili.original, saved.covers.bilibiliWide.original)
  assert.deepEqual(
    events().filter((v) => v.includes('test-wide ')),
    ['member.bilibili.com test-wide ' + saved.covers.bilibiliWide.id + '.jpg'],
  )
  const hostNames = {
    bilibili: 'member.bilibili.com',
    douyin: 'creator.douyin.com',
    xiaohongshu: 'creator.xiaohongshu.com',
  }
  for (const key of saved.channels) {
    assert.equal(
      events().filter((line) => line === hostNames[key] + ' test-cover ' + saved.covers[key].id + '.jpg')
        .length,
      1,
    )
  }
  // Cover-only mode remains useful after a submission. No website actions or changes to destinations.
  const oldEvents = events()
  await button('返回作品库').click()
  await button('生成封面').click()
  await button('手动指定').click()
  await input('封面提示词').waitFor()
  assert.equal(await button('登录 / 检查').count(), 0)
  assert.equal(await page.locator('.cover-ai-grid article > a img').count(), 3)
  await screenshot(page, 'pub-standalone')
  await button('取消全选').click()
  await button('为抖音生成封面').click()
  await input('封面提示词').fill('清晨的码头，一叶小舟')
  await input('封面大字').fill('')
  await button('生成 1 张封面').click()
  await page.getByText('全部记录 · 2', { exact: true }).waitFor()
  await page.locator('.cover-ai-grid article > a img').waitFor()
  const last = JSON.parse(fs.readFileSync(draws, 'utf8').trim().split('\n').at(-1))
  assert.equal(last.length, 1)
  assert(last[0].text.includes('无字封面'))
  assert(!last[0].text.includes('最后一班船'))
  for (const width of [1024, 475]) {
    await page.setViewportSize({ width, height: 810 })
    assert(await page.locator('.pub-main').evaluate((n) => n.scrollWidth <= n.clientWidth + 1))
  }
  await page.setViewportSize({ width: 1440, height: 980 })
  await button('采用封面').click()
  await button('采用封面').last().click()
  await button('保存并返回作品库').click()
  await button('生成封面').waitFor()
  const changed = await data()
  assert.deepEqual(changed.draft.channels, saved.channels)
  assert.deepEqual(changed.draft.covers.bilibili, saved.covers.bilibili)
  assert.notEqual(changed.draft.covers.douyin.id, saved.covers.douyin.id)
  assert.deepEqual(changed.history, tasks)
  assert.deepEqual(events(), oldEvents)
  // The user can describe their intent without opening manual controls. Reproduce active-only projects.
  await page.goto('about:blank')
  await local('switch_project', { project: active })
  await page.goto(url + '/?page=films')
  await button('生成封面').click()
  const request = input('封面需求')
  await request.fill('给B站挑一张16:9封面')
  assert.equal(await button('B站 16:9').getAttribute('aria-pressed'), 'true')
  await request.fill('给B站和小红书做封面。选第 1 秒前后对比最鲜明的画面，写上「色彩测试」。')
  assert.equal(await button('B站 4:3').getAttribute('aria-pressed'), 'true')
  const automatic = button('切换并生成 2 张封面')
  await automatic.waitFor()
  assert(!fs.existsSync(path.join(home, 'watch.jsonl')))
  await screenshot(page, 'cover-intent')
  await automatic.click()
  await page.locator('.cover-source').nth(1).waitFor({ timeout: 35000 })
  await button('采用本批 2 张').waitFor({ timeout: 30000 })
  const rounds = fs
    .readFileSync(path.join(home, 'watch.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((v) => JSON.parse(v))
  assert.deepEqual(
    rounds.map((x) => x.stage),
    ['overview', 'close'],
  )
  assert(rounds.every((v) => v.request.includes('色彩测试') && v.destinations.length === 2))
  assert.equal(rounds[0].destinations[0].ratio, '4:3')
  const generated = fs
    .readFileSync(draws, 'utf8')
    .trim()
    .split('\n')
    .map((v) => JSON.parse(v))
  assert.equal(generated.length, 6)
  const report = await data()
  assert.deepEqual(report.draft, changed.draft)
  for (const [i, turn] of generated.slice(4).entries()) {
    const item = report.designs[i]
    assert.equal(item.state, 'ready')
    assert.equal(item.selection.frames[0].at, 1)
    assert.equal(item.selection.headline, '色彩测试')
    assert.equal(item.selection.reviewed, rounds[0].frames.length + rounds[1].frames.length)
    assert.equal(item.inputs.length, 1 + i)
    assert.equal(item.review.status, i ? 'changes' : 'match')
    assert.equal(item.revisedPrompt, 'ImageGen 测试回传')
    assert.equal(item.inputs[0].source, true)
    assert.equal(turn.length, 2 + i)
    assert(turn[0].text.includes('保留中心色块') && turn[0].text.includes('色彩测试'))
    assert.deepEqual(
      turn.slice(1).map((v) => path.basename(v.path)),
      item.selection.frames.map((v) => v.id + '.jpg'),
    )
  }
  assert.equal(read(path.join(home, 'active.json')), project)
  await button('带入修改建议').click()
  assert.equal(await input('封面修改要求').inputValue(), '增加留白，保留主体')
  await page.locator('.cover-note').getByRole('button', { name: '取消', exact: true }).click()
  assert.equal(fs.readFileSync(draws, 'utf8').trim().split('\n').length, 6)
  await page.locator('.cover-source button').first().click()
  await page.waitForFunction(() => Math.abs(document.querySelector('.pub-film video').currentTime - 1) < 0.05)
  await page.locator('.cover-ai-send').evaluate((e) => e.scrollIntoView({ block: 'start' }))
  await screenshot(page, 'cover-choices')
  await button('继续改这张').first().click()
  await input('封面修改要求').fill('大字移到左边，画面别动')
  await button('生成修改版').click()
  await page.getByText('全部记录 · 5', { exact: true }).waitFor()
  await page.locator('.cover-ai-grid article').first().getByRole('button', { name: '继续改这张' }).waitFor()
  const revision = (await data()).designs[0]
  assert.equal(revision.revise, report.designs[0].id)
  assert.equal(revision.reference, report.designs[0].choice.id)
  assert.equal(revision.channel, 'bilibili')
  assert.equal(revision.state, 'ready')
  assert.equal(fs.readFileSync(path.join(home, 'watch.jsonl'), 'utf8').trim().split('\n').length, 2)
  const allTurns = fs
    .readFileSync(draws, 'utf8')
    .trim()
    .split('\n')
    .map((v) => JSON.parse(v))
  assert.equal(allTurns.length, 7)
  assert.equal(path.basename(allTurns.at(-1)[1].path), revision.reference + '.jpg')
  assert.equal(path.basename(allTurns.at(-1)[2].path), report.designs[0].inputs[0].id + '.jpg')
  assert.equal(fs.readFileSync(path.join(home, 'review.jsonl'), 'utf8').trim().split('\n').length, 3)
  assert(allTurns.at(-1)[0].text.includes('大字移到左边'))
  // Real sampling and UI, offline Codex. A purely creative request skips close-ups entirely.
  const lines = (file) =>
    fs
      .readFileSync(path.join(home, file), 'utf8')
      .trim()
      .split('\n')
      .map((v) => JSON.parse(v))
  await request.fill('B站全新海报，把色彩画成城市，不要字')
  await button('生成 1 张封面').click()
  await page.getByText('全新构图', { exact: true }).first().waitFor({ timeout: 25000 })
  await page.locator('.cover-ai-grid article').first().getByRole('button', { name: '继续改这张' }).waitFor()
  const conceptCover = (await data()).designs[0]
  assert.equal(conceptCover.selection.mode, 'create')
  assert.equal(conceptCover.choice.framing.ratio, '4:3')
  assert.deepEqual(conceptCover.selection.frames, [])
  assert.equal(await page.locator('.cover-source button').count(), 0)
  assert.equal(lines('watch.jsonl').length, 3)
  assert.equal(lines('watch.jsonl').at(-1).stage, 'overview')
  assert.deepEqual(lines('watch.jsonl').at(-1).recent[0].seconds, [1])
  const noRefs = lines('draw.jsonl').at(-1)
  assert.equal(noRefs.length, 1)
  assert.match(noRefs[0].text, /霓虹楼群倒映在海面/)
  assert.match(noRefs[0].text, /明暗交替的彩色色块/)
  assert.match(noRefs[0].text, /无字封面/)
  await screenshot(page, 'cover-concept')
  await request.fill('B站纯概念全新海报，小红书仅借色彩，两张不要字')
  await button('生成 2 张封面').click()
  await page.getByText('参考原片特征', { exact: true }).waitFor({ timeout: 30000 })
  await button('采用本批 2 张').waitFor({ timeout: 30000 })
  const lastRounds = lines('watch.jsonl').slice(-2)
  assert.equal(lastRounds[0].recent[0].concept, '色块组成一座城市')
  assert.deepEqual(
    lastRounds[1].destinations.map((d) => d.key),
    ['xiaohongshu'],
  )
  assert.deepEqual(
    lines('draw.jsonl')
      .slice(-2)
      .map((turn) => turn.length),
    [1, 2],
  )
  assert.deepEqual((await data()).draft, changed.draft)
  assert.deepEqual(events(), oldEvents)
  await screenshot(page, 'cover-mixed')
  await button('B站 16:9').click()
  await page.locator('.pub-tabs').getByText('B站', { exact: true }).click()
  await button('手动指定').click()
  await input('封面提示词').fill('宽银幕海岸')
  assert.equal(await button('B站 16:9').getAttribute('aria-pressed'), 'true')
  await button('生成 1 张封面').click()
  await page.locator('.cover-ai-grid article > a img').first().waitFor({ timeout: 18000 })
  assert.equal((await data()).designs[0].choice.framing.ratio, '16:9')
  assert.deepEqual((await data()).draft, changed.draft)
  assert.deepEqual(events(), oldEvents)
  console.log(
    'Verified active-project switch, two visual passes over MP4, prompt-only intent, selected-frame inputs, playback seek, no unsolicited draft changes.',
  )
  const biliPair = { bilibili: saved.covers.bilibili, bilibiliWide: saved.covers.bilibiliWide }
  delete saved.covers
  delete saved.cover
  const testVariant = async (name, channels, steps, uploads, clicks) => {
    const ref = { project, film: other[name] },
      before = events().length
    fs.writeFileSync(path.join(home, 'variant'), name)
    const draft = { ...saved, channels, mode: name === 'prepare' ? 'prepare' : 'submit' }
    if (name === 'crop') draft.cover = cover
    if (name === 'ambiguous') draft.covers = biliPair
    if (name.startsWith('bili-editor'))
      draft.covers = ['bili-editor-pair', 'bili-editor-replace', 'bili-editor-linked'].includes(name)
        ? biliPair
        : name === 'bili-editor-wide'
          ? { bilibiliWide: biliPair.bilibiliWide }
          : { bilibili: biliPair.bilibili }
    const plan = await local('publish_preview', { ...ref, draft, revision: 0, filmRevision: 4 })
    await local('publish_start', { ...ref, ticket: plan.ticket, confirm: true })
    const result = await waitTerminal(channels.length, ref.film)
    const logs = events().slice(before)
    console.log(
      name,
      result.map((t) => t.message),
    )
    assert.deepEqual(
      result.map((t) => t.step),
      steps,
    )
    assert.equal(logs.filter((v) => v.includes('test-click')).length, clicks)
    assert.equal(logs.filter((v) => v.includes('test-upload')).length, uploads)
    assert(!logs.some((v) => v.includes('test-wrong-target')))
    if (name === 'bili-unreachable') assert.match(result[0].message, /无法打开官方创作页/)
    if (name === 'bili-duplicate' || name === 'bili-helper')
      assert.match(result[0].message, /唯一可用的 B站视频上传区/)
    if (name === 'crop') assert(logs.some((v) => v.endsWith('test-cover ' + cover + '.jpg')))
    if (name === 'ambiguous') assert(!logs.some((v) => /test-cover|test-wide/.test(v)))
    if (name.startsWith('bili-editor')) {
      const expected = []
      if (
        draft.covers.bilibili &&
        !['bili-editor-wrong', 'bili-editor-duplicate', 'bili-editor-linked'].includes(name)
      )
        expected.push('list ' + biliPair.bilibili.id + '.jpg')
      if (draft.covers.bilibiliWide && name !== 'bili-editor-linked')
        expected.push('screen ' + biliPair.bilibiliWide.id + '.jpg')
      assert.deepEqual(
        logs.filter((v) => v.includes('test-designer ')).map((v) => v.split('test-designer ')[1]),
        expected,
      )
      assert.equal(
        logs.filter((v) => v.includes('test-applied')).length,
        [
          'bili-editor',
          'bili-editor-pair',
          'bili-editor-wide',
          'bili-editor-compact',
          'bili-editor-no-receipt',
        ].includes(name)
          ? 1
          : 0,
      )
      const single = [
        'bili-editor',
        'bili-editor-wide',
        'bili-editor-mismatch',
        'bili-editor-repeated',
        'bili-editor-no-receipt',
      ].includes(name)
      assert.equal(logs.filter((v) => v.includes('test-independent')).length, single ? 1 : 0)
      assert.equal(
        logs.filter((v) => v.includes('test-finish')).length,
        single && name !== 'bili-editor-mismatch'
          ? 2
          : [
                'bili-editor-mismatch',
                'bili-editor-unrelated',
                'bili-editor-pair',
                'bili-editor-compact',
              ].includes(name)
            ? 1
            : 0,
      )
      if (name === 'bili-editor') assert.match(result[0].message, /已核对 B站 4:3 封面.*创作声明/)
      else if (steps[0] === 'attention') assert.doesNotMatch(result[0].message, /已核对 B站/)
      if (name === 'bili-editor-no-receipt') assert.match(result[0].message, /缩略图/)
    }
  }
  await testVariant('bili-editor', ['bilibili'], ['attention'], 1, 0)
  await testVariant('bili-editor-pair', ['bilibili'], ['submitted'], 1, 1)
  await testVariant('bili-editor-wide', ['bilibili'], ['submitted'], 1, 1)
  await testVariant('bili-editor-wrong', ['bilibili'], ['attention'], 1, 0)
  await testVariant('bili-editor-stale', ['bilibili'], ['attention'], 1, 0)
  await testVariant('bili-editor-replace', ['bilibili'], ['attention'], 1, 0)
  await testVariant('bili-editor-duplicate', ['bilibili'], ['attention'], 1, 0)
  await testVariant('bili-editor-done', ['bilibili'], ['attention'], 1, 0)
  await testVariant('bili-editor-compact', ['bilibili'], ['submitted'], 1, 1)
  for (const key of ['mismatch', 'repeated', 'unrelated', 'linked', 'no-receipt'])
    await testVariant('bili-editor-' + key, ['bilibili'], ['attention'], 1, 0)
  await testVariant('challenge', saved.channels, ['failed', 'failed', 'attention'], 1, 0)
  await testVariant('uncertain', ['douyin'], ['unknown'], 1, 1)
  await testVariant('prepare', ['xiaohongshu'], ['attention'], 1, 0)
  await testVariant('login', ['douyin'], ['failed'], 0, 0)
  await testVariant('crop', ['xiaohongshu'], ['attention'], 1, 0)
  await testVariant('ambiguous', ['bilibili'], ['attention'], 1, 0)
  await testVariant('draft', ['douyin'], ['failed'], 0, 0)
  await testVariant('noIdentity', ['bilibili'], ['failed'], 0, 0)
  await testVariant('bili-late', ['bilibili'], ['submitted'], 1, 1)
  await testVariant('bili-duplicate', ['bilibili'], ['failed'], 0, 0)
  await testVariant('bili-helper', ['bilibili'], ['failed'], 0, 0)
  await testVariant('bili-unreachable', ['bilibili'], ['failed'], 0, 0)
  await testVariant('unsafe', ['xiaohongshu'], ['failed'], 0, 0)
  assert.equal(original, fs.readFileSync(projectFile, 'utf8'))
  assert.deepEqual(errors, [])
  console.log(
    'Verified offline ImageGen prompts, reference, Bilibili 4:3 and 16:9, reversed & ambiguous pickers, adoption, one manual confirmation, 3 isolated browser pages, 3 file selections, receipt checks, draft and version integrity, responsive layout, no external transfers.',
  )
} catch (e) {
  console.error('Fixture events', events())
  if (page) {
    console.error((await page.locator('body').innerText()).slice(-520))
    await screenshot(page, 'failure')
  }
  throw e
} finally {
  await browser?.close()
  if (service?.exitCode === null) service.kill()
  for (let n = 0; n < 120 && service?.exitCode === null; n++) await delay(70)
  if (
    path.dirname(home) === process.cwd() &&
    path.basename(home).startsWith('.test-publisher-') &&
    (!service || service.exitCode !== null || service.signalCode)
  )
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 6, retryDelay: 350 })
}
