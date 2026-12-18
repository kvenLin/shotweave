// Keep mutable data out of Codex's replaceable plugin cache. The portable
// app can share a workspace with this plugin without moving a single asset.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const profile = path.join(os.homedir(), '.shotweave')
const link = path.join(profile, 'workspace.json')

function existing(dir) {
  if (!path.isAbsolute(dir) || !fs.existsSync(path.join(dir, 'config.json'))) {
    throw Error('镜织工作目录不可用，请检查 ' + dir)
  }
  return fs.realpathSync(dir)
}

if (process.argv[2] === 'link') {
  const home = existing(process.argv[3] || '')
  fs.mkdirSync(profile, { recursive: true })
  if (fs.existsSync(link)) {
    const linked = JSON.parse(fs.readFileSync(link, 'utf8')).home
    if (linked !== home) throw Error('已有其他镜织工作目录，未覆盖 ' + link)
  } else {
    if (fs.existsSync(path.join(profile, 'studio', 'config.json')) && home !== path.join(profile, 'studio')) {
      throw Error('检测到已在使用的插件项目，保留现有工作目录。')
    }
    fs.writeFileSync(link, JSON.stringify({ home }), { flag: 'wx', mode: 0o600 })
  }
  console.log(home)
} else {
  if (!process.env.SHOTWEAVE_HOME) {
    process.env.SHOTWEAVE_HOME = fs.existsSync(link)
      ? existing(JSON.parse(fs.readFileSync(link, 'utf8')).home)
      : path.join(profile, 'studio')
  }
  if (!process.argv[2]) process.argv[2] = 'mcp'
  // Windows holds the working directory open. Keep the plugin replaceable.
  process.env.SHOTWEAVE_HOME = path.resolve(process.env.SHOTWEAVE_HOME)
  fs.mkdirSync(process.env.SHOTWEAVE_HOME, { recursive: true })
  process.chdir(process.env.SHOTWEAVE_HOME)
  require('./app/main.cjs')
}
