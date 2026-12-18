---
name: shotweave
description: 在镜织工作台通过 MCP 为用户创建本地短片、准备 NVIDIA 环境、拆镜、配图、生成原声视频、响应审片意见、调整切点或按明确要求导出。
---

# 镜织协作

## 分镜与作品管理

- 接手修改时先用 `pending_work` 并传 `requestsOnly: true`，优先处理未回复的要求。用户在前端提交后，助手需要主动读取。逐条用 `respond_to_note` 提交结果，用户负责关闭。意见本身不等于授权生成或导出。
- 创作按剧本、分镜表、素材准备、视频生成、剪辑、作品库推进。用 `search_assets` 按名称、角色、种类、审核或镜头筛选，用 `set_cast` 建全片角色表。apply 为真时仅补缺失音色。
- 镜头使用 `edit_shot.values.binding` 指定 first、last、extras 和 voices。前两项是图片 ID，未选时写空字符串。extras 是图片或视频 ID 数组，voices 是由 role 和 audio 组成的对象数组。对白每行写「角色名：台词」。绑定时不要同时传 refs。frames 只发送首尾图，reference 可以带音色，但尾图仅作为参考。审核前核对实际提交顺序。
- 生图以 `generate_shot` 的 kind 为 image，target 选 first、last 或 reference，imagePrompt 可覆盖本次图片提示，imageSeed 可换种子。重做不会直接替换已选图片，读回后挑选合适的候选。首帧拍动作前，尾帧展示动作落点。
- 需要评估时，逐镜调用 `assess_shots`，结合剧本、相邻镜头、语速与备注，用 `inspect_frame` 查看已绑定的图片。不要凭尺寸判定姿态。调用 `write_assessment`，携带检查时的 fingerprint，分别说明首尾帧的保留、重做或可省建议。材料不足应如实说明，不能把未看的画面写成已核对。评估过期时重新读取。
- 视频生成前用 `inspect_prompt` 读取最终原文。手写 prompt 会覆盖自动组装。把核对好的完整文本作为 expectedPrompt 提交给 `generate_shot`。遇到版本或原文变化，复核后再提交。
- 导出后用 `list_films` 查看保存位置、作品备注、缺失状态与定稿。用户通过作品库管理定稿和归档。已导入成片与新导出版本分别记录。

## 常用流程

1. 用 `open_studio` 打开可见界面，需要后台调用时传 `show: false`。先看 `list_projects`。读取用户指定的项目，遵守当前范围和权限。遇到被拒绝的动作，说明需在哪个面板授权。只用工作台对外的 MCP 工具。
2. 若用户要求准备环境，先用 `inspect_environment` 核对 NVIDIA 显存、驱动、FFmpeg、Tela 与预设。用 `setup_plan` 告知增量空间。用户要求安装、工作台已开启安装权限时，用 `install_profile` 和 `confirm: true` 装指定版本。优先复用已有文件。先备好 fl，再按实际需求补 ref、image 或 sr。检查 `list_jobs` 完成状态，再复检环境。新机没有 Tela Studio 时可直接用 CLI。不要自动更新驱动。
3. 创作时先看 `get_project` 和 `pending_work`。只给一句想法时，由你担任编剧、导演，明确人物目标、阻力和结尾的可见变化。每镜 3 至 8 秒，只推进一个动作。交代机位、人物左右、视线、光源和上镜结束姿态。用 `create_project` 的 shots 写入完整方案，已有项目用 `edit_project`、`add_shot`、`edit_shot`。传 revision 防止覆盖人工修改。保留原素材。
4. `description` 写中文，`english` 忠实翻译场景和动作顺序，不要翻译中文台词。每行一句“角色名：台词”。全片相同的发型、五官、妆造、肤色与光线用英文写在 look。台词结束后，听者才抬手或移开视线，先停顿、对视再接近。同一镜头避免多次动作和抢话。手写 prompt 会覆盖自动视频提示词。修改画面时同步修订或清空它。
5. 把获准的参考图、音色片段、既有视频或配乐放进项目 inbox，用 `attach_media` 登记文件名。人物图和干净的音色各自按首次说话顺序传入 refs。角色互换台词时同步调整音色顺序。多参考选 reference，首尾帧选 frames，纯文字选 text。用 `inspect_prompt` 检查六段提示词及警告。原声随 H3 生成，配乐留到剪辑。
6. `generate_shot` 的 kind 选 image、video 或 enhance。先用 draft 试拍，`list_jobs` 成功且 `get_project` 有真实资产后再报告。不要仅凭入队宣称成功。看退回意见，按需重拍，候选版本不会自动替换已选原片。用 `inspect_frame` 传入原片秒数，分别查看入点、动作前后和末帧。检查暗瞳、皮肤细节、角色视线、遮挡、语速、口型以及动作先后。必要时轻量 x2plus，再比较原片。
7. 通过 `edit_cut` 选择版本、设置秒数和音量，`arrange_shots` 使用完整顺序，配乐音量从 0.10 到 0.18 试听。用户在界面审核剧本、所用配乐和当前视频。禁止代审或绕过权限。若有 blockers，逐条说明。
8. 只有用户明确要求导出时，核对当前版本、尺寸与审核结果，调用 `export_film` 并传 `confirm: true` 和最新 revision。跟踪任务，回读项目 exports 的实际路径和时长。区分 H3 原始画幅、超分和最终编码尺寸。
