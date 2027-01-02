# PiDesk 内置 SDK：运行与验证

PiDesk 使用官方 Pi SDK。以下是本分支的实现和验收范围，不代表已发布的安装包。

## Guide 移除后的开发态与归档回归（2027-01-02）

Computer Use 的 Guide 工具、私有反馈命令和专用 SDK steer 路径已删除；普通输入来源验证、工具取消与 Runtime 退出行为保持。开发态 `pnpm check:agent-runtime` 及当前 Windows 解包归档均通过 SDK MCP／包管理／Worker、隔离 NewAPI 凭据目录、调度、Mobile v2、OAuth 续期、模型切换、压缩和重开，[开发态日志](../../temp/guide-cleanup-runtime.log)、[归档日志](../../temp/guide-cleanup-runtime-packaged.log)。全量 `pnpm test:view`、构建与开发态完整 Computer Use 通过；归档语音也通过。归档位于 `temp/guide-cleanup-win/win-unpacked`，未生成或安装 NSIS。归档完整 Computer Use 的 `focus_changed` 失败及独立桌面 SDK 轮次超时仍保留，独立 Runtime 成功不覆盖这些失败；证据及实体设备待验范围见 [桌面验证说明](../computerUse/README.md)。

## 运行边界

- 唯一会话引擎是内置的 `@earendil-works/pi-coding-agent@1.10.0`。`src/main/agent/` 只读包版本并创建 Electron `utilityProcess`；只有 `src/runtime/` 运行 SDK 和扩展。`tsc` 使用 NodeNext 保留原生 ESM `import()`。HTML 导出和 MCP 连接器依赖包内模块，集中在 `src/runtime/sdkInternals.ts`，随 SDK 版本一起验收。
- `src/shared/agent/protocol.ts` 定义单实例消息。会话、模型短连、设置 Worker 和一次性任务的目标在启动时绑定，不能在会话里随意调用包管理或切换到其它文件。`preflightResult` 只表示提示词受理，`agent_settled` 才表示不再自动继续。`ctx.mode` 和输入来源仍标记为 `rpc`，供已有非 TUI 扩展判断宿主，并非走 CLI 通信。
- 会话仍使用 Pi 原生目录、模型凭据和 JSONL。按 Pi 信任记录及全局默认策略加载项目资源，未知项目不主动授信。手动 MCP 探测只读取有明确信任记录的项目配置。全局包管理不读取项目自定义的包管理命令。进程隔离不是权限沙箱。
- 冷导出使用临时快照，避免 SDK 在导出旧历史时原地迁移源文件。扩展包安装和卸载共用写入锁，任务停止后再解锁。设置 Worker 只加载显式启用的 worker-safe 入口，使用内存会话，不提供会话工具。
- 外部 Pi CLI 启动器与 RPC 对照驱动已移除，旧的可执行路径设置不再生效。SDK 启动失败时报告错误，不切换后端、不重发提示词。Git、包管理器、Bash 和 MCP 服务程序仍按需由用户提供。

## 内置能力分级验证

`src/shared/nativeFeatures.ts` 是内置能力分级的共享目录。Telegram、NewAPI 配置与模型目录由主进程服务管理；会话任务服务由 `openRuntime` 持有，托管于会话隔离进程并跨扩展重载复用；SDK 工具与控制适配器仍留在 `src/runtime/native/`。计划文件与模式控制使用同一开关，任务服务不等同于额外的 OS 进程。技能由 Pi 原生机制加载，应用不再提供内置技能管理或分发预置技能包。

```powershell
pnpm exec vitest run --config src/main/vitest.config.ts extension/newapi/service.test.ts session/piAuth.test.ts session/nativeRuntimeLifecycle.test.ts session/nativeTaskServices.test.ts session/nativeBackgroundServices.test.ts session/nativeAgentExecution.test.ts session/nativeAgentTools.test.ts
pnpm run build:view-sdk
pnpm exec tsc -p tsconfig.main.json
node scripts/agentRuntime/check.ts --native
```

纯逻辑测试覆盖 NewAPI 同端点/凭据并发发现合并、缓存写入与清理顺序、隔离凭据、服务复用及异常关闭、并发计划文件不覆盖、重载期间 Bash 输出与通知保留、子代理结果只投递到当前绑定以及退出取消；旧版技能管理开关会被忽略且不影响其他内置偏好。`--native` 使用内置能力与本机回环模型，不加载外部扩展、不访问付费模型；其中真实执行 NewAPI 登录、结构化提问、计划门禁、子代理、并行工作流与扩展重载，确认用户技能仍由 Pi 加载，已移除的技能管理命令和预置技能不会出现，检查图片生成工具与命令已移除，并检查运行中的 Bash 作业与子代理结果在重载后仍可使用。随后验证 Windows 进程归属、停止与重启后的孤儿作业恢复。需已安装 Git Bash，非默认位置使用 `PIDESK_TEST_BASH`。

NewAPI 缓存失效统一通过应用服务排队，纯逻辑测试验证清理后迟到的目录成功/失败响应不会覆盖新缓存。Runtime 生命周期用例另验证模型短连和设置 Worker 不创建任务作用域，用户会话按父会话中断、任务排空、SDK 释放的顺序幂等退出，任一步骤失败后仍完成后续清理，并保留同时发生的所有清理错误。会话构造失败时排空任务、结算已建立服务的凭据写入并刷新设置；扩展初次绑定失败时释放整个 Runtime，清理失败不覆盖原始启动错误。模型短连同样幂等结算凭据写入并刷新设置。

Windows 归档构建后用 `node scripts/agentRuntime/check.ts --packaged <win-unpacked目录> --native` 复测。会话进程崩溃后的子代理恢复不在实现范围内；Bash 仍遵守既有孤儿作业和不可重接输出的约定。

子代理每个任务默认最多 100 轮，`max_turns` 可指定 1～100 的整数；一轮包含助手回复及该轮工具执行，第 100 轮正常给出最终答案仍算成功，需要继续调用工具或处理排队指令时才按耗尽结算。Explore、Plan 和后台任务只读；前台通用任务仅可通过父会话当前工具审核执行已启用的 edit/write。失败、停止及轮数耗尽返回错误状态并保留最近有正文的回复，退出结算前等待子会话工具排空。工作流保留输入顺序，逐项返回身份与状态，任意任务失败时整体标记错误，同时保留其它任务结果。新增纯逻辑测试覆盖这些边界，`--native` 另用真实 SDK 与本机模型验证默认轮数、供应商失败、工作流部分失败和工具循环耗尽。

后台子代理占用由会话任务作用域汇总，经 Runtime 状态的 `activeTaskCount` 上报，不改变父会话的 `isStreaming`。主进程自动空闲回收、设置中的空闲结束及手动压缩均复核该字段；缺省兼容既有状态，存在时只接受数字 0 作为无任务依据。`nativeAgentExecution`、`idleReclaim` 和 `disposeIdleSession` 用例覆盖占用与释放，`--native` 另验证真实后台任务阻止空闲结束、完成后唤醒父会话并释放占用。

## Windows 离线回归

在仓库根目录执行。构建依赖与 Electron 发行包需已安装或缓存；测试本身不需要外部 Pi、真实密钥和外网。

```powershell
pnpm typecheck
pnpm lint
pnpm test:view
pnpm check:agent-runtime

# 不覆盖 release/ 中的旧安装包
pnpm build
pnpm exec electron-builder --win --x64 --dir --publish=never -c.directories.output=temp/sdk-runtime-win
node scripts/agentRuntime/check.ts --packaged temp/sdk-runtime-win/win-unpacked
```

已有本次源码的 `pnpm dist` 产物时，可直接执行 `node scripts/agentRuntime/check.ts --packaged`（默认 `release/win-unpacked`）。发布工作流使用这条命令。不要把开发态或旧归档的结果当作本次打包验证。

若要保留已有的 `release/` 并同时生成 NSIS 试验包，在 `pnpm build` 后用以下命令替代上面的 `--dir` 构建。`pnpm dist` 会清空 `release/`，不要混用。

```powershell
pnpm run build:installer-helper
pnpm exec electron-builder --win --x64 --publish=never -c.directories.output=temp/sdk-verify-win
node scripts/agentRuntime/check.ts --packaged temp/sdk-verify-win/win-unpacked
pnpm check:installer-scope
```

`scripts/agentRuntime/check.ts` 生成临时 Electron 验证壳，隔离用户目录、项目目录及 PATH，使用本机回环 HTTP 服务。在打包模式下复制真实 EXE 和 asar 到仓库之外，从归档加载主进程模块、Runtime、SDK 和导出模板。验证壳不打入产品，不改动正式安装目录。这里验证的是归档内核链路，不是完整桌面 UI 或 NSIS 安装流程。

验收点：

- 默认版本和脱敏模型目录，实际 OpenAI 适配器对接离线流，读文件工具、提示词受理、确认框应答、排队、清队和中断。
- 原位重载新提示词、内置 MCP 命令、冷热 HTML 导出、旧历史只读导出、JSONL 分支、恢复和同文件复用。
- MCP 握手和工具枚举、单次并发探测、禁用项和配置错误、未受信项目跳过；全局/项目本地包安装和卸载、并发互斥、Worker 选择性加载与关闭。
- `continuitySmoke.ts` 用单独的临时档案和模拟 OAuth 提供商验证过期凭据续期、请求鉴权和写盘。切换模型与思考档位、连续两轮对话后手动压缩，销毁进程并恢复 JSONL；检查下一次模型请求确实含摘要和保留轮次，不再发送已压缩的原回复。
- 定时任务通过真实计时器冷启动、派发一次并在 `agent_settled` 后记录完成；`mobileSmoke.ts` 通过桌面 v2 桥验证创建、发送、重复操作去重、历史可见性、停止和撤权，不经过手机或中转服务。
- 主进程 Vitest 另测任务超时、失败、迟到结果、实际退出前保持锁，以及会话文件别名。

## Windows 可选专项

默认套件不运行本机第三方扩展。只传入可信的本地扩展源码目录，包含 `yoki-plan`、`pi-bash-jobs`、`pi-subagents`、`yoki-ask-user-question` 和 `yoki-skills`。需要已安装这些扩展的依赖以及 Git Bash（非默认路径通过 `PIDESK_TEST_BASH` 指定）。扩展执行真实代码，模型请求只使用回环服务。

```powershell
$packages = 'D:\path\to\MyPiExtension\packages'
node scripts/agentRuntime/check.ts --extensions $packages
node scripts/agentRuntime/check.ts --packaged temp/sdk-verify-win/win-unpacked --extensions $packages

# 默认跳过的 Windows 子进程跟踪和详情集成用例
$env:PIDESK_PROC_INTEGRATION = '1'
try {
  pnpm exec vitest run --config src/main/vitest.config.ts proc/processWatch.integration.test.ts proc/processDetail.integration.test.ts
} finally {
  Remove-Item Env:PIDESK_PROC_INTEGRATION
}
```

专项检查命令与技能发现、View 计划模式下阻止写入、子 Agent 的执行及结果回传、后台作业 PID 归属与登记落盘、空闲保护和停止。

`--extensions` 还会从同一临时档案启动两次 Electron 宿主。第一轮保留一个有超时上限的本地作业并退出；第二轮在系统枚举期间重开原 JSONL，验证新实例按 PID 和创建时间认领进程、作业保持 `orphaned` 且无虚构退出码、进程自然退出后解除空闲保护。Windows 上原 Bash 包装进程和实际工作进程的存活状态分别核对。这里不重接旧输出，也不代表安装版的完整交互验收。

## 发布前需单独确认

- 真实模型及供应商 OAuth 登录、续期与重启恢复。`--live-newapi` 是需明确授权的付费专项，只验证选定网关，不属于默认测试，也不能代替 OAuth 登录验收。
- 联网包安装/卸载、需要登录的 MCP 服务，及目标用户的扩展组合。
- 真机配对、经中转收发和断线恢复；桌面完整 UI、实际安装与升级，以及安装版退出时的保留作业选项。`check:installer-scope` 仅验证范围选择，不安装或卸载应用。
