# 本机语音输入

普通录音、连续输入和全局按住说话均不限制录音总时长。默认麦克风点击开始，边说边追加原可编辑草稿；停顿思考继续收音，再次点击立即关麦并完成尾句，用户检查后发送。界面使用正向计时，没有倒计时或即将超限提醒。追加不抢光标，完成或取消后可撤销本次仍可可靠归属的语音插入，保留用户编辑。识别积压与尾部整理显示剩余段数，等待期间可以取消。设置页复用同一链路单独测试。现行契约见 docs/design/160-不限时语音输入方案.md。

没有安装所选模型时，麦克风入口打开准备界面，展示模型、体积、语言及下载进度。只有明确点击「下载并启用」才下载；完成或关闭界面不会自动开始录音。其他模型和本机服务配置仍可通过高级设置管理。全局按住说话位于语音设置底部的高级折叠区，默认关闭。

全局按住说话默认关闭。按下绑定原桌面任务，按住期间分段识别但不提交；松开后完成尾部识别，统一复核原任务及空闲状态，至多提交一次到原会话，否则保留原草稿。

## 连续语音输入

麦克风旁的菜单通过「开始监听 · 空闲时自动发送」明确开启连续输入。约 450ms 的短停顿只用于识别，约 1.8s 的较长停顿结束一次表达；无停顿时使用约 20 秒有界窗口继续识别，技术切段始终合为同一条表达。AI 空闲时合并发送；普通忙碌时保留为待发送补充，不在稍后空闲时自动补发。文字始终绑定原会话与 Runtime，不扩展桌面权限。Guide 等待反馈、guideFeedback 私有命令和专用 SDK steer 路径已于 2027-01-02 删除。

监听状态和待发送补充位于原会话输入区，显示目标会话、已识别文字与积压状态；「关闭麦克风」与「停止 AI／桌面任务」独立。待发送文字可编辑、明确发送、打断发送、保存原草稿或移除。主动关闭立即关麦，随后处理尾批和尾句；关闭后的结果只保留到原会话待发送区，不迟到自动发送。取消或生命周期异常立即撤销未完成处理，保留已识别文字。无待处理内容时收起，已处理记录默认折叠。

私有条目动作只能来自本机主窗口顶层 frame，不能通过文字创建新条目。发送／保存原子携带最终编辑内容；自动与手动投递共享占用，重复点击或跨条目并发不重发。手动发送仍核对原会话、Runtime、当前可见性与空闲状态。隐藏、切会话、停止或相关权限变化使等待中的启动／打断失效，失败保留文字与原因；其他会话的保留条目不会停止当前监听。三种语音入口互斥，窗口隐藏或切会话会结束采集，返回后须重新开启。

## 全局按住说话与桌面任务

1. 在「设置 → 内置能力」启用桌面操作，按现有要求重启会话进程并选择支持图片的模型。
2. 在「设置 → 语音输入」准备模型或本机服务，启用「全局按住说话」并保存。默认 Ctrl+Shift+Space，也可选择 Ctrl+Shift+F9 或 Alt+Shift+F9。旧配置不会自动启用此能力。
3. 按首次本机同意建立桌面任务，可从顶栏手动指定起始窗口。主窗口保持可见、未最小化；焦点可以在所选应用中。状态条显示快捷键可用后，按住说话时持续识别，松开整理尾句并统一复核提交。完全访问下的连续操作仍逐次核对真实动作参数、权限和证据，语音不授予额外执行权。

快捷键只在已授权任务及录音所需期间注册。被其他应用占用时显示冲突并停止录音入口，可在设置中更换；无授权时不启动录音或桌面任务。原生 hook 只发送受限快捷键边沿、独立 gestureId 与接管/停止信号，不发送普通按键内容。快捷键配置持久化成功后才生效，切换设置会取消旧片段；与原生 helper 的私有握手要求 configurableVoice 能力，不兼容时明确不可用。

按下时由主进程锁定原 sessionId、Runtime 实例、任务 ID、所选窗口和执行代次。按住期间复用共用 PCM16 WAV 分段和本机 STT 服务，松开后排空已采集尾部。提交前再次检查原任务、实际窗口及空闲状态，Runtime 入口也拒绝忙碌请求，不自动排队、插队或重发不确定的提交。切换会话/窗口、授权撤销、忙碌或提交失败时，将可用文字保留到原会话草稿，并去重确认投递；不会写入新会话。

执行中开始说话，首个物理修饰键触发接管并停止输入；宿主短暂保留原任务身份以接收完整快捷键，不能恢复执行权。文字只进原草稿，用户检查后发送新本机指令；复用设备同意，恢复执行仍须重新观察。录音中可按 Esc，状态条与托盘可取消，双 Esc 仍停止桌面任务。麦克风尚未就绪就松开会取消；准备、尾批传输、采集失联和单次识别仍有故障超时。切会话、授权变化、设备失联、隐藏／最小化、重载、锁屏／休眠或 helper 断开立即释放当前输入，迟到结果不能恢复录音或提交。

全局采集器由应用外壳持有，关闭管理面板或重建输入栏不会转移原归属。三种入口共用 PCM AudioWorklet、有序确认、独立 VAD／STT 和应用级互斥。未识别音频在主进程专用 userData/voice-pending-audio 目录使用随机临时文件，识别后删除；取消、失败、正常退出和下次启动清理。每次写入至少预留 32 MiB，磁盘不足或缓存无法访问时停止并保留已识别文字。音频不进入日志、历史或手机，不承诺介质级擦除或崩溃恢复。转写文字发送后按普通输入进入 JSONL 及模型服务，语音本身不授予桌面权限。

## 使用

内置模型：选择模型和语言，点击该模型的「下载」，完成后保存设置。首次下载需联网；之后识别不联网、不下载缺失模型，也不回退云服务。可取消下载、重试和移除模型。失败重试会保留并复用已校验的完整文件，不提供单个文件的断点续传。

| 模型 | 下载大小（MiB，向上取整） | 语言 |
| --- | ---: | --- |
| Whisper small | 359 | 中文、英文等；可自动识别 |
| Whisper turbo | 989 | 中文、英文等；可自动识别 |
| Parakeet v3 | 641 | 25 种欧洲语言；不支持中文，模型自身检测语言 |
| Canary 180M Flash | 198 | 英/法/德/西语；需显式选择 |

这些是 CPU 上运行的 ONNX int8 导出，格式与 Freefall 的模型后端不同，大小也不同。模型存放于当前应用 userData/voice-models。它们按固定上游 revision 下载，并逐文件校验大小与 SHA-256；启动时不查询更新。变更清单须经过源码评审，维护命令为 node scripts/voice/updateCatalog.ts，随后格式化生成文件。

本机服务：先运行自己的 Whisper 兼容服务，再选择「本机 Whisper 服务」，填写完整转写 URL、服务要求的模型名和语言，保存后测试。缺省地址为 http://127.0.0.1:8178/v1/audio/transcriptions；若服务使用 /inference，则填写那个完整路径。请求为 multipart POST，包含 file、model、response_format=json 和可选 language；file 是实际转换后的单声道 PCM16 16 kHz WAV，响应须为包含字符串 text 的 JSON 对象。

只接受字面量回环地址 127.0.0.1 或 [::1]，拒绝 URL 凭据、查询参数和片段；不经过代理、不发送授权头、不跟随重定向。本地服务由用户自行管理，PiDesk 不启动或安装它。本次没有增加云转写和 API Key 设置。语音配置只保存在本设备，不参与 GitHub 设置同步。

麦克风没有总时长上限；单个识别工作单元仍有音频／字符预算。本机 HTTP 单段转写超时 30 秒，内置推理上限 180 秒；推理进程空闲 60 秒释放，切换模型／语言释放旧进程，取消或超时终止推理并等待退出。累计表达不因单条 STT 回复或原 16 条收件箱上限结束收音；未发送文字完整保留，已处理展示记录可回收。会话／模型拒绝过长输入时保留完整文字与错误，不截断或自动重试。

## 可复现验证

基础检查无需模型、网络、真实麦克风或供应商密钥。它使用 Chromium 合成麦克风，走产品 preload、IPC 和麦克风权限策略，并挂载真实 React 语音控件和设置页：

```powershell
pnpm typecheck
pnpm exec vitest run --config src/main/vitest.config.ts voice computer/computerHost.test.ts window/quitLifecycle.test.ts
pnpm exec vitest run --config src/renderer/vitest.config.ts stores/composerDrafts.test.ts
pnpm check:voice
pnpm build:renderer
```

检查包含原生 N-API/DLL 独立加载、许可资产、旧编码格式 WAV 转换、产品 PCM AudioWorklet、真实 VAD、本机 multipart 请求、主动结束尾批／尾句、取消／Escape 和原草稿隔离。实际等待超过 30 秒验证思考停顿及全局长按继续收音，长语音窗口按原始采样区间逐样本核对。真实编辑器验证光标／焦点保留、键盘编辑和安全撤销；连续模式验证忙碌保留、双语状态、关闭后编辑／明确发送及保存原草稿。首次准备界面通过真实缺失模型入口和模拟下载快照验证，不联网下载模型。

全局入口另使用合成按键边沿，经过生产采集器、桌面语音 IPC 和控制器，验证恰好一次原会话提交回调、授权失效回填原草稿、准备期松开及断连取消。提交回调是测试接收器，不启动模型任务；真实 SDK 桌面执行由 `pnpm check:computer` 单独验证。不会访问或更改正式用户目录。

真实模型验证需先显式准备隔离样本。以下命令会下载约 2.14 GiB 的四个模型到忽略目录 temp/voice-verification/models，并使用 Windows 已安装的 en-US、zh-CN System.Speech 语音静默生成自己的测试句，不播放声音。缺少中文/英文系统语音时会失败，不能把跳过当作识别通过。省略 --all 只准备 Whisper small。

```powershell
pnpm run build:view-sdk
pnpm exec tsc -p tsconfig.main.json
node scripts/voice/prepareFixtures.ts --all
node scripts/voice/check.ts --models temp/voice-verification
```

--models 指向上述样本目录。检查仅加载其中已经安装的模型，强制禁止推理阶段下载；Whisper 检查中英文，其余模型检查英文，另验证真实推理取消和下一请求恢复，以及真实离线模型支撑的本机 Whisper 兼容 HTTP 接口。没有 Whisper small 时，该专项会失败。

Windows 归档验证使用同一份应用 EXE、asar 与解包 DLL，在仓库外的临时壳中运行。保留 release 中的原有安装包：

```powershell
pnpm build
pnpm exec electron-builder --win --x64 --dir --publish=never '--config.directories.output=temp/voice-verify-win'
node scripts/voice/check.ts --packaged temp/voice-verify-win/win-unpacked --models temp/voice-verification
node scripts/agentRuntime/check.ts --packaged temp/voice-verify-win/win-unpacked
```

报告与设置页截图保存在 temp/voice-report/development 或 packaged。发布 CI 运行不带 --models 的归档检查，不自动下载模型。许可文本、模型卡、来源和改动说明随 assets/voice 进入 asar；维护命令为 node scripts/voice/updateNotices.ts。模型权重与验证脚本均不进入安装包。

## 性能基准

NVIDIA 可选加速与 4060 Ti 的实际推理、内存／显存及 Windows 归档验证见 [NVIDIA 验证说明](./nvidia.md)。它是独立的 `whisper:small-cuda` 模型项，CPU 默认保持不变；安装包不含 CUDA/cuDNN 或模型权重。

`pnpm check:voice-gpu` 编译主进程并运行独立 NVIDIA 检查，要求提前准备文档中的本地模型、运行库归档和音频，检查过程不下载。GPU 初始化失败时自动切换到 CPU 并明确提示；取消、超时或已经开始的推理失败不重放录音。

本次不限时语音的调优数据、测量边界与复现方法见 [性能报告](./performance.md)。基准使用真实主进程控制器，保存调优前未提交源码与构建快照，前后交替运行 7 轮；原生 VAD/STT、磁盘与 IPC 延迟不计入批处理耗时。

```powershell
node scripts/voice/benchmark.ts after --reuse-bundle --compare-with before
```

## Guide 移除后的回归（2027-01-02）

Guide 等待反馈及私有 SDK steer 命令已移除。普通麦克风、连续语音和全局按住说话仍使用原会话／Runtime 绑定，忙碌文字保持可见，关闭后尾句只留原会话。修改后的类型检查、全量现有测试、Lint 和完整构建通过；全量主进程／共享逻辑为 2183 项通过、4 项既有跳过，语音测试未新增框架。

本次开发态 `pnpm check:voice` 和新生成的 Windows 解包归档均通过原生 N-API／DLL 与许可资产、实际 WAV 转换、真实 VAD、超过 30 秒的普通收音与全局长按、完整 PCM 采样连续性、尾句排空、光标及撤销、连续语音忙碌保留和关闭后的明确发送／原草稿保存。使用合成麦克风、快捷键边沿及本机 STT 接收器，未下载或运行真实 STT 模型；[开发态日志](../../temp/guide-cleanup-voice.log)、[归档日志](../../temp/guide-cleanup-voice-packaged.log)、[开发态报告](../../temp/voice-report/development/result.txt) 与 [归档报告](../../temp/voice-report/packaged/result.txt) 保留。归档位于 `temp/guide-cleanup-win/win-unpacked`，确认原生模块／DLL 解包及开发验证脚本未入包；未生成或安装 NSIS。

开发态完整 Computer Use 已通过；归档只读／双语共享与连续语音界面、跨应用独立读回与完成复核通过。归档完整桌面入口仍因 `focus_changed` 失败，归档 SDK 桌面专项另因轮次未在 40 秒内结束而失败，原因未定位。归档 SDK Runtime 自身通过，详见 [桌面验证说明](../computerUse/README.md)。实体键鼠与麦克风联合流程及真实 STT 模型质量未重新验收，不将合成链路或独立 Runtime 结果等同于这些项目通过。

## 验证记录与范围

以下历史记录中的 Guide／SDK steer 检查仅描述移除前的实现，不再属于当前验证入口或可用能力。当前连续语音回归覆盖空闲发送、忙碌保留及原会话生命周期。

2027-01-01 不限时输入覆盖三个入口：相关主进程、语音协议、桌面宿主和退出生命周期 18 个文件、153 项测试通过；既有草稿逻辑 49 项通过。`pnpm typecheck`、相关 57 个 TypeScript 文件的 Biome 检查、`pnpm build:renderer` 和 `pnpm check:voice` 通过。构建保留既有大 chunk 提示。Chromium 实际等待超过 30 秒核对思考停顿和全局长按，验证增量文字、按钮撤销经原草稿队列按顺序消费、尾批／尾句处理、光标与手工编辑保留、连续模式关闭后仅保留待发送文字；主进程另覆盖缓存故障、识别积压及退出等待识别和临时文件清理。报告与双语截图位于 `temp/voice-report/development/`。使用合成麦克风、合成快捷键边沿和本机 STT 测试接收器，未下载模型；本轮未执行实体麦克风／物理快捷键联合验收、真实模型切段识别质量或 Windows 归档，不扩展下述历史验收结论。

2027-01-01 未提交改动复核：修复首次创建 Runtime 后输入栏正常重挂导致连续监听被误取消，以及缺少模型时准备界面随旧输入栏丢失的问题。模型准备由应用级宿主展示，仍须明确下载，完成后不自动录音；说明文字可选中复制。转写编辑区单独跟踪本地修改、最后请求与宿主确认，防止迟到或连续保存回包覆盖较新输入，并保留回包前改回旧值、立即切走输入栏的修改。现有 Chromium 检查补充上述回归；类型检查、相关 Biome、生产构建、语音及退出生命周期 114 项、桌面协议 195 项、语音集成检查及 Guide／窗口共享界面检查通过。本次仍未执行归档和实体麦克风验收。

2027-01-01 语音输入操作优化完成开发态验证：语音及退出生命周期 14 个测试文件、114 项断言通过；类型检查、相关文件 Biome 和生产构建通过。Electron 检查实际等待 30 秒验证自动转写与提前提示，并通过真实 VAD、关闭麦克风后的编辑／明确发送、原子保存草稿、独立停止任务回调和无待处理内容时立即收起。首次准备界面使用真实缺失模型入口及模拟下载快照，未下载 STT 模型。报告和双语截图位于 `temp/voice-report/development/`。本轮未重新生成安装包或执行 Windows 归档／实体麦克风验收，不替代下述历史模型与桌面联合验证。

2026-12-31 本机已通过开发态及最终 Windows 归档的产品录音链路、四个模型加载、Whisper 中英文、Parakeet/Canary 英文识别，以及推理取消、进程恢复和本机 HTTP 实际识别。归档验证使用 temp/voice-verify-win/win-unpacked，报告见 temp/voice-report/packaged/result.txt；原生 N-API/DLL 加载、许可资产和开发验证脚本未入包的检查同时通过。合成测试句为「你好，这是一个本地语音识别测试」及 Hello, this is a local speech recognition test。Whisper turbo 的中文样本重复了末尾词，测试通过仅代表可用的识别链路，不代表无误差或识别质量保证。

同日通过 pnpm typecheck、生产构建及 pnpm test:view（SDK 268 项、主进程/共享逻辑 1862 项、渲染层纯逻辑 1450 项，另有既有跳过 4 项）。内置 SDK 的开发态和 Windows 归档集成检查通过。归档由 electron-builder --dir 生成；本次未重新生成或安装 NSIS 安装包，保留原 release 产物。

以上普通语音输入记录保留为既有验证基线。2026-12-31 后续已实现全局按住说话的设置、原生受限快捷键、任务绑定、空闲提交、忙碌/失效草稿、状态及取消生命周期。新增主进程纯测覆盖片段、身份、接管保留期、快捷键冲突/切换和 Runtime 忙碌拒绝；原生 10 项测试、TypeScript、构建、1943 项主进程/共享逻辑测试（另 4 项既有跳过）及 1450 项渲染层纯逻辑测试通过。开发态合成麦克风链路及 Computer Use 的原生 fixture、真实 SDK、Chromium 确认/全局语音状态界面回归通过。

后续 Windows 归档使用独立目录 `temp/desktop-voice-verify-win/win-unpacked`，未安装或发布。`node scripts/voice/check.ts --packaged temp/desktop-voice-verify-win/win-unpacked --models temp/voice-verification` 已通过四模型加载、Whisper 中英文、其余模型英文、实际离线推理支撑的 HTTP 服务、取消恢复，以及新增全局入口的合成边沿/麦克风与原会话投递回归；报告见 `temp/voice-report/packaged/result.txt`。同一归档的 `scripts/computerUse/check.ts --packaged` 也通过原生 fixture、真实 SDK 和确认/语音状态界面。全仓 Biome 无错误，保留 47 条既有警告、9 条提示。

收尾复核另修复录音期间切换会话并选择新窗口的监测进程复用：撤销旧任务仍立即停止输入；新选择器或新任务复用该进程后，旧录音松开不再关闭它。新增 3 项宿主生命周期回归和 15 项桌面语音控制器/快捷键回归全部通过。

SDK Runtime 集成已在开发态和本轮 Windows 归档通过。最终归档的桌面 SDK 回归曾出现一次 Application service timeout，工具错误文本又触发测试脚本的 JSON 解析错误；脚本现会报告步骤及受限错误类别。隔离重跑完整入口通过，超时根因尚未定位，此成功重跑不作为稳定性或硬件矩阵的结论。

物理快捷键与真实麦克风的连续流程、全局快捷键和输入法的实机组合、噪声/口音、设备拔出、锁屏/休眠、不同硬件的性能/内存和 Windows 10/11 干净机矩阵仍需人工验收。合成边沿、合成声音和分开的真实 SDK 验证不能替代「实体按住 → 真实录音/转写 → 同组普通应用任务」联合验收；不宣称规划 151 的 P3 或首期全部完成。
