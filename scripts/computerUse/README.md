# 桌面操作：前台执行、后台控件与语音输入

> 2027-01-02：Guide 已移除。当前工具清单为 computer_windows、computer_select_window、computer_observe、computer_locate、computer_finish，以及完全访问下的 computer_act。教学用普通文字回答，必要时使用只读观察／定位。专用自动找窗与确认卡、屏幕标注、画面变化等待、Guide 语音反馈及对应脚本已删除。顶栏的手动起始窗口入口随后移除，窗口由 AI 在已授权任务中按需发现和选择；前台截图、后台 UIA、停止／接管、动作后观察和独立完成复核保留。下方所有既有通过／失败记录均为各历史阶段证据，本次验证结果另列。

当前桌面操作以 [规划 162](../../docs/design/162-桌面操作一次授权与跨应用长任务.md) 为准：本机首次同意后，可在用户发起的任务内跨应用连续操作，无累计任务时长、动作数或观察次数预算。编排继续使用真实 Pi SDK。下方 161／158／156 等章节均为历史记录，其中的逐轮共享、固定授权窗口、重复确认和旧预算不覆盖当前实现；实体设备与完整桌面矩阵仍未全部验收。

## 顶栏仅显示存活任务（2027-01-02）

空闲时不显示桌面操作入口，也不提供前往对话的中转面板。用户直接在对话中描述任务；首次同意由工具请求或设置触发，拒绝或保存失败不会建立任务。有任务时，顶栏在各页面显示真实状态、目标和暂停／继续／停止；停止或完成后立即收起并关闭详情，结果仍在原会话。详情绑定任务与当前导航，旧面板不会在新任务或返回页面时重开。

屏幕操作／控件操作（无截图）移至设置 → 内置能力 → 桌面操作，在任务开始前即可选择。继续沿用主进程当前应用运行期间的偏好，不新增持久设置；切换会暂停存活任务。既有私有 technique IPC 省略参数时只返回当前偏好，传入有效枚举时设置并返回宿主值；保持主窗口顶层 frame 校验，不授予桌面权限、不读取候选或预建任务，无公开 SDK 变化或旧协议迁移。

本次验证通过：pnpm typecheck、pnpm build:renderer、13 个改动 TypeScript／CSS 文件的 Biome 检查、3 个主进程文件共 50 项 Vitest，以及 node scripts/computerUse/check.ts --ui-only。界面核对双语独立首次同意、保存失败／拒绝、空闲及结束隐藏、设置中的方式选择／重开读回／失败保留、64 次更新、跨页继续与停止、旧详情不带入新任务、原会话结果及补充草稿，并运行既有合成语音专项。证据见[类型日志](../../temp/desktop-task-controls-typecheck.log)、[构建日志](../../temp/desktop-task-controls-build.log)、[主进程日志](../../temp/desktop-task-controls-tests.log)和[界面日志](../../temp/desktop-task-controls-ui.log)。本次不更新原生动作、实体设备矩阵或归档验收结论。

## 顶栏起始窗口入口移除（早轮记录，2027-01-02）

删除手动起始窗口折叠项及对应候选加载、选择状态、预建任务逻辑和中英文文案。窗口由 AI 在已授权任务中通过现有发现／选择工具确定；保留操作方式、当前任务状态和暂停／继续／停止。

`pnpm typecheck`、相关 6 个 TypeScript／CSS 文件的 Biome 检查及 `node scripts/computerUse/check.ts --ui-only` 通过。界面专项核对中英文统一对话入口、草稿保留与聚焦、前后台方式切换均不枚举窗口或预建任务，并继续覆盖 64 次进度更新、原会话返回、暂停／继续／停止、补充要求、历史结果及既有连续语音上下文；[日志](../../temp/computer-start-window-ui.log)。本次未修改原生执行和模型工具链，也未重新验收归档或实体设备矩阵。

## Guide 移除与本次验证（2027-01-02）

已删除 `computer_request_guide`、`computer_demo_step` 及其 Runtime 注册／提示词、私有服务、IPC／preload、快照和 UI／翻译；删除 Rust 标注层、持续画面监测、原生 Guide 命令／事件／能力协商、探针、专属测试和脚本；连续语音删除 Guide 等待状态、guideFeedback 命令与专用 SDK steer 豁免。教学由普通文字回答承接，代为操作和询问步骤均通过统一的对话入口表达。通用任务窗口发现／切换仍用于已授权桌面任务，不恢复教学确认卡。

观察、定位、动作、checkpoint／完成隔离复核，以及手动共享、前台截图、后台 UIA、实体接管、停止与原会话语音绑定均保留。远程／历史原本通过 `computer_` 前缀与 `desktopPrivate` 统一隔离，没有放宽该规则；旧历史中的桌面证据仍保持本机隐私。逐项审核关键词后保留无关树状导航线、通用工具载荷测试、语音合成样本文字和第三方许可。也已清理 tsc 不会自动删除的旧 Guide 编译产物。没有新增依赖、测试框架、公开 SDK API 或兼容开关；原工作区其他未提交工作保留。

| 检查 | 本次结果与证据 |
| --- | --- |
| `pnpm typecheck` | 通过；[日志](../../temp/guide-cleanup-typecheck.log)。 |
| `pnpm lint` | 无错误，保留 47 条既有警告、7 条提示；[日志](../../temp/guide-cleanup-lint.log)。 |
| `pnpm test:view` | SDK 268、主进程／共享逻辑 2183、渲染纯逻辑 1483 项通过，另 4 项既有跳过；[日志](../../temp/guide-cleanup-tests.log)。随后扩展普通 RPC／扩展输入撤权和历史工具前缀隐私用例，相关两文件 16 项另行通过；未把这次定向结果写成重跑全量。 |
| `pnpm build` | 完整构建通过，保留既有模块指令与大 chunk 提示；[日志](../../temp/guide-cleanup-build.log)。 |
| `pnpm check:computer-native` | fmt、Clippy、11 项 Rust 测试及 release 构建通过；[日志](../../temp/guide-cleanup-native.log)。 |
| `pnpm check:computer`（开发态完整入口） | 通过。包括原生截图／密码排除／中英文输入／去重／接管／停止／守护释放，后台 UIA 6 组及故障 9 组，真实 SDK 前后台各八步动作与独立完成复核、跨应用发现／切换／checkpoint／四次隔离复核及最终 verified，以及双语手动共享／首用同意／64 次状态更新／暂停继续／停止／连续语音三个上下文；[完整日志](../../temp/guide-cleanup-computer.log)、[后台结果](../../artifacts/computer-background/development-nQtvXa/result.json)、[故障结果](../../artifacts/computer-background-acceptance/faults-E5T96g/result.json)。 |
| `pnpm check:voice`（开发态） | 三个入口的合成麦克风／快捷键边沿、真实 VAD、超过 30 秒收音、尾句排空、草稿／光标与原会话投递通过；[日志](../../temp/guide-cleanup-voice.log)、[语音报告](../../temp/voice-report/development/result.txt)。未下载 STT 模型。 |
| `pnpm check:agent-runtime`（开发态） | SDK、MCP／包管理／Worker、凭据目录隔离、调度、Mobile v2、OAuth 续期、模型切换／压缩／重开通过；[日志](../../temp/guide-cleanup-runtime.log)。 |
| Windows 解包产物 | `electron-builder --dir` 通过，独立输出到 `temp/guide-cleanup-win/win-unpacked`，未安装或发布；[打包日志](../../temp/guide-cleanup-package.log)。归档中 1572 个应用构建文件与当前构建逐字节一致，helper 和许可文件一致，无已删除 Guide 模块／命令；[一致性报告](../../temp/guide-cleanup-archive-audit.json)。 |
| 归档完整 Computer Use | 未通过：原生 fixture 在成对输入前由 `focus_changed` 拒绝，尚未进入后续 SDK／界面阶段；[日志](../../temp/guide-cleanup-computer-packaged.log)。 |
| 归档 `--sdk-only` | 未通过：`SDK desktop round must settle` 的 40 秒期限耗尽，未记录足够信息定位具体原因；[日志](../../temp/guide-cleanup-sdk-packaged.log)、[失败报告](../../artifacts/computer-completion/win-unpacked-9pOJeg/failure.txt)。不将其归因为已经证实的焦点问题。 |
| 归档 `--observe-only` | 真实 SDK 前台／后台只读观察与定位、文字建议、来源拒绝、JSONL／隐私、隐藏保留与停止通过；同时通过双语首用／手动共享／教学草稿／64 次更新／暂停继续／任务结果及连续语音三个上下文界面；[日志](../../temp/guide-cleanup-observe-packaged.log)。 |
| 归档 `--cross-app-only` | 两个同名独立进程完成真实 SDK 发现／选择、后台独立读回、checkpoint、四次隔离复核及最终 verified；权限、隐藏保留、停止和 JSONL／隐私检查通过；[日志](../../temp/guide-cleanup-cross-app-packaged.log)、[报告](../../artifacts/computer-completion/win-unpacked-gwvefN/result.txt)。 |
| 归档语音 | 与开发态相同的三入口合成链路、真实 VAD、原生 N-API／DLL、许可及开发脚本未入包检查通过；[日志](../../temp/guide-cleanup-voice-packaged.log)、[报告](../../temp/voice-report/packaged/result.txt)。未下载或运行真实 STT 模型。 |
| 归档 SDK Runtime | MCP／包管理／Worker、凭据隔离、调度、Mobile v2、OAuth 续期、模型切换／压缩／重开通过；[日志](../../temp/guide-cleanup-runtime-packaged.log)。 |

较早清理过程中，完整入口曾因旧 Guide 模拟点击计数断言失败；该断言现只统计保留的一次按钮调用。之后的开发态焦点失败、只读／跨应用／界面专项及失败日志继续留在 `temp/guide-removal-*`，仅作为较早证据。本次开发态完整入口已通过；归档完整入口与 SDK 专项仍按上表记为失败。未降低焦点、权限、观察或完成验证，也未自动重放不确定动作。

归档桌面失败的环境条件和轮次未结束原因仍待独立排查。本次未生成或安装 NSIS，未验收真实供应商准确率、实体键鼠与麦克风联合流程、锁屏／休眠、多屏／混合 DPI 或广泛第三方应用。解包构建和各专项通过不等同于完整归档 Computer Use 或实体设备矩阵通过。

可复现专项在主进程编译后顺序运行，避免窗口互相干扰：

```powershell
pnpm check:computer-native
pnpm typecheck
pnpm lint
pnpm test:view
pnpm build
pnpm check:computer
node scripts/computerUse/check.ts --observe-only
node scripts/computerUse/check.ts --cross-app-only
node scripts/computerUse/check.ts --ui-only
pnpm check:voice
pnpm check:agent-runtime
pnpm exec electron-builder --win --x64 --dir --publish=never -c.directories.output=temp/guide-cleanup-win
node scripts/computerUse/check.ts --packaged temp/guide-cleanup-win/win-unpacked
node scripts/computerUse/check.ts --packaged temp/guide-cleanup-win/win-unpacked --sdk-only
node scripts/computerUse/check.ts --packaged temp/guide-cleanup-win/win-unpacked --observe-only
node scripts/computerUse/check.ts --packaged temp/guide-cleanup-win/win-unpacked --cross-app-only
node scripts/voice/check.ts --packaged temp/guide-cleanup-win/win-unpacked
node scripts/agentRuntime/check.ts --packaged temp/guide-cleanup-win/win-unpacked
```

## 长任务状态与结果体验（规划 163，2027-01-02）

本轮在 162 的执行契约上实现 [163](../../docs/design/163-桌面长任务状态与结果体验.md)。原会话、顶栏详情和托盘统一显示真实状态与当前目标，暂停解释原因，继续先重新观察，跨页可返回原会话。用户直接在对话中描述任务，由 AI 按需发现和选择窗口；顶栏只在任务存活时出现，结束结果留在原会话。代为操作与询问操作步骤均在对话中表达，实际能力仍由现有访问权限约束。设置中的操作方式使用“屏幕操作”与“控件操作（无截图）”。打开任务详情和设置不读取窗口候选或预建任务。

2027-01-02 早轮顶栏入口简化复核（交互已被本次任务状态入口替代）：已移除两张示例卡片及自动填充逻辑，更新中英文提示与既有界面脚本。`pnpm typecheck`、改动代码的 Biome 检查、`pnpm build:renderer` 和 `node scripts/computerUse/check.ts --ui-only` 通过。界面脚本验证双语统一入口、原草稿保留与聚焦、操作方式切换、面板不读取窗口候选或预建任务，以及既有首用同意、进度、跨页返回、暂停／继续和停止；见[界面日志](../../temp/desktop-entry-ui.log)。自动选窗版本的首轮复核在方式回切处超时，脚本补充菜单退出及控件可用状态等待后复测通过；[早轮日志](../../temp/desktop-entry-ui-method-race.log)保留。本次只验证入口和界面，不更新原生动作或归档验收结论。

任务卡按窗口汇总实际写入和独立检查，阶段不等同于整件任务完成，不显示预测百分比。暂停清除显示核对标记，再次动作使对应窗口待核对；阶段成功只更新本次实际复核的窗口，最终完成仍检查原始完整目标。快照最多包含最近 50 个窗口阶段及累计计数，最近 20 个会话的结束摘要仅保留于本次应用内存。完成／checkpoint／未确认摘要随现有 `computer_finish` 结果写入 JSONL，历史复用可读结果组件；旧记录保留兼容说明，其他工具沿用原渲染。

补充要求先暂停。用户明确点击“结束本次执行并存入草稿”后，宿主核对精确任务并同步停止、打断原轮次，再追加原目标及补充到原会话草稿，等待用户检查发送。取消保留暂停；没有自动提交、动作重放或旧输入续权。所有新控制携带原会话和任务 ID，旧托盘回调不能控制新任务；语音接管改为核对当前存活任务，避免保留结束快照后误暂停其他任务。

### 本轮实际验证

| 范围 | 结果与证据 |
| --- | --- |
| 桌面协议与主进程 | 21 文件 245 项通过，覆盖真实活动、阶段失效与最终结果、受限摘要解析、精确任务控制、旧托盘回调及补充要求的中断顺序。 |
| 语音接管与草稿 | 语音 2 文件 21 项、草稿 1 文件 50 项通过；结束快照不影响替换任务，无文字聚焦请求可投递，空白内容仍被忽略。 |
| Chromium 与合成语音 | 双语首用、保存失败／拒绝、空会话、示例草稿与聚焦、可选起始窗口、64 次更新、紧凑卡、暂停／继续、跨页和托盘返回、补充要求及历史结果通过；同时运行既有合成麦克风及连续语音界面专项。[界面日志](../../temp/computer-163-ui-final.log)。 |
| 真实 SDK 跨应用 | 两个同名应用完成发现／选择、独立读回、checkpoint、四次隔离复核、最终 verified、隐藏保留、停止与 JSONL 检查。[日志](../../temp/computer-163-cross-app.log)、[结果](../../artifacts/computer-completion/development-yg8ltl/result.txt)。 |
| 类型、构建与格式 | `pnpm typecheck`、主进程编译、渲染层生产构建及相关 Biome 检查通过。[渲染构建日志](../../temp/computer-163-renderer-build.log)。 |

```powershell
pnpm typecheck
pnpm exec tsc -p tsconfig.main.json
pnpm build:renderer
pnpm exec vitest run --config src/main/vitest.config.ts computer window/computerTray.test.ts ../shared/computer session/nativeComputerTasks.test.ts session/nativeServiceError.test.ts session/sessionActivity.test.ts
pnpm exec vitest run --config src/main/vitest.config.ts voice/desktopVoiceHost.test.ts voice/desktopVoice.test.ts
pnpm exec vitest run --config src/renderer/vitest.config.ts stores/composerDrafts.test.ts
node scripts/computerUse/check.ts --ui-only
node scripts/computerUse/check.ts --cross-app-only
```

界面和跨应用入口顺序运行，避免测试窗口互相干扰。两项专项均只操作本轮专用 fixture，模型使用确定性回环服务；它们不替代完整原生／SDK 检查。本轮未重新打包或安装，未重新验收实体键鼠／双 Esc、锁屏／休眠、多显示器／混合 DPI、真实麦克风或广泛第三方应用，也不承诺应用重启后恢复执行。下方 162 的失败日志与待验项仍然有效。

界面早期失败保留于 `temp/computer-163-ui.log` 及 `attempt3` 至 `attempt5` 日志：先后修正开始回包与状态推送的竞态、测试对草稿入队的等待、首用直接进入后的旧计数断言，以及草稿队列误过滤无文字聚焦请求。`attempt5` 的实际界面断言已全部通过，但 PowerShell 对 Node stderr 的重定向将包装进程标为失败；最终日志显式记录 Node 原生退出码。没有放宽桌面权限、完成复核或不确定动作保护。

## 一次授权与跨应用长任务（规划 162，2027-01-02）

首次入口由应用级同意服务统一处理，设置保存成功后启用。已接受的同意版本只留在本机设置，不参与同步；普通任务、新会话和重启复用同意，关闭总开关保留同意，重置授权才清除。旧版本的 enabled 不视为已经接受跨应用范围，升级后需明确同意一次。拒绝、取消、停止和过期工具调用不能在同一输入中重新取得权限。

`computer_windows` 分页查找窗口，`computer_select_window` 通过宿主签发的临时引用切换目标并重新观察。应用名和窗口标题进入模型；原生句柄、PID、进程创建时间留在宿主与 helper。每次动作仍精确绑定目标和新证据，换窗清理旧控件、坐标和在途完成复核。目标关闭、普通模态窗口及同标题进程重建可重新发现，不需要再次同意。计划模式只读观察、定位并提供文字建议，不注册写操作。

已移除 10 分钟、32 动作、40 观察，以及 helper 连接累计 4000／4096 请求的退出限制。连接使用单调请求高水位，动作保留当前序号与回执；宿主清理已结束 SDK 调用的回执，实际调用结束后不能凭旧 callId 继续派发。快照只推送累计计数和最近 50 步，阶段图片进入私有任务目录，结束及下次启动清理。单次原生请求、图片大小与证据时效继续处理故障和无效数据，不作为累计任务预算。

切页、关面板和最小化不结束任务；顶栏与独立托盘均提供状态和停止，暂停时提供继续。实体接管、语音接管、锁屏／休眠、Renderer 重载和 helper 故障清除旧观察与代次。仍存活的 SDK 调用等待本机继续；恢复后先观察，不重放不确定动作。真正退出、Runtime 退出及停止结束原输入权限，同意记录保留。

`computer_finish` 支持阶段 checkpoint 及多目标条件，覆盖所有写过的窗口，逐阶段复核后检查原始完整目标，接受前再次独立观察相关窗口。关闭、遗漏、歧义和证据变化均保持未验证。后台只使用 UIA；新增工具和服务沿用私有桥接与原生 v2，无新增依赖或公开 SDK API。

### 本轮实际验证

| 范围 | 结果与证据 |
| --- | --- |
| 类型、构建、格式 | `pnpm typecheck`、完整 `pnpm build`、最终主进程编译与渲染层类型检查通过；相关 100 个 TypeScript 文件 Biome 通过。构建保留既有大 chunk 和模块指令警告。 |
| 主进程与共享逻辑 | 270 项测试全部通过，覆盖首次同意、旧配置迁移、保存失败、关闭／重置、真实工具来源、分页、跨窗旧证据、暂停竞态、全局 IPC、托盘停止／继续、缓存和多目标复核；[JSON 报告](../../src/main/artifacts/computer-unit-results.json)。 |
| 原生 helper | `pnpm check:computer-native` 的格式、Clippy、13 项 Rust 测试及 release 构建通过。 |
| 超过 10 分钟 | 实际存活 619065 ms，64 次跨应用动作、189 次观察、4200 次额外请求、一次同意，停止后旧输入拒绝；[报告](../../artifacts/computer-continuous/long-Ahtlun/result.json)。 |
| 连续跨应用与重建 | 开发态与归档分别完成 66 动作、132 观察、4200 额外请求、一次同意；覆盖两个独立同名进程、owned 模态、关闭后旧引用拒绝及同标题新进程重新发现。[开发态](../../artifacts/computer-continuous/cross-app-06UjQs/result.json)、[归档](../../artifacts/computer-continuous/cross-app-zMNFlk/result.json)。 |
| 真实 SDK 跨应用 | 开发态与归档均从窗口发现／选择开始，在两个同名应用独立写入和读回，完成 checkpoint、四次隔离复核和完整目标 verified；[开发态](../../artifacts/computer-completion/development-vf1Myr/result.txt)、[归档](../../artifacts/computer-completion/win-unpacked-2pL5kE/result.txt)。 |
| 后台与异常 | 开发态后台 UIA 6 组及故障 9 组通过，含控件重建、目标退出、迟到撤权、Invoke 生效后阻塞、停止绕过 UIA 阻塞及有界故障；[后台](../../artifacts/computer-background/development-yHtoK8/result.json)、[异常](../../artifacts/computer-background-acceptance/faults-gxeAnY/result.json)。 |
| Chromium | 开发态 Guide／真实 SDK 语音 steer 与界面专项通过；归档界面专项通过。覆盖双语首用卡、保存失败、拒绝、64 次进度更新、切页重挂载、暂停／继续、全局停止及合成语音。[开发态日志](../../temp/computer-162-guide-final-development.log)、[归档界面日志](../../temp/computer-162-ui-packaged.log)。 |
| 独立 Windows 归档 | 仅构建 `--dir`，未安装或发布；35 份关键宿主／Runtime／共享协议／preload 模块与当前构建逐字节一致，helper 和许可文件一致；[一致性报告](../../artifacts/computer-continuous/packaged-consistency.json)。 |

```powershell
pnpm check:computer-native
pnpm typecheck
pnpm build
pnpm exec vitest run --config src/main/vitest.config.ts computer nativeComputerTasks sessionActivity nativeServiceError desktopVoice promptOrigin desktopPrivacy settingsSync computerTray
node scripts/computerUse/continuousCheck.ts --long
node scripts/computerUse/check.ts --cross-app-only
pnpm exec electron-builder --win --x64 --dir --publish=never --config.directories.output=temp/computer-162-win
node scripts/computerUse/check.ts --packaged temp/computer-162-win/win-unpacked --cross-app-only
node scripts/computerUse/check.ts --packaged temp/computer-162-win/win-unpacked --ui-only
node scripts/computerUse/continuousCheck.ts --packaged temp/computer-162-win/win-unpacked
```

`--cross-app-only` 只验证真实 SDK 跨应用闭环；`--ui-only` 只验证 Chromium 与合成语音界面，不运行 SDK 桌面轮次。两者均不替代完整原生／SDK 检查。脚本只操作本轮启动的专用 fixture，模型为确定性回环服务，不调用付费供应商。

### 未通过及未验收

完整 `pnpm check:computer` 本轮停在独立原生 fixture 的 `focus_changed`；最终 `--sdk-only` 也在前台第 3 轮动作被相同焦点检查拒绝。[完整入口](../../temp/computer-162-development.log)、[原生输入](../../temp/computer-162-native-input.log)、[SDK 最终复跑](../../temp/computer-162-sdk-final-development-attempt2.log) 均保留为失败。更早 SDK 全轮通过记录保留，但不作为最终构建的全轮通过声明。

独立 Guide 的 10 组中 8 组通过，另两组在遮挡前台归属／模拟用户激活时失败；归档的 Guide＋UI 联合入口在模拟用户激活阶段失败，尚未到达 UI。归档后台入口同样在 fixture 初始前台状态为 other 而非 cover 时失败。上述前台归属问题没有通过放宽产品焦点校验、跳过失败断言或自动重放输入处理；[Guide 报告](../../artifacts/computer-guide/development-K1cs8i/result.json)、[归档联合日志](../../temp/computer-162-guide-packaged.log)、[归档后台日志](../../temp/computer-162-background-packaged.log)。界面专项随后通过，不能将其当作上述联合入口通过。

连续跨应用最终复跑曾出现一次 uncertain 回执，未重放该动作，报告保留于 [首次失败](../../artifacts/computer-continuous/cross-app-2XAwh1/result.json)；增加有界原生回执／观察时间诊断后，独立新任务通过，但该次不确定结果根因尚未确认。后台故障首轮还保留了旧的“目标退出即结束任务”断言失败，已按 162 改为检查任务保留、旧控件不能执行及显式停止后的输入失效；[原报告](../../artifacts/computer-background-acceptance/faults-Ttww1t/result.json)。这些记录不用于推断长期稳定性。

实体键鼠与双 Esc、真实锁屏／休眠、多显示器／混合 DPI、真实麦克风及广泛第三方应用仍待真机验收；不宣称规划 151／P3 或完整桌面矩阵已验收。

## 历史：完全访问连续操作（规划 161，2027-01-02 验证）

完全访问下，在顶栏选定窗口和操作方式并点击“共享并允许操作”，即允许本次任务连续执行已支持的点击、输入、滚动等动作，无需逐步确认。中英文共享说明、访问模式提示及设置已同步更新；动作确认弹窗、私有确认 IPC、快照字段和额外等待预算已移除。计划模式和 AI 自动选窗的 Guide 仍为只读；变更权限、窗口或操作方式须重新共享，停止与接管入口保留。完整契约见 [161](../../docs/design/161-完全访问连续桌面操作.md)。

宿主仍逐步核对本机输入、Runtime、窗口身份和几何、权限与最新观察，在最后一次异步权限核对之后同步复查任务和观察。每个动作返回独立回执及新证据，去重、不确定结果不自动重放、任务预算和独立完成复核保持。没有新增依赖、持久授权、公开 SDK API 或原生协议版本。

本轮完成类型检查、完整构建、相关主进程／共享逻辑 Vitest（15 个文件、220 项），Biome 无错误（仓库保留 47 条警告、11 条提示）。开发态及独立归档的完整入口均通过：原生输入／停止／释放、后台 UIA 6 组、异常撤权 9 组、Guide 10 组、真实 SDK、JSONL、Chromium 和合成麦克风。SDK 在前台和后台各连续执行 8 个动作（7 次中英文全文替换、1 次按钮调用），逐步核对新证据并完成隔离视觉／语义复核。Chromium 覆盖双语自动操作告知、前后台各 8 次进度更新无动作弹窗、停止及原共享生命周期。

```powershell
pnpm typecheck
pnpm lint
pnpm exec vitest run --config src/main/vitest.config.ts computer nativeComputerTasks promptOrigin desktopPrivacy settingsSync
pnpm build
node scripts/computerUse/check.ts
pnpm exec electron-builder --win --x64 --dir --publish=never --config.directories.output=temp/computer-continuous-win
node scripts/computerUse/check.ts --packaged temp/computer-continuous-win/win-unpacked
node scripts/computerUse/matrixCheck.ts --automatic
```

完整日志见 [开发态](../../temp/computer-continuous-development.log) 和 [独立归档](../../temp/computer-continuous-packaged.log)。后台报告为 [开发态](../../artifacts/computer-background/development-BVQMBF/result.json) 与 [归档](../../artifacts/computer-background/win-unpacked-R40GEn/result.json)，异常报告为 [开发态](../../artifacts/computer-background-acceptance/faults-CfCAOU/result.json) 与 [归档](../../artifacts/computer-background-acceptance/faults-RT9VPl/result.json)，Guide 报告为 [开发态](../../artifacts/computer-guide/development-CAAFm1/result.json) 与 [归档](../../artifacts/computer-guide/win-unpacked-u6CDTi/result.json)。归档的 10 份关键宿主、Runtime、共享协议、文案与 preload 模块和当前构建逐字节一致，原生 helper 哈希一致；原生资源仅 helper 和许可。归档独立生成，未安装或发布。

自动矩阵在当前单显示器、DPI 144 环境通过输入映射及移动／缩放／最小化拒绝两组，另外 8 项明确标为待验或条件不足，见 [报告](../../artifacts/computer-matrix/automatic-uU8a3s/report.md)。该入口使用确定性会话、模型与已确认访问状态替身，生产宿主和原生派发保持真实；真实 SDK 的模式注册与权限校验由上面的完整入口覆盖。实体键鼠、双 Esc、锁屏／休眠、真实麦克风联合流程、多显示器／混合 DPI 和完整桌面矩阵继续待验。付费模型、普通第三方应用及安装升级未在本轮执行。

确定性本机模型只处理桌面工具与隔离复核，测试配置关闭自动压缩以容纳连续截图，产品压缩设置不变。测试在原生派发前限制精确 fixture 动作；竞态仅暂停测试后端的执行前校验，不向产品增加确认入口。菜单焦点检查使用 preventScroll，避免测试聚焦触发滚动关闭。早期后台撤权中止、菜单检查失败及 SDK Guide 服务超时保留在 temp/computer-continuous-development-attempt1.log 至 attempt3.log；后台撤权中止与 Guide 服务超时的根因尚未确定，最终使用新建专用窗口完整通过，不据此推断长期稳定性。SDK 脚本现保留首个底层动作错误，并在解析模型工具结果前报告服务错误所在轮次。自动矩阵首轮缺少 live 访问模式的测试替身导致拒绝，修正测试状态后通过，原记录见 temp/computer-continuous-matrix-attempt1.log。

使用更新构建时需重启应用及原会话进程，再在完全访问下重新共享窗口。

## 历史：窗口共享交互简化（规划 158，2027-01-01）

顶栏入口改为“窗口共享”，常驻简短权限与窗口标题，完整信息留在悬停说明和面板；停止入口独立保留。手动共享移除额外同意复选框，由展示具体范围后的“确认共享”或“共享并允许操作”按钮承接同意，多个候选必须明确选择。默认共享窗口画面，后台控件置于“更多共享方式”，选择后持续显示仅共享控件文字和无截图的范围。手动共享仍为下一次本机输入准备窗口，不宣称自动开始引导。

controlRenderer.tsx 复用真实 Chromium 组件验证单次同意、多候选选择、模式变化与迟到选窗响应、方式菜单键盘焦点、前后台读写、切换停止与重新确认、自动执行范围、无动作弹窗及停止；协议测试继续使用现有 Vitest。当前可用 node scripts/computerUse/check.ts --ui-only 验证窗口共享及语音界面，不等于完整原生或归档验收。

本轮已通过类型检查、渲染层生产构建、相关 Biome 检查、桌面协议 Vitest（12 个文件、195 项）及上述 Chromium／真实 SDK Guide／语音回归，并检查中英文、深浅主题和次级菜单截图。验证宿主补齐 useVoiceRecording 的测试上下文，并禁用测试窗口后台节流，保证被遮挡时浮层退出和焦点归还仍能完成；这些调整仅作用于验证脚本。

## 历史：Guide 自动找窗与屏幕标注（155／156，已移除）

2027-01-01 的设计、开发态与归档绘图／SDK 实测、失败记录和证据路径保留于 [155](../../docs/design/155-Guide屏幕标注与分步引导.md) 与 [156](../../docs/design/156-AI自动选窗与一次确认共享.md)。其专用工具、协议、原生图层、探针与脚本已于 2027-01-02 删除；旧专项参数及 Guide 验证命令不再可执行，历史结果不代表当前构建通过。

## 历史：权限与入口整合（规划 154，2027-01-01）

设置仍只有一个桌面操作总开关。输入栏已有访问模式决定权限：计划模式仅查看，完全访问在本次明确共享后可连续执行已实现的动作，无需逐步确认。顶栏仅管理窗口、前台窗口／后台控件方式、明确共享、状态及停止；两种方式在计划模式下均可观察、定位和建议。后台没有截图，文字模型可用；只读不能 Invoke 或替换文字。权限和方式在私有契约中分别为 permission（read／write）与 technique（foreground／background），不新增公开 SDK 权限 API，原生 v2 动作协议不变。完整契约见 [154](../../docs/design/154-桌面操作权限与入口整合.md)。

宿主使用真实 Runtime 工具与计划状态、已确认的 live 访问模式、设置及进程身份，在确认和原生派发前重新核对；旧扩展的直接模式事件也先撤权，直到扩展明确确认后才允许新共享。计划模式变化、未解析、Runtime 变化或关闭开关废止旧任务；只读升级、方式和目标切换都要重新同意。面板关闭和输入框重建保持既有生命周期。共享状态推送先于开始回包、停止回包与重开面板的竞态已有 Chromium 回归。

本轮完成以下验证，归档只生成到独立目录，未安装或发布：

```powershell
pnpm typecheck
pnpm lint
pnpm check:computer-native
pnpm build
pnpm test:view
node scripts/computerUse/check.ts
pnpm exec electron-builder --win --x64 --dir --publish=never --config.directories.output=temp/computer-access-154-win
node scripts/computerUse/check.ts --packaged temp/computer-access-154-win/win-unpacked
node scripts/agentRuntime/check.ts
node scripts/agentRuntime/check.ts --packaged temp/computer-access-154-win/win-unpacked
```

SDK 268 项、主进程／共享逻辑 1982 项（4 项既有跳过）、渲染层纯逻辑 1450 项通过。另补充的真实 View Host 回归覆盖 live 注册确认、先撤权再交付动作、普通树更新不能确认模式及相同状态重新确认。TypeScript、完整构建及 Rust 格式／Clippy／11 项测试／release 构建通过；Biome 无错误，47 条既有警告及 9 条提示。全量测试曾暴露旧 Runtime 替身缺少 find 和未启用桌面服务的会话过早读取工具状态，已修复并复跑相关及全量主进程回归。

开发态和独立解包完整 Computer Use 均通过：原生输入、停止与释放、后台只读和可写、异常撤权、真实 SDK、JSONL、Chromium 及合成麦克风。SDK 使用真正的原生计划模式和固定本机模型，确认计划模式的实际工具集合没有 computer_act，并完成前台及后台只读观察／定位／建议；完全访问继续验证两种方式的中英文输入、各一次按钮调用与新证据完成校验。Chromium 验证双语权限文案、无重复权限按钮、首次会话、未解析状态、同意清除、活动共享切换方式、文字模型、确认身份与默认拒绝。未请求付费供应商。

后台报告 [开发态](../../artifacts/computer-background/development-wz4NMm/result.json) 与 [解包态](../../artifacts/computer-background/win-unpacked-UdlNDZ/result.json) 各通过 6 组，新增只读组使用真实 UIA 观察／定位／建议，确认 Invoke 和替换在 helper 派发前被拒绝，前台、光标、覆盖窗输入和字段值不变。异常报告 [开发态](../../artifacts/computer-background-acceptance/faults-XXmRtM/result.json) 与 [解包态](../../artifacts/computer-background-acceptance/faults-YQEXq3/result.json) 各 9 项通过。完整日志在 temp/computer-access-154-development.log 和 temp/computer-access-154-packaged.log，SDK 内核回归日志在同目录的 computer-access-154-runtime-development.log 与 computer-access-154-runtime-packaged.log。

实体键鼠与真实麦克风联合流程、物理双 Esc、锁屏／休眠、更多显示布局／系统、任意第三方 provider 永久死锁、浏览器网页及 NSIS 安装升级没有因本轮而完成验收；153 的普通应用限制继续保留。上述专用 fixture 与解包回归不等同于 151/P3 全部完成。

2027-01-01 补充复核：宿主在窗口枚举返回后重新核对 Runtime 权限，避免工具限制变化时返回旧的可写权限；取消后的迟到权限结果不能破坏新选窗。新增 3 项 ComputerHost 回归后，相关 125 项及全量主进程／共享逻辑 1985 项通过（另 4 项既有跳过）。开发态与新建的 temp/computer-access-154-review-win-20270101/win-unpacked 完整 Computer Use 入口均通过；最新报告与日志见 [154 的补充记录](../../docs/design/154-桌面操作权限与入口整合.md)。实体设备及完整桌面矩阵继续按原清单验收。

## 后台 UIA（规划 153，2027-01-01）

在顶栏桌面面板明确选择“后台控件”并重新同意后，下一轮本机任务可在所选窗口失去焦点或被遮挡时读取控件、精确定位，并在本次任务中自动执行 Invoke 点击或可写 ValuePattern 全文替换。没有截图、坐标/键盘/插入回退，也不自动切换授权模式。观察与 pattern 复用关闭 AutoSetFocus 的 CUIAutomation8 实例；目标、Runtime、本机输入、执行代次、计划门禁及停止生命周期保持绑定。完整契约见 [153](../../docs/design/153-后台UIA控件操作.md)。

`pnpm check:computer` 已包含 `backgroundCheck.ts`。它只操作专用 Win32 fixture：独立输入队列的覆盖窗口、密码/只读/禁用/重名控件与固定状态变化，通过应用自己的回执验证前台窗口、光标、字段值、按钮次数和覆盖窗口输入。成功与拒绝路径均验证动作幂等；故意激活的异步 Invoke 返回不确定，绝不重放或恢复焦点。报告输出至 `artifacts/computer-background/`。真实 SDK 后台轮次和 Chromium 双语授权/确认界面也包含在同一入口。

开发态及本轮独立归档 `temp/computer-background-win-20270101/win-unpacked` 的完整入口均通过；归档使用 `node scripts/computerUse/check.ts --packaged temp/computer-background-win-20270101/win-unpacked`，后台报告为 `artifacts/computer-background/win-unpacked-Xy4QtR/result.json`（5 组、18 次原生动作）。最终原生格式/Clippy/11 项测试/release、TypeScript、80 项相关 Vitest 与应用构建通过。归档电脑资源只有 helper 和许可，未安装或发布。

应用可能自行激活窗口。执行和 Invoke 后 100ms 检查内发现焦点变化会返回不确定；这不是所有 provider 永不激活的保证。不支持的控件须用户核对，不自动尝试前台输入。PiDesk 仍须可见并停留在原会话，目标隐藏/最小化/管理员窗口继续拒绝；实体设备和更广应用矩阵仍按下文验收。

### 真实应用与异常补充验收（2027-01-01）

`backgroundApplicationsCheck.ts` 是显式的普通应用入口，会新建字符映射表进程及独立浏览器档案，不接管已有窗口。使用普通权限终端，从项目目录执行：

```powershell
pnpm check:computer
node scripts/computerUse/backgroundApplicationsCheck.ts --browser chrome
# 已安装 Edge 时可单独验证；不下载或安装浏览器。
node scripts/computerUse/backgroundApplicationsCheck.ts --browser edge
# 也可分别执行普通应用和网页部分。
node scripts/computerUse/backgroundApplicationsCheck.ts --only charmap
node scripts/computerUse/backgroundApplicationsCheck.ts --only browser --browser chrome
```

可在浏览器参数前加 `--packaged <解包目录>` 选择归档 helper；生产任务仲裁器从当前构建的 `dist/` 加载，因此该选项不是归档宿主与 SDK 的整体验收。默认 `pnpm check:computer` 仍仅使用专用窗口，普通应用入口须单独执行。

普通应用测试通过生产任务仲裁器和真实 helper 进行 UIA-only 观察、精确定位、逐步执行校验、全文替换、Invoke、新观察和独立 finish。分别核对无遮挡但失焦、完全遮挡两种状态。开发专用监测窗口记录真实前台 HWND、键盘焦点 HWND、光标和覆盖窗输入；字符映射表用所选字符插入后的完整值核对点击次数。本地网页仅由字面量回环地址提供，通过页面独立上报的字段值、按钮计数和结果验证浏览器动作；另在测试后端的执行前校验期间以相同属性重建 DOM 控件，要求旧控件拒绝、新观察后才可重新定位。宿主重复调用和原生重复序号都须返回既有回执，不再次生效。这里使用固定测试动作和测试 owner，不调用付费模型，不把该入口当作真实会话 Runtime 的全部生命周期验收。

字符映射表的 RichEdit 会在 `ValuePattern` 值末尾追加 CR 段落标记。输入虽已生效，精确替换回执必须保持 `verification: failed`；报告将其列为 `limited`，不裁剪读回值、不放宽精确检查、不自动重试。随后 Select 的结果按实际所选字符与完整读回值独立核对。

`backgroundFaultCheck.ts` 已加入默认 `pnpm check:computer`：覆盖 Win32 输入框/按钮在确认期间同属性重建、目标退出、停止/Runtime 退出通知/实际 helper 断连时撤权、旧批准误投新授权，以及 Invoke 已生效但回调阻塞后停止。它还在真实 Windows UIA 的 `WM_GETOBJECT` 回调上制造阻塞，核对独立停止、迟到观察、旧观察动作拒绝和 provider 失败后的撤权。故障注入最多阻塞 30 秒，并可由独立 stdin 读线程释放；这不等同于已验证任意第三方 provider 的永久死锁。Runtime 退出通知通过生产 `invalidate` 路径注入，不宣称已终止真实会话 Runtime。

```powershell
node scripts/computerUse/backgroundFaultCheck.ts
```

所有报告逐项写入 `artifacts/computer-background-acceptance/`，包含 helper SHA-256、系统版本、独立回执、失败或限制；启动失败不能算兼容性通过。本次管理员终端中的 Chrome/Edge 隔离进程未暴露可选窗口，Chrome 诊断出现 Crashpad `OpenProcess` 拒绝访问，因此本地网页闭环仍须在普通权限终端取得结果，不关闭浏览器沙箱，也不放宽产品对管理员窗口的拒绝。

本轮最终字符映射表报告为 `applications-7LWFI1/result.json`（失焦、完全遮挡两项通过，精确替换另列 1 项限制）；异常报告为 `faults-9vkE6f/result.json`（9 项通过），路径均相对于上述报告目录。完整开发态 `pnpm check:computer` 通过，日志为 `check-computer-20270101.log`。原生格式/Clippy/11 项测试/release、78 项相关 Vitest、TypeScript strict 和变更源码 Biome 通过；未将这些结果扩大为浏览器、归档宿主或完整桌面矩阵验收。

## P3 按住说话当前实现（2026-12-31）

「设置 → 语音输入」可启用全局按住说话并选择 Ctrl+Shift+Space、Ctrl+Shift+F9 或 Alt+Shift+F9，保存后生效；旧配置默认关闭。须先启用桌面操作、准备本机 STT，并从会话顶栏选择和授权窗口。主窗口保持可见，可在所选应用获得焦点时按住录音，松开转写。原任务仍有效且会话空闲时，宿主按本机来源提交到绑定会话，继续沿用同一 SDK 工具与本次窗口共享授权。

宿主锁定原会话、Runtime、任务、目标及执行代次；忙碌、切会话/窗口或授权失效时保留原会话草稿，不自动排队/插队。执行中说话先接管并停止桌面输入，新文字只入原草稿，需用户重新授权和发送。快捷键边沿使用独立 gestureId，不和停止代次混用；冲突和不兼容 helper 明确显示不可用。录音/转写状态及取消由主窗口和托盘提供，普通麦克风按钮仍只回填草稿。完整使用、生命周期与限制见[语音输入说明](../voice/README.md)。

验证入口仍为 `pnpm check:computer-native`、`pnpm check:voice` 和 `pnpm check:computer`。新增纯测覆盖片段代次、重复/迟到边沿、绑定失效、接管保留期、忙碌拒绝、快捷键冲突/切换、取消与退出。合成麦克风经过真实编码、生产 IPC/控制器及本机转写 fixture，验证恰好一次原会话提交回调和原草稿投递；Chromium 挂载真实全局状态组件，覆盖跨页面/语言状态、取消、草稿去重和冲突。Computer Use 的真实 SDK 执行闭环单独通过，不能将这些分项等同于实体键盘、真实麦克风和普通应用的完整联合验收。

本轮开发态和独立归档 `temp/desktop-voice-verify-win/win-unpacked` 的完整 Computer Use 入口均通过；同一归档的语音专项还通过四个离线模型加载、中英文样本转写、取消恢复及全局入口的合成边沿回归。TypeScript、构建、10 项 Rust 测试、1943 项主进程/共享逻辑测试（另 4 项既有跳过）和 1450 项渲染层纯逻辑测试通过；Biome 无错误，47 条既有警告、9 条提示。未安装或发布，原 release 产物保留。

后续补充 3 项宿主生命周期回归，覆盖旧录音松开时保留新会话已经复用的选择器/任务监测进程；与 15 项语音回归一起通过。SDK Runtime 开发态与归档集成均通过。最终归档桌面 SDK 回归曾有一次 Application service timeout，测试脚本将错误文本当作 JSON 导致诊断不明确；已补充步骤及受限错误类别，隔离重跑完整入口通过。超时根因尚未定位，保留此失败记录，不据此估算稳定性。

## P2 历史实现（2026-12-31）

- 顶栏管理面板提供“仅查看”（查看窗口、解释界面并提供操作建议）和“允许操作”（逐个确认后操作所选窗口）。模式切换清除已有同意；本机选择目标并同意后，授权绑定下一轮本机输入、真实 Runtime 实例、任务和执行代次。远程、未知来源、排队/steer 变化、切换会话、隐藏/最小化、重载/退出和锁屏/休眠会撤销授权。关闭面板与输入框重建保留共享。
- 会话注册 `computer_observe`、`computer_demo_step`、`computer_act` 和 `computer_finish`。`computer_act` 每次一个动作，逐次显示实际窗口、控件、语义和完整参数并等待本机确认，主进程在确认后再次复核计划状态、身份和观察。演示及计划模式不能执行。
- 点击、双击、滚动、受限快捷键和中英文输入已接通。UIA Invoke/Value/Scroll 优先；指针、Unicode 插入与快捷键使用受限 SendInput。`replace` 要求可写 UIA ValuePattern，替换整个值；`insert` 在明确的可编辑控件当前选区插入，不使用剪贴板。无任意组合键、持续按住、拖拽、后台或跨窗口操作。
- UIA 观察包含有界非密码 `value`。控件归属通过所选窗口的祖先关系约束，允许同一窗口内的其他进程提供控件，如计算器与 ApplicationFrameHost；不扩大到其他顶层窗口。管理员或更高完整性、受保护/隐藏/最小化窗口被拒绝。
- 每个动作携带工具调用 ID、任务、执行代次和序号。同一调用只返回已有回执；动作后返回晚于动作的新截图和元素表。不确定结果废止旧观察，先重新观察，不自动重放输入。发送成功、像素变化均不能直接证明完成。
- `computer_finish` 保留最新控件 `name` / `value` 的精确检查，并支持最多四条 `criteria: [{ kind: 'visual' | 'semantic', condition }]`，两者也可同时提交。精确检查继续核对同一控件、唯一匹配及初始值变化；语义条件只依据 UIA，视觉条件须有前台截图，后台不截屏。所有条件共同通过才可完成。
- 复杂条件复核绑定本次本机原始输入、Runtime、任务与一次性 reviewId：宿主先独立取证，Runtime 通过当前会话的认证模型注册表发起一次无工具、隔离上下文的请求，比较初始与新证据，并核对完整用户目标。每条条件返回初始／当前状态及简短可观察事实；完整目标必须满足，且至少一条任务条件从不满足变为满足。模型结果只是复核意见；宿主在接受前再次取证，视觉检查要求画面、几何及控件内容一致，语义检查要求控件内容一致，观察 ID 和时间戳不作为进度。界面仍在变化时返回未验证，不自动重放动作。
- 推理最多 20 秒，复核凭据最多 30 秒；停止、切换输入／Runtime／权限及重新观察／继续操作使旧凭据失效。仍仅允许具有已执行动作的可写任务产生 `verified`；只读 Guide 保持建议语义。证据不足、目标未完成、模型不可用、输出不合法、超时或画面变化均返回 `unverified` 与 `verification.reason`，保留既有授权下重新观察的机会。原始输入超过 8000 字符或不可得时不截断后猜测目标。复核使用当前模型，会额外产生一次推理用量，不改供应商、不加载其他模型、不自动重试。
- 中间复核包经私有宿主／Runtime 链路传递；模型提示词仅收到本次任务文字与授权窗口的初始／新证据，不收到 reviewId 或原生身份。中间 `finishReview` 不进入工具结果、JSONL 或手机；最终结果仍返回 `kind: finish`、状态和当前观察，附带可观察事实报告。宿主不加载 SDK，helper v2 无变更，无新增依赖或公开 SDK API。
- 顶栏、托盘与双 Esc 提供停止。确认期间暂停接管监测以允许本机核对；执行与动作后等待期间，外部键鼠或前台离开所选窗口会撤销授权。停止、接管与输入释放不依赖模型或 UIA 工作队列。
- 独立的仅释放守护进程接收本轮注入键/按钮的释放记录，在 helper 强退后的管道 EOF 继续释放，不能按下按键、不持有凭据、不监听网络，复用同一个 EXE。每个 helper 使用自己的输入标记。

私有原生协议为 v2 / p2，握手要求 foregroundInput、takeover、inputGuardian 和后续加入的 configurableVoice；不兼容的 helper 明确拒绝。预算集中在 `shared/computer/tasks.ts`：任务 10 分钟、32 次动作、40 次观察，观察 30 秒有效、单次确认最多 60 秒。超过观察有效期的批准会要求重新观察。无新增依赖。来源与改写见 [NOTICE.md](../../native/computer-windows/NOTICE.md)。

### 完成验证补充（2027-01-01）

完成验证专项复用真实 Pi SDK、生产宿主与专用 Windows fixture，用本机固定响应核对前台视觉和后台语义两条路径。`--sdk-only` 执行 SDK 工作流并保存结果到 `artifacts/computer-completion/`，跳过独立原生矩阵及 Chromium 界面检查；默认完整入口不变。此入口不请求付费供应商，也不代表任意模型或普通应用的识别准确率。

```powershell
pnpm run build:computer
pnpm run build:view-sdk
pnpm exec tsc -p tsconfig.main.json
node scripts/computerUse/check.ts --sdk-only
```

本轮 `pnpm typecheck`、196 项 Computer Use／共享协议／Runtime 相关 Vitest 及开发态 SDK 专项通过；最后变更后另通过主进程编译和渲染层类型检查。专项核对原始本机目标、初始／新证据、无工具独立请求、二次捕获、最终 verified，以及中间复核包不进入 JSONL／手机；主进程测试另覆盖超时、失效凭据、重复提交、权限变化、证据变化与未满足目标。独立复核显式禁用供应商及共享繁忙重试，避免消耗父会话的重试预算；这一分支亦有纯测覆盖。结果见 `artifacts/computer-completion/development-mzvrjV/result.txt`。

`pnpm check:computer` 本轮已通过原生、后台异常、Guide 与 SDK 阶段，随后在连续语音 Chromium 界面测试报 `Continuous controls timed out`，整套入口记为失败，未将专项通过当作完整通过。本轮未重跑 Windows 归档、真实供应商视觉准确率或实体设备矩阵。视觉复核要求复核期间画面稳定，动画、闪烁或内容变化会保持未验证，需重新观察或本机复核。

### P2 验证入口

```powershell
pnpm check:computer-native
pnpm typecheck
pnpm lint
pnpm exec vitest run --config src/main/vitest.config.ts
pnpm check:computer
```

原生 fixture 实际验证 UIA 替换/读回、Unicode 插入、Home/Shift+End 选区快捷键、点击/双击/滚动、动作去重、阻塞工作线程中的外部鼠标接管与独立停止，以及强退 helper 后实际 Shift 松开。Ctrl+A 在经典 Win32 EDIT 中没有选区语义，不能把事件已发送等同于控件响应。注入 Esc 不触发物理全局热键。固定 Shift-hold 探针只有显式 fixture 标记、同目录 EXE 和窗口类校验通过后可用，不属于会话协议。

SDK 验证使用真实宿主和会话 Runtime、本机固定模型，完成观察→中英文输入→恰好一次按钮调用→新证据验证，并检查只读演示、远程/未知来源拒绝、隐藏撤销和 JSONL。Chromium 挂载真实顶栏、管理面板和动作确认，验证中英文、模式同意清除、默认拒绝、完整参数、确认身份及停止撤窗。合成麦克风与本机 multipart 服务仍仅验证原 P0 编码/传输链路。`--observe-only` 跳过真实输入，只运行 SDK 观察/演示及模拟确认界面，不会向目标应用发送动作。

基础真实模型联调使用显式入口，自动审批仅限专用 fixture 的两步固定动作：Name 字段替换为 `PiDesk 中文 English P2`，再点击一次 Press me。其他动作拒绝，工具数和时间有上限。只复制所选凭据到临时档案，不修改默认账号、不继承全局扩展，测试后清理；供应商原始诊断不进入输出。原生独立输入探针由上面的命令单独验证。

```powershell
node scripts/computerUse/check.ts --live-newapi 688 gpt-6.1-sol
node scripts/computerUse/check.ts --packaged temp/computer-p2-win/win-unpacked --live-newapi 688 gpt-6.1-sol
```

2026-12-31，`688 / gpt-6.1-sol` 已在开发态及已有的 `temp/computer-p2-win/win-unpacked` Windows 归档通过真实供应商闭环：SDK 观察、中英文 UIA 替换、恰好一次原生按钮回执、`computer_finish` 独立新捕获并返回 `verified`，以及 JSONL 图像留存和密码值排除。测试只使用所选凭据的隔离副本，未切换用户默认账号。此前 `xingchi / gpt-6.1-sol` 的模型目录读取成功、实际请求 HTTP 403 保留为该凭据的历史失败结果。

688 联调的前两轮分别停在工具错误和最终状态断言。复核发现完成工具把 JSON 放在文本块中返回，验证脚本对整个结果再次序列化后搜索状态会因引号转义而误判；现已解析工具文本 JSON 并核对 `kind: finish` 和 `status: verified`，提示词也明确要求调用完成工具。失败输出细分工具、受限错误码、未调用完成工具、结果格式及未验证状态，仍不输出供应商原始诊断。修正后上述两条命令均完整通过；这些样本不用于估算成功率。

### 复杂任务：差旅报销核对

```powershell
node scripts/computerUse/check.ts --live-task reconciliation --live-newapi 688 gpt-6.1-sol
```

此入口启动专用原生窗口 `PiDesk Expense Reconciliation`，复用真实 SDK Runtime、生产宿主与 helper。模型先从窗口读取票据和规则，自行计算并填写九个字段，包括餐费限额、个人软件费用剔除及预支款抵扣；复核草稿后读取新出现的酒店发票更正，修改受影响金额和审批路线，通过 Memo 的 End 快捷键与 Unicode 插入追加中英文说明，最后仅提交一次，并调用 `computer_finish` 独立取证。提示词不提供票据数值或计算答案。自动审批仅限该窗口的指定控件、输入格式和复核/提交顺序，由原生窗口回执及独立算式核对结果；生产任务预算保持不变；按 161 在本次共享内自动执行，精确动作范围由测试后端派发前限制。

2026-12-31，`688 / gpt-6.1-sol` 在开发态通过：16 次确认动作、21 次工具调用，耗时 108.6 秒；酒店费用由 1284.00 元改为 856.00 元，实付由 1597.00 元改为 1169.00 元，审批路线由 Finance 改为 Manager。中英文备注保留原文并追加更正说明，原生窗口只收到一次最终提交；每次动作均核对执行回执和动作后新捕获，最终状态为 `verified`，JSONL 图像检查通过。凭证、模型、认证与默认设置文件均与测试前一致。

本次证据保存在 [任务报告](../../artifacts/computer-reconciliation/development-N4p9qc/report.md)、[结构化结果](../../artifacts/computer-reconciliation/development-N4p9qc/result.json) 和 [最终截图](../../artifacts/computer-reconciliation/development-N4p9qc/final.jpg)。本轮还通过原生 fmt/Clippy/8 项 Rust 测试/release 构建、TypeScript 和四份变更脚本的 Biome 检查，完整入口的后续本机 SDK、合成麦克风及 Chromium 确认界面回归通过。复杂任务本次只验证开发态专用窗口，未复验归档中的复杂任务，也不扩大为记事本、浏览器或硬件条件矩阵的验收结论。

### 普通应用验证

普通应用验收使用明确选定的、可丢弃的标准计算器窗口。先启动测试计算器，选其顶层窗口 PID/HWND（UWP 的顶层可能属于 ApplicationFrameHost）：

```powershell
node scripts/computerUse/applicationCheck.ts --calculator-window <窗口所属PID> <HWND>
```

脚本只允许清除、2、加、3、等于五个 UIA 操作，每步经过宿主确认并取得新截图，最终独立验证 2 + 3 = 5；不会自动选择或关闭其他应用。本轮已在真实计算器 DPI 144（150%）通过该验证；专用 fixture DPI 96 已通过输入、外部接管、独立停止和 helper 强退释放。一次停止样本约 1ms，不构成延迟保证。

P2 归档验证沿用下方 `--packaged` 入口，可将输出目录改为 `temp/computer-p2-win`。资源只分发 helper 与许可，不含 fixture、源码和工具链；守护进程复用 helper。P0 的历史归档通过不能替代本轮 P2 校验，最终复验结果见[规划 151 的实施记录](../../docs/design/151-Freefall核心能力迁移规划.md)。

本轮最终复验已通过：原生格式/Clippy/8 项 Rust 测试/release 构建，TypeScript，Biome（47 条既有警告、9 条提示，无错误），54 项相关 Vitest，以及 `pnpm build`。确认超时、迟到批准、成功输入后取证失败不重放、第 32 次动作后的结果验证都有断言覆盖。fixture 创建时为 Name 设置初始焦点，已聚焦控件不重复 SetFocus；运行中的前台/焦点变化仍直接拒绝，不自动重试输入。

本轮 Windows 归档使用独立目录生成，以下验证均已通过，未安装或发布：

```powershell
pnpm exec electron-builder --win --x64 --dir --publish=never --config.directories.output=temp/computer-p2-win
node scripts/computerUse/check.ts
node scripts/computerUse/check.ts --packaged temp/computer-p2-win/win-unpacked
node scripts/agentRuntime/check.ts
node scripts/agentRuntime/check.ts --packaged temp/computer-p2-win/win-unpacked
```

Computer Use 的开发态及归档均通过原生输入/停止/释放、真实 SDK 本机模型闭环、JSONL 和 Chromium 确认界面；现有 SDK 内核回归同时覆盖定时任务、远程 v2 桥、模拟 OAuth 续期、模型切换、压缩及历史重开。后续使用 688 的真实供应商复验也已在两种环境通过，具体范围及此前 xingchi 的 403 结果见上方联调记录。

### 物理键鼠、锁屏与显示布局矩阵

```powershell
node scripts/computerUse/matrixCheck.ts --automatic
node scripts/computerUse/matrixCheck.ts --interactive
```

`matrixCheck.ts` 创建独立 Electron 档案和专用原生窗口 `PiDesk Hardware Matrix`，不读取模型凭证，也不发模型请求。会话身份和模型可用性由确定性测试绑定提供；窗口授权、逐步校验、观察与自动执行、撤权及锁屏监听复用生产 `ComputerHost` / `TaskBroker` / helper。只有这个开发用 fixture 接受受限的布局/阶段控制命令，不增加生产协议或工具。结构化结果、时序、Markdown 报告和专用窗口截图保存在 `artifacts/computer-matrix/` 的每次运行目录。

自动项以原生物理像素枚举当前显示器，在每个可用工作区内放置专用窗口，执行中英文 UIA 替换与真实指针坐标动作，由控件独立统计指针回执；随后移动和缩放窗口，确认旧观察动作被拒绝，最小化后再次拒绝，按钮回执须保持不变。没有实际副屏、负坐标布局或不同 DPI 时分别记录 `unavailable`，不创建虚拟布局来替代硬件验收。

交互项需要本机用户逐项点击测试窗口的“开始”，按 ARMED 提示实际移动鼠标、按 F8、在 500ms 内按两次 Esc。fixture 只记录指定物理事件的种类、非注入标记和时间，不记录普通键内容；与生产 helper 的 takeover/stopped、宿主撤权、待确认动作取消及迟到确认拒绝交叉核对。开始操作超时保留 `pending`，后续人工阶段跳过。

锁屏项只有 `--interactive` 且本机用户在锁屏阶段点击“开始”后才允许调用一次 `LockWorkStation`；需要用户手动解锁。检查实际 Electron lock-screen/unlock-screen 事件、生产 helper 退出、待确认动作取消、旧授权不自动恢复以及按钮零调用。固定 Shift-hold 使用独立且受限的 fixture helper，在锁屏通知时终止，通过仅释放守护进程清理，解锁后由 OS 状态核对 Shift 已松开；此项不等同于锁定安全桌面上的输入可用性。锁屏期间只等待系统事件，不捕获或操作登录界面。实际休眠/恢复单独保持待验收。

2026-12-31 自动实测：Windows 11 Pro 10.0.26300，仅一块活动屏幕，原生 2560×1600、DPI 144（150%），Electron 逻辑尺寸 1707×1067。坐标输入映射（两次独立指针回执）、中英文读回、窗口移动/缩放后的旧观察拒绝和最小化保护通过，旧观察/最小化按钮调用为零。结果见 [自动矩阵报告](../../artifacts/computer-matrix/automatic-wJwQjP/report.md)；首次联调修正的是验收壳首次加载后尚未显式 show 的前置条件，没有放宽生产可见性校验。

同日已实际启动一次 `--interactive`，两组自动项再次通过；物理鼠标阶段等待 90 秒未收到本机“开始”，该项及后续物理键盘、双 Esc、锁屏阶段均保留 `pending` 并退出，没有执行锁屏或产生物理事件证据。完整结果见 [交互尝试报告](../../artifacts/computer-matrix/interactive-y5QPgx/report.md)：2 组通过、0 组失败、8 项待验收/条件不足。原生 fmt/Clippy/8 项测试/release 构建、两份验收脚本的 TypeScript/Biome 检查通过；尚未取得人工项通过结果，不以脚本实现或编译通过替代。

剩余真机门槛：物理键鼠接管与双 Esc、真实 UIA 永久挂起、锁屏/休眠中的动作与释放、进程树整组终止、负坐标实屏/混合 DPI/同进程 HWND 重用、更多普通应用（记事本/浏览器）、Windows 10/11 完整矩阵、干净机与 NSIS 安装升级。外部注入鼠标和 Shift 状态探针不能替代硬件矩阵。全局按键录音、转写绑定桌面任务及快捷键配置的后续实现范围见本文 P3 节；实体键盘/麦克风联合验收仍待完成。

## P0/P1 历史记录

状态：P0 首批实现，尚未完成 P0 全部验收。桌面操作与按键说话仍需整体通过规划 151 的首期门槛。本文只描述当前源码的原型，不表示已发布的用户功能。

## 会话顶栏承接与入口回归（规划 152，2026-12-31）

当前工作区已移除输入栏的“桌面观察与演示”按钮、共享状态与停止按钮，由会话顶栏承接，空白会话也能进入。`ComputerControlPanel` 单独保留窗口选择、共享告知、明确授权、状态、演示步骤与停止操作；Computer Use 设置、工具、宿主服务、IPC、原生 helper 和构建分发均保留。151 的桌面执行与按键说话首期仍未宣布完成。

本次开发态回归使用：

```powershell
pnpm typecheck
pnpm lint
pnpm build
pnpm exec vitest run --config src/main/vitest.config.ts computer nativeComputerTasks promptOrigin desktopPrivacy settingsSync
node scripts/computerUse/check.ts --observe-only
```

以上均通过，相关 Vitest 为 7 个文件、50 项测试。现有 Chromium 脚本挂载真实顶栏、输入工具栏与管理面板，验证中英文输入栏无桌面控件、首次会话可达、明确同意、状态与停止、迟到快照/取消、输入框重建不终止共享、侧栏布局以及切换会话/页面清理。真实 SDK 仍注册 `computer_observe` / `computer_demo_step`，验证只读截图、JSONL、演示不注入输入、远程与未知来源拒绝、隐藏窗口撤销，并保留合成麦克风与本机转写 fixture。

`--observe-only` 仅跳过原生输入 fixture 校验，仍会启动专用 fixture 窗口完成观察/演示验证；不向普通应用注入输入。本次未重跑解包/安装产物、物理双 Esc、全局快捷键或真实麦克风。下文原 P0 记录中的“当前”保留为该阶段历史，不覆盖本节的工作区状态；未完成的整体验收仍须继续。

## P0 历史落点

| 模块 | 已实现内容 |
| --- | --- |
| native/computer-windows | 独立 Rust crate；单窗口 WGC 截图、D3D11 读回、WIC JPEG；PID 与进程创建时间及 HWND 归属；有界 UIA；密码子树在读取名称/值前跳过 |
| 同目录 hooks.rs | 独立 Windows 消息线程；Ctrl+Shift+Space 的按下/松开、自动重复过滤、双 Esc；仅上报受限信号，不传输普通键内容 |
| src/shared/computer | P0 私有 v1 协议、版本与能力握手、尺寸限制和几何映射 |
| src/main/computer | 四字节长度帧、主进程客户端、停止优先路径、超时结束 helper、迟到回执丢弃、开发与资源目录定位 |
| src/main/voice | 有界音频检查、OpenAI 兼容 multipart 转写、取消/超时、原会话片段绑定、仅一次投递与草稿分流 |
| src/renderer/services/voiceCapture.ts | 按需申请麦克风、实际 Opus WebM 编码、上限与释放、取消后迟到权限/编码结果丢弃 |
| scripts/buildComputer.ts | 固定 Cargo.lock 构建、原生检查、精确锁定依赖的许可文本汇总；CI 与现有打包入口均接入 |

原生来源固定为 Freefall 0.6.0 的 fa158a33c32015ba89e0bc81e23e38678ca09824。抽取与改写清单见 [NOTICE.md](../../native/computer-windows/NOTICE.md)。不依赖 Freefall 安装、Python、brain、模型账号或外部 Agent CLI；没有新增 npm 依赖。

当前应用没有注册 computer 工具、桌面共享授权或语音快捷键会话；helper 由验证入口按需启动，主应用正常启动不会启动它。另已实现应用级普通语音草稿输入、离线模型管理及本机 Whisper 服务，带独立设置、生产 IPC 和 NATIVE_CAPABILITIES 登记，验证见[语音输入说明](../voice/README.md)。P0 的进程/观察引用不等同于未来的桌面任务授权，不能直接暴露给 Runtime 或扩展。

## 运行

构建机需要 Windows x64、Node ≥ 22.19、pnpm、Rust 1.96.0/MSVC x64。Rust 精确版本与组件由 crate 内 rust-toolchain.toml 声明；用户机器只运行分发的 EXE。

```powershell
pnpm check:computer-native
pnpm typecheck
pnpm exec vitest run --config src/main/vitest.config.ts computer voice
pnpm check:computer
```

check:computer 会弹出专用 PiDesk Computer Fixture，并向其非密码字段输入固定的中英文样例、调用测试按钮。请在这几秒内保留测试窗口前台；焦点不属于测试窗口、用户持有修饰键或窗口退出时直接拒绝，不自动重试输入。其他应用不会成为输入目标。

后半段在独立 Electron 档案中使用 Chromium 的**合成麦克风**产生实际 Opus WebM，再上传到本机临时 HTTP 测试服务，由它返回固定转写文本。验证编码、multipart、可信顶层窗口麦克风权限、结束后撤权、取消和原会话草稿投递；不验证声音内容识别，也不访问付费或用户转写服务。原始音频和帧不写入文件或会话历史。

## 解包产物

```powershell
pnpm build
pnpm exec electron-builder --win --x64 --dir --publish=never '--config.directories.output=temp/computer-p0-win'
node scripts/computerUse/check.ts --packaged temp/computer-p0-win/win-unpacked
```

保留 release 中原有安装包；此入口只生成独立的解包目录，不安装或升级应用。产物的 resources/computer 只包含 helper 与 THIRD-PARTY-NOTICES.txt，不含 fixture、源码、Cargo 工具链或整个 Freefall workspace。

打包验证先从实际资源路径启动默认只读 helper，再将同一份 EXE 与开发 fixture 复制到独立临时目录验证输入；不把 fixture 放回产物。随后复制真实应用壳，在仓库外从归档加载主进程模块，验证资源定位及合成麦克风链路。测试结束清理独立档案，不修改用户配置。

## 已执行与待验收

2026-12-31，本机 Windows 10.0.26300 的当前桌面条件下：

- Rust fmt、Clippy（告警视为失败）、6 项原生测试与 release 构建已通过。
- 主进程与共享逻辑 1837 项通过，4 项按既有条件跳过；其中新增 12 项覆盖分帧、协议版本、取消、停止、超时、片段去重、草稿分流、音频限制和真实本机 multipart 请求。
- 开发态 fixture 已实际完成单窗口截图、UIA 密码字段排除、中英文 SendInput 与按钮 Invoke、步骤后新截图、无像素变化时的新捕获、过期进程身份/退出拒绝，以及阻塞 1.2 秒原生调用时的停止；一次停止回执样本为约 1ms，不作为延迟保证。曾遇到 focus_changed 拒绝，未绕过保护或自动重发。
- 开发态合成麦克风、Opus WebM、可信主窗口权限、取消、结束后撤权与本机转写请求已通过。
- 应用 typecheck、Biome（存在仓库既有告警）与构建已通过；解包产物已通过同组 fixture、真实资源定位和合成麦克风链路，输入测试使用与产物一致的 helper 副本和开发 fixture。当前实际验证的 fixture 为 DPI 96（100%）。
- 既有 SDK 的开发态与解包态离线回归已通过，包括模型凭据、任务调度、Mobile v2、OAuth 续期、模型切换、压缩和重开。

尚未验收，不能据此宣布 P0 或首期完成：

- 物理 Ctrl+Shift+Space 按下/松开与真实麦克风的连续流程，快捷键配置/冲突、系统休眠/锁屏与设备拔出。当前按键状态机经过原生纯测，不能替代实际物理按键验收。
- 本文的快捷键原型仍使用固定回复的本机服务；普通语音输入已另行验证 Whisper 中英文及 Parakeet/Canary 英文实际识别。物理麦克风质量、快捷键松开到转写的整段延迟和设备异常仍未验收，不能用合成样本替代。
- 全局任务锁、可信 prompt 来源贯穿排队/steer、Runtime 实例绑定与退出/重载仲裁、可见控制状态、风险确认、计划模式、用户接管、动作幂等与完成证据。这些在 P1/P2 接入之前仍不开放普通应用输入。
- 多 DPI、负坐标真屏幕、窗口移动/缩放/最小化/同进程 HWND 重用、UAC/管理员窗口、UIA 真挂起、独立输入释放与进程强退恢复。坐标纯测和阻塞调用模拟不能代替这些真机条件。
- Windows 10/11 的完整矩阵、无开发工具干净机、NSIS 安装/升级、CPU/内存/延迟基线与最终预算；已通过的解包验证不等同于 P4。
- 桌面共享设置、未来云 STT 的加密凭据、首次共享及选帧进入 JSONL 的告知、远程历史图像隔离、桌面能力登记和整体验收；已实现的普通语音输入只使用本机引擎或服务，不持有云 STT 凭据。

P0 helper 的停止通道不依赖 STT 返回；当前只在专用 fixture 中注入成对的 Unicode 事件，不承诺强杀进程后能清理任意持续按键。当前预算为原型上限，须在上述实际测量后冻结。
