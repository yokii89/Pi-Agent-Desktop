# 本机语音输入

本分支复刻 Freefall 的两种离线转写方式：直接加载模型，以及请求本机 Whisper 兼容服务。入口在「设置 → 语音输入」及会话输入栏的麦克风按钮。点击开始、再次点击结束；结果只进入可编辑草稿，发送仍由用户确认。Escape、切换草稿、窗口隐藏或关闭会取消当前录音/转写，迟到结果不会写进另一会话。设置页可单独录音测试。

另已接通默认关闭的「全局按住说话」：按下绑定当前已授权桌面任务，松开转写；原任务和空闲状态仍有效时自动提交到原会话。普通麦克风按钮的草稿行为保留。

## 全局按住说话与桌面任务

1. 在「设置 → 内置能力」启用桌面操作，按现有要求重启会话进程并选择支持图片的模型。
2. 在「设置 → 语音输入」准备模型或本机服务，启用「全局按住说话」并保存。默认 Ctrl+Shift+Space，也可选择 Ctrl+Shift+F9 或 Alt+Shift+F9。旧配置不会自动启用此能力。
3. 从会话顶栏选择桌面窗口，确认共享范围及查看/操作模式。主窗口保持可见、未最小化；焦点可以在所选应用中。状态条显示快捷键可用后，按住说话，松开开始转写。允许操作模式仍逐次核对真实动作参数，不因语音而跳过确认。

快捷键只在已授权任务及录音所需期间注册。被其他应用占用时显示冲突并停止录音入口，可在设置中更换；无授权时不启动录音或桌面任务。原生 hook 只发送受限快捷键边沿、独立 gestureId 与接管/停止信号，不发送普通按键内容。快捷键配置持久化成功后才生效，切换设置会取消旧片段；与原生 helper 的私有握手要求 configurableVoice 能力，不兼容时明确不可用。

按下时由主进程锁定原 sessionId、Runtime 实例、任务 ID、所选窗口和执行代次。松开后复用现有录音、PCM16 WAV 和本机 STT 服务。提交前再次检查原任务、实际窗口及空闲状态，Runtime 入口也拒绝忙碌请求，不自动排队、插队或重发不确定的提交。切换会话/窗口、授权撤销、忙碌或提交失败时，将可用文字保留到原会话草稿，并去重确认投递；不会写入新会话。

执行中开始说话，首个物理修饰键已触发接管并停止输入；宿主仅短暂保留原任务身份以接收完整快捷键，不能恢复执行权。转写结果作为原会话草稿，用户重新授权后发送新指令。取消不等待 STT 或模型：录音中可按 Esc，主窗口状态条与托盘可取消录音/转写，双 Esc 仍用于停止桌面任务。麦克风尚未就绪就松开会取消；30 秒录音超限、5 秒编码超时、设备失联、窗口隐藏/最小化、重载、锁屏/休眠或 helper 断开都会释放当前片段，迟到结果不能恢复录音或提交。

采集器由应用外壳持有，关闭管理面板或重建输入栏不会截断录音；切换任务只影响最终提交资格。录音仅驻内存，转写成功提交后按普通输入进入 JSONL 和会话模型；语音本身不授予桌面操作权限。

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

单次录音上限 30 秒。本机 HTTP 转写超时 30 秒，内置推理上限 180 秒；推理进程空闲 60 秒后释放，切换模型/语言会释放旧进程。取消或超时会终止推理并等待退出。录音只驻内存，转写文字发送后按普通输入进入会话及其模型服务。主进程协调录音、模型管理和推理生命周期；语音不是桌面操作授权。

## 可复现验证

基础检查无需模型、网络、真实麦克风或供应商密钥。它使用 Chromium 合成麦克风，走产品 preload、IPC 和麦克风权限策略，并挂载真实 React 语音控件和设置页：

```powershell
pnpm typecheck
pnpm exec vitest run --config src/main/vitest.config.ts voice window/quitLifecycle.test.ts
pnpm check:voice
```

检查包含原生 N-API/DLL 在独立 utilityProcess 加载、许可资产完整性、真实 Opus WebM 到 WAV 转换、本机 multipart 请求、录音结束后撤权、取消、Escape、切换草稿后的迟到结果隔离。全局入口另使用合成按键边沿，经过生产采集器、桌面语音 IPC 和控制器，验证恰好一次原会话提交回调、授权失效回填原草稿、准备期松开及断连取消。提交回调是测试接收器，不启动模型任务；真实 SDK 桌面执行由 `pnpm check:computer` 单独验证。不会访问或更改正式用户目录。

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

## 验证记录与范围

2026-12-31 本机已通过开发态及最终 Windows 归档的产品录音链路、四个模型加载、Whisper 中英文、Parakeet/Canary 英文识别，以及推理取消、进程恢复和本机 HTTP 实际识别。归档验证使用 temp/voice-verify-win/win-unpacked，报告见 temp/voice-report/packaged/result.txt；原生 N-API/DLL 加载、许可资产和开发验证脚本未入包的检查同时通过。合成测试句为「你好，这是一个本地语音识别测试」及 Hello, this is a local speech recognition test。Whisper turbo 的中文样本重复了末尾词，测试通过仅代表可用的识别链路，不代表无误差或识别质量保证。

同日通过 pnpm typecheck、生产构建及 pnpm test:view（SDK 268 项、主进程/共享逻辑 1862 项、渲染层纯逻辑 1450 项，另有既有跳过 4 项）。内置 SDK 的开发态和 Windows 归档集成检查通过。归档由 electron-builder --dir 生成；本次未重新生成或安装 NSIS 安装包，保留原 release 产物。

以上普通语音输入记录保留为既有验证基线。2026-12-31 后续已实现全局按住说话的设置、原生受限快捷键、任务绑定、空闲提交、忙碌/失效草稿、状态及取消生命周期。新增主进程纯测覆盖片段、身份、接管保留期、快捷键冲突/切换和 Runtime 忙碌拒绝；原生 10 项测试、TypeScript、构建、1943 项主进程/共享逻辑测试（另 4 项既有跳过）及 1450 项渲染层纯逻辑测试通过。开发态合成麦克风链路及 Computer Use 的原生 fixture、真实 SDK、Chromium 确认/全局语音状态界面回归通过。

后续 Windows 归档使用独立目录 `temp/desktop-voice-verify-win/win-unpacked`，未安装或发布。`node scripts/voice/check.ts --packaged temp/desktop-voice-verify-win/win-unpacked --models temp/voice-verification` 已通过四模型加载、Whisper 中英文、其余模型英文、实际离线推理支撑的 HTTP 服务、取消恢复，以及新增全局入口的合成边沿/麦克风与原会话投递回归；报告见 `temp/voice-report/packaged/result.txt`。同一归档的 `scripts/computerUse/check.ts --packaged` 也通过原生 fixture、真实 SDK 和确认/语音状态界面。全仓 Biome 无错误，保留 47 条既有警告、9 条提示。

收尾复核另修复录音期间切换会话并选择新窗口的监测进程复用：撤销旧任务仍立即停止输入；新选择器或新任务复用该进程后，旧录音松开不再关闭它。新增 3 项宿主生命周期回归和 15 项桌面语音控制器/快捷键回归全部通过。

SDK Runtime 集成已在开发态和本轮 Windows 归档通过。最终归档的桌面 SDK 回归曾出现一次 Application service timeout，工具错误文本又触发测试脚本的 JSON 解析错误；脚本现会报告步骤及受限错误类别。隔离重跑完整入口通过，超时根因尚未定位，此成功重跑不作为稳定性或硬件矩阵的结论。

物理快捷键与真实麦克风的连续流程、全局快捷键和输入法的实机组合、噪声/口音、设备拔出、锁屏/休眠、不同硬件的性能/内存和 Windows 10/11 干净机矩阵仍需人工验收。合成边沿、合成声音和分开的真实 SDK 验证不能替代「实体按住 → 真实录音/转写 → 同组普通应用任务」联合验收；不宣称规划 151 的 P3 或首期全部完成。
