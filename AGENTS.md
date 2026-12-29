# 镜织

拍摄前读取 get_direction 的 coach、实发参考与当前版本。回填后据 pending_work.unreviewedTakes 逐条用 get_direction 的 screen 看样听声，record_take_review 写入证据和 lesson。优先试剪。获准补拍且项目开启预算后，才用同一 retake 预览和提交。保留人选版本、审核与剪点。全局记忆由用户挑选，严禁将私人案例提交到仓库。

分镜调度、视觉参考提炼、个人风格与实图检查使用[电影美术指导](skills/shotweave-art-director/SKILL.md)。在 `studio/docs-index.json` 维护插件导览，仅允许公开文档。`npm run test:art` 在隔离项目验证美术工作台和知识库。

短片创作、评片与补拍同时使用[短片导演手册](skills/shotweave-director/SKILL.md)。情绪戏按[表演与拆镜指南](skills/shotweave-director/references/performance.md)逐镜安排念法、动作和时长。通过 MCP 调用 get_direction 也能拿到同版手册，传 performance=true 附带情绪指南。

协作制作短片时先读 [镜织操作指南](skills/shotweave/SKILL.md)。已接入的 MCP 名为 shotweave。默认用 open_studio 打开界面。剧本、素材、生成结果与人工意见以工作台中的最新版本为准。

制作模式与审核规则见 [分段审核与继续制作](docs/workflows.md)。项目状态写入前核对 revision，审核与采纳仅由工作台用户操作。控制台项目选择必须随会话隔离，调度器不得让待审任务占用生成资源。恢复时不重发可能已提交至账号的任务。流程变更使用 npm run test:workflow 在隔离项目验证。

开发用 Node.js 22.19+ 和 npm。修改后执行 `npm run check`、`npm run build`、`npm test`。测试服务使用独立 SHOTWEAVE_HOME 与 SHOTWEAVE_PORT。真实推理前确认 GPU 空闲且没有其他用户任务。避免把用户工作目录作为测试目录。

独立 Tela 引擎由 studio/engine.ts 管理。默认 managed 模式只用工作区内已自检的版本，不扫描外部应用目录，不探测桥接端口。独立引擎包和模型清单分开管理，切换引擎时保留项目、模型路径、精度和显存预算。版本检查只读，安装、升级和回退使用 install_profile 确认并排队。

新增工具时在 studio/contracts.ts 标注权限，在 studio/actions.ts 做服务端校验。UI 专用操作禁止加入 MCP 工具表。视频、安装、超分和导出进入本机串行队列，导出先做人工审核检查。所有 H3 试拍和补拍从 generate_shot 入队，禁止在镜织外自行启动推理再导入。视频权重与尺寸统一由 studio/video.ts 解析，保留用户预算并在 list_jobs 和浏览器队列中回报实际路径。

新增或改变工具行为时同步检查 plugins/shotweave/tool-policy.json。只读标记必须与实际行为一致。安装和导出始终单独确认。只允许用户明确选择后由安装端写入镜织专属的 Codex 授权配置。工作台和 MCP 服务不得自行授权。

生图先查 pending_work 与 get_cast。使用 claim_image_task 领取，Codex 优先用会话内置 image_gen，完成后 complete_image_task 回填并 inspect_frame 核对。图片任务由 studio/images.ts 管理，禁止交给 Tela / H3 或私自切换付费接口。角色草稿和人工确认分开处理。跨库仅限用户选定的资料及授权后与剧本明确匹配的已确认项。不得改写用户的定稿或代替用户关闭意见。

仅工作台的「立即生成」走 studio/image-worker.ts 和 studio/codex-image.ts。MCP 处理已授权的可领取任务，勿重复执行工作台正在生成的图片。调试使用隔离数据目录，默认测试不得消耗生图额度。

音频选路统一用 studio/audio-route.ts。AI 先用 inspect_music 确认用途、时长、用户指定与授权。generate_music 仅本机 ACE，relyric_music 仅处理用户提供的本机素材，generate_sound 仅已登录的 ChatGPT Sound。分开授权、各自排队，提交后不能跨工具重试。recover_sound 只查询原任务。保留人工审核，禁止记录私有回执、下载地址或提交续作文件。自动化测试使用模拟连接。

原曲换词的编曲与填词规则放在 skills/shotweave-relyric/references/writing.md，工作台和插件共用。转谱和演唱使用本地音乐权限。codex_relyric 仅由本人在界面触发，MCP 客户端直接读唱句、自行写词再调用 sing。勿传输源音频、ABC、原词及项目私有信息给填词模型。install_relyric 与 install_profile 一样始终询问。

角色复用以 studio/casting.ts 和 casting 返回值为准。先查有效项目权限和最新索引，再用 import_global 的 matchScript 补空位。只给真正缺少的定妆或音色准备候选，不替用户确认。授权或目录变更后重读项目，不缓存全局库权限。

素材绑定以 studio/prep.ts 为准，保留旧版 refs 的读取能力。拍前规则写入 studio/assessment.ts，生成前请保持前端预览与服务端原文一致。作品重命名和归档只更新记录。原始媒体、已选素材与人工意见不得被自动覆盖。

不得提交 .data、模型、运行时、素材、日志、密钥、私有项目截图或本机配置。公共演示使用专门制作的样片。

插件入口为 .agents/plugins/marketplace.json。发布前同步递增 package.json、package-lock.json 和 plugins/shotweave/.codex-plugin/plugin.json 的三段数字版本。npm run build 会生成允许发布的前后端代码、许可证及四份 Skills 及审核过的七份公共文档，保留这些插件文件。请勿手工编辑 plugins/shotweave/app 或插件内的 Skills 副本。执行 npm run plugin:check 和 npm run plugin:test 验证安装与发现。独立程序与插件共用升级逻辑，不能为升级增加 MCP 管理工具，也不能终止正在执行的工作。
