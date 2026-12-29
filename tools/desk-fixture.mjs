import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { chromium } from 'playwright-core'

// A disposable paused service. No models, user media, account sessions or external network.
export async function deskFixture(prefix, settings, run) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shotweave-flow-ui-'))
  const executablePath = [
    process.env.SHOTWEAVE_BROWSER,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ].find((f) => f && fs.existsSync(f))
  const evidence = process.env.SHOTWEAVE_UI_EVIDENCE
  let child, browser, page
  const capture = async (name) => {
    if (evidence && page)
      await page.screenshot({
        path: path.join(evidence, prefix + '-' + name + '.png'),
        animations: 'disabled',
      })
  }
  try {
    fs.writeFileSync(
      path.join(home, 'config.json'),
      JSON.stringify({ paused: true, agent: true, activeOnly: true, ...settings }),
    )
    child = spawn(process.execPath, ['dist/main.cjs', 'serve'], {
      windowsHide: true,
      env: {
        ...process.env,
        SHOTWEAVE_HOME: home,
        SHOTWEAVE_PORT: String(30500 + Math.floor(Math.random() * 22000)),
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    await Promise.race([
      once(child.stdout, 'data'),
      once(child, 'exit').then(() => {
        throw Error('startup failed')
      }),
    ])
    const { url, token } = JSON.parse(fs.readFileSync(path.join(home, 'bridge.json'), 'utf8'))
    const first = 'a'.repeat(32),
      second = 'b'.repeat(32)
    const api = async (space, name, args = {}, agent = true) => {
      const res = await fetch(url + (agent ? '/agent' : '/api'), {
        method: 'POST',
        headers: { 'X-ShotWeave': '1', Origin: url, ...(agent ? { Authorization: 'Bearer ' + token } : {}) },
        body: JSON.stringify({ space, name, args }),
      })
      const data = await res.json()
      assert(res.ok, data.error)
      return data
    }
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ['--disable-gpu', '--disable-background-networking', '--mute-audio'],
    })
    const context = await browser.newContext({ viewport: { width: 1440, height: 910 } })
    await context.route('**/*', (r) =>
      r
        .request()
        .url()
        .startsWith(url + '/')
        ? r.continue()
        : r.abort(),
    )
    const errors = []
    context.on('page', (p) => {
      p.on('pageerror', (e) => errors.push(e.message))
      p.setDefaultTimeout(6000)
    })
    page = await context.newPage()
    await run({ api, first, second, context, page, errors, capture, url })
  } catch (err) {
    if (page) await capture('failure')
    throw err
  } finally {
    await browser?.close()
    if (child && child.exitCode === null) {
      const exit = once(child, 'exit')
      child.kill()
      await exit
    }
    if (
      path.dirname(home) === path.resolve(os.tmpdir()) &&
      path.basename(home).startsWith('shotweave-flow-ui-')
    )
      fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 })
  }
}
