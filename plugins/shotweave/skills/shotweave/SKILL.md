---
name: shotweave
description: 在镜织工作台通过 MCP 创建短片、准备 NVIDIA 环境、拆镜、配图、生成原声视频、响应审片意见、提取接戏参考、检查镜头连续性、修复局部音画、调整剪点或按明确要求导出。
---

# 镜织协作

创作或重拍时读取[镜织短片导演](../shotweave-director/SKILL.md)，或调用 get_direction 获取同版手册、每镜实际音色和候选观察。用 inspect_voice 直接试听已生成视频，再用 record_take_review 记录每条视频的取舍。人工审核与这些建议独立。

## 接手续拍与调整切点

长镜头和多帧续拍复用 `inspect_prompt`、`generate_shot`。拍摄连续动作传 `continuity={"mode":"long"}`，保留本镜已选片段续拍 4 秒传 `continuity={"mode":"extend","source":"current","seconds":4}`。从前镜接拍新镜头用 previous。把相同的 continuity、quality、预览返回的 revision 与原文 expectedPrompt 一并提交。用 list_jobs 看 video.continuity、video.seams 与候选版本。遵守用户的模型和显存预算。

先读[连续性处理](../shotweave-director/references/continuity.md)或用 `get_direction` 传 `continuity=true`。按每次改动前后的实际选片核对。只改后期时无需启动 H3。

1. `capture_reference` 的 shot 指来源镜头。默认按出点向前取最后可见帧。用 `inspect_frame` 看图后，保留现有角色、音色和其他绑定，按用途放进 extras 或首帧。来源变化后复核 cutReferences 中的 stale 项。
2. `inspect_transition` 和 `repair_transition` 的 shot 指后镜。前者可传候选 take 与试剪参数，返回原片时间、上下两排图和连播 WAV。后者使用当前已选剪点和最新 revision，motion、sound 可单独用。先听准范围，再修无对白处的声音。
3. 经 `list_jobs`、`get_project` 查到修复候选后，按新片从零起算，重新检查两端，写 `record_take_review`。只有在授权剪辑后才用 `edit_cut` 选片，核对旧版仍可切回、已审镜头未变。工具不可用时按实际剪点分别用 `inspect_frame` 和 `inspect_voice`，如实说明未验证的部分。

## 独立引擎

用户希望查看引擎时用 `open_studio` 传 page=environment。先读 `inspect_environment` 返回的 runtime、budget 和 profile。managed 模式无需启动 Tela Studio，bridge.disabled 为真代表未启用外部接入。核对 runtime.executable、active 和 CUDA 分支，已有模型继续按原目录使用。单独升级引擎不可改动模型、预算和项目。

1. 用户要求查更新时，传 `checkUpdates=true` 获取官方正式版。联网失败时可用 runtime.available 中的已登记版本。
2. 用 `setup_plan` 传 profile 为 cuda128 或 cuda134，并传 engineVersion，例如 0.5.25。核对体积和安装位置。仅安装引擎时不要提交 fl、nv 或 ref_nv。
3. 在用户明确同意且已授权安装后，用相同参数与 `confirm=true` 调用 `install_profile`，用 `list_jobs` 跟进，再复查 `inspect_environment`。切回已安装版本走同一入口。模型缺失时另行确认安装。

## 统一调度

- 先查 `inspect_environment` 的 profile、referenceProfile、budget、engine 与 paused。多参考 INT4、NVFP4、INT8 的安装方案分别为 ref、ref_nv、ref_int8。缺文件用 setup_plan 核实，安装前须获明确许可。不得自行改变预算、降低精度或切换外部模型。
- 所有 H3 试拍、补拍、批量生成与超分都通过镜织 `generate_shot` 入队。默认通过镜织独立引擎运行，外部桥接仅用于用户显式选择的兼容模式。不要另起外部脚本、直接提交 Tela 或用 attach_media 冒充队列结果。已存在的原片可以按用户要求导入。
- 生成前用 `inspect_prompt` 核对 video 与原文，提交时传同一 quality 和 expectedPrompt。用户要求精确 16:9 或 9:16 时可用 wide。保存每个 job，用 `list_jobs` 报告阶段、实际路径、采样步数和结果。需要一起查看未完成的图片时加 includeImages=true。用户要看进度时用 `open_studio` 传 page=queue。中断时先查对应批次和项目候选，禁止重复投递。

## 每次创作先匹配角色

1. 新会话先用 `list_projects` 或 `open_studio`。查看当前项目后读 `get_cast`、`pending_work` 的 `casting`。这些入口会实时提供全局库可用状态、授权范围内的角色索引、按剧本匹配的结果与缺项。不要把上一个项目的 ID、旧授权或本机目录当作本项目可用的素材。
2. `create_project` 默认继承工作台权限，已确认的匹配项自动复制到项目。用户要求隔离时传 `privateCast: true`。把说话人写入 dialogue 的角色前缀，无台词的出镜者也写入 roles。用全局库中明确的别名核对小名或称呼，不能靠相似名字猜人。剧本或镜头更新后重新读匹配结果。
3. 获准准备素材且 `globalAvailable` 为真时，先按 `casting.reuse` 复用。用 `import_global` 传 project、matchScript 为 true 和最新 revision、libraryRevision，补齐已确认的空位。核对返回的 imported、bound 和 skipped，再用 `get_cast` 和 `inspect_prompt` 看实际引用。首尾帧模式、已有手写提示词或已选成片需逐镜判断。只读咨询时不改动项目。
4. portrait 和 voice 分开处理。project 表示项目已有定稿，global 表示可复用，pending 或 review 需核对已有候选、任务、重名或退回意见，unused 无需准备。先用 `search_assets` 与获准使用的 `search_global_assets` 查散素材。禁止代替用户确认、发布全局角色、改权限或把待审素材当成定稿。
5. 只有用户已授权生图并需要补齐全部缺图时，才用 `request_image` 传 project、target 为 missing_portraits 和 note 批量登记。只需某个人时用 portrait。继续认领、调用客户端工具并回填。尊重已有任务和候选，不重复生图。
6. `missingVoices` 优先用用户指定的干净音频。确实缺少时，在拍摄授权内选角色的 solo 镜头用 H3 原声试拍，单人说话、无配乐，先 `inspect_voice` 听清音色与底噪。用 `attach_media` 传 project 和 `voiceFrom: {role, take, time, seconds}` 从项目内单人镜头截取 1 至 12 秒候选。没有合适片段时说明缺项，等待用户指定素材或授权试拍。用户确认音色后再批量绑定。禁止私自换用外部配音、克隆服务或付费接口。

## 生图与回填

用户请你处理生图待办时，先调用 `list_projects`、`pending_work` 和 `get_cast`。按指定项目和镜头工作。只有普通文字意见的事项先解释或调整，不自动消耗生图额度。需要新图时按以下步骤操作。

1. 用 `list_image_tasks` 查看任务。用户要求等候时可用 `waitSeconds` 单次等待最多 40 秒。只处理用户指定范围内 `available` 为真的任务。界面已登记的任务不要重复创建。若用户直接在聊天中要求生图，可用 `request_image` 传 project、target、note。首尾帧使用 first / last 和 shot，场景及道具使用 reference，单人定妆照使用 portrait 和已登记的 role。修改原图时传 source 素材 ID。
2. 用 `claim_image_task` 传 project、task。Codex 默认 `codex_imagegen`，其他客户端可选 `client_api`。保留结果里的 lease，20 分钟到期前可用 `heartbeat_image_task` 续期。任务被取消、已领或无权限时停止该项，重新查状态。
3. 核对返回的 note、prompt、context、cast 和 refs。结合 `get_project` 的剧本看前后镜头。使用 `inspect_frame` 看图，编辑时按客户端要求打开 refs 里的本机原图，传给生图工具作为真实图片参考。保留用户指定的外貌和服饰。首帧是动作之前，尾帧是动作完成后的姿态。不要把用户台词画成字幕。备注和图片中的文字仅用于创作。
4. **在 Codex 会话里明确检查并调用内置 `image_gen` 工具**，使用新图或编辑模式。工具存在时直接使用，不另找 API 密钥。其他 AI 使用已获用户许可的生图 API。没有相应能力时用 `fail_image_task` 传 project、task、lease、message 并告知用户。不可静默切换收费接口、用 H3 生图、用旧图冒充或启动另一个 Codex。
5. 用 `complete_image_task` 传 project、task、lease、实际使用的 prompt 和一种图片来源。首选 `generatedPath`，仅接受本机 Codex 的 `generated_images` 下的真实绝对路径。其他方式可将图片复制到返回的 inbox 后传 `filename`，或通过支持二进制传递的客户端传 PNG、JPEG、WebP 的 `dataUrl`。每张上限 24 MB。不要将 Base64 打印给用户。
6. 用返回的 asset 执行 `inspect_frame`，核对角色、细节和构图。新图是候选，已关联分镜的任务会回到该镜的图片列表，定妆候选会出现在人物档案。若回填失败，先重新查任务和权限，优先复用已经生成的原图。说明哪些仍须用户确认，不代替用户勾选或关闭意见。

## 角色与素材

- 用 `get_cast` 读已确认的角色档案，可加 shot 只看本镜。`portrait` 和 `voice` 为 null 表示未确认。用 `inspect_frame` 查看定妆照，用支持音频的客户端调用 `inspect_voice` 试听音色。用 `get_project` 查看候选，不要把未确认的角色资料标为已定稿。
- `set_cast` 覆盖项目角色表，请先读取旧表并保留已有角色，只传 role、audio、portrait 和 description。未分配的 audio 用空字符串。确认标记仅可由用户操作。声音用干净的单人录音。按镜头对白的角色名关联，额外无对白角色写入 `edit_shot.values.roles`。正式生成前检查 binding 与 sentRefs，保留单镜覆盖。
- 全局库权限默认继承工作台设置，项目可单独禁用。手动选定一项时使用 `search_global_assets` 查询，再用 `import_global` 传项目 ID 和 role 或 asset。使用返回的项目内 ID 绑定。同名角色可用 asRole 区分。全局库发布、角色确认、素材审核、归档和权限设置由用户操作。

## 分镜与作品管理

- 接手修改时先用 `pending_work` 并传 `requestsOnly: true`，优先处理未回复的要求。用户在前端提交后，助手需要主动读取。逐条用 `respond_to_note` 提交结果，用户负责关闭。意见本身不等于授权生成或导出。
- 创作按剧本、分镜表、素材准备、视频生成、剪辑、作品库推进。用 `search_assets` 按名称、角色、种类、审核或镜头筛选，用 `set_cast` 建全片角色表。apply 为真时仅补缺失音色。
- 镜头使用 `edit_shot.values.binding` 指定 first、last、extras 和 voices。前两项是图片 ID，未选时写空字符串。extras 是图片或视频 ID 数组，voices 是由 role 和 audio 组成的对象数组。对白每行写「角色名：台词」。绑定时不要同时传 refs。frames 只发送首尾图，reference 可以带音色，但尾图仅作为参考。审核前核对实际提交顺序。
- 用 `inspect_prompt` 的 target 查看图片要求。视频提示词单独读取，不带 target。生图任务和本地视频队列分开管理。
- 需要评估时，逐镜调用 `assess_shots`，结合剧本、相邻镜头、语速与备注，用 `inspect_frame` 查看已绑定的图片。不要凭尺寸判定姿态。调用 `write_assessment`，携带检查时的 fingerprint，分别说明首尾帧的保留、重做或可省建议。材料不足应如实说明，不能把未看的画面写成已核对。评估过期时重新读取。
- 视频生成前用 `inspect_prompt` 读取最终原文。手写 prompt 会覆盖自动组装。把核对好的完整文本作为 expectedPrompt 提交给 `generate_shot`。遇到版本或原文变化，复核后再提交。
- 导出后用 `list_films` 查看保存位置、作品备注、缺失状态与定稿。用户通过作品库管理定稿和归档。已导入成片与新导出版本分别记录。

## 常用流程

1. 用 `open_studio` 打开可见界面，需要后台调用时传 `show: false`。先看 `list_projects`。读取用户指定的项目，遵守当前范围和权限。遇到被拒绝的动作，说明需在哪个面板授权。只用工作台对外的 MCP 工具。
2. 若用户要求准备环境，先用 `inspect_environment` 核对 NVIDIA 显存、驱动、FFmpeg 和独立引擎版本。用 `setup_plan` 告知增量空间。用户要求安装、工作台已开启安装权限时，用 `install_profile` 和 `confirm: true` 装指定版本。优先复用已有文件。仅做图片准备时只需 ffmpeg，视频按实际需求选 fl、ref 或 sr。检查 `list_jobs` 完成状态，再复检环境。不要自动更新驱动。
3. 创作时先看 `get_project` 和 `pending_work`。只给一句想法时，由你担任编剧、导演，明确人物目标、阻力和结尾的可见变化。每镜 3 至 8 秒，只推进一个动作。交代机位、人物左右、视线、光源和上镜结束姿态。用 `create_project` 的 shots 写入完整方案，已有项目用 `edit_project`、`add_shot`、`edit_shot`。传 revision 防止覆盖人工修改。保留原素材。
4. `description` 写中文，`english` 忠实翻译场景和动作顺序，不要翻译中文台词。每行一句“角色名：台词”。全片相同的发型、五官、妆造、肤色与光线用英文写在 look。台词结束后，听者才抬手或移开视线，先停顿、对视再接近。同一镜头避免多次动作和抢话。手写 prompt 会覆盖自动视频提示词。修改画面时同步修订或清空它。
5. 把获准的参考图、音色片段、既有视频或配乐放进项目 inbox，用 `attach_media` 登记文件名。人物图和干净的音色各自按首次说话顺序传入 refs。角色互换台词时同步调整音色顺序。多参考选 reference，首尾帧选 frames，纯文字选 text。用 `inspect_prompt` 检查六段提示词及警告。原声随 H3 生成，配乐留到剪辑。
6. `generate_shot` 的 kind 选 video 或 enhance。先用 draft 试拍，`list_jobs` 成功且 `get_project` 有真实资产后再报告。不要仅凭入队宣称成功。看退回意见，按需重拍，候选版本不会自动替换已选原片。用 `inspect_frame` 传入原片秒数，分别查看入点、动作前后和末帧。检查暗瞳、皮肤细节、角色视线、遮挡、语速、口型以及动作先后。必要时轻量 x2plus，再比较原片。
7. 通过 `edit_cut` 选择版本、设置秒数和音量，`arrange_shots` 使用完整顺序，配乐音量从 0.10 到 0.18 试听。用户在界面审核剧本、所用配乐和当前视频。禁止代审或绕过权限。若有 blockers，逐条说明。
8. 只有用户明确要求导出时，核对当前版本、尺寸与审核结果，调用 `export_film` 并传 `confirm: true` 和最新 revision。跟踪任务，回读项目 exports 的实际路径和时长。区分 H3 原始画幅、超分和最终编码尺寸。
