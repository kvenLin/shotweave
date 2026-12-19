# 镜织 · ShotWeave

一个 Windows 本地短片工作台。接入 MCP 的 AI 负责写作、拆镜和生成，创作者在同一个界面里看片、退回、选版、剪辑。只有明确发起导出才会合成 MP4。

[下载 Windows 便携版](https://github.com/kvenLin/shotweave/releases/latest/download/ShotWeave-Windows-x64.zip) · [接入 Codex](#安装-codex-插件) · [导演手册](skills/shotweave-director/SKILL.md)

## 《寻找李连杰》全片动作对照

**上方 A　Seedance 2.6 原片**　｜　**下方 B　镜织 + MiniMax H3 制作**

https://github.com/user-attachments/assets/65b24f9f-5e45-45c8-96bf-333df1db530a

[下载高清完整对照 MP4](https://github.com/kvenLin/shotweave/releases/download/v0.13.0/ShotWeave-Seedance-vs-H3-x2.mp4) · 3 分 31.92 秒 · 1920 × 1728 · 24 fps

| 看片位置 | 看什么 |
| --- | --- |
| 00:19.75 · 落顶 | 先看脚和膝盖承重，再看头部抬起的时机。 |
| 00:30.83 · 闯楼至铁皮屋顶 | 越过栏杆后，跟着木柱与树干从画面右侧向左侧移动。 |
| 00:53.38 · 月城 | 看塔尖剪影的起点、翻转与下落轨迹。人物只有十几像素，难以辨认手脚。 |
| 02:15.83 · 回敬 | 黑袖遮满画面，揭开后再看扫腿与闪避。 |

参考视频来自哔哩哔哩《寻找李连杰》全片由 Seedance 2.6 生成。声音与两张图文卡沿用原片。

![镜织剪辑台 · 89 镜时间线与第 3 镜的两个候选版本](docs/preview.png)

## 0.15.0 · 按镜头切换单采与双采

在「视频生成」选择最终清晰度和采样预设。Turbo 8 步可选 **单采、双采 7+1、双采 6+2**，多参考 Pika 6 步对应 5+1、4+2。双采会显示两段的实际尺寸和进度。缺少权重时可直接进入安装页，约需 691 MB。原项目保持单采，已有模型继续使用。

可以告诉接入镜织的 AI「用相同的首图、原文、种子和最终尺寸，依次试拍单采、7+1、6+2。保留已选版本，分别听原声、检查落点，再给我看对照。」详见[双采设置、实测和 MCP 调用](docs/quality.md#单采和双采)。

## 控制动作落点，逐帧挑片

在「视频生成」选择采样预设，展开「动作点与关键帧」。在「剪辑 → 同帧对比」切换两条候选，隐藏参数盲看、慢放、逐帧或分别听两路原声。对比不会切换选片，也不会代你审核。详见[操作流程、MCP 示例和实测边界](docs/quality.md)。

| 要改什么 | 从哪开始 |
| --- | --- |
| 台词被截断 | 时长取整选「向上留足」。根据实际帧数分配表演，审片后再剪掉余量。 |
| 人物和动作稳定性 | 多参考用 Pika 6 步，旧工程可切回 Euler。按需选 2～4 个种子，串行入队。 |
| 出拳时机不对 | 先用完整构图固定接触帧。提前出手或粘手时补起势和收势，检查有没有多打一招。 |
| 整段姿态偏差 | 选单镜 Ref2VA INT8，用骨架、边缘或深度素材引导。双人左右站位可从视频自动提骨架。 |
| 发丝或运动边缘 | 保留满意的表演，从同一原片分别试 Real-ESRGAN、RelayVSR、SeedVR2 或 TaoMate 参考图超分。 |

引擎与新权重在「环境中心」独立管理。按需安装，重复使用的模型只存一份。默认精度与预算沿用你的工作台设置，安装和最终导出单独确认。

## 0.13.0 · 动作节拍

在「分镜 → 动作拆镜」导入动作示范后分析切点。逐帧定位起势、接触、闪避、承重与收势，标出柱子等前景物体的横移方向。短暂全暗时，镜织会在遮挡区间中间建议一个衔接点。暗场也可能是转场，快速摇镜也可能多报切点。确认动作后再选择区间，镜织不会自动拆拍、换片或通过审核。

![逐帧检查遮挡、标记动作节拍](docs/beats.png)

通过 MCP 协作时，先查看 `analyze_motion` 返回的 `wipes`。将原片绝对帧号写入 `prepare_motion.beats`，按需传入 `foreground`。镜织根据 H3 实际引导帧数换算提示词时间。可在 `inspect_prompt` 的 `direction.actionBeats` 查看换算结果。手写提示词保留原文。检查首尾构图、人物对应和动作顺序后，再用 `generate_shot` 入队。

候选返回后，进入「剪辑」或「视频生成」，点击某个节拍即可看引导和候选在同一时刻的画面。AI 用 `inspect_motion` 传入原片帧号 `center`，在接触点前后各看最多三帧。时间对应按时长估算，仍需确认是否真正接触、哪个角色先动。

![按原片帧号连看闪避前后，上排为动作引导，下排为候选](docs/motion.png)

## 全片评估和撤回

自 0.12.1 起，分镜表中的「请 AI 评估全片」先显示新增备注数。取消不会写入。确认后，分镜表保留「撤回全片评估」入口，刷新或重开项目后仍可用。撤回只移除本批未关闭、未回复的请求。已有的手写意见、单镜请求和已回复记录均保留。单独一条未处理的评估也可从「镜头备注」撤回。

旧版记录只把相同时间写入多个不同镜头的全片评估模板识别为一批。无法归组的单条记录可在镜头里单独撤回。

独立工作区补拍时，可以从源码目录运行 `node tools/share-queue.mjs <补拍工作区目录> <补拍项目ID> <原工作区目录> <原项目ID>`。两端目录均为各自的 `SHOTWEAVE_HOME`。在补拍任务入队后启动，队列结束时自动退出。原项目的任务面板显示独立队列的只读进度，暂停、重试或取消在补拍工作区操作。同步中断超过 15 秒会显示提示，快照 24 小时后不再展示。每个原项目同时展示一组关联进度，原队列及 MCP 权限不变。

## 动作拆镜、姿态与局部重绘

0.12.0 在「视频生成」和「剪辑」的动作候选中加入「姿态与局部重绘」。可修正时机、拖框跟踪角色、设置翻身角度，预览骨架与移动遮罩后再提交。使用 [RTMPose-M](https://huggingface.co/AXERA-TECH/RTMPose) 的 CPU 推理和 [Tela 局部重绘](https://github.com/sfumato-ai/tela/blob/main/docs/cli.md)。保留当前 H3 权重，无需新增 ControlNet。原片只提供参考和运动信息，画面底片来自已有候选。

1. 在环境中心选择「动作修复 · RTMPose-M（CPU）」。首次安装会校验约 54 MB 的 ONNX 权重，用 uv 安装隔离的 ONNX Runtime、OpenCV 和 NumPy，必要时安装 Python。不会修改 ComfyUI 环境。AI 安装需单独确认。核对 inspect_environment.pose，不能只看下载字节数。
2. 在「分镜 → 动作拆镜」或通过 analyze_motion、prepare_motion 准备角色造型、动作视频和起落画面。多参考分镜完成首次生成后，在「动作对照版本」选底片。局部修复要求同尺寸、同帧数、24 fps YUV420P 的原始候选，最多 124 帧，1080 级建议约 2 秒。大幅转向或遮挡要补位置、角度和节奏点。模型看不见的手脚仍需复查。
3. 用 inspect_pose 看骨架、对时和遮罩，再用相同 pose 和 quality 调用 inspect_prompt 与 generate_shot。视频生成在串行队列中执行。使用软姿态校正后的底片、逐帧遮罩与原多参考输入。合成时在遮罩外保留底片，视频重新编码，候选原声复制。只新增待审版本。详见[操作指南](skills/shotweave/SKILL.md)。
4. 用 inspect_motion 复查原速和慢放，查看有效关节计数。该方法无法保证恢复缺失招式或辨认遮挡下的人脸。重绘任务的实际采样次数随去噪强度变化。已安装姿态环境时可在项目根目录运行 `.\.data\cache\pose\Scripts\python.exe -I tests/pose_cpu.py` 测试几何与遮罩，外部工作区请替换为实际缓存目录。

## 连续长镜头和多帧续拍

「视频生成」提供三种拍摄方式。独立 Tela 0.5.25 或支持相应参数的本机 CLI 可以直接使用。支持 2.39:1 宽银幕，标准档为 1280×544。

- **常规**　保留原有引擎调度。超过 15 秒自动启用长镜头，单次分镜最长 30 秒。
- **长镜头**　默认 90 帧窗口、22 帧重叠、联合去噪。动作分阶段写入英文动作栏，无对白时用 `||` 分开即可。手写模式每个阶段按对应模式写完整提示。实际窗口由引擎决定。显存吃紧可缩短窗口，调整清晰度前核对画幅。短于窗口时可以只采样一窗。
- **续拍**　先在剪辑页选片、设出点。选「本镜」保留当前剪辑区间再续拍，选「前镜」只生成接在上一镜之后的部分。可参考 39 帧或 90 帧音画，也可只参考 22 帧画面。原首尾图让位给动态参考。用续拍专用提示词写新动作。结果为独立候选，原版本和剪点保留。

AI 先调用 `inspect_prompt`，核对 video.continuity、refs 与提示词，再向 `generate_shot` 传相同的 project、shot、quality、continuity，另带 kind 为 video、预览返回的 revision 与原文 expectedPrompt。以下参数分别适用于从头拍和追加 4 秒。

```json
{"mode":"long","windowFrames":90,"overlap":22,"blend":"warmup"}
```

```json
{"mode":"extend","source":"current","seconds":4,"historyFrames":39,"audio":true}
```

时间统一按 24 fps 计算。推理帧数向上对齐 H3，再去掉重复历史和多余尾帧。输出保留指定时长与同步音轨。续拍的 audio 只控制历史声音输入。任务队列显示实际采样进度，video.seams 记录局部变化与本镜续拍接点。数值用于定位，需回看动作、试听声音并人工审片。具体操作见[导演指南](skills/shotweave-director/references/continuity.md)。

## 安装 Codex 插件

Windows 11 x64 用户先确认 `node --version` 至少为 22.19，且 Codex 能找到 `node`。插件包含已构建的界面、MCP 和两份创作指南，首次打开无需 npm 安装或编译。模型、CUDA、FFmpeg 和个人项目单独管理。插件安装不会自动下载模型。

**新用户**　在 PowerShell 中执行以下两条命令，然后开一个新 Codex 对话。

```powershell
codex plugin marketplace add kvenLin/shotweave
codex plugin add shotweave@shotweave
```

> 打开镜织，写一部 20 秒的短片。先做分镜和选角，试拍最难的一镜，听原声、看动作后给我审片。

插件通过 [Codex 插件清单](plugins/shotweave/.codex-plugin/plugin.json) 注册 `shotweave` 和两份 Skills。要指定指导内容，可以点选 `shotweave:shotweave` 或 `shotweave:shotweave-director`。MCP 连接说明和 `get_direction` 也提供导演手册。工具由当前会话的 AI 按需求调用。工作台不会在后台自行发起创作。

**旧版用户**　从已有工作台目录运行更新后的 `Connect-Codex.cmd`。脚本会安装 GitHub 插件，关联本目录的 `.data`，再把旧版启动器添加的同名 MCP 切换到插件。安装失败时保留原注册，检测到其他路径或自定义权限会停止迁移。安装插件前已有手动设置时，请先核对 `codex mcp get shotweave`。避免重复注册同名服务。

**更新**　可再次运行 `Connect-Codex.cmd`，或让 Codex 在本机执行以下命令。第一条刷新市场，第二条安装该市场最新的插件。

```powershell
codex plugin marketplace upgrade shotweave
codex plugin add shotweave@shotweave
```

新版 MCP 首次连接时自动检查后台服务。安装脚本也会主动检查。已打开的对话可能保留旧工具列表，打开新对话即可加载新版插件，无需手动退出或重启工作台。工作台不会自行从 GitHub 拉取代码。

- **同版本**　连接现有工作台。旧对话不会把较新的服务降级。
- **有新版本**　队列空闲时交接，优先沿用原地址。排队、暂停和运行中的任务、上传和正在处理的操作会推迟切换。待处理队列清空后，后台检查程序自动接续。浏览器保留当前编辑，原页面可以继续使用，打开新页面即可看到最新界面。
- **多个对话**　同一工作区共用服务。初次启动默认端口 17873，遇到占用会向后查找最多 50 个端口。请使用 `open_studio` 返回的地址。同一项目目录有独占保护，避免两个服务同时写入。
- **项目位置**　插件默认使用 `%USERPROFILE%\.shotweave\studio`，与插件缓存分开。旧工作台可运行 `node plugins/shotweave/mcp.cjs link "已有工作台的 .data 绝对路径"`，仅记录位置到 `%USERPROFILE%\.shotweave\workspace.json`。不会搬动素材。已有关联或独立项目时脚本会保护原设置。显式的 `SHOTWEAVE_HOME` 优先。不要删除仍被关联的旧目录。
- **检查**　`codex mcp get shotweave` 应指向插件安装目录的 `mcp.cjs`。在新对话中让 Codex 打开镜织并读当前项目的导演建议。查看工作台地址下的 `/ping` 可以核对版本和忙闲状态。

### 常规创作一次授权

双击 `Connect-Codex.cmd`，选择 **Y** 安装或更新插件，并为当前 Codex 用户授权常规创作。选择 **N** 保持现有授权。自动化安装可用 `.\tools\connect.ps1 -AuthorizeCreation`。只安装插件、启动工作台和连接 MCP 都不会自动授予权限。

| 范围 | 一次授权后的行为 |
| --- | --- |
| 当前 39 项常规操作 | 跨对话生效。包括打开界面、读取项目、编辑剧本和分镜、导入素材、生图任务回填、调用本地视频生成和超分、取消有权管理的 AI 任务、调整剪辑、提取接戏参考、检查切点及生成修复候选。生成会占用本机资源。 |
| 安装模型和依赖 `install_profile` | 每次向 Codex 请求确认，仍需开启工作台安装权限。 |
| 导出 `export_film` | 每次向 Codex 请求确认，仍需明确的导出要求、项目导出权限和人工审核。 |
| 将来新增的工具 | 默认询问。只有再次授权后，新增的常规操作才可自动执行。 |

只写入当前用户的 `plugins."shotweave@shotweave".mcp_servers.shotweave` 配置。工作台仍执行项目范围、角色定稿、全局素材和人工审片限制。其他插件、外部生图和系统操作有各自的权限。具体确认界面受 Codex 客户端和组织策略影响。

已经安装插件时，可直接在 PowerShell 运行以下两行查看状态。把末尾的 `--status` 换成 `--enable` 可一次授权，换成 `--prompt` 可将本版所有工具改为逐次询问。更改后打开新对话即可。

```powershell
$plugin = (codex mcp get shotweave --json | ConvertFrom-Json).transport.cwd
node (Join-Path $plugin 'approvals.mjs') --status
```

## 独立使用

**Windows 便携包**　解压至可写目录，双击 `Start.cmd`。浏览器打开 [本地工作台](http://127.0.0.1:17873)。首次检查环境，按需要选版本安装。安装时需联网，启动工作台、读取已有项目和剪辑预览可在本机完成。

**从源码运行**　建议 Windows 11 x64，使用 Node.js 22.19 或更高版。双击 `Start.cmd`，缺少 Node 22 时自动下载并校验专用的 Node 22.24.0，解压到项目 runtime 目录。首次启动会安装依赖并构建。已有 Node 的开发者也可使用 PowerShell。

```powershell
git clone https://github.com/kvenLin/shotweave.git
Set-Location shotweave
npm ci
npm run build
npm start
```

**其他 MCP 客户端**　使用 stdio，命令为 node 的绝对路径，参数依次为 dist/main.cjs 的绝对路径和 mcp。便携包可使用自带的 bin/node.exe。只需要手动 MCP 时，也可用 Codex CLI 单独注册。已安装插件的 Codex 用户跳过这一步。

```powershell
codex mcp add shotweave -- (Get-Command node.exe).Source (Resolve-Path dist/main.cjs).Path mcp
```

> 用 shotweave 打开工作台。写一支 20 秒的竖屏短片。最后一艘渡船靠岸，等了七年的人却没有上船。先把剧本、分镜和每镜的英文动作写好，我来审片。

## 全局角色一次授权

1. 在右上角 **MCP → AI 接入** 打开「允许 AI 跨项目查询全局素材库」，保存一次。现有和新建项目默认跟随，关闭工作台或新开 Codex 对话后仍有效。可把单个项目设成「此项目禁用」或「此项目单独允许」。旧项目明确选过的权限保持有效。更换项目数据目录需要重新授权。
2. 进入 **素材管理 → 全局素材 → 角色档案**。为角色选择定妆照和一段干净的原声音频，分别确认。可用顿号分隔常用别名。素材已入库、文件名相似或角色已有草稿，都不会被当作人工确认。可以直接对 Codex 说「打开镜织的全局角色档案」，对应 `open_studio` 的 `page=global_cast`。
3. 在剧本中标注说话人，在分镜的 `roles` 写上无台词的出镜者。镜织会按角色名和别名匹配。新建项目时复制已确认且可用的资料，带有明确分镜时还会补齐合适的参考位。新建时选择禁用全局库或传 `privateCast: true` 即可隔离。
4. 打开 **项目素材 → 角色档案 → 剧本匹配**，查看每个人的定妆和音色。旧项目、新会话及改稿后重新计算，只查看不改动项目。点「复用并补齐分镜」或请 AI 准备素材，可复用目前确认的匹配。保留已选资料、原始首尾帧模式、手写提示词和已有成片。重名歧义、待确认、退回或文件失效会提示核对。
5. 「登记缺图」只创建尚未准备的角色定妆任务。接入的 AI 按授权领取、生成并回填。缺音色时优先使用已有干净录音，或请 AI 从试听过的单人 H3 原声镜头截取候选。候选需由你确认。浏览素材和创建项目不会自动花费生图额度、启动视频推理或导出。

**给接入的 AI**　`open_studio`、`list_projects`、`get_project`、`pending_work`、`get_cast` 和 `get_direction` 会随当前可读项目返回 `casting`。有全局权限时包含角色索引和库版本。按 `reuse`、`needsReview`、`missingPortraits`、`missingVoices` 分别处理。复用时向 `import_global` 传 `matchScript: true`、项目 ID、当前 revision 和 libraryRevision。批量补图用 `request_image` 的 `target: "missing_portraits"` 和 note。音色截取用 `attach_media` 的 `voiceFrom`，其中 role 为角色名，take 为本项目视频 ID，time 和 seconds 为起点和时长，单位为秒。操作细节见[创作指南](skills/shotweave/SKILL.md)。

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

## 独立 Tela 引擎

从 0.9.0 开始，镜织直接管理本机 Tela。默认模式无需安装或启动 Tela Studio，也不检查它的端口。Codex 仍通过镜织 MCP 创建任务和查询进度。

1. 打开「设置 → 环境中心 → 镜织独立引擎」。选择 Tela 版本和 CUDA 分支，点击「安装并启用」。首次默认 CUDA 12.8。已装模型时保留原模型目录，只需执行这一步。
2. 点击「检查更新」可查询 [Tela 官方正式版](https://github.com/sfumato-ai/tela/releases)。检查本身不会安装文件。网络不可用时仍可选择已安装版本或[内置清单](studio/engines.json)中的版本。离线安装需要对应的缓存包。
3. 点击「升级并启用」后，镜织串行下载、校验 SHA-256、解压并检查版本及命令参数，成功后切换。安装包位于缓存目录下的 `archives/tela/v版本号`，运行文件位于工作区的 `engines/tela`。旧版本按版本号和 CUDA 分支保留。在下拉框选择已安装版本即可切换，当前版本可校验与修复。
4. 升级旧工作台时，之前由程序发现的 Studio 内置路径会被清除，旧模型和项目保持原位。用户明确配置的自定义程序、外部 MCP 仍可在「高级设置」使用。手动启用外部 MCP 时才需启动对应服务。

用 `open_studio` 传 `page="environment"` 可以直达环境中心。AI 帮助配置时，先读 `inspect_environment` 的 `runtime`，按需传 `checkUpdates=true`。用 `setup_plan` 和 `install_profile` 传相同的 `profile`（cuda128 或 cuda134）与 `engineVersion`（如 0.5.25）。安装、更新和回退都需要单独授权并传 `confirm=true`。用 `list_jobs` 和 `inspect_environment` 复核实际版本。上述操作仅管理引擎。

## 新机器只装需要的组件

1. 进入设置的「工作目录」，选择项目、模型、缓存和导出目录。模型建议放在容量充足的 SSD。切换项目目录时旧工程原地保留。备份时保存整个项目目录及配置。
2. 在「环境中心」检查显卡。生成仅考虑 NVIDIA，驱动由用户通过官方渠道安装。无显卡也可以写剧本和浏览项目。视频处理需要 FFmpeg 和同目录的 FFprobe。
3. 安装「首尾帧 / 文生 · INT4」。缺少 FFmpeg 和 Tela 时计划会一并加入。此方案的模型约 44 GB，磁盘还需为运行库、缓存和成片留余量。可另选 FL2VA NVFP4 或 INT8，首装默认 Tela CUDA 12.8，可单独安装 CUDA 13.4 版。不同驱动和显卡有兼容性差异，优先短镜头试拍。
4. 按需要安装多参考 Ref2VA 的 INT4、NVFP4 或 INT8 版本和 Real-ESRGAN x2plus。图片任务无需 H3 权重，导入媒体和回填预览需要 FFmpeg 与 FFprobe。超分优先复用指定的可用 Python，缺失时通过 uv 构建隔离 CUDA 环境。额外的 Python 依赖下载量未计入权重大小。无需打开 ComfyUI。
5. 下载清单见 [catalog.json](studio/catalog.json)。断线可重试继续下载。已有文件先看体积，点击校验与配置后核 SHA-256。文件不匹配会保留旧文件，下载校验失败会隔离。默认从 GitHub 和 Hugging Face 获取，镜像可在界面选择。升级只修改清单中已验证的版本，禁止将任意安装命令传给 AI。
6. 需要 AI 帮忙时，在「环境中心」打开安装授权并保存。可直接对 Codex 说「用 shotweave 检查 NVIDIA 和缺失依赖，安装 fl 与 ref，验证后告诉我结果」。模型授权条款由各发布方提供，请按相应范围使用。

## 统一生成队列

在「环境中心」选择默认精度和显存预算并保存。每镜可以跟随工作台，也可以单独选精度。文生和首尾帧用 FL2VA，多参考用 Ref2VA。更改精度不会自动下载权重，安装也不会改动精度。已有文件按清单复用，下载时显示字节数、速度及当前文件的预计剩余时间，重试安装会尝试断点续传并校验 SHA-256。

| 精度 | 镜头 model | 文生和首尾帧安装方案 | 多参考安装方案 |
| --- | --- | --- | --- |
| INT4 | `fl` | `fl` | `ref` |
| NVFP4 | `nv` | `nv` | `ref_nv` |
| INT8 | `int8` | `int8` | `ref_int8` |

- 桌面端和 MCP 共用队列。视频、超分、接戏修复、安装与导出按入队顺序串行执行。图片也在队列中展示，由接入的 AI 领取、制作和回填。查询时用 `list_jobs` 的 `includeImages=true` 同时查看未完成的图片。外部生成器没有提供百分比时只显示领取状态。
- 每镜先用 `inspect_prompt` 看原文及 video 参数，再用 `generate_shot` 传同一 quality、expectedPrompt 和 kind。默认 standard，支持 draft、large，另有 wide 提供 1536×864 和 864×1536。镜织会保存原始提示词、素材顺序、权重、种子、步数、尺寸和预算。不要在队列外执行 CLI 或另行向 Tela 提交批次。
- 点击顶栏进度打开任务队列，或调用 `open_studio` 并传 `page="queue"`。浏览器通过 SSE 接收运行状态。AI 用 `list_jobs` 可查排队位置、阶段、耗时、实际路径、设备显存与负载。CLI 步数来自 Tela 的实时输出，总百分比按阶段估算，剩余采样时间根据多步耗时估计。MCP 路径显示桥接服务报告的阶段和进度。
- 预算原样传给 Tela，用于指导内存调度。显卡读数包括其他应用，可能和设置不同。默认由独立引擎执行。高级设置中如选外部桥接，镜织会检查预设的预算和精度。显存不足时不自动降低预算或重复提交。
- 暂停只阻止领取下一个本机任务。取消后可在列表重试视频和超分，重试会重新核对素材、提示词及选片，应用当前预算。遇到程序中断先查原批次、候选和本地输出，再决定是否重试。安装与导出仍需重新确认。

## 制作一条片子

![动作参考的首尾构图、动作视频与拍前遮挡提醒](docs/prepare.png)


- **剧本**　把创意交给连接的 AI。可按行拆镜，按模式自动组装 H3 提示词。离线规则只覆盖一部分常见动作，提示不足时请补充英文动作。可选配置兼容 Chat Completions 的文本 API，地址填写到 /v1，密钥使用启动进程的环境变量。仅主动点击 API 按钮才发送相应文本。
- **分镜表**　按画面、台词、导演备注检索，可切换紧凑视图。点击镜头标题编辑文字和时长。按镜头发送修改意见，AI 回复后由用户关闭。
- **素材准备**　导入图片、声音、视频，或让接入的 AI 按备注出图。按说话人自动匹配角色，也能点选无台词的出镜人物。H3 负责原声视频，镜织在本机执行并记录实际版本。已提交的批次出错不会重复投递。
- **角色和帧**　每个镜头可单独导入、换图、重做首尾帧，或沿用上镜尾帧。生成结果保留为候选，已有选择不会被补拍覆盖。按角色名配对全片默认音色，单镜可试听或更换。首尾帧模式只发送图片，多参考模式可以发送音色，尾图只引导构图。
- **拍前评估**　本地核对剧本文字、台词长度、角色音色、素材比例和引用编号。点击「请 AI 看图评估」写入项目待办，向已连接的 Codex 说「读取镜织的待办，检查图片后写回评估」。工作台本身不会主动唤醒外部助手。内容改变后原评估会标记为过期。
- **视频生成**　检查 MiniMax H3 原文和实际提交的参考文件。编辑原文后转为手写，随时可恢复自动组装。切镜时草稿仅存放在当前页面，刷新前请保存。提交视频时服务端再次核对原文。
- **剪辑**　拖动镜头排序，点击时间尺定位，空格连播，左右键逐帧，取当前帧设置入出点。选择版本、调原声和循环配乐。超分创建独立候选。预览时提前加载下一镜并定位到入点，切镜时继续播放配乐。若下一镜还在缓冲，配乐会随画面一起等待。导出统一为 24 fps，按比例适配并在必要时补边，配乐末尾淡出。
- **审核**　剧本和所有选中镜头必须经人工通过，使用配乐时也要确认音轨。在素材库可分别审图、听音和写意见。替换或裁剪视频会清除该镜头通过状态。修改顺序、剧本或配乐后重新确认剧本。
- **导出**　在右上角选择 720P 或 1080P 并确认，或明确告诉 AI 导出。使用 H.264 和 AAC。16∶9 输出 1920×1080，9∶16 输出 1080×1920。生成、增强与编码是不同环节。导出不会自动执行超分。
- **作品库**　按项目检索版本，播放成片、标记定稿、改展示名、写备注、定位、归档或恢复。每个项目只有一个定稿。归档和改名仅写入管理记录，原 MP4 保留。旧版导出记录自动兼容，已移走的文件会显示缺失。导入已有作品时会复制 H.264 MP4 到当前导出目录，保留来源标记，不重新编码。
- **恢复已有工程**　支持含 script/project.json、edit.json 和 source 目录的 24 fps 剪辑工程。启动后运行 `node tools/import-film.mjs '工程绝对路径'`。导入会复制原片、恢复切点并尽量绑定 shots.json 记录中的参考，保留原工程。原工程独有的调色、音效、转场和字幕需另行处理。

## MCP 与权限

### 让 AI 跟着镜头工作

连接时 MCP 会发送[导演手册](skills/shotweave-director/SKILL.md)。无需另外安装到用户目录。客户端如果没有显示连接说明，可以通过 `get_direction` 读取同一份手册。升级后已有项目可直接使用。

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
| search_global_assets、import_global | 按有效权限查询全局库，复制单项或按剧本补齐已确认的角色资料 |
| assess_shots、write_assessment、respond_to_note | 获取拍前检查、写回首尾帧建议、答复修改意见 |
| list_films | 浏览项目导出版本及定稿状态 |
| list_jobs、cancel_job、edit_cut、export_film | 跟踪、取消自己的任务、选版裁剪、明确导出 |

默认只开放当前项目，可单独限制读取、编辑、生成和导出。全局素材查询初始关闭，可一次授权，单项目设置优先。查询仍需项目读取权限，复制还需编辑权限。AI 不能经 MCP 审核、替换人工确认的角色资料、向全局库发布或修改权限。安装另行授权。暂停本地队列只停止本地取新任务。取消图片任务会阻止回填，已经发出的外部请求需在客户端处理。

0.3 起，`generate_shot` 只接受 `video` 和 `enhance`。图片按上表单独处理，原有图片和模型文件保留。生图任务可在 `pending_work` 和 `list_image_tasks` 读取。后者支持最长 40 秒的单次等待，认领有效期为 20 分钟，可续期。完整参数和失败处理见操作指南。

服务只监听本地回环，优先使用 17873。可选外部桥接的默认端口为 17861。工作台面向可信的单用户电脑，本地进程和拥有终端权限的 Agent 仍可能访问本机文件。不要将端口代理到公网。MCP 导出要求 confirm 为真且全部审核通过，是否收到用户明确指令由接入方遵守。密钥、项目和缓存请放到仓库以外或默认忽略的 .data 目录。

### 续拍与切点检查

剪辑页选中有前镜的镜头，点「检查与前镜的衔接」查看两侧抽帧并连听原声。需要延续构图时点「取前镜末帧」，会在素材库得到一张接戏图。换镜、改剪或重排后重新检查。AI 可用 `get_direction` 传 `continuity=true` 获取[连续性处理指南](skills/shotweave-director/references/continuity.md)。

- `capture_reference` 从实际选段提取原尺寸画面，支持更早的同机位。提取不改变绑定。
- `inspect_transition` 预览含音量的干声切点，支持试剪未选候选，全程只读。缩略图帧差和短时电平只用于定位。
- `repair_transition` 通过本机串行队列修正同机位的小幅运动突变，或用同场底声及可选拟音替换指定无对白区间。只增加待审候选。使用工作台配置的 Python，需能在隔离模式下导入 NumPy、SciPy。取帧和检查只需 FFmpeg、FFprobe。

## 开发与验证

```powershell
npm run check
npm run build
npm run plugin:check
npm test
npm run plugin:test
npm run package
```

打包使用本机 Node.js Windows x64 和许可证，输出到 artifacts，默认不含模型、项目或 FFmpeg。通过环境中心安装媒体工具即可。关闭浏览器不会停止后台任务。默认数据入口在 .data，可在启动前设置 SHOTWEAVE_HOME 和 SHOTWEAVE_PORT，同一数据目录只运行一个服务。

`npm run build` 将发布所需文件同步到 `plugins/shotweave`。每次发布需同时递增 package.json、package-lock.json 和插件清单的三段数字版本号。版本相同时会复用服务。`npm run plugin:test` 使用临时配置目录调用 Codex CLI 和 app-server，验证两份 Skills、工具发现、MCP 连接、剧本读写及人工审核限制。它还用本机模拟的 Responses 事件触发真实工具调用，检查常规操作、反复安装和导出请求的确认次数。测试不会下载模型或渲染成片。可用 `SHOTWEAVE_CODEX` 指定 Codex 可执行文件。`node tools/test-plugin.mjs kvenLin/shotweave` 从 GitHub 验证已发布版本。开发时可以运行 `./tools/connect.ps1 -Local` 使用本地市场。

`npm test` 使用隔离目录和官方 MCP 客户端，不运行推理。若已准备好 Chrome 和独立测试工程，可按下面的方式验证真实生成与编码，需本地 GPU、可用权重与空间。脚本会写入专用测试目录，测试前在隔离工作区安装所需的独立引擎。

```powershell
$env:SHOTWEAVE_HOME = "$PWD\.test-home"
$env:SHOTWEAVE_PORT = "17875"
node tools/smoke.mjs video
node tools/verify-cut.mjs
```

## 设计参考

协作方式参考 [agent-storyboard](https://github.com/Yuuhann1999/agent-storyboard)，Tela MCP 交互参考 [Tela-MinimaxH3-Studio](https://github.com/hb88888888/Tela-MinimaxH3-Studio)。本仓库独立实现服务端、工作台和协议适配，未包含这两个应用的源码或模型权重。外部依赖包括 [Tela](https://github.com/sfumato-ai/tela)、[Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN)、[FFmpeg Windows 构建](https://github.com/GyanD/codexffmpeg) 和清单标注的模型仓库。
