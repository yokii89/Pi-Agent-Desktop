# 移除前的预热测量口径（历史存档）

> 适用范围：2027-01-01 移除自动预热之前的实现。以下开关、诊断、脚本和命令只记录当时环境，当前版本已删除，不能直接复跑。当前回归入口见 [README](./README.md)，测量结论与原始结果见 [RESULTS](./RESULTS.md)。

# 自动预热与页面等待时间

本套件只测量，不修改预热延迟、额度、回收、模式切换或发送策略。复用仓库已有 TypeScript、Vite、Electron、Pi SDK 和本机 SSE 验证方式，无新增依赖。

本机已完成的 120 次正式样本、等待时间比较与资源成本见 [2027-01-01 实测结果](./RESULTS.md)。

## 运行

在仓库根目录运行，测试会打开专用 PiDesk 窗口。测量期间请保持测试窗口可见，不最小化、遮挡或操作它。可以使用另一块屏幕做其他工作。

~~~powershell
# 默认：2 个场景 × 6 个条件 × 5 轮，共 60 次独立应用启动
pnpm bench:prefetch

# 补充测量可见思考正文：在本轮思考头出现后实际点击展开
pnpm bench:prefetch --thinking expand

# 已有同一源码的本套件构建时复用；指纹不匹配会拒绝运行
pnpm bench:prefetch --reuse-build --runs 5 --thinking expand

# 调试单个条件；1 轮只能用于链路验证
pnpm bench:prefetch --runs 1 --scenario history --prefetch on --dwell 500

# 校验归因和跨进程时间换算中的负例
node scripts/sessionPrefetch/verify.ts
~~~

默认输出到 artifacts/session-prefetch/时间戳/，也可用 --output 指定新的目录。已有 results.json 的目录拒绝覆盖。结果包含 report.md、results.json、逐轮 trials.csv，以及每次的原始 result.json、host.log、计时结束后生成的 complete.png。失败保留 failure.png 和页面文本，不静默删样本。

参数：--runs 为 1～30，默认 5；--thinking 为 collapsed 或 expand；--scenario 为 new 或 history；--prefetch 为 on、off 或 both；--dwell 接受逗号分隔的 0、500、1000、3000、5000；关闭组固定立即发送。筛选仅用于调试，正式比较应保留全部场景和条件。至少重复 5 轮后再看中位数；5 轮的 p95 实际接近最大值，不能当作稳定尾延迟。

构建使用现有 SDK tsc、主进程 tsc 和真实 vite.config.ts 的生产构建。--reuse-build 比较源码和构建配置指纹；每次报告另存实际产物指纹。不会启动 pnpm dev，不依赖热更新，也不覆盖 release/。

## 场景和隔离

每次试验启动全新 Electron 进程，使用一次性的 userData、PI_CODING_AGENT_DIR、工作目录与环境。实际主进程入口、主窗口、preload、完整 App、通知链路、Runtime 和 SDK 均来自仓库构建。测试预加载和 IPC 只由临时宿主注册，不进入产品。

应用可交互后先实际点击 MCP 页面，再点击新建任务或固定历史条目作为打开页面的起点。历史包含 8 轮已完成对话，整个试验开始时必须没有存活 Runtime；不通过启动函数建立测试会话。这样比较的是已启动应用中打开页面到发送的等待，不包含 Electron 可执行文件启动、登录或启动动画时间。

6 个条件分别为：关闭预热立即发送；开启预热立即发送；开启后停留 0.5、1、3、5 秒发送。停留从真实打开点击开始计算。立即发送仍须等输入栏可见可用、真实输入文本及按钮启用，不能假定为精确 0ms。每轮记录 actualDwellMs，可检查输入与自动化开销。

发送使用原生鼠标事件和 webContents.insertText，既不直接调用 sessionStore.send，也不绕过页面处理器。沿用产品的 350ms 打开停留和 2500ms 弱信号延迟。历史恢复、主进程默认模型对齐、输入受理、事件合批和 React 渲染均照常执行。

保留默认内置能力和英文界面；仅关闭启动动画、提示音、托盘与空闲回收等试验干扰。不会读取或复制个人凭据、全局扩展及正式会话，不访问付费模型。固定种子 20270101 每轮洗牌条件，防止永远先测冷启动再测预热。不同进程仍共享 OS 文件缓存，因此结论是应用冷 Runtime、系统缓存逐渐变热时的比较。

## 模型与界面口径

复用真实 SDK 的 openai-completions 适配器，请求只发到本机字面量 127.0.0.1 的临时端口。服务检查本轮唯一关联 ID，历史场景还检查请求包含已保存的旧回答；重复请求、重试或额外模型循环会让试验失败。固定响应在受请求后 80ms 输出思考、240ms 输出正文、400ms 完成。报告也保留服务实际发出时间，以检查定时抖动。这隔离了供应商与网络噪声，但不能代表真实模型的思考速度、网络 TTFT 或生产绝对耗时。

页面可用和所有可见阶段均在同一个 Renderer performance.now 时钟计时。界面观察要求元素通过可见性、透明度、视口和命中检查；正文还检查实际文字 Range。本轮助手 ID 必须不同于打开时全部历史助手 ID，并含本轮唯一响应标记。用户气泡、旧消息、工具行、启动提示和运行状态均不能通过正文判定。

DOM 满足条件后，还要求跨过一帧与帧后任务，并再次复核，避免把 React 提交误记为已显示。这是 Chromium 已有绘制机会的保守上界，有帧级分辨率；没有宣称测到显示器扫描或人的感知时刻。窗口变成 hidden 会让样本失败。完成截图在计时后生成，不增加被测流中的截图开销。

| 指标 | 终点 |
|---|---|
| inputUsableMs | 输入栏在新页面可见、contenteditable 且经过绘制机会 |
| sendToRuntimeReadyMs | 实际消费的 Runtime 通过主进程 ready barrier；点击前已就绪记 0 |
| sendToAcceptedMs | 真实输入的 accepted 活动且 disposition 为 started，保留 inputId |
| sendToThinkingIndicatorMs | 本轮思考折叠头实际可见；单列，不当作思考正文 |
| sendToVisibleThinkingMs | 本轮思考正文标记在视口中实际可见 |
| sendToVisibleAnswerMs | 本轮助手回答正文标记在视口中实际可见 |
| sendToCompleteMs | 完整本轮正文、本轮完成页脚可见，按钮退出 Stop 语义并经过绘制机会；图标形变可能在此后收尾 |
| openToCompleteMs | 包括用户停留/输入在内的打开至完成总耗时 |

默认 collapsed 保持产品交互，思考正文通常没有显示，字段为 null，报告为 N/A，原因明确记录。expand 在本轮思考头可见后以原生点击展开，正文等待包含该点击和现有展开动画。两种运行方式不能混组汇总；默认一份报告只对应一种方式。

Runtime 就绪、受理和资源采样来自主进程单调时钟。测试前后各做 9 次 IPC 时钟往返，取最小 RTT 的中点偏移，并在两端之间插值。每轮保留原始时间、偏移、半 RTT 不确定性与漂移；不直接相减两个进程的 performance.now。校准误差加漂移达到 10ms 即失败。界面等待不使用主进程收到 message_update 或 message_end 的时刻。

## 预热归因和资源

trialId 贯穿页面标记、hintId、Runtime sessionId 和真实 prompt inputId。只读诊断旁路位于 src/main/session/prefetchDiagnostics.ts，无常驻日志、磁盘或 IPC；无人订阅时不读时钟，观察者异常不影响会话。

每次归因以真正受理本轮输入的进程为准：

- hit-ready：该进程由预热创建，且点击发送前已就绪。
- waited-inflight：实际复用该预热进程，点击后仍等它启动完成。
- cold：发送走显式冷启动，即便设置开启也归为冷启动。

同时记录点击时进程 absent、starting 或 ready，以及通知、排程、尝试、失败、完成和跳过/取消原因。原因涵盖关闭、无目标、已运行、额度不足、系统繁忙、被新 hint 覆盖和设置撤销。发送抢在 350ms 前时，显式启动可能令稍后预热检查以 already-running 跳过；这不算命中。发送前后的弱信号和原始打开 hint 分开归因。

复用 app.getAppMetrics 和会话 PID，以 100ms 间隔采样本测试应用全部进程数量、工作集和私有内存，同时匹配所属 Runtime。打开和实际发送附近另外同步采样。报告提供发送前预热 Runtime 数量、内存、启动耗时、峰值及提前驻留 MiB·s/进程秒。运行后阶段的冷启动 Runtime 也被采样，便于区分最终成本与提前占用成本。

Windows Electron 内存数值从 KiB 换算为 MiB。工作集相加会重复统计共享页；私有内存更适合比较提交成本。峰值是采样峰值，100ms 内的短峰可能遗漏。提前驻留积分使用采样梯形近似，原始数据全部保留，不能当作精确电量或 CPU 成本。总内存还受 Renderer、GPU 和系统缓存影响，不把它们全部算作预热 Runtime。

## 验证

~~~powershell
pnpm typecheck
pnpm exec biome check scripts/sessionPrefetch src/main/session/prefetchDiagnostics.ts src/main/session/prefetchDiagnostics.test.ts src/main/session/speculativePrefetch.ts src/main/session/runtimeCoordinator.ts
pnpm exec vitest run --config src/main/vitest.config.ts session/prefetchDiagnostics.test.ts session/prefetchPolicy.test.ts session/runtimeCoordinator.lifecycle.test.ts session/sessionIpc.test.ts
node scripts/sessionPrefetch/verify.ts
~~~

本套件验证开发工作区的生产构建完整 UI，不把它宣称为 NSIS 安装或独立 Windows 归档验收。真实供应商、第三方扩展组合、长历史、大量后台会话与不同硬件负载应另用明确配置采样；本次不调整预热策略。
