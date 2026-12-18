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

## 先定角色，再让 AI 按备注出图

1. 点右上角的文件夹，进入「素材管理」。可直接维护**全局素材**，也可在当前项目下维护**项目素材**。按角色名、文件名、类型、关联镜头或审核结果筛选。素材支持预览、试听、重命名、归档和恢复。移动项目目录时，一并保存其中的 `global` 子目录。
2. 在「角色档案」新建角色，角色名与对白中的说话人一致。选照片、试听声音，分别勾选「确认定妆照」「确认音色」并保存。也可先保存档案，再点「AI 画定妆照」。旧项目已有的音色保留为待确认资料。
3. 全局角色用「加入项目」复制，项目角色用「存入全局库」复用。复制会带上原始媒体、人物说明和已确认状态。两个库后续独立维护，同名角色需要另取名称。同一来源的已有素材会复用。单独复制素材不携带原项目的生成记录和审核意见。
4. 从「分镜 → 备注」选首帧、尾帧或参考图，写清要改的细节，勾选生图。也可从「素材准备」直接重做，或在查看项目图片时退回并勾选重画。只想讨论时取消勾选。项目素材库支持独立申请场景图、道具图和原图修改。
5. 在「生图任务」复制单张或全部待办指令，发给接入镜织的 AI。**Codex 默认调用会话内置的 ImageGen**。其他客户端由接入的 AI 使用用户授权的生图 API。工作台不保存生图密钥，不启动后台 AI，提交备注不会唤醒空闲会话。没有可用工具时可手动回填，或换用有生图能力的会话重试。
6. 生成结果放回原镜头、项目素材库或对应角色的定妆候选。原图与当前选片不会被覆盖。用户选用、确认后，AI 可读取已定稿的角色资料。首尾帧模式只提交起止帧，想同时使用定妆和音色时，点「套用定妆与音色」启用多参考。已有单镜音色会保留。

![示例角色的定妆照、音色试听与分开确认](docs/character.png)

![镜头备注和 Codex 内置 ImageGen 返回的示例定妆照](docs/image-tasks.png)

上图使用独立示例「雾港来信」。角色图由 Codex 内置 ImageGen 生成，示例音频为界面测试用的合成测试音。图像处理由客户端完成，按所用服务决定是否联网及消耗额度。请只把获准使用的参考素材交给对应服务。

> 请处理镜织当前项目的生图待办。核对镜头、定妆和原图，用内置 image_gen 逐张出图，回填后读回核对。保留我已经选用的版本，等我确认。

## 新机器只装需要的组件

1. 进入设置的「工作目录」，选择项目、模型、缓存和导出目录。模型建议放在容量充足的 SSD。切换项目目录时旧工程原地保留。备份时保存整个项目目录及配置。
2. 在「环境中心」检查显卡。生成仅考虑 NVIDIA，驱动由用户通过官方渠道安装。无显卡也可以写剧本和浏览项目。视频处理需要 FFmpeg 和同目录的 FFprobe。
3. 安装「首尾帧 / 文生 · INT4」。缺少 FFmpeg 和 Tela 时计划会一并加入。此方案的模型约 44 GB，磁盘还需为运行库、缓存和成片留余量。可另选 FL2VA NVFP4 或 INT8，首装默认 Tela CUDA 12.8，可单独安装 CUDA 13.4 版。不同驱动和显卡有兼容性差异，优先短镜头试拍。
4. 按需要安装多参考 Ref2VA INT4 和 Real-ESRGAN x2plus。图片任务无需 H3 权重，导入媒体和回填预览需要 FFmpeg 与 FFprobe。超分优先复用指定的可用 Python，缺失时通过 uv 构建隔离 CUDA 环境。额外的 Python 依赖下载量未计入权重大小。无需打开 ComfyUI。
5. 下载清单见 [catalog.json](studio/catalog.json)。断线可重试继续下载。已有文件先看体积，点击校验与配置后核 SHA-256。文件不匹配会保留旧文件，下载校验失败会隔离。默认从 GitHub 和 Hugging Face 获取，镜像可在界面选择。升级只修改清单中已验证的版本，禁止将任意安装命令传给 AI。
6. 需要 AI 帮忙时，在「AI 接入」打开安装授权并保存。可直接对 Codex 说「用 shotweave 检查 NVIDIA 和缺失依赖，安装 fl 与 ref，验证后告诉我结果」。模型授权条款由各发布方提供，请按相应范围使用。

## 制作一条片子

![工作台的首帧、尾帧、候选图片与分镜评估](docs/prepare.png)


- **剧本**　把创意交给连接的 AI。可按行拆镜，用本地规则构建六段 H3 提示词。离线规则只覆盖一部分常见动作，提示不足时请补充英文动作。可选配置兼容 Chat Completions 的文本 API，地址填写到 /v1，密钥使用启动进程的环境变量。仅主动点击 API 按钮才发送相应文本。
- **分镜表**　按画面、台词、导演备注检索，可切换紧凑视图。点击镜头标题编辑文字和时长。按镜头发送修改意见，AI 回复后由用户关闭。
- **素材准备**　导入图片、声音、视频，或让接入的 AI 按备注出图。按说话人自动匹配角色，也能点选无台词的出镜人物。H3 负责原声视频，自动模式优先选择模型目录和检查点一致的 Tela Studio MCP 预设，找不到时用本地 CLI。已提交的批次出错不会重复投递。
- **角色和帧**　每个镜头可单独导入、换图、重做首尾帧，或沿用上镜尾帧。生成结果保留为候选，已有选择不会被补拍覆盖。按角色名配对全片默认音色，单镜可试听或更换。首尾帧模式只发送图片，多参考模式可以发送音色，尾图只引导构图。
- **拍前评估**　本地核对剧本文字、台词长度、角色音色、素材比例和引用编号。点击「请 AI 看图评估」写入项目待办，向已连接的 Codex 说「读取镜织的待办，检查图片后写回评估」。工作台本身不会主动唤醒外部助手。内容改变后原评估会标记为过期。
- **视频生成**　检查 MiniMax H3 六段原文和实际提交的参考文件。编辑原文后转为手写，随时可恢复自动组装。切镜时草稿仅存放在当前页面，刷新前请保存。提交视频时服务端再次核对原文。
- **剪辑**　拖动镜头排序，点击时间尺定位，空格连播，左右键逐帧，取当前帧设置入出点。选择版本、调原声和循环配乐。超分创建独立候选。预览时提前加载下一镜并定位到入点，切镜时继续播放配乐。若下一镜还在缓冲，配乐会随画面一起等待。导出统一为 24 fps，按比例适配并在必要时补边，配乐末尾淡出。
- **审核**　剧本和所有选中镜头必须经人工通过，使用配乐时也要确认音轨。在素材库可分别审图、听音和写意见。替换或裁剪视频会清除该镜头通过状态。修改顺序、剧本或配乐后重新确认剧本。
- **导出**　在右上角选择 720P 或 1080P 并确认，或明确告诉 AI 导出。使用 H.264 和 AAC。16∶9 输出 1920×1080，9∶16 输出 1080×1920。生成、增强与编码是不同环节。导出不会自动执行超分。
- **作品库**　按项目检索版本，播放成片、标记定稿、改展示名、写备注、定位、归档或恢复。每个项目只有一个定稿。归档和改名仅写入管理记录，原 MP4 保留。旧版导出记录自动兼容，已移走的文件会显示缺失。导入已有作品时会复制 H.264 MP4 到当前导出目录，保留来源标记，不重新编码。
- **恢复已有工程**　支持含 script/project.json、edit.json 和 source 目录的 24 fps 剪辑工程。启动后运行 `node tools/import-film.mjs '工程绝对路径'`。导入会复制原片、恢复切点并尽量绑定 shots.json 记录中的参考，保留原工程。原工程独有的调色、音效、转场和字幕需另行处理。

## MCP 与权限

### 让 AI 跟着镜头工作

连接时 MCP 会发送[导演手册](skills/shotweave-director/SKILL.md)。无需另外安装到用户目录。客户端如果没有显示连接说明，可以通过 `get_direction` 读取同一份手册。使用旧版的用户请先等队列完成，退出旧服务再打开新版，并在 AI 客户端重新连接。已有项目无需迁移。

> 用镜织按导演手册读剧本、备注和角色，先试对白最难的一镜。听实际原声，看对方从哪个词开始有反应。帮我记下每个版本的问题、可用区间和选用理由。把合适的版本放在时间线上，留给我审片。

- **生成前**　展开「对白调度」检查对白节奏和音色。按语言、字数、标点及换人估算时长，便于提前发现台词过密或空等。手写原文优先。音色计数表示当前参考列表会提交的音频，不能保证模型还原程度。
- **评片时**　请接入的 AI 用 `inspect_frame` 看动作，用 `inspect_voice` 分段试听当前视频的原声。通过 `record_take_review` 写回具体版本。新的 AI 可从 `pending_work.unreviewedTakes` 继续。需要客户端支持看图、听音，未听到的部分交给人复核。
- **选版时**　在剪辑页展开「AI 评片」查看表演和声音建议。建议区间以该条原片的秒数计，包含入点，出点不含。应用建议才会改变剪辑。切换版本后再切回，原来的裁剪和音量会恢复。评片不改变人工审核结果，应用剪辑后需要重新审片。

用 `open_studio` 的 page 参数可直接打开对应阶段。script、board、prepare、generate、edit、films 分别进入剧本、分镜、素材准备、视频生成、剪辑和作品库。assets、cast、images 分别打开素材库、角色档案和生图任务。传入当前项目的 shot ID 可定位到指定镜头。只需本地链接时将 show 设为 false。

详细流程见 [给接手 Agent 的指南](skills/shotweave/SKILL.md)。从 `open_studio` 开始。MCP 工具表由 [contracts.ts](studio/contracts.ts) 生成。

| 主要入口 | 用途 |
| --- | --- |
| open_studio、list_projects、get_project、pending_work | 打开界面、读取授权范围、反馈和阻碍 |
| get_direction、record_take_review | 读取相邻镜头、试读与音色次序、逐版本记录观察及剪辑建议 |
| inspect_environment、setup_plan、install_profile | 检测、列安装清单、按授权安装 |
| create_project、edit_project、add_shot、edit_shot、arrange_shots | 项目和分镜写入，支持 revision 冲突检查 |
| request_image、list_image_tasks、claim_image_task | 登记、读取和领取图片任务，返回实际参考路径与备注 |
| complete_image_task、heartbeat_image_task、fail_image_task | 回填、续期、报告生图失败 |
| attach_media、inspect_prompt、generate_shot、inspect_frame | 收件箱导入、检查提示、排队视频或超分、按原片秒数取帧 |
| set_cast、get_cast、inspect_voice、search_assets | 提议角色资料、读取已确认版本、试听及检索素材。试听时可用 levels 附加电平及低声区间，按原片秒数回看片段 |
| search_global_assets、import_global | 按项目授权查询全局库和复制角色或素材 |
| assess_shots、write_assessment、respond_to_note | 获取拍前检查、写回首尾帧建议、答复修改意见 |
| list_films | 浏览项目导出版本及定稿状态 |
| list_jobs、cancel_job、edit_cut、export_film | 跟踪、取消自己的任务、选版裁剪、明确导出 |

默认只开放当前项目，可单独限制读取、编辑、生成和导出。全局素材查询默认关闭，在「AI 接入」按项目开放，复制到项目还需编辑权限。AI 不能经 MCP 审核、替换人工确认的角色资料、向全局库发布或修改权限。安装另行授权。暂停本地队列只停止本地取新任务。取消图片任务会阻止回填，已经发出的外部请求需在客户端处理。

从旧版更新后请重新构建、退出工作台再启动，并在新的 Codex 对话加载工具。0.3 起，`generate_shot` 只接受 `video` 和 `enhance`。图片按上表单独处理，原有图片和模型文件保留。生图任务可在 `pending_work` 和 `list_image_tasks` 读取。后者支持最长 40 秒的单次等待，认领有效期为 20 分钟，可续期。完整参数和失败处理见操作指南。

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
```

## 设计参考

协作方式参考 [agent-storyboard](https://github.com/Yuuhann1999/agent-storyboard)，Tela MCP 交互参考 [Tela-MinimaxH3-Studio](https://github.com/hb88888888/Tela-MinimaxH3-Studio)。本仓库独立实现服务端、工作台和协议适配，未包含这两个应用的源码或模型权重。外部依赖包括 [Tela](https://github.com/sfumato-ai/tela)、[Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN)、[FFmpeg Windows 构建](https://github.com/GyanD/codexffmpeg) 和清单标注的模型仓库。
