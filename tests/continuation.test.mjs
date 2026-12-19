import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const ffmpeg = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
const ffprobe = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'
function find(name) {
  return process.env.PATH.split(path.delimiter)
    .map((v) => path.join(v, name))
    .find((f) => fs.existsSync(f))
}
const executable = find(ffmpeg)
test(
  'Real FFmpeg: nonzero in-point, silent history, audio, frame ownership and source-boundary checks',
  { timeout: 30000, skip: !executable || !find(ffprobe) || process.platform !== 'win32' },
  async (t) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shotweave-media-'))
    const key = process.env.SHOTWEAVE_HOME
    process.env.SHOTWEAVE_HOME = home
    t.after(() => {
      if (key === undefined) delete process.env.SHOTWEAVE_HOME
      else process.env.SHOTWEAVE_HOME = key
      fs.rmSync(home, { recursive: true, force: true })
    })
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ ffmpeg: executable }))
    const entry = path.join(home, 'sample.cjs')
    fs.copyFileSync('studio/enhance.py', path.join(home, 'enhance.py'))
    await build({
      entryPoints: ['studio/continuation.ts'],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      outfile: entry,
    })
    const { captureHistory, finishTake } = await import(pathToFileURL(entry).href)
    const ff = (...args) =>
      execFileSync(executable, ['-v', 'error', '-y', ...args], { cwd: home, windowsHide: true })
    const read = (file) =>
      JSON.parse(
        execFileSync(find(ffprobe), ['-v', 'error', '-show_streams', '-of', 'json', file], {
          cwd: home,
          windowsHide: true,
        }),
      ).streams
    const palette = (f) => ff('-i', f, '-vf', 'scale=1:1,format=gray', '-f', 'rawvideo', 'pipe:1')
    // Out-point 3.5 s excludes the final white section. Synthetic history in raw is black.
    ff(
      '-f',
      'lavfi',
      '-i',
      'color=gray:s=160x96:r=24:d=5,drawbox=t=fill:c=white:enable=gte(n\\,84)',
      '-an',
      'old.mp4',
    )
    ff(
      '-f',
      'lavfi',
      '-i',
      'color=black:s=160x96:r=24:d=4,drawbox=t=fill:c=white:enable=gte(n\\,39)',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=600:sample_rate=48000:duration=4',
      'render.mp4',
    )
    const options = {
      mode: 'extend',
      source: 'current',
      trimIn: 0.5,
      trimOut: 3.5,
      sourceFrames: 72,
      history: 39,
      prefix: 72,
      outputFrames: 120,
      audio: true,
    }
    let video = {}
    const ctx = { signal: new AbortController().signal, report() {}, video: (x) => Object.assign(video, x) }
    const source = path.join(home, 'old.mp4'),
      raw = path.join(home, 'render.mp4')
    assert.equal(await captureHistory(options, source, '160x96', home, ctx), false)
    const history = palette('history.mp4')
    assert.equal(history.length, 39)
    assert.ok(history.every((x) => x > 110 && x < 150))
    const result = await finishTake(options, source, raw, '160x96', home, ctx)
    const frames = palette(result)
    assert.equal(frames.length, 120)
    assert.ok(frames[71] < 150 && frames[72] > 245)
    assert.ok(video.seams.some((x) => x.frame === 72 && x.check))
    assert.ok(Math.abs(+read(result)[1].duration - 5) < 0.002)
    const next = { ...options, source: 'previous', prefix: 0, outputFrames: 48 }
    await finishTake(next, source, raw, '160x96', home, ctx)
    assert.equal(palette(result).length, 48)
    assert.ok(palette(result).every((x) => x > 245))
    assert.ok(video.seams.some((x) => x.frame === 0 && x.check))
    assert.equal(await captureHistory(options, raw, '160x96', home, ctx), true)
    assert.equal(read('history.mp4').length, 2)
    await assert.rejects(finishTake({ ...next, outputFrames: 96 }, source, raw, '160x96', home, ctx), /不足/)
  },
)
