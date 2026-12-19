import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { exec, guard, ensure, run, type Run } from './base'

export async function probe(program: string, args: string[], timeout = 6000) {
  if (!program) return ''
  try {
    return (await exec(program, args, { windowsHide: true, timeout })).stdout.trim()
  } catch {
    return ''
  }
}
export async function hash(file: string, signal?: AbortSignal) {
  const h = createHash('sha256')
  for await (const x of fs.createReadStream(file, { signal, highWaterMark: 4 * 1024 * 1024 })) h.update(x)
  return h.digest('hex')
}

export async function download(
  item: { name: string; size: number; sha256: string },
  file: string,
  url: string,
  archive: boolean,
  ctx: Run,
) {
  const name = path.basename(file)
  ensure(path.dirname(file))
  const temp = file + '.shotweave-part'
  let start = fs.existsSync(temp) ? fs.statSync(temp).size : 0
  if (start > item.size) start = 0
  if (start < item.size) {
    const stat = fs.statfsSync(path.dirname(file))
    guard(
      stat.bavail * stat.bsize > item.size - start + (archive ? 2e9 : 1e8),
      '剩余磁盘空间不足，请切换目录',
    )
    // Node 22 fetch does not use HTTPS_PROXY. Keep partial files and the same
    // length/hash checks when using the Windows transport for the model hub.
    const curl = path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'curl.exe')
    if (
      process.platform === 'win32' &&
      (process.env.HTTPS_PROXY || process.env.ALL_PROXY) &&
      /^https:\/\/(huggingface\.co|hf-mirror\.com)\//.test(url) &&
      fs.existsSync(curl)
    ) {
      const began = Date.now()
      const timer = setInterval(() => {
        if (!fs.existsSync(temp)) return
        const bytes = fs.statSync(temp, { throwIfNoEntry: false })?.size ?? start
        ctx.transfer?.({
          bytes,
          total: item.size,
          rate: Math.round(((bytes - start) * 1000) / Math.max(1000, Date.now() - began)),
        })
        ctx.report(
          Math.min(0.9, (bytes / item.size) * 0.9),
          item.name + ' · ' + Math.floor((bytes / item.size) * 100) + '%',
        )
      }, 1000)
      try {
        await run(
          curl,
          [
            '--disable',
            '--fail',
            '--silent',
            '--show-error',
            '--location',
            '--proto',
            '=https',
            '--retry',
            '3',
            '--retry-delay',
            '3',
            '--connect-timeout',
            '25',
            '--speed-time',
            '90',
            '--speed-limit',
            '1024',
            '--max-filesize',
            String(item.size),
            '--continue-at',
            String(start),
            '--output',
            temp,
            url,
          ],
          ctx,
        )
      } finally {
        clearInterval(timer)
        ctx.transfer?.()
      }
    } else {
      const response = await fetch(url, {
        headers: start ? { Range: 'bytes=' + start + '-' } : {},
        signal: ctx.signal,
      })
      guard(response.ok && response.body, '下载失败 HTTP ' + response.status + '，请检查连接或切换镜像')
      if (response.status === 206)
        guard(
          response.headers.get('content-range') ===
            'bytes ' + start + '-' + (item.size - 1) + '/' + item.size,
          '断点校验失败，服务端范围异常',
        )
      else start = 0
      const began = Date.now()
      let bytes = start,
        last = 0
      const meter = new Transform({
        transform(buf, _enc, cb) {
          bytes += buf.length
          if (bytes > item.size) return cb(Error('资源大小超出清单'))
          if (Date.now() - last > 700) {
            ctx.transfer?.({
              bytes,
              total: item.size,
              rate: Math.round(((bytes - start) * 1000) / Math.max(1000, Date.now() - began)),
            })
            ctx.report(
              (bytes / item.size) * 0.9,
              item.name + ' · ' + Math.round((100 * bytes) / item.size) + '%',
            )
            last = Date.now()
          }
          cb(null, buf)
        },
      })
      await pipeline(
        Readable.fromWeb(response.body as any),
        meter,
        fs.createWriteStream(temp, { flags: start ? 'a' : 'w' }),
        { signal: ctx.signal },
      )
    }
  }
  ctx.transfer?.()
  guard(fs.statSync(temp).size === item.size, '下载中断，重试将继续')
  ctx.report(0.91, '校验 SHA-256 · ' + name)
  if ((await hash(temp, ctx.signal)) !== item.sha256) {
    fs.renameSync(temp, temp + '.bad-' + Date.now())
    throw Error('SHA-256 与清单不符，已隔离未使用。')
  }
  if (fs.existsSync(file)) fs.renameSync(file, file + '.previous-' + Date.now())
  fs.renameSync(temp, file)
}
