import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { actionFixture } from './action-fixture.mjs'

test('Project video review works without a shot, selected take or guide', { timeout: 60000 }, async (t) => {
  const api = await actionFixture(t)
  const ff = api.cfg.ffmpeg
  const probe = path.join(path.dirname(ff), 'ffprobe.exe')
  if ([ff, probe].some((cmd) => spawnSync(cmd, ['-version'], { windowsHide: true }).status !== 0))
    return t.skip('FFmpeg and FFprobe required for native video fixtures')
  const { project, inbox } = await api.invoke('agent', 'create_project', { title: '原生帧审查', shots: [] })
  const run = (...args) =>
    execFileSync(ff, ['-v', 'error', '-nostdin', ...args], { windowsHide: true, maxBuffer: 16000000 })
  const view = (args) => api.invoke('agent', 'inspect_video', { project, ...args })
  const make = async (filename, input, args = []) => {
    const file = path.join(inbox, filename)
    run('-f', 'lavfi', '-i', input, ...args, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '2', file)
    const { id: asset } = await api.invoke('agent', 'attach_media', { project, filename })
    return { asset, file }
  }
  const read = () => api.findProject(project)
  const pages = async (args) => {
    const images = [],
      frames = [],
      times = []
    let offset = 0
    do {
      const { report: r, images: list, audio } = await view({ ...args, offset })
      assert.equal(r.offset, offset)
      assert.equal(r.frames.length, r.times.length)
      assert.equal(list.length, r.frames.length)
      assert(list.length > 0 && list.length <= 12)
      if (offset || !r.hasAudio || args.includeAudio === false) assert(!audio)
      else assert(audio)
      images.push(...list.map((item) => Buffer.from(item, 'base64')))
      frames.push(...r.frames)
      times.push(...r.times)
      offset = r.next
      if (offset !== undefined) assert.equal(offset, frames.length)
      else assert.equal(r.samples, frames.length)
    } while (offset !== undefined)
    return { images, frames, times }
  }
  const { file, asset } = await make('native.mp4', 'testsrc2=size=320x180:rate=24', [
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=200:duration=3.05',
    '-c:a',
    'aac',
    '-frames:v',
    '73',
  ])
  const initial = structuredClone(read())
  assert.equal(initial.shots.length, 0)
  await t.test('all pages reproduce a single sequential decode, including B frames and tail', async () => {
    const all = await pages({ asset })
    assert.deepEqual(
      all.frames,
      Array.from({ length: 73 }, (_, i) => i),
    )
    all.times.forEach((time, n) => assert(Math.abs(time - n / 24) < 1e-8))
    const expected = run(
      '-i',
      file,
      '-an',
      '-vf',
      'scale=320:180:flags=area',
      '-fps_mode',
      'passthrough',
      '-c:v',
      'mjpeg',
      '-threads',
      '1',
      '-q:v',
      '3',
      '-f',
      'image2pipe',
      'pipe:1',
    )
    assert(Buffer.concat(all.images).equals(expected))
    const aligned = await pages({ asset, start: 22 / 24, end: 46 / 24, includeAudio: false, pageSize: 7 })
    assert.deepEqual(aligned.frames, all.frames.slice(22, 46))
    assert(Buffer.concat(aligned.images).equals(Buffer.concat(all.images.slice(22, 46))))
    const clip = await view({ asset, startFrame: 22, endFrame: 23 })
    assert.equal(clip.report.audio.start, all.times[22])
    assert.equal(clip.report.audio.end, all.times[23])
    const at = await view({ asset, at: 46 / 24, format: 'png', shortSide: 512 })
    assert.equal(at.report.frames[at.report.focus], 46)
    assert.equal(at.report.frames.length, at.images.length)
    assert.equal(Buffer.from(at.images[0], 'base64').toString('ascii', 1, 4), 'PNG')
    const r = await view({ asset, at: all.times.at(-1) })
    assert.equal(r.report.frames[r.report.focus], 72)
    assert.equal(r.report.next, undefined)
    assert.deepEqual(read(), initial)
  })
  await t.test(
    'sampling is stable across pages, clips are half open, faster sampling adds no frames',
    async () => {
      const a = await pages({ asset, fps: 8, start: 0.5, end: 2.5, pageSize: 5 })
      assert.deepEqual(
        a.frames,
        Array.from({ length: 16 }, (_, i) => 12 + i * 3),
      )
      const b = await pages({ asset, fps: 60, startFrame: 58, endFrame: 73 })
      assert.deepEqual(
        b.frames,
        Array.from({ length: 15 }, (_, i) => 58 + i),
      )
      const c = await view({ asset, startFrame: 0, endFrame: 7, includeAudio: false })
      assert.equal(c.audio, undefined)
      assert.equal(c.report.hasAudio, true)
      assert.deepEqual(read(), initial)
    },
  )
  await t.test(
    'rejects inconsistent selectors, stale revisions, out-of-bounds and unauthorized reads',
    async () => {
      await assert.rejects(view({}), /take/)
      await assert.rejects(view({ asset, take: asset }), /take/)
      await assert.rejects(view({ asset, revision: initial.rev - 1 }), /已更新/)
      await assert.rejects(view({ asset, startFrame: 3, start: 0 }), /区间/)
      await assert.rejects(view({ asset, endFrame: 74 }), /越界/)
      await assert.rejects(view({ asset, startFrame: 73 }), /越界/)
      await assert.rejects(view({ asset, start: 0.2, end: 0.1 }), /越界/)
      await assert.rejects(view({ asset, start: 0.001, end: 0.002 }), /未包含/)
      await assert.rejects(view({ asset, offset: 73 }), /偏移/)
      await assert.rejects(view({ asset, offset: 10, at: 2 }), /定位/)
      await assert.rejects(view({ asset: randomUUID() }), /未归档/)
      await assert.rejects(view({ asset, shot: randomUUID() }), /本镜/)
      for (const bad of [{ pageSize: 13 }, { shortSide: 4096 }, { fps: 61 }, { offset: -1 }, { path: file }])
        await assert.rejects(view({ asset, ...bad }))
      assert.deepEqual(read(), initial)
      const rights = async (rights) => api.invoke('human', 'rights', { project, rights })
      await rights(['read'])
      assert.equal((await view({ asset, pageSize: 1 })).images.length, 1)
      await rights([])
      await assert.rejects(view({ asset }), /读取/)
      await rights(initial.rights)
      const current = read().assets.find((a) => a.id === asset)
      current.archived = true
      await assert.rejects(view({ asset }), /未归档/)
      delete current.archived
    },
  )
  await t.test('silent VFR keeps display timestamps and native order across seeks', async () => {
    const clip = await make('vary.mp4', 'testsrc2=size=240x160:rate=30:duration=2', [
      '-vf',
      "select='not(eq(mod(n,3),2))'",
      '-fps_mode',
      'vfr',
    ])
    const all = await pages({ asset: clip.asset, pageSize: 7 })
    assert.equal(all.frames.length, 40)
    for (let i = 0; i < all.frames.length; i++) {
      assert.equal(all.frames[i], i)
      assert(Math.abs(all.times[i] - (i + Math.floor(i / 2)) / 30) < 1e-8)
    }
    const single = await view({ asset: clip.asset, at: 0.99, pageSize: 3 })
    assert.equal(single.report.frames[single.report.focus], 19)
    assert.equal(single.report.hasAudio, false)
    assert.equal(single.audio, undefined)
    const expected = run(
      '-i',
      clip.file,
      '-an',
      '-vf',
      'scale=240:160:flags=area',
      '-fps_mode',
      'passthrough',
      '-c:v',
      'mjpeg',
      '-threads',
      '1',
      '-q:v',
      '3',
      '-f',
      'image2pipe',
      'pipe:1',
    )
    assert(Buffer.concat(all.images).equals(expected))
  })
  await t.test('a shorter audio track cannot be mistaken for the whole visual window', async () => {
    const clip = await make('partial.mp4', 'testsrc2=size=128x72:rate=24:duration=2', [
      '-f',
      'lavfi',
      '-i',
      'sine=duration=0.4',
      '-c:a',
      'aac',
    ])
    const { report } = await view({ asset: clip.asset, start: 0, end: 1.4 })
    assert(report.audio.end > 0.35 && report.audio.end < 0.5)
    assert(report.audioWarning)
    assert.equal(report.audio.next, undefined)
    const tail = await view({ asset: clip.asset, start: 1.5, end: 2 })
    assert.equal(tail.audio, undefined)
    assert(tail.report.audioWarning)
    assert.equal(tail.images.length, 12)
  })
  await t.test('identical still frames and fractional-rate timestamps are retained', async () => {
    const clip = await make('holds.mp4', 'color=black:size=128x72:rate=30000/1001:duration=1')
    const all = await pages({ asset: clip.asset, format: 'png', shortSide: 720 })
    assert.equal(all.images.length, 30)
    assert.equal(all.frames.at(-1), 29)
    assert.equal(new Set(all.images.map((i) => i.toString('base64'))).size, 1)
    assert(Math.abs(all.times[29] - (29 * 1001) / 30000) < 1e-8)
    assert.equal(api.jobs.length, 0)
    assert(fs.existsSync(clip.file))
  })
})
