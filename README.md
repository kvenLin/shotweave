# 镜织 · ShotWeave

用 Codex 和本地 MiniMax H3 在 Windows 上拍短片。写分镜、试拍、补拍，在时间线上挑版本、剪辑和导出。也可以从一首歌开始，换词、演唱，再按节拍做成 MV。

[下载 Windows 便携版](https://github.com/kvenLin/shotweave/releases/latest/download/ShotWeave-Windows-x64.zip) · [安装 Codex 插件](#安装-codex-插件) · [使用指南](docs/guide.md) · [发布记录](https://github.com/kvenLin/shotweave/releases)

![镜织剪辑台 · 89 镜时间线与第 3 镜的两个候选版本](docs/preview.png)

## 核心功能

- **剧本与分镜**　从一句创意拆出镜头，逐镜查看实际提示词、调整首尾帧、留备注给 AI。
- **角色与素材**　跨项目复用已确认的定妆照和音色。缺图时可用 Codex 内置 ImageGen 生成候选，选定后回填。
- **原创音频与 MV**　在「音乐 MV → 创作」让 AI 按用途、时长、权限和连接情况选择 ChatGPT Sound 或本机 ACE Music Flash。也可指定工具或导入自己的音乐。试听候选、混入环境声和音效，按歌词与节拍拆镜，导出时主音乐跨镜连续播放。[音频工作流与授权](docs/music.md)
- **[原曲换词](docs/relyric.md)**　导入有权改编的音频或视频，镜织自动提取音轨，用 MERT 和 SheetSage2 转谱，Codex 按唱句填词，本机 ACE 演唱。支持 LRC 校准、读音替换和重唱。转谱模型限非商业用途。
- **本地拍摄**　镜织管理 Tela 引擎、模型和显存预算，支持多参考、长镜头续拍、动作控制与超分。[画质设置](docs/quality.md)
- **审片与剪辑**　普通视频也能[逐帧审片](docs/guide.md#逐帧审片)，快看动作、标记起点、并排对照、听原声和检查接戏。导演助手记录问题和补拍建议，保留已选版本。[导演手册](skills/shotweave-director/SKILL.md)
- **封面与发布**　导入成片，按需求让 Codex 参考原片设计封面。一次核对后分发到 B站、抖音和小红书，遇到声明或验证时回到官网处理。[发布指南](docs/publishing.md)

## 1.1.0 制作流程与独立控制台

默认使用协作模式，先审关键试拍再继续。也可以改成全自动模式集中验收，或用专业导演模式逐镜确认。直接告诉 Codex「先试拍第 3 镜，批量拍摄前核对站位，导出前检查字幕」，再到顶栏「制作流程」单项、批量或一键审核。

不同会话可以分别操作不同项目，按项目暂停和恢复。已提交的任务通过审核后自动续排，多项目轮流使用繁忙的生成资源。关闭 Codex 后可按记录接手。最终验收、安装与导出授权仍保留。

[三种模式、审核与恢复指南](docs/workflows.md)

## 1.0.0 新增原曲换词

在「音乐 MV → 原曲换词」选择原曲，写下人物、场景和笑点，点 **AI 填词并生成**。想先审词就点 **仅生成词稿**。新版本保存为候选，保留原来的主音乐。

![原曲换词工作台 · 使用模拟词稿和测试音轨](docs/relyric.png)

[安装转谱环境与使用说明](docs/relyric.md) · [原曲换词 Skill](skills/shotweave-relyric/SKILL.md)

## 快速开始

**独立使用**　下载便携版，解压到可写目录，双击 `Start.cmd`。本地生成视频需要 NVIDIA 显卡，按环境中心提示安装所需组件和模型。

### 安装 Codex 插件

在 Windows 上安装 Node.js 22.19 或更高版本，打开 PowerShell 执行以下两条命令。

```powershell
codex plugin marketplace add kvenLin/shotweave
codex plugin add shotweave@shotweave
```

新开 Codex 对话后，可以用这句话开始试拍。

> 打开镜织，做一部 20 秒的雨夜短片。先给我分镜和选角，确认后试拍最难的一镜，留给我审片。

插件自带 MCP 和三份创作指南，分别用于工作台操作、导演和原曲换词。安装模型、导出和对外投稿需要你确认。[更新已有插件与关联旧项目](docs/guide.md#安装-codex-插件) · [从源码运行](docs/guide.md#独立使用) · [开发与验证](docs/guide.md#开发与验证)

## 《寻找李连杰》全片动作对照

**上方 A　Seedance 2.6 原片**　｜　**下方 B　镜织 + MiniMax H3 制作**

https://github.com/user-attachments/assets/65b24f9f-5e45-45c8-96bf-333df1db530a

[下载高清完整对照 MP4](https://github.com/kvenLin/shotweave/releases/download/v0.13.0/ShotWeave-Seedance-vs-H3-x2.mp4) · 3 分 31.92 秒 · 1920 × 1728 · 24 fps

参考视频来自哔哩哔哩《寻找李连杰》全片由 Seedance 2.6 生成。声音与两张图文卡沿用原片。

<details>
<summary>查看动作对照时间点</summary>

| 看片位置 | 看什么 |
| --- | --- |
| 00:19.75 · 落顶 | 先看脚和膝盖承重，再看头部抬起的时机。 |
| 00:30.83 · 闯楼至铁皮屋顶 | 越过栏杆后，跟着木柱与树干从画面右侧向左侧移动。 |
| 00:53.38 · 月城 | 看塔尖剪影的起点、翻转与下落轨迹。人物只有十几像素，难以辨认手脚。 |
| 02:15.83 · 回敬 | 黑袖遮满画面，揭开后再看扫腿与闪避。 |

</details>
