# 镜织 · ShotWeave

一个 Windows 本地短片工作台。接入 MCP 的 AI 负责写作、拆镜和生成，创作者在同一个界面里看片、退回、选版、剪辑。只有明确发起导出才会合成 MP4。

![用独立湖面样片演示剪辑、时间线和版本审核](docs/preview.png)

## 开始使用

**Windows 便携包**　解压至可写目录，双击 `Start.cmd`。浏览器打开 [本地工作台](http://127.0.0.1:17873)。首次检查环境，按需要选版本安装。安装时需联网，启动工作台、读取已有项目和剪辑预览可在本机完成。

**从源码运行**　建议 Windows 11 x64，使用 Node.js 22.19 或更高版。双击 `Start.cmd`，缺少 Node 22 时自动下载并校验专用的 Node 22.24.0，解压到项目 runtime 目录。首次启动会安装依赖并构建。已有 Node 的开发者也可使用 PowerShell。

```powershell
git clone https://github.com/kvenLin/shotweave.git
Set-Location shotweave
npm ci
npm run build
npm start
```

**让 Codex 打开**　已安装 Codex CLI 时双击 `Connect-Codex.cmd`，从新会话开始。脚本仅在同名服务不存在时注册。手动注册可在项目根目录运行下面的命令。

```powershell
codex mcp add shotweave -- (Get-Command node.exe).Source (Resolve-Path dist/main.cjs).Path mcp
codex mcp get shotweave
```

便携包可把上述 node 路径换成 `(Resolve-Path bin/node.exe).Path`。其他 MCP 客户端使用 stdio，命令为 node 的绝对路径，参数依次为 dist/main.cjs 的绝对路径和 mcp。需要取消注册时运行 `codex mcp remove shotweave`。

> 用 shotweave 打开工作台。写一支 20 秒的竖屏短片。最后一艘渡船靠岸，等了七年的人却没有上船。先把剧本、分镜和每镜的英文动作写好，我来审片。

## 新机器只装需要的组件

1. 进入设置的「工作目录」，选择项目、模型、缓存和导出目录。模型建议放在容量充足的 SSD。切换项目目录时旧工程原地保留。备份时保存整个项目目录及配置。
2. 在「环境中心」检查显卡。生成仅考虑 NVIDIA，驱动由用户通过官方渠道安装。无显卡也可以写剧本和浏览项目。视频处理需要 FFmpeg 和同目录的 FFprobe。
3. 安装「首尾帧 / 文生 · INT4」。缺少 FFmpeg 和 Tela 时计划会一并加入。此方案的模型约 44 GB，磁盘还需为运行库、缓存和成片留余量。可另选 FL2VA NVFP4 或 INT8，首装默认 Tela CUDA 12.8，可单独安装 CUDA 13.4 版。不同驱动和显卡有兼容性差异，优先短镜头试拍。
4. 按需要安装多参考 Ref2VA INT4、图片 VAE 和 Real-ESRGAN x2plus。超分优先复用指定的可用 Python，缺失时通过 uv 构建隔离 CUDA 环境。额外的 Python 依赖下载量未计入权重大小。无需打开 ComfyUI。
5. 下载清单见 [catalog.json](studio/catalog.json)。断线可重试继续下载。已有文件先看体积，点击校验与配置后核 SHA-256。文件不匹配会保留旧文件，下载校验失败会隔离。默认从 GitHub 和 Hugging Face 获取，镜像可在界面选择。升级只修改清单中已验证的版本，禁止将任意安装命令传给 AI。
6. 需要 AI 帮忙时，在「AI 接入」打开安装授权并保存。可直接对 Codex 说「用 shotweave 检查 NVIDIA 和缺失依赖，安装 fl 与 ref，验证后告诉我结果」。模型授权条款由各发布方提供，请按相应范围使用。

## 制作一条片子

![工作台的首帧、尾帧、候选图片与分镜评估](docs/prepare.png)


- **剧本**　把创意交给连接的 AI。可按行拆镜，用本地规则构建六段 H3 提示词。离线规则只覆盖一部分常见动作，提示不足时请补充英文动作。可选配置兼容 Chat Completions 的文本 API，地址填写到 /v1，密钥使用启动进程的环境变量。仅主动点击 API 按钮才发送相应文本。
- **分镜表**　按画面、台词、导演备注检索，可切换紧凑视图。点击镜头标题编辑文字和时长。按镜头发送修改意见，AI 回复后由用户关闭。
- **素材准备**　导入图片、声音、视频。生成图可以作为参考。多参考模式按首次发言顺序配对人物图和音色。首尾帧模式选 1 至 2 张图。生成按钮使用 H3 原声，图片由 Tela CLI 生成。自动路径会优先选择模型目录和检查点一致的 Tela Studio MCP 预设，找不到时用本地 CLI。已提交的批次出错不会重复投递。
- **角色和帧**　每个镜头可单独导入、换图、重做首尾帧，或沿用上镜尾帧。生成结果保留为候选，已有选择不会被补拍覆盖。按角色名配对全片默认音色，单镜可试听或更换。首尾帧模式只发送图片，多参考模式可以发送音色，尾图只引导构图。
- **拍前评估**　本地核对剧本文字、台词长度、角色音色、素材比例和引用编号。点击「请 AI 看图评估」写入项目待办，向已连接的 Codex 说「读取镜织的待办，检查图片后写回评估」。工作台本身不会主动唤醒外部助手。内容改变后原评估会标记为过期。
- **视频生成**　检查 MiniMax H3 六段原文和实际提交的参考文件。编辑原文后转为手写，随时可恢复自动组装。切镜时草稿仅存放在当前页面，刷新前请保存。提交视频时服务端再次核对原文。
- **剪辑**　拖动镜头排序，点击时间尺定位，空格连播，左右键逐帧，取当前帧设置入出点。选择版本、调原声和循环配乐。超分创建独立候选。浏览器在切镜时重新加载视频，可能有短暂间隙。导出统一为 24 fps，按比例适配并在必要时补边，配乐末尾淡出。
- **审核**　剧本和所有选中镜头必须经人工通过，使用配乐时也要确认音轨。在素材库可分别审图、听音和写意见。替换或裁剪视频会清除该镜头通过状态。修改顺序、剧本或配乐后重新确认剧本。
- **导出**　在右上角选择 720P 或 1080P 并确认，或明确告诉 AI 导出。使用 H.264 和 AAC。16∶9 输出 1920×1080，9∶16 输出 1080×1920。生成、增强与编码是不同环节。导出不会自动执行超分。
- **作品库**　按项目检索版本，播放成片、标记定稿、改展示名、写备注、定位、归档或恢复。每个项目只有一个定稿。归档和改名仅写入管理记录，原 MP4 保留。旧版导出记录自动兼容，已移走的文件会显示缺失。导入已有作品时会复制 H.264 MP4 到当前导出目录，保留来源标记，不重新编码。
- **恢复已有工程**　支持含 script/project.json、edit.json 和 source 目录的 24 fps 剪辑工程。启动后运行 `node tools/import-film.mjs '工程绝对路径'`。导入会复制原片、恢复切点并尽量绑定 shots.json 记录中的参考，保留原工程。原工程独有的调色、音效、转场和字幕需另行处理。

## MCP 与权限

用 `open_studio` 的 page 参数可直接打开对应阶段。script、board、prepare、generate、edit、films 分别进入剧本、分镜、素材准备、视频生成、剪辑和作品库。传入当前项目的 shot ID 可定位到指定镜头。只需本地链接时将 show 设为 false。

详细流程见 [给接手 Agent 的指南](skills/shotweave/SKILL.md)。从 `open_studio` 开始。MCP 工具表由 [contracts.ts](studio/contracts.ts) 生成。

| 主要入口 | 用途 |
| --- | --- |
| open_studio、list_projects、get_project、pending_work | 打开界面、读取授权范围、反馈和阻碍 |
| inspect_environment、setup_plan、install_profile | 检测、列安装清单、按授权安装 |
| create_project、edit_project、add_shot、edit_shot、arrange_shots | 项目和分镜写入，支持 revision 冲突检查 |
| attach_media、inspect_prompt、generate_shot、inspect_frame | 收件箱导入、检查提示、排队生图 / 视频 / 超分、按原片秒数取帧 |
| set_cast、search_assets | 设置全片角色表、检索素材 |
| assess_shots、write_assessment、respond_to_note | 获取拍前检查、写回首尾帧建议、答复修改意见 |
| list_films | 浏览项目导出版本及定稿状态 |
| list_jobs、cancel_job、edit_cut、export_film | 跟踪、取消自己的任务、选版裁剪、明确导出 |

默认只开放当前项目，可单独限制读取、编辑、生成和导出。安装另行授权。AI 不能经 MCP 审核、修改权限或指定任意安装命令。授权收紧后待执行任务会复查，已运行的任务请手动取消。暂停只停止取新任务。崩溃后未完成的任务标记为失败，先核对 Tela 批次再重试。

服务只监听本地回环，默认 17873，Tela MCP 默认 17861。工作台面向可信的单用户电脑，本地进程和拥有终端权限的 Agent 仍可能访问本机文件。不要将端口代理到公网。MCP 导出要求 confirm 为真且全部审核通过，是否收到用户明确指令由接入方遵守。密钥、项目和缓存请放到仓库以外或默认忽略的 .data 目录。

## 开发与验证

```powershell
npm run check
npm run build
npm test
npm run package
```

打包使用本机 Node.js Windows x64 和许可证，输出到 artifacts，默认不含模型、项目或 FFmpeg。通过环境中心安装媒体工具即可。改完服务端后从项目菜单退出工作台再重新启动，关闭浏览器不会停止后台任务。默认数据入口在 .data，可在启动前设置 SHOTWEAVE_HOME 和 SHOTWEAVE_PORT，同一数据目录只运行一个服务。

`npm test` 使用隔离目录和官方 MCP 客户端，不运行推理。若已准备好 Chrome 和独立测试工程，可按下面的方式验证真实生成与编码，需本地 GPU、可用权重与空间。脚本会写入专用测试目录，调用 Tela 时该应用也会保留自己的批次记录。

```powershell
$env:SHOTWEAVE_HOME = "$PWD\.test-home"
$env:SHOTWEAVE_PORT = "17875"
node tools/smoke.mjs video
node tools/verify-cut.mjs
node tools/smoke.mjs image
```

## 设计参考

协作方式参考 [agent-storyboard](https://github.com/Yuuhann1999/agent-storyboard)，Tela MCP 交互参考 [Tela-MinimaxH3-Studio](https://github.com/hb88888888/Tela-MinimaxH3-Studio)。本仓库独立实现服务端、工作台和协议适配，未包含这两个应用的源码或模型权重。外部依赖包括 [Tela](https://github.com/sfumato-ai/tela)、[Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN)、[FFmpeg Windows 构建](https://github.com/GyanD/codexffmpeg) 和清单标注的模型仓库。
