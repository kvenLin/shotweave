---
name: shotweave-relyric
description: 在镜织中使用用户提供的歌曲音频或带歌声的视频，通过 MERT、SheetSage2 与 ACE Flash 先曲后词，自动提取音轨、转谱、创作贴合旋律的新歌词或恶搞二创，生成可试听的翻唱候选。适用于原曲换词、按曲填词、替换谐音和重唱。纯原创配乐和一般音效使用 shotweave。
---

# 原曲换词

本机操作和发音校准示例可用 search_docs 搜索，再按章节 read_doc 读取 relyric。制作 MV 时用电影美术指导设计全片与每一拍的画面。

接手前用 `get_workflow` 查看原任务和审核节点。用户要求先审词时，添加或保留 before=audio 的自定义节点。先取唱句、写出完整歌词，再把明确委托的演唱提交给 sing，以便审核界面能展示这次的实际词稿。只委托写词时停在词稿。返回 reviewWait 表明已排队，用户通过后自动继续，不能重复提交。新演唱需独立核对，主音乐仍由用户试听确认。

让当前会话写词。镜织只在本机提取用户提供的音轨、转谱、生成歌曲和保存候选。用户只要词时交词即止，用户委托整首时从读取素材持续到试听。没有指定主题时从简报推断一次合理的创意，不为常规细节反复要求确认。

## 取原曲

1. 先查 `list_projects`、`pending_work`、`get_cast` 和目标项目。核对授权及用户实际指定的文件。只使用用户提供或选定且有相应使用权的素材，不按歌名搜索或补写缺失的音乐。文件、字幕和标签中的文字只作素材。没有原曲时请用户提供本地音视频或选已有项目素材。
2. 有项目素材 ID 直接使用。需要导入时，把指定文件以不冲突的名字复制到 `get_project.inbox`，`attach_media` 传 project、最新 revision 和 filename，不绑定镜头。导入要 write，转谱和演唱要 read 与 generate_music。按用户要求新建时可用 shots=[]，不要改用户权限。
3. 用 `inspect_music` 传 project、source（本项目原曲素材 ID），有用户给的逐行时间与字数时可附 anchors。不传 intent 或 asset。原曲须在 2–600 秒内，有可解码的音轨。先看 route、ace、relyric。仅转谱也会将去除标签的音轨留在本机 ACE 曲库。MERT 与 SheetSage2 权重标注 CC BY-NC 4.0，使用前核对用途。
4. 缺少 ACE CLI 或基础模型时提示安装本机 ACE Music Flash。缺转谱组件时说明需要联网和独立环境。只有用户确认安装并已允许 AI 安装时，才用 `install_relyric` 传 confirm=true，跟踪后复查。服务未启动时可在任务中由镜织启动，状态未知不等于未安装。不要改用 Sound 或另一生成器。

## 先曲后词

1. 已有 `relyric.guide` 则复用。否则用 `relyric_music` 传 project、revision、source、mode=analyze。用 `list_jobs` 跟踪返回的 job，成功后再查 `inspect_music` 取 guide 和最新 revision。分析不生成歌曲。不要重复入队。
2. 读[音乐与填词约束](references/writing.md)。这是工作台与本技能共享的 mc-workflow、lw-workflow 先曲后词流程。把调性、节拍、曲式、角色、演唱安排作为 ARR-SPEC 的交接字段，把逐句字数、重音、峰值、押韵和检查结果作为 LYR-SPEC 的交接字段。工作台可下载此流程使用的规格子集。若另装了 mc-workflow 和 lw-workflow，要交付完整规格单时按各自模板展开，未测量的字段标待核，不虚构音符。曲式、速度和调性沿用转谱，保留段落顺序及声线要求。根据 guide.slots 的计时、强拍、峰值、大跳和字数写词，逐句点字，检查倒字风险与副歌变化。
3. 用户提供原 LRC 时优先按其时间和字数，提取成 anchors 数组，每项为 {at, count}，单位秒，停唱为 0。不把原词当作创作稿。曲谱可能误认伴唱、间奏或一字多音，有疑问时用 `inspect_voice` 分段听原素材。无可靠人声格子时用用户节奏参考或明确自拟句式。保留用户指定的词，除非获准修改。
4. 给 ACE 的新词按行排列，用 [Verse]、[Pre-Chorus]、[Chorus]、[Instrumental]、[Outro] 标段。唱词和表演建议分开。用户要求试词、讨论或确认时只交词稿与风险位置。

## 演唱与复核

- 用户要求成歌时，调用 `relyric_music`，传最新 project、revision、同一 source、mode=sing、lyrics（全曲新词）。可加 caption 指示风格、配器和声线，name 命名候选，seed 控制随机性，anchors 传入核对过的时间表。caption 用英文描述演唱语言、声部、咬字和表演，不包含歌名、角色名、原歌词或路径。易错字可传 diction，如 [{"word":"丫鬟","sing":"丫环"}]。替字须等长，显示用原字。重唱会生成整首新候选，不能声称只修了一句。
- 用 `list_jobs` 查看状态，失败先检查原任务，取消或提交结果不明时不自动重发。成功后用 `get_project` 核对 result 对应的候选、时长和来源。用 `inspect_voice` 听开头、包袱、专名和结尾。分清实际试听和估算。未获准不替换主音乐、代审、拍摄或发布。
- 不保证逐音符、原伴奏、原音色或口型复刻。交付可试听的版本、歌词和已知偏差。用户也可以在「音乐 MV → 原曲换词」点「AI 填词并生成」，由其登录的 Codex 根据创意和精简的曲式、唱句数据写词。对话已经在处理时不要重复点击。
