// inspect_voice supplies FFmpeg PCM16 mono at 24 kHz. The WAV stream from a pipe may
// have unknown chunk sizes and a LIST header, so never assume a 44-byte header.
function samples(wav: Buffer) {
  for (let pos = 12; pos + 8 <= wav.length; ) {
    const kind = wav.toString('ascii', pos, pos + 4)
    const length = wav.readUInt32LE(pos + 4)
    pos += 8
    if (kind === 'data') return wav.subarray(pos, pos + length)
    pos += length + (length % 2)
  }
  throw Error('未找到试听音频数据')
}

const rate = 24000
export function previewSeconds(data: string) {
  return Math.floor(samples(Buffer.from(data, 'base64')).length / 2) / rate
}
const frame = 960
const db = (energy: number) => +Math.max(-96, 10 * Math.log10(energy)).toFixed(1)

// Locate spots worth listening to, without treating energy as words or decisions.
export function levels(data: string, offset: number) {
  const pcm = samples(Buffer.from(data, 'base64'))
  const n = Math.floor(pcm.length / 2)
  if (!n) throw Error('试听片段为空')
  const windows: number[] = []
  let peak = 0,
    power = 0,
    low = 0
  const alpha = 1 - Math.exp((-2 * Math.PI * 155) / rate)
  for (let i = 0; i < n; i += frame) {
    let energy = 0
    const end = Math.min(i + frame, n)
    for (let j = i; j < end; j++) {
      const x = pcm.readInt16LE(j * 2) / 32768
      low += alpha * (x - low)
      energy += (x - low) ** 2
      peak = Math.max(peak, Math.abs(x))
      power += x * x
    }
    windows.push(db(energy / (end - i)))
  }
  const ordered = [...windows].sort((a, b) => a - b)
  const threshold = Math.max(-43, ordered[Math.floor(windows.length * 0.9)] - 16)
  const at = (i: number) => +(offset + Math.min(i * frame, n) / rate).toFixed(3)
  const quiet: { start: number; end: number }[] = []
  let start = 0
  for (let i = 0; i <= windows.length; i++) {
    if (i < windows.length && windows[i] < threshold) continue
    if (at(i) - at(start) >= 0.3999) quiet.push({ start: at(start), end: at(i) })
    start = i + 1
  }
  return {
    start: at(0),
    end: at(windows.length),
    peakDbfs: db(peak ** 2),
    rmsDbfs: db(power / n),
    thresholdDbfs: +threshold.toFixed(1),
    quiet,
    note: '仅测试听片段的单声道电平。quiet 是弱化低频后约 0.4 秒以上的低声区间，时间为原片秒数。环境声和呼吸会影响结果，请听原声并看动作再决定切点。',
  }
}
