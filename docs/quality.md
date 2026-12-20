# 按表演选片，再做超分

## 新人物镜头

创建镜头时登记出镜角色，静默表演也要填。带角色或对白的新镜头优先走多参考。自动档使用工作台精度，全新工作区为 NVFP4，已保存的设置继续生效。新人物多参考按项目比例使用大画幅。2.39:1 对应 1920×800，16:9 对应 1920×1088，9:16 对应 1088×1920。已有选片优先沿用其有效清晰度。可在「视频生成」手动修改，MCP 也可显式传入 `quality`。

在独立引擎上用 `inspect_prompt` 核对 `video.selected`、`video.sampling`、`video.quality` 和 `video.size`。新工作区的人物多参考通常显示 `ref_nv`、Pika 6 步、LCM、CFG 1、Shift 12/3、INT8 解码、`large`，单采没有第二段。需要保留精确首帧、纯文生或结构引导时，明确指定模式和所需权重。高分辨率增加资源消耗，先核对预算再试拍，不会自动下载权重。

新人物镜头使用普通多参考图时，单人三图依次放定妆、神态、场景。双人六图按 `roles` 顺序各放定妆和神态，第五张给站位与道具，第六张给环境和光。角色与音色分别绑定，即使第二个人先开口也不用交换两组图片。遇到首尾帧、接戏图、固定帧或其他数量的图片，按实际预览核对用途。避免起始图片提前泄露结尾表情。

只把全片不变的造型和画风放进 `look`。自动组装会跳过识别出的全片日夜过渡描述并提示，项目原文保持不变。把天色变化写进实际发生转场的镜头。旧的手写原文保留，需要时手动修订。动作示例见[真人表演的默认拍法](../skills/shotweave-director/SKILL.md#真人表演的默认拍法)。

## 在工作台操作

打开「视频生成」。左侧选分镜，中间核对原文，右侧设置采样和帧数。时长栏是希望剪进片子的秒数，绿色条是引擎实际生成的帧数和秒数。常规短镜头按 24 fps 的 5 + 17n 网格取最近值。例如 4 秒对应 90 帧约 3.75 秒。对白或尾部动作不能被截断时，选择「向上留足」得到 107 帧约 4.46 秒，回到剪辑页再定出点。已有动作引导以其帧数为准，续拍和长镜头另看窗口计划。

| 模式 | 自动采样 | 对照方法 |
| --- | --- | --- |
| 文生或首尾帧，INT4 / NVFP4 | Euler，Turbo 8 步 | 细微表演可固定种子切换基础 25 步，不挂加速 LoRA |
| 文生或首尾帧，INT8 | Euler，基础 25 步 | 同一表演单独切换 FP16 视频解码，检查肤色和发丝 |
| 多参考 | LCM，Pika 6 步，Shift 12/3，自定义曲线 | 保留同样的参考和音色，用旧档 8 步 Euler 作对照 |

旧项目已自定步数时，自动档沿用旧采样。复拍旧版默认 8 步可明确选择旧档。表中设置适用于独立 Tela 引擎。强制使用旧桥接时按旧工作流执行，请用独立引擎验证自定义采样和结构控制。

文生、首图和首尾图自动组装三个主体字段，带图时先写时间对齐。多参考自动组装六段。手写提示保留原文，包括旧版六段。动作点不会改写锁定的原文，核对后可自己修改，或选择恢复自动。图片和音色顺序以预览为准。

## 单采和双采

「视频生成」右侧的清晰度决定最终尺寸。选中采样方式后点击「保存本镜」，也可以直接「保存并生成视频」。原项目和新镜头默认单采。设置保存在镜头上，清晰度在每次提交时选定。剪辑页的视频版本、同帧对比和任务详情保留每条的实际参数。

| Turbo 8 步，横屏高清 | 前段 | 后段 |
| --- | --- | --- |
| 单采 | 1920 × 1088 采样 8 步 | 无 |
| 双采 7+1 | 960 × 544 采样 7 步 | 1920 × 1088 细化 1 步 |
| 双采 6+2 | 960 × 544 采样 6 步 | 1920 × 1088 细化 2 步 |

双采在两段之间放大视频潜变量，最后才解码。前段宽高取目标的一半，分别向上对齐到 32，例如标准横屏 640 × 352 → 1248 × 704。总步数沿用采样预设。Pika 6 步可选 5+1、4+2，基础 25 步对应 24+1、23+2。改动预设或总步数后需要重新选择匹配的组合。

首次使用双采时，在工作台按提示安装 [H3 3D Latent Upscaler BF16](https://huggingface.co/LBH-123-AI/Minimax_h3_latent_Upscaler/tree/ac1ced10fad08fc720546129b2470cbc1d9979dc/minimax_h3_latent_upscaler_3d_conv_v1)。文件约 691 MB，保存在所选模型目录的 `latent_upscale_models` 下。安装时校验 SHA-256。已有主模型和加速权重继续使用。普通单采无需这份下载。成片超分的 TaoMate 权重和此文件各有用途。

已验证 [Tela 0.5.25 的 SelfLift Split](https://github.com/sfumato-ai/tela/blob/v0.5.25/docs/cli.md#L452-L472)。双采走镜织独立引擎或本机 CLI，自动模式会选用本机引擎。强制外部桥接、长镜头、续拍和局部重绘使用单采。缺权重、引擎不兼容、步数冲突或成片尺寸及帧数异常时会报错，保留原选片。显存要为高分段和解码留余量。

### 用 MCP 对照三档

1. 用 `get_project` 读取镜头，用 `setup_plan` 查询 `profile="selflift"`。仅在缺失且得到用户许可时调用 `install_profile`，带同一 profile 和 `confirm=true`。等安装任务完成。
2. 用 `edit_shot` 的 `values.tuning` 整体更新设置。合并已有参数，保留动作点、解码和帧控制。以下仅示范首图 NVFP4 和 Turbo 的设置片段。

```json
{
  "model": "nv",
  "tuning": { "preset": "turbo", "decoder": "int8", "split": "7+1" }
}
```

3. 顺序测试 `single`、`7+1`、`6+2`。每次选择同一 `quality`，例如 `large`。用 `inspect_prompt` 核对原文、参考和 `video.size`。双采另有 `video.split`，含 `mode`、`firstSize`、`firstSteps`、`finalSize`、`secondSteps` 和 `upscaler`。单采时省略该字段。向 `generate_shot` 传 `kind="video"`、同一清晰度、本轮 revision 和 expectedPrompt。不要传多种子数组。
4. 等 `list_jobs` 返回完成，核对 `get_project` 中的候选与当前选片。任务进度按段显示，`video.step` 跨段累计。记录一次结果后再改下一个档位。保留原选片，对照结束后按需要恢复原 tuning。用户终审后按明确指令导出。

### 本机对照记录

RTX 5070 Ti，16 GB 预算。FL2VA NVFP4，Turbo 8 步，INT8 视频解码。相同首图、原文、动作点和种子 54171，横屏 1920 × 1088，73 帧，24 fps。按下表顺序及反向各运行一次。表中为镜织任务耗时和 Tela 报告的峰值。

| 模式 | 顺序测试 | 倒序测试 | 峰值显存 |
| --- | ---: | ---: | ---: |
| 单采 | 188 秒 | 188 秒 | 15.35 GiB |
| 7+1 | 67 秒 | 56 秒 | 15.39 GiB |
| 6+2 | 72 秒 | 82 秒 | 15.39 GiB |

每一档两轮的音频流和视频流哈希分别相同。编码缓存影响总耗时，纯 DiT 耗时分别约 159、38、54 秒。这个双人对练样本里，单采出现推进，接触后到末帧仍没分开。两种双采都拍到了分离，节奏接近。三个版本都早于目标第 36 帧接触。相同种子下尺寸变化仍可能改变动作和构图。先检查表演，再比较细节。这个结果不能代表其他镜头，也不能据此下调显存预算。

另用 Ref2VA NVFP4 实测 Pika 6 步的 5+1、4+2，两条均为 1248 × 704、73 帧。其余步数组合仅验证参数规则。

### 控制一拳的时机

1. 先选多参考，展开「动作点与关键帧」。添加英文动作点，帧号从 0 开始，按时间升序。动作点是给模型的提示。
2. 在固定画面里选一张包含完整姿态的图，填希望出现该构图的帧号。未固定的定妆照照常作为参考。首图和尾图若要固定，只能固定在对应端点。出现粘手就增加接触前和分开后的两张不同构图。若开头抢招，再补持守姿态或固定开场。先看整镜动作次数，再逐帧看首次接触和脱离。固定构图不能保证第一次接触恰好在指定帧。
3. 需要全程导向时，先在环境中心确认「骨骼与深度控制」。单镜切换到 Ref2VA INT8，不改变全局精度。可直接导入预制骨架、边缘或深度图和视频。自行提取骨架另需 RTMPose。原片单人用单人提取，稳定左右双人用左右提取。人物出框、换位或相互遮挡时易错，建议先拆镜或自行准备引导。边缘提取用 FFmpeg。深度需自行准备。引导按画幅居中裁切，自动提取从原片开头取够生成时长。
4. 控制起止是采样进度，范围 0 到 1，不是镜头秒数。全程引导应和开场、动作事件时刻一致。单镜控制与滑窗、续拍和局部遮罩重绘分开。局部修复继续使用 inspect_pose 和原有 pose 参数。
5. 选 2～4 条候选会依次占用显卡。为避免重复生成，请先看队列。选「剪辑 → 同帧对比」播放两条原始候选，支持慢放、隐藏参数、A/B 单独听声和帧号跳转。两片从零开始，比到较短一条的末帧。播放中浏览器可能有轻微偏差，停下逐帧看。对照不写回选片。

### 从原片超分

在剪辑页选择原片，进入「画面生成」。按需在环境中心安装并校验对应权重。Real-ESRGAN 走本机脚本。RelayVSR 和 SeedVR2 3B 走原生视频超分。TaoMate 参考超分还需要本镜可用的参考图和细节描述，共用 Ref2VA INT8。细节强度用于 Real-ESRGAN 混合或 RelayVSR 残差。建议从同一原片比较，避免串联放大。候选保留原声和原选片，不自动审核、覆盖或导出。×2 表示宽高各放大两倍，成片尺寸在最终导出时选择。

## MCP 调用顺序

1. 读 list_projects、pending_work、get_cast、get_project 和 get_direction。检查 inspect_environment、setup_plan 和队列。有明确授权才可 install_profile。新安装档为 control、refvsr、decoder、relay、seedvr。原有 NVFP4、项目和已确认音色继续可用。
2. 用 edit_shot 更新 values.tuning。按完整对象替换，保留需要沿用的字段。下面的图片 ID 需换成项目里的真实 UUID。

```json
{
  "mode": "reference",
  "model": "nv",
  "seconds": 3,
  "tuning": {
    "preset": "pika",
    "decoder": "int8",
    "timing": "nearest",
    "cues": [
      { "frame": 29, "english": "The left fighter starts a single straight punch" },
      { "frame": 36, "english": "The wrapped fist meets the open palm" },
      { "frame": 43, "english": "The two hands separate immediately" }
    ],
    "pins": [{ "image": "项目构图 UUID", "frame": 36 }]
  }
}
```

3. 若整段使用骨架，选 model 为 int8，在 tuning 中加入下列 control。asset 为独立引导素材，不能再把同一文件当作普通参考。已提取好的素材省略 extract。

```json
{
  "control": {
    "asset": "本项目原视频 UUID",
    "kind": "pose",
    "extract": "pair",
    "strength": 1,
    "start": 0,
    "end": 0.75
  }
}
```

4. inspect_prompt 核对 revision、prompt、video.sampling、video.frames、video.framePlan、sentRefs 和 checks。generate_shot 保持相同 project、shot、quality，传 kind=video、revision、expectedPrompt。获准比较多候选时额外传 seeds，例如 [54171, 54172]。返回 job 和批次 jobs。list_jobs 按每个 job 查看进度。参数或素材已变时重新预览。失败的单条可在队列重试。
5. 通过 get_project 区分 takes 和 take。看原声和画面后用 record_take_review 逐条登记。get_direction 中的 comparison 只汇总已有意见。手工决定选片。超分时 generate_shot 传 kind=enhance 和 upscaler，值为 sr、relay、seedvr 或 refvsr。最后一种还需 referenceImages 数组（1～4 张）和 detailPrompt。人工审片，明确要求后才导出。

## 实测边界

RTX 5070 Ti，16 GB 预算，独立 Tela 0.5.25。双人对练试拍用 512 × 288 和 1248 × 704、73 帧，另有 107 帧双人对白。单个中间构图能约束接触姿态，但发生过抢拍和粘手。补全开场、等待、出拳、接触、回收和收势的样片在第 36 帧接触，第 42 帧已分开。引导和提示时间冲突时，骨架组出现过开场重复动作。骨架、四种 ×2 超分测试输入为 512 × 288，超分结果 1024 × 576。这些试验不能推断更长、更高分辨率的显存需求，也不能给不同场景的模型排出通用名次。

实现依据包括 [MiniMax H3 提示指南](https://github.com/MiniMax-AI/MiniMax-H3/tree/main/skills/h3-prompt-writing)、[Tela 引擎参数](https://github.com/sfumato-ai/tela/blob/v0.5.25/docs/cli.md)、[H3 Fun ControlNet](https://huggingface.co/alibaba-pai/MiniMax-H3-Fun-Controlnet-Union-2.0) 和 [TaoMate-RefVSR](https://huggingface.co/TaoLiveAIGC/TaoMate-RefVSR)。
