# AGENTS.md — PiDesk 开发规范

本文件是 PiDesk 的开发约定。所有代码（包括 AI 生成的代码）必须遵守，避免实现不统一。

核心开发原则 本项目优先考虑长期可维护性，而不是用最少文件快速完成需求。 当“直接写进现有页面”和“创建职责清晰的新组件”都可以完成需求时，优先选择后者。 但不要过度组件化： 一个只有少量静态 DOM、没有独立职责、不会复用的 UI 片段，不需要单独创建组件。 判断组件边界的核心标准是“职责”，而不是代码行数。

## SDK 与界面扩展开发

后续新增或修改公开 SDK、View 协议、界面挂载点、静态贡献入口、扩展生命周期及宿主桥接时，开发前先明确契约、作用域、生命周期与兼容方案，交付时完成对应验证。仅增加类型或界面入口不视为完成能力开放；尚未实现的能力必须明确标注，不能作为现有 API 对外承诺。

## 桌面远程伴侣实现范围（2026-11）

桌面端远程控制面只支持 v2；v1 无使用者，直接删除实现、版本选择、旧凭证解析与迁移路径。远程能力统一使用 `src/shared/remote/` 的配对与业务协议，不并存旧的房间轮询协议或同名 `src/shared/remote.ts`。电脑凭证经 safeStorage 加密保存，邀请秘密只驻内存；用户可在设置中连接或暂停，重启后按现有授权协调恢复。本轮 v2 新配对在桌面明确批准后会授予全部已实现操作 scope 和全部桌面已配置项目；后续新增项目动态纳入，删除或替换项目会撤销 grant。项目访问仍由桌面核对实际配置、会话归属与每条操作状态，不开放任意文件系统或 IPC。既有 grant 按原范围有效，不因软件升级静默扩权。

远程用量优化以相邻 `Pi-Mobile/docs/14-relay-usage-optimization.md` 为契约：稳定 WSS 下通过 pairing_state 接收配对状态，不定时查询 /state；通过协商后的连接内重新认证更新 5 分钟短期凭证。手机正文只同步已完成并保存的消息/工具批次，状态通知独立；桌面本地实时渲染沿用现有规则。JSONL 仍是权威历史，工具组完成边界可从历史重建，失败/中断/退出结算后保留已保存结果。共享协议与主进程 Vitest 覆盖通知分类、完成边界、重复事件和续期/暂停竞态；不增加依赖或测试框架。

远程对话简化遵循相邻 `Pi-Mobile/docs/17-conversation-simplification.md`：内容模式与投影版本成对确认，分页/订阅/通知使用同一可见投影；纯工具落盘不触发简化正文或目录刷新，元数据分支切换需按可见历史复核。显式模式的旧历史入口也绑定游标身份，缺省完整模式保留旧游标。会话配置仅返回脱敏模型标签和有限思考档位；存活配置按运行实例与保存元数据缓存，配置/启动/退出事件失效并最多 30 秒兜底，未落盘新会话共用刷新规则；不因列表读取启动冷会话。

## 内置能力分级

- 分级契约集中在 `src/shared/nativeFeatures.ts` 的 `NATIVE_CAPABILITIES`；设置页按同一目录分组。层级表达职责与生命周期，不承诺每项服务独占一个 OS 进程。
- 应用级服务：Telegram 传输与授权、NewAPI 配置读取与模型发现/缓存由主进程持有；会话只注册调用这些服务的 SDK 适配器。主进程不得加载 Pi SDK。NewAPI 凭据只在主进程与对应 Runtime 间传递，不向渲染层开放；模型凭据探测使用宿主指定的隔离目录和环境。
- 已移除内置技能管理及其预置技能包，不再注册 `/skills` 或提供安装入口；Pi 原生技能加载、扩展页资源管理和用户已有技能继续沿用原机制，不自动删除用户技能文件。
- 会话任务服务：Bash 作业、子代理执行和计划文件写入由 `src/runtime/taskServices/` 承担，当前托管于所属会话的隔离 Runtime 进程。`SessionTaskScope` 由 `openRuntime` 创建，按需建立服务，跨扩展重载复用；扩展关闭只释放界面/消息绑定，不得关闭任务服务。
- 会话退出先中断父会话，再取消/等待子代理、完成已受理的计划写盘，最后释放 SDK 服务。Bash 保留既有退出策略与快照恢复，不承诺进程退出后继续收集输出。切页、关闭面板和扩展重载不结束后台任务。
- 工具注册、进度/结果回传、繁忙重试、结构化提问、计划模式门禁与并行工作流编排留在会话 Runtime；工作流调用子代理服务，前台子代理写入仍走父会话当前的工具审核。计划文件管理与计划模式共用既有 `plan` 开关。
- 同名扩展仍优先接管内置适配器；设置 Worker 与无会话的一次性任务不创建会话任务服务，模型短连只连接 NewAPI 应用服务。未实现 Runtime 崩溃后的子代理恢复，不得对外承诺。验证见 `scripts/agentRuntime/README.md`。

- 桌面任务完成复核：`computer_finish` 保留控件 `name` / `value` 精确检查与有界视觉／语义条件，支持 `checkpoint` 阶段检查及多目标条件。各阶段在会话 Runtime 通过当前已认证模型隔离复核，最终结合全部阶段检查原始完整目标；主进程不加载 SDK。所有已写窗口必须覆盖，接受前再次独立观察全部相关窗口；关闭、歧义、失败、超时或证据变化保持未验证。复核绑定原输入／Runtime／任务／实际工具调用与观察，新动作、换窗、暂停或生命周期变化废止在途结果。后台只用 UIA，不为复核获取截图；只读观察和文字建议不作为执行完成的证据。不确定结果不自动重放。阶段图片仅存于私有任务临时目录，结束及下次启动清理；有界活跃快照不累积截图。视觉模型判断不保证任意应用语义，动态界面须重新观察或本机复核。沿用私有桥接与 helper v2，无新增依赖或公开 SDK API，验证见 `scripts/computerUse/README.md`。

## 项目概述

PiDesk 是 [pi](https://github.com/earendil-works/pi) 的 Windows 桌面客户端，基于 Electron + React + TypeScript。

## 开发与热更新

开发入口是 **`pnpm dev`**（`scripts/dev.mjs`），一条命令覆盖三层热更新。**故意不引入 electron-vite / vite-plugin-electron**：它们会接管构建产物布局，而本项目主进程走 `tsc → dist/main`、渲染层走 `vite → dist/renderer`，为省一点编排把构建链路交出去不划算。因此仅用 Node 内置能力编排，**零新增依赖**。

链路与边界：

| 改动范围 | 生效方式 | 是否需要重启 |
|---------|---------|------------|
| `src/renderer/**` | Vite dev server 原生 HMR | 否（热替换模块） |
| `src/main/**`、`src/runtime/**`、`src/preload/**`、`src/shared/**` | tsc 增量编译 → 重启 Electron | 是（自动） |

- **dev/prod 分流靠环境变量**：`scripts/dev.mjs` 注入 `PIDESK_DEV_SERVER_URL`，`createMainWindow` 有值时 `loadURL` 并打开 detached DevTools，无值时 `loadFile(dist/renderer/index.html)`。用环境变量而不是 `app.isPackaged`，是为了让 `pnpm start`（本地跑构建产物）仍走 `loadFile`。**生产、打包行为不受影响。**
- **开发配置与安装版隔离**：未打包实例在加载其他应用模块前由 `src/main/appProfile.ts` 将 `userData` 改为默认目录加 `-development`，避免与运行中的安装版争抢单实例锁或互写配置；`pnpm dev` 与 `pnpm start` 共用该开发目录。显式传入 `--user-data-dir` 时保留指定目录，安装版路径不变。
- **端口不写死**：从 Vite 的 `resolvedUrls.local[0]` 取实际地址传给 Electron，5173 被占用自增端口也能工作。
- **开发态 CSP**：`src/renderer/index.html` 里的 CSP 是生产用的严格策略，由 `vite.config.ts` 的 `pidesk:dev-csp` 插件（`apply: "serve"`）在开发态替换为放宽版本——React Refresh 需要内联脚本，HMR 需要 `ws:`。**新增/收紧 CSP 指令时两边都要改**，否则开发态白屏、生产态放水。
- **主进程编译失败不重启**：保留当前实例并在终端报错，避免陷入「一改动就打开即崩」的循环。
- **watch 事件必须过 mtime 校验，不得直接信任**：Windows 递归 `fs.watch` 会在无任何源码写入时连发事件
  （`filename` 常为 `null`，杀软 / 索引器 / 目录元数据变动都可能触发）。`scripts/dev.mjs` 维护受监听
  目录 `.ts` 文件的 mtime 基线（`scripts/sourceChangeVerifier.mjs`），事件防抖后重扫比对，无差异一律
  忽略——**不要**拆掉校验回到「宁可多编译一次」，误重启会把运行中的会话连着 pi 子进程一起杀掉。
  编译 / 重启期间到达的变更先排队，编译结束后重新校验；基线只在确认要编译时前移，防止已确认的
  变更被新基线吞掉。
- **DevTools 自身报错在启动器层过滤**：自动打开的 detached DevTools 每次 attach 都会让 DevTools 前端报
  `Request Autofill.enable / Autofill.setAddresses failed`（Electron 未实现该 CDP 域，electron#41614 官方 wontfix）。
  这类日志由 Chromium 直接写 stderr，**不经过 `webContents` 的 `console-message`**，应用侧拦不住，
  因此由 `scripts/dev.mjs` 按行过滤（`scripts/devtools-noise-filter.mjs`，其余 stderr 一律原样透传）；
  需要看原始输出时设 `PIDESK_SHOW_DEVTOOLS_NOISE=1`。**不要用 `--log-level` 全局降级来消音**，那会连带吞掉 GPU 崩溃等真实诊断。
- **locale 对齐避免 `language-mismatch`**：Electron 只打包 en-US 的 DevTools 文案，进程 locale 为 zh-CN 时 DevTools 会刷
  `Unknown VE context: language-mismatch`。`scripts/dev.mjs` 默认给 Electron 加 `--lang=en-US` 从源头对齐；
  用户透传覆盖 `--lang` 时，上述噪声过滤器仍会兜底吃掉这条报错。
- `pnpm dev:renderer` 只起 Vite dev server、不拉 Electron，用于在纯浏览器里调渲染层。
- 关闭应用窗口即结束整条开发链路（dev server 一并关闭），要重开就再跑一次 `pnpm dev`。

## 技术栈（固定，不得擅自替换）

| 层 | 选型 | 说明 |
|----|------|------|
| 包管理器 | pnpm | 唯一包管理器，通过 `packageManager` 字段锁定版本；禁止使用 npm / yarn |
| 桌面框架 | Electron | 不要引入 Tauri / Wails / WebView2 原生壳 |
| 前端框架 | React 19 + JSX | 函数组件 + Hooks，禁止 class 组件 |
| 构建工具 | Vite | 渲染进程用 Vite；主进程用 tsc 编译 |
| 语言 | TypeScript（strict） | 应用业务与验证脚本使用 `.ts` / `.tsx`，禁止新增 JS；受限原生例外见下文 |
| 图标 | **Phosphor Icons（`@phosphor-icons/react`）** | UI 图标唯一图标库，见下文规范；文件类型 / 命令品牌图标与 AI 厂商品牌 logo 为资源型资产，分别见对应小节 |
| 样式 | CSS / CSS Modules | 暂不引入 Tailwind 等框架，如需变更先在本文件登记 |
| 代码质量 | Biome | 格式化 + Lint 一体，配置沿用 pi 仓库的 `biome.json`，禁止再引入 ESLint/Prettier |
| 测试 | vitest | 仅用于 `packages/view-sdk` 与可纯测的主进程协议逻辑（如 `viewHostProtocol`）；不引入渲染层测试框架 |
| pi 会话集成 | 内置官方 Pi SDK + Electron `utilityProcess` | 每个会话独立 Runtime，不启动外部 Pi CLI。渲染层**完全自研 UI**，禁止内嵌 pi TUI |
| 独立终端 | node-pty + @xterm/xterm | 用于中央工作区底部面板和右侧栏，两处共享实例、页签与输出；禁止用于 pi 会话 |
| 打包 | electron-builder | 仅针对 Windows：NSIS 安装包，配置进仓库（编排脚本 `scripts/package.mjs`，CI 分发见 `.github/workflows/release.yml`） |

任何新增依赖（运行时或开发时）必须先在此处登记用途，再安装。

- `native/computer-windows/` 是规划 151/153/162 的受限 Rust helper 例外：支持 Windows 应用窗口分页发现、逐目标捕获与 UIA、受限前台点击/双击/滚动/快捷键/Unicode 输入、接管/停止与独立仅释放守护进程；不加载 SDK、不持有模型/STT 凭据、不运行 shell、不监听网络。会话通过 `computer_windows` / `computer_select_window` 与原有 observe／locate／act／finish 工具复用 Pi SDK 循环。一次本机同意后，宿主根据原始本机输入建立任务并跨应用选择目标，逐动作核对 Runtime、live 权限、实际工具调用、目标身份、观察及执行代次，换窗不再确认。后台方式仍由本机选择，仅 UIA 读取、精确定位、Invoke 点击和可写 ValuePattern 全文替换，无截图/聚焦/窗口消息或 SendInput 回退。密码、管理员窗口、任意组合键、持续按住、后台坐标/插入/快捷键仍不开放。不确定结果先重新观察，不自动重放。
- 此 helper 使用 Rust/Cargo 1.96.0、MSVC x64 构建；用户不需要 Rust。直接 crate 精确固定 `windows = 0.62.2`（微软 Windows API 投影）、`serde = 1.0.229` / `serde_json = 1.0.154`（私有窄协议）、`base64 = 0.23.1`（有界 JPEG 传输），传递版本固定于 Cargo.lock。不得引入 Freefall 完整 workspace、Python、brain 或外部 Agent CLI。抽取代码的来源、修改和许可随 native 目录保留。
- 原生校验为 `pnpm check:computer-native`（Cargo 格式、测试与构建）和 `pnpm check:computer`（Windows fixture、真实 SDK 闭环与 Chromium 共享界面）；后者会操作专用测试窗口。`scripts/computerUse/applicationCheck.ts` 对明确选定的测试计算器验证普通应用闭环。已验证 helper 强退后的实际 Shift 松开；物理接管/双 Esc、锁屏/休眠、进程树整组终止、不同系统与显示布局、实体按键与真实麦克风的联合流程仍须按 `scripts/computerUse/README.md` 逐项验收，不以接口或单测替代真机结果，不宣称 P3 或规划 151 全部验收完成。
- 后台 UIA 默认验证只操作专用 Win32 标准控件 fixture；显式 `scripts/computerUse/backgroundApplicationsCheck.ts` 可新建字符映射表和 Chrome/Edge 隔离档案中的回环网页表单，分别核对失焦与遮挡。开发监测窗口仅绑定本轮启动且仍存活的进程及窗口，不接管已有窗口或默认浏览器档案；独立记录前台窗口、键盘焦点、光标、字段值和执行次数。异常入口 `backgroundFaultCheck.ts` 覆盖控件重建、退出、真实 UIA 调用阻塞及执行前撤权。Win32 Controls 等投影仅供 fixture 状态与只读监测，无新增 crate；fixture 不随产品分发。普通应用的值归一化、启动限制与未验收项必须随报告保留，不放宽产品授权或精确读回契约。
- Computer Use 当前契约以 [规划 162](./docs/design/162-桌面操作一次授权与跨应用长任务.md) 为准，替代 154／156／158／161 的单窗口任务授权及重复共享流程。首次本机同意按版本保存于当前设备配置，不进入设置同步；旧版 enabled 标记不自动视为新范围同意。设置保留总开关与重置授权入口。计划模式为 read，完全访问为 write，前后台 technique 独立；实际工具、计划门禁与已确认 live 模式共同约束权限。远程、计划调度和扩展生成输入不能建立本机桌面任务。无累计时长、动作、观察或传输次数预算；保留单次故障超时、观察时效和载荷边界。宿主快照只含累计计数与最近 50 步，原生请求用单调高水位，动作仅保存当前回执与指纹；缺少 `continuousDesktop` 能力的旧 helper 明确拒绝。无新增依赖或公开 SDK 权限 API。

- 顶栏“桌面操作”仅在存在存活任务时显示，在各页面保留紧凑状态、当前目标、继续及独立停止入口；空闲、停止和完成后收起，结果留在原会话。用户通过对话描述任务，由 AI 按需发现和选择窗口，不提供空闲导航或手动起始窗口入口，无重复长篇告知。首次同意由对话工具请求或设置触发，不依赖顶栏；前后台操作方式在设置的内置能力中选择，沿用当前应用运行期间的宿主偏好，切换仍暂停存活任务。切会话、关面板或缩至托盘保留逻辑任务，隐藏时必须具备独立托盘状态与停止入口，否则暂停。实体接管、访问模式/方式变化、锁屏/休眠、Renderer 重载或 helper 故障暂停输入，继续时更换执行代次并重新观察；停止、双 Esc、关闭总开关、Runtime 结束及真正退出终止旧执行权。停止或完成后的旧本机输入不能重新建立任务；下次新本机输入复用已保存同意。重置清除持久同意，保存成功才启用。实体设备及完整桌面矩阵仍须单独验收。

- 长任务呈现按 [规划 163](./docs/design/163-桌面长任务状态与结果体验.md)：原会话、顶栏详情和托盘显示真实状态及按窗口汇总的阶段结果，不推算完成百分比。暂停使显示检查失效，阶段检查只更新本次独立复核的窗口；最终成功仍走完整目标复核。快照只保留最近 50 个窗口结果及累计计数，最近 20 个会话的结束摘要仅驻本次应用内存；完成摘要随既有工具结果进入 JSONL。暂停、补充要求和界面任务控制绑定任务 ID 与原会话，托盘旧回调不得影响新任务。补充要求先暂停，明确结束旧执行后只追加原会话可编辑草稿，保留原目标并等待用户检查发送。查看历史或导航不启动任务、不继承执行权；无新增依赖、公开 SDK 或原生能力。

- 桌面教学使用自然语言回答，必要时复用计划模式下的只读观察与定位；用户自行操作。`computer_request_guide`、`computer_demo_step`、自动教学找窗和确认卡、原生标注与画面变化等待、连续语音定向反馈及专用 SDK steer 已于 2027-01-02 完整移除，不保留旧私有命令或兼容入口；规划 155／156 仅作历史记录。不得重新承诺专用引导入口或将建议视为操作验证。历史桌面证据仍由通用隐私分类保护，不因工具被删除而向远程开放。

- 任务窗口发现与切换按规划 162：同意后按需将应用名、窗口标题及临时引用提供给当前模型，PID/HWND/进程创建时间继续留在宿主。分页与过滤不限制经过的窗口总数，选中时重新核对身份；换窗清除旧观察、控件引用与在途复核。普通新窗口和模态框作为独立目标，不把旧坐标用于新窗。歧义时通过发现工具与任务信息澄清。窗口发现与选择由已授权任务内的模型工具承接，打开顶栏面板不读取窗口候选或预建任务。待首次同意、查找及存活任务共用全局占用位；取消和停止优先于迟到回包，同一输入拒绝后不重弹。

- 普通麦克风、连续语音和全局按住说话的不限时契约见 [160](./docs/design/160-不限时语音输入方案.md)，替代 157／159 的整次 30 秒／单句 25 秒结束、提前超限提示及主动关闭丢弃尾句行为。三种入口共用 16 kHz PCM AudioWorklet、有序确认、独立 Silero VAD 和应用级互斥；优先短停顿分段，持续说话以约 20 秒窗口识别，主机验证单调采样范围。默认输入逐段追加原草稿且不抢光标，结束后用户检查发送；连续模式以约 1.8 秒停顿合并一次表达，主动关闭后的尾字只保留原会话；全局按住说话松键后排空尾批，再统一复核原任务并至多提交一次。积压仅由主进程写入 userData/voice-pending-audio 随机临时文件，识别后删除；取消、退出及下次启动清理，不承诺介质级擦除或崩溃恢复。准备、采集失联、单次推理和尾批传输继续有独立故障超时；磁盘不足／缓存不可用必须停止并保留已识别文字。
- 连续语音的权限与 VAD 资产契约见 [157](./docs/design/157-连续语音与Guide反馈.md)：固定 SHA-256 的 643854 字节 MIT 检测权重随 assets/voice/vad 分发，来源与许可同目录保留；不新增依赖，STT 权重仍不入包。监听须本机明确开启，绑定原会话与 Runtime；普通忙碌只保留可见文字，不通过专用 SDK steer 插入反馈，不扩大桌面权限或跨已结算轮次续权。三种语音入口互斥，隐藏／切会话／失联等结束采集，迟到结果不得恢复；实体麦克风与普通应用联合验收单独记录。
- `sherpa-onnx-node@2.0.4`（runtime，精确版本）及其 Windows x64 N-API/ONNX Runtime 二进制：语音转写的应用级本地推理引擎，仅在按需启动的独立 utilityProcess 中加载，不在主进程、Renderer 或会话 Runtime 加载。Whisper small/turbo、Parakeet v3、Canary 180M 的 ONNX 导出由固定清单下载至 userData，逐文件校验长度与 SHA-256，模型不随安装包分发；引擎与模型许可、来源和改动保留于语音模块。取消/超时结束推理进程，空闲释放；不引入 Python 或 Freefall brain。原生 DLL/模块须解包，并验证开发态与 Windows 归档；不支持的模型/语言明确拒绝。
- NVIDIA 可选加速首版仅开放单独的 Whisper small NVIDIA 模型项；原 Whisper small 与既有默认值保持 CPU。GPU 模型和 sherpa-onnx 2.0.4 / ONNX Runtime 1.28.2 的 CUDA 12、cuDNN 9 Windows x64 运行库按固定来源、长度和 SHA-256 清单，在明确下载时安装到当前 userData 的受管模型目录，不增加 npm 依赖或系统 CUDA 安装，不把 GPU 运行库塞入基础安装包。复用随应用分发的同版本 N-API 适配器，在独立识别进程内加载隔离目录中的 GPU DLL；主进程、VAD、会话 Runtime 和 Renderer 不加载 GPU 推理库。Windows 系统 tar.exe 仅用于已校验固定归档的白名单文件解压，禁止任意路径或命令输入。识别阶段不下载、不将 CPU 回退冒充 GPU 成功；GPU 初始化在音频解码前独立确认，失败后等待旧进程退出，再使用应用自带 CPU 引擎与同一份已校验 FP32 模型自动转写，并明确提示本次使用 CPU；连续分段复用该进程并去重提示，不更改持久设置。取消、超时、完整性错误或已经开始的推理失败不自动重试，已有文字保留。取消、模型切换与 60 秒空闲继续等待原识别进程退出；可用显卡、实际性能、显存与 Windows 归档必须分别验证，未验证型号不作保证。
- 语音设置与模型管理为应用级服务；普通麦克风入口仍只返回可编辑草稿。默认关闭的全局按住说话在有效桌面任务存在时注册受限候选快捷键，原生 hook 只上报按下/松开/重复与独立片段代次。宿主锁定原会话、Runtime、任务、窗口与执行代次，松开后仅在原任务仍有效且会话空闲时按本机输入提交；忙碌、换窗、切会话或权限变化时保留原会话草稿，不排队/插队。执行中说话先暂停桌面输入，转写仅入原草稿，之后可检查并发送新本机指令，无需重新共享。主窗口及托盘显示状态并可独立取消，重载/隐藏/锁屏/休眠/设备失联取消采集；快捷键不授予桌面权限。实体键盘与麦克风联合验收仍未完成，验证见 `scripts/voice/README.md`。
- 本机 Whisper 模式只连接字面量回环地址，不使用代理、凭据或重定向；录音实际转换为单声道 PCM16 WAV。模型下载是明确操作，转写阶段不联网下载或回退云服务。全局说话复用同一转写服务和既有桌面共享授权链，无新依赖、云 STT 或公开 SDK。

- `typebox@1.3.27` 与 `@earendil-works/pi-ai@1.10.0`（Runtime，和内置 SDK 的传递依赖对齐）：分别用于原生工具参数 schema、可选的模型繁忙等待策略。仅会话 Runtime 加载，模型短连、一次性任务及设置 Worker 不注册桌面工具。桌面工具只复用仓库内的 `packages/view-sdk` 构建产物，不要求用户安装任何扩展。原生开关只控制内置实现；同名扩展由 SDK 的 replaceable 机制优先接管。

- `build/installer/` 的 `titlebar.cpp`、`wizard.cpp`、`controls.cpp` / `ui.h` / `titlebar.def` 是 NSIS 安装/卸载程序的原生代码例外：由 `scripts/build-installer-helper.ps1` 用本机安装的 Visual Studio C++ x86 工具链静态编译为临时 UI helper，负责非客户区标题栏、560×400 逻辑像素布局及原生控件的安装器配色。控件保留 Windows 类、焦点、键盘和可访问性语义；提权盾牌用系统图标，完成勾为原生状态装饰。只加载于 NSIS 安装器进程，不进入 PiDesk 应用，不引入运行时 DLL。打包入口 `pnpm dist` 会自动构建它。维护此 helper 时必须在无副作用预览 EXE 中检查双语页面、标题栏交互、详情折叠、实际进度、启动勾选、错误退出及升级跳页；不要改成应用依赖或额外运行时安装项。

- `patches/app-builder-lib@26.15.3.patch` 保留非静默 NSIS 安装的日志列表与当前文件状态；electron-builder 升级后须复核并同步更新该补丁，避免「详细信息」再次为空。
- `qrcode`、`@types/qrcode`（devDep，渲染层构建期）：手机配对邀请二维码本地生成；二维码秘密只在内存，不进入 URL、日志、剪贴板或持久设置。
- `src/shared/remote/` 作为 `@pidesk/remote-protocol` 零依赖源码包供相邻 Pi-Mobile 工程链接；桌面继续相对导入并由现有 tsc 编译，无新增主进程外部依赖。
- `ws`（runtime，主进程）与 `@types/ws`（dev）：v2 WSS 握手携带账号认证头，禁止重定向与压缩，限制帧大小。Auth0 PKCE 会话由主进程管理；access/refresh token 经 Electron `safeStorage` 加密保存，渲染进程只看到账号显示信息和登录阶段，不接触令牌、授权 URL 或 PKCE 材料。
- 远程控制面使用 Node 内置 fetch / WebSocket / crypto；Windows 电脑凭证经 Electron 41 safeStorage 加密后由 settings 模块原子保存到 userData。手机原生存储与扫码依赖、中转构建边界登记在 Pi-Mobile/AGENTS.md。
- 现有 vitest 纯逻辑测试扩展到 remote 配对授权、持久化失败与两端协调；不新增渲染测试框架。
- 远程账号登录、电脑登记、中转连接与手机授权分别建模（`shared/remoteDesktop`）。主进程持有可取消登录；面板重开通过快照恢复进度，取消与退出必须废止旧回调/令牌响应。电脑登记请求 ID 在 POST 前经 settings 模块持久化，重试不得换 ID。重置先停止本机共享并撤销授权，再移除中转登记；离线时“仅重置本机”须明确确认未清理中转登记。账号电脑目录只在用户打开后读取，移除具体电脑须确认，IPC 仍只信任主窗口顶层 frame。回调页复用 `tokens.css`，构建资源经 `scripts/vite/remoteAuthAssets.ts` 输出；Auth0 托管页的租户配置与真实账号验收见 `src/main/remote/README.md`，不能把本地主题产物当作已发布配置。

- @codemirror/legacy-modes（devDep，渲染层构建期打包）：为专用 CodeMirror 语言包未覆盖的文件提供 StreamLanguage 模式；首次打开对应文件的源码视图时按需加载，读写模式共用。

- `@earendil-works/pi-coding-agent`（runtime，精确锁定 1.10.0）：仅由 `src/runtime/` 在 Electron 独立进程中加载，提供会话、工具、资源和原生 JSONL 持久化。不得在主进程、preload、渲染层加载 SDK 或执行用户扩展。升级须重新验证开发态与 Windows 打包态。

**依赖分类契约（安装包体积基线，2026-11-08 瘦身确立）**：`dependencies` 只放**主进程或独立 Runtime 运行时需要
node_modules 解析**的包（主进程走 tsc 编译不打包）；
渲染层依赖（react、gsap、mermaid、shiki、@phosphor-icons/react、@lobehub/icons、@xterm/* 等）一律
`devDependencies`——它们已被 vite 打进 `dist/`，electron-builder 只打包 `dependencies`，放错分类
会把整包源码塞进 asar（曾致安装包虚胖 ~70MB）。新增主进程外部依赖 → 进 `dependencies` 并补登记；
新增渲染层依赖 → 进 `devDependencies`。

已登记依赖补充说明：

- `@types/node`（dev）：主进程 / 预加载的 Node API 类型，TypeScript strict 必需。
- `@phosphor-icons/react`（devDep，渲染层构建期打包）：UI 图标唯一图标库，见上文图标规范。
- `@lobehub/icons`（devDep，渲染层构建期打包）：AI / 模型厂商品牌 logo（设置 →「模型」的 provider 图标），见「第三方 AI 品牌 logo」一节；**只允许深引单图标组件**（`@lobehub/icons/es/<Icon>/components/Mono` / `Color`），禁止整包 `import … from "@lobehub/icons"`——主入口会把 @lobehub/ui、lucide-react 等 peer 一并拉进依赖图。
- `@xterm/addon-fit`（devDep，渲染层构建期打包）：xterm 终端的容器尺寸自适应插件，与 `@xterm/xterm` 配套使用（底部面板与右侧栏共享的独立终端）。
- `@xterm/addon-web-links`（devDep，渲染层构建期打包）：底部面板与右侧栏终端的 HTTP(S) 地址识别，支持缓冲区自动换行；点击复用会话流的链接操作浮层，由用户选择侧栏浏览器或系统浏览器。终端 OSC 8 网页超链接使用同一入口，禁止插件自行打开新窗口。
- `react-markdown` + `remark-gfm`（devDep，渲染层构建期打包）：会话区 AI 回复的 Markdown 文档流渲染（GFM 表格/任务列表/删除线）。
- `remark-math` + `katex` + `@types/katex`（devDep，渲染层构建期打包）：共享 Markdown 内核解析数学公式；KaTeX 引擎、样式与本地字体按需加载，禁用可信 HTML / 外部资源命令，公式不经过代码高亮或文件路径识别。
- `remark-breaks`（devDep，渲染层构建期打包）：会话正文与思考流的软换行渲染为 `<br>`（模型输出的单换行是段内换行语义）；仅 `MarkdownDoc` 的 `breaks` surface 使用，文件面板预览与 ExtensionView 不开。
- `remark-cjk-friendly`（devDep，渲染层构建期打包）：共享 Markdown 内核的中日韩强调与粗体标点兼容；仅从 `remark-cjk-friendly/parseOnly` 引入，保留代码、转义和嵌套语法的解析边界。
- `gsap`（devDep，渲染层构建期打包）：左侧边栏的展开/折叠、悬浮揭示等交互动效；**必须动态 `import()` 使用**（见下文"动效规范"），不得静态引入。
- `@electron/rebuild`（dev）：`node-pty` 原生模块针对 Electron ABI 的重编译（`pnpm run rebuild:native`）。
- `shiki`（devDep，渲染层构建期打包）：Markdown 围栏代码与 Notebook 单元格等文档内代码块的高亮；工作区文件的源码视图统一由 CodeMirror 承接。经 `shiki/core` 细粒度动态加载，禁止整包 `import "shiki"` 静态引入。
- `docx-preview`（devDep，渲染层构建期打包）：工作区 DOCX 只读排版预览，打开文档时动态加载，输出放入禁脚本的隔离文档。
- `@jvmr/pptx-to-html`（devDep，渲染层构建期打包，MIT）：工作区 PPTX 幻灯片预览，动态加载；仅静态页面，不执行动画或嵌入对象。
- `xlsx`（devDep，SheetJS 官方 CDN 0.20.3，渲染层构建期打包）：XLS/XLSX/XLSM/XLSB 的只读数据表预览，在按需创建的 Worker 中解析；不计算公式、不执行宏，不采用 npm registry 的旧版。
- `pdfjs-dist`（devDep，渲染层构建期打包）：右侧「文件」面板的 PDF 按页只读预览；主模块和 worker 统一经 `utils/pdfLoader.ts` 使用官方 `legacy` 兼容构建（Electron 41 尚无 `Math.sumPrecise`），动态 import / Vite 资源 URL 按需加载，不作为主进程运行时依赖。CMap、标准字体、WASM 解码器与 ICC 资源由 `scripts/vite/pdfAssets.ts` 保留原文件名及许可，开发态本地提供、构建时输出到带版本的 `dist/renderer/pdfjs/`；统一通过 `utils/pdfResources.ts` 配置，`file://` 下须经 DOM 资源工厂读取，禁止改为 worker fetch 或外部 CDN。PDF 字体与 WASM 所需 CSP 在开发、生产两处同步维护；修改加载链路或升级库须跑 `pnpm check:pdf-preview`（见 `scripts/pdfPreview/README.md`）。
- `@vitest/coverage-v8`（dev）：`packages/view-sdk` 的行/分支覆盖率口径（`pnpm test:sdk:coverage`）。版本必须与 `vitest` 主版本配对；**仅 SDK 测试用**，不扩展到主进程 / 渲染层（后者仍按本文件"测试"条款只跑断言）。`NODE_V8_COVERAGE` 对 vitest worker 无效，不要再试。
- `electron-updater`（runtime，主进程运行时依赖）：设置 →「应用更新」的检查/下载/安装。GitHub Releases + NSIS `latest.yml`/blockmap（差分更新：本地缓存有旧安装包时自动差分下载）；发布流程见 `scripts/release.mjs` 与 `.github/workflows/release.yml`。
- `mermaid`（devDep，渲染层构建期打包）：会话区 / 文件面板 / ExtensionView 的 ` ```mermaid ` 围栏出图。**只能经 `src/renderer/utils/mermaidLoader.ts` 动态 `import()`**（同 GSAP 条款）——它自带 60+ 个按图表类型切分的惰性 chunk（含 elk 布局引擎），静态引入会把它们全部塞进主 bundle。**不写 `manualChunks` 规则**：mermaid 内部已是动态 import，强行归组反而废掉惰性分块。CSP 无需放宽（`securityLevel: "strict"` 下生产策略实测可跑）。
- `@codemirror/*` + `@lezer/highlight` + `@codemirror/lang-*`（devDep，渲染层构建期打包）：右侧「文件」面板的统一源码视图（docs/design/141、142）。首次打开源码时加载内核及所需语法，读写切换只重配同一个 `EditorView`。**只能经 `src/renderer/editor/codeEditor.ts` 动态 `import()`**（同 GSAP / mermaid 条款），语言包各自按需拆分。高亮配色只允许 `tokens.css` 的 `--syn-*`，主题差异不改代码。

多模态图片附件**零新依赖**：桌面解码/缩放用浏览器 `createImageBitmap` + `canvas`，不引入 sharp / jimp 等图像库。手机图片＋文字提示词使用相邻 Pi-Mobile/AGENTS.md 登记的 Expo 图片选择、处理与临时文件清理模块，仅进入 Android 原生应用；远程分块传输与 pi images 适配复用现有协议及 Vitest，不增加桌面主进程或 Worker 依赖。

## Phosphor Icons 使用规范

- 统一从 `@phosphor-icons/react` 导入，**禁止**内联 SVG、emoji、或混入其他图标库（如 lucide、Material Icons）。
- **AI 厂商品牌 logo 与命令/语言品牌图标是例外**：前者统一走 `@lobehub/icons`（见「第三方 AI 品牌 logo」），后者复用 `fileIcons` 资源型资产（见「命令品牌徽标」），不要用 Phosphor 通用图标冒充品牌。
- 导入方式：命名导入具体图标，如 `import { Play, GearSix } from "@phosphor-icons/react";`，不要 `import * as Icons`。
- 图标风格（weight）全应用统一为 **`"regular"`**；强调/选中态用 `"fill"`。不得在一处用 `"duotone"` 另一处用 `"bold"`。
- 尺寸通过 `size` 属性传递数字（如 `size={20}`），图标尺寸遵循 16 / 20 / 24 三档：行内文字旁 16，工具栏 20，页面级 24。
- 颜色继承 `currentColor`，不单独给图标指定颜色，由父级文字颜色控制。

```tsx
import { Play } from "@phosphor-icons/react";

<button><Play size={20} weight="regular" /> 运行</button>
```

## 文件类型图标（文件树资源型图标）

- **用途与边界**：文件树等处按文件后缀/文件名展示的语言与文件类型图标（如 ts、py、docker 的彩色 logo），以及会话工具行的命令品牌徽标（pnpm / git / node / python…）。这类图标属于**资源型 SVG 资产**，不适用上文 Phosphor 唯一图标库条款；UI 图标（按钮、工具栏、占位符）与**文件夹图标**仍必须使用 Phosphor。
- **来源**：[peakoss/vscode-jetbrains-icon-theme](https://github.com/peakoss/vscode-jetbrains-icon-theme) 的 2023 图标集；原始图标出自 JetBrains Design Resources（Apache 2.0），上游主题映射代码为 MIT。许可全文与出处说明随资产存放在 `src/renderer/fileIcons/LICENSE.md` / `NOTICE.md`，**不得删除**。
- **结构**：SVG 位于 `src/renderer/fileIcons/assets/{light,dark}/`（同名图标两套主题，内容与上游一致，仅文件名归一化）；映射数据在 `src/renderer/fileIcons/mapping.ts`（**生成物，禁止手改**，已从 Biome 检查中豁免）；解析逻辑在 `resolve.ts`（文件名精确命中 → 后缀最长匹配 → 兜底图标；`getNamedIconUrl` 供命令品牌徽标按资产名直取），组件封装为 `fileIcons/FileIcon.tsx`（经 `useResolvedTheme` 跟随根元素 `data-theme` 感知主题）。
- **命令品牌徽标**：会话工具行的 pnpm / git / node / python 等品牌徽标复用本资产池；识别逻辑在 `src/renderer/utils/commandIcon.ts`——只认命令的第一个可执行主体（跳过 `cd` / 环境变量 / `sudo` 等包装），未命中回退 Phosphor 终端图标。不新增品牌资产、不用 Phosphor 通用图标冒充品牌；Git 标志复用上游的 `file_gitignore`（图形即 Git logo）。
- **主题适配**：暗色主题优先使用上游 `_dark` 变体，缺失时自动回退浅色图标。
- **更新**：`pnpm run gen:file-icons`（`scripts/generate-file-icons.mjs`，需要网络）重新拉取并生成；要扩大覆盖范围时修改脚本/上游数据，不手改生成物。该脚本仅在更新图标集时手动运行，日常构建不依赖网络。

## 第三方 AI 品牌 logo

- 模型 / 厂商品牌图标统一使用 **`@lobehub/icons`**（依赖登记见上文），封装在 `src/renderer/components/AiIcons/`：`AiProviderLogo` 按 provider、`AiModelIcon` 按模型家族优先（网关会混挂多家模型，未命中再回退 provider），映射在 `providerIcons.ts` / `modelIcons.ts`；仓库内不再存放厂商 logo 资产（原 `src/renderer/assets/ai-logos` 已移除）。
- 品牌 logo 属于第三方资源型图标，不适用 Phosphor 唯一图标库条款；UI 图标（按钮、工具栏、占位符）与设置项图标仍必须使用 Phosphor。
- 优先取 `@lobehub/icons` 的 `Color` 变体；没有颜色变体时用 `Mono`（`currentColor`，随主题自适应）。

## Electron 架构规范

- **进程边界**：主进程（`src/main`）、预加载（`src/preload`）、渲染进程（`src/renderer`）职责不得混用。
  - 主进程：窗口管理、子进程（pi 会话）管理、文件系统、原生 API。
  - 预加载：仅通过 `contextBridge.exposeInMainWorld` 暴露白名单 API，命名空间统一为 `window.pidesk`。
  - 渲染进程：纯 React UI，**禁止**直接 `require` Node 模块、禁止 `nodeIntegration`。
- 主/渲染通信一律使用 `ipcMain.handle` / `ipcRenderer.invoke`（请求-响应）或 `webContents.send`（主进程推送，如终端流式输出）。
- IPC channel 命名：`"pidesk:<域>:<动作>"`，如 `"pidesk:session:start"`、`"pidesk:session:output"`。
- **返回值统一信封**：请求-响应类 handler 一律返回 `{ ok: true, data }` 或 `{ ok: false, error: string }`，渲染层通过统一工具函数（如 `unwrap()`）解包，禁止 handler 直接 throw 或返回裸值。
- **终端流式输出消息格式固定（底部面板与右侧栏共享）**：主进程推送的消息为 `{ type: "data" | "exit" | "error", payload: string | number }`；多实例域（终端 Tab）在此基础上附加 `id` 字段以区分实例，渲染层按 `type` 分发，不得发明其他结构。面板可见性与终端进程生命周期是两个独立概念：隐藏面板不得 kill pty。
- **两处终端共用一个工作区模型**：`terminalStore` 管理实例、页签、焦点窗格、分屏与一次性自动创建，`TerminalWorkspace` 供底部外壳和右侧栏复用。两处同时显示同一实例时，`terminalService` 按实例协调显示位置，共用字符网格，由最近操作的可见视图决定 pty 尺寸；只有该视图应答实时终端查询，历史回放不应答。隐藏或卸载视图仅注销显示位置，关闭终端页签才销毁进程。
- **会话推送消息格式固定（中央会话区）**：主进程推送的消息为 `{ sessionId, type: "event" | "eventBatch" | "exit" | "error", payload }`（多实例并行：对齐终端条款，**必带** `sessionId`）；`event` 时 `payload` 为单条经白名单过滤的 Pi 事件对象，`eventBatch` 时为约 32ms 合批后的事件数组（边界事件仍走单条 `event` 并立即 flush）；事件经白名单转发，类型见 `src/shared/ipc.ts`，渲染层按 `sessionId` 路由到对应会话桶，不得发明其他结构。同 `sessionFile` 至多一个存活进程；切换 active / 隐藏不 kill，手动结束入口为侧栏行菜单「结束进程」与设置 →「存活会话」；设置入口仅允许结束空闲实例，必须二次确认，并经 `SESSION_IPC.disposeIdle` 在主进程复核会话状态与进程身份，保留会话历史及后台项目进程。
- **扩展 UI 子协议是独立域（`pidesk:sessionUi:*`）**：SDK 的 `ExtensionUiBridge` 发出的 `ui` 与 `dismiss`
  **不进会话事件白名单**，必须在 `handleAgentOutput` 里先于白名单分流给
  `src/main/session/extensionUi.ts` 的登记表（协议解析与传输分离：该模块不 import electron，
  经 `SessionUiSink` 注入，以便纯测）。推送为 `{ sessionId, type: "request" | "settled" | "notice", id, payload }`
  （`id` 区分同会话并发的多个请求），渲染层经 `pidesk:sessionUi:respond` 作答。
  **硬约束：`select` / `confirm` / `input` / `editor` 必须得到一次应答**——SDK 对话框等待宿主结算，漏应答就是工具永久挂起（docs/design/122 §3、123）。
  超时或扩展信号取消（Runtime 自行结算，**不得再写回**）、会话中断、进程退出、dispose 均须推 `settled`
  撤窗；不认识的方法一律按未答应答一次。渲染层只弹 active 会话的对话框，后台会话保留请求。
- 渲染进程访问的 API 必须在 `src/preload` 中定义并在 `src/renderer/global.d.ts` 中补充类型声明。

### 主进程代码组织

- 按功能模块拆分：`src/main/agent/`（进程及独立任务）、`src/main/session/`（会话调度与事件）、`src/main/terminal/`（独立终端）、`src/main/window/`（窗口）、`src/main/ipc/`（IPC 注册）等。
- 每个 IPC handler 就近放在对应功能模块内，并在 `src/main/ipc/index.ts` 集中注册，禁止把逻辑堆进 `src/main/index.ts`。

### 中央会话区规范（自研会话 UI）

- **架构**：仅由 `src/runtime/` 直接调用 Pi SDK；每个会话一个 `utilityProcess`，经 `src/shared/agent/` 定义的结构化消息与主进程通信，不走 CLI、stdio 或 Pi RPC。主进程管进程身份、调度与事件转发，渲染层管消息组装与渲染。`ctx.mode` 和输入 `source` 的 `rpc` 仅是 SDK 1.10 的非 TUI 扩展兼容标记，不是后端选择开关。不得在运行失败时改用外部 CLI 或自动重发提示词。禁止内嵌 pty + xterm 承载 pi 会话。
- **渲染规则（固定，不允许做成传统聊天 UI）**：
  - 用户消息：**可用气泡**（右对齐、强调底色）。正文超过 **4 行**默认收起（`USER_BUBBLE_COLLAPSED_LINES`）：
    底部 44px **由下向上的渐隐**（渐隐色即气泡底色，禁止用 `mask-image`，会把芯片描边/引用块左边线拆出半截痕迹）
    + 居中「展开全文 / 收起」胶囊，点气泡正文同样切换。折叠逻辑在 `hooks/useClampedCollapse`
    （按计算行高换算而非写死 px、layout effect 在绘制前落位、ResizeObserver 复核字号/宽度变化）；
    **不夹图片与冷启动进度条**，也不要换成 `useCollapseAnimation`——那个终态是「高度 0 + 内容淡出 + 可卸载」。
    文档：[docs/design/144](./docs/design/144-用户消息长文本折叠.md)。
  - AI 回复：**一律文档流渲染**（Markdown 全宽排版），**禁止气泡**；AI 输出是"文档"，不是聊天气泡。
  - 工具调用：单条为紧凑状态行（图标 + 主体 + 状态，可展开结果）；连续 ≥2 条收成可折叠摘要头（「已读取 4 个文件 · 已搜索 2 次」）。默认一律收起，不跟随 running 自动展开，避免对话流跳动。
  - 思考（thinking）内容：默认折叠成一行（「思考中 / 思考过程」），点开才渲染 muted Markdown，不套卡片壳。
  - 扩展通知（`role: "custom"`，如 `customType:"bash-job"` 的作业结束回执）：文档流里**一行紧凑通知**
    （图标 + 类型标签 + 首行摘要，默认收起看全文），不套气泡、不计入助手回复与「本轮概述」。
    **未知 `customType` 一律按通用「扩展通知」渲染，不得静默丢弃**；`display: false` 才不显示。
    历史装载必须认 pi 的 `custom_message` 行——**pi 不把它写成 `type:"message"`**，
    只按 `type === "message"` 读盘会让通知在重开会话后消失（docs/design/129 §8.4）。
- **流式渲染数据源**：`message_update`（text/thinking/toolcall delta，按 `contentIndex` 组装）做增量显示；`message_end` 与 Runtime 的 `messages` 结果为权威数据，用于对账与会话恢复。用户消息由渲染层发送时乐观插入，忽略 pi 回显的用户角色消息事件，避免重复。
- 会话历史仍以 pi 原生 JSONL 为准（`~/.pi/agent/sessions/`），恢复会话用 SDK `SessionManager.open`；PiDesk 不自建会话存储。
- 冷 HTML 导出、显式 MCP 探测与包管理由 `runAgentTask` 启动单用途独立进程，不加载用户会话扩展，不复用活会话。任务超时也要等进程退出再解锁。修改 SDK 或打包清单后按 [内置 SDK 验证](./scripts/agentRuntime/README.md) 复测开发与 Windows 归档。

## 用户教程

用户教程统一以独立设计的 HTML 文档分享，不在 PiDesk 应用内实现或打包新手教程。首页、命令面板及其他应用入口不得挂载内置教程；不保留教程专用组件、UI 状态、翻译、样式或持久化配置。

## 文件面板就地编辑（docs/design/141）

右侧「文件」面板是**轻量就地编辑**：单文件、手动保存。源码只读与编辑共用同一个 CodeMirror 视图，只切换 `readOnly` / `editable` 配置；Markdown 排版、表格、Notebook、图片与 PDF 保留专用预览（docs/design/142）。

- **源码只维护一份原文**：JSON / JSONC / JSON5 不在只读时自动美化；LF 文档与磁盘换行格式分离，进入编辑不能产生格式化改动。
- **源码交互读编辑器状态**：Ctrl+F、全选、复制、引用均由完整文档与选区驱动，禁止用可见 DOM 遍历全文（CodeMirror 是虚拟化视图）。文档排版预览仍用 DOM 查找。
- **退出编辑不重建视图**：普通切换保留选区、滚动与撤销历史；放弃草稿在原视图内重置文档和撤销历史，避免下次编辑撤销出已放弃的内容。换文件与磁盘重载才重挂载。

- **写盘只有一个入口**：`FS_IPC.save`（`main/fs/fsService.saveTextFile`）。**冲突判定必须在主进程**（stat 真实
  mtime 对比渲染层基线），冲突走 `{ status: "conflict" }` 返回值而**不是** throw——它是正常分支，用户要在
  「覆盖磁盘 / 重新加载」之间选。渲染层不得自己 stat 后放行。
- **可编辑范围**：仅 `kind === "text"` 且未截断的文件；Markdown 只在「源码」态可编辑，表格 / Notebook 的预览态、
  图片 / PDF / 二进制 / 超 1MB 截断文件一律不出现编辑入口。
- **离开漏斗**：任何会让当前预览失效的入口（换文件、前进/后退、回文件树、树定位、FileLink 打开、退出编辑）
  一律走 `FilePanel` 的 `guardLeave()`——脏内容必须得到「放弃 / 保存并继续 / 继续编辑」三选一，
  新增入口漏接就是一条静默丢改动的路。
- **脏状态以编辑器为准**：`dirty` state 只是头部显示的影子，判定统一调 `CodeEditorHandle.isDirty()`。
- **换行不得被归一**：编辑器文档与基线取 LF 形态，写盘时经 `shared/lineEndings` 还原原文件的 CRLF 与末尾换行；
  少了这一步，改一行就会在 git 里显示成「整个文件都改了」。
- **外部改动靠目录 watch**（复用 `fsService.watch` 引用计数）：无脏内容静默换版本，有脏内容只标「磁盘已更新」不打断输入；
  自家保存的目录回推用 `SELF_WRITE_GRACE_MS` 跳过，否则每次保存都自弹冲突。
- **编辑态的交互差异**：右键回 Chromium 原生菜单（剪切/粘贴刚需），划选工具条与自绘右键菜单撤掉；所有支持文本查找的文件统一由 `FilePanel` 标题栏的 `SearchPopover` + `PreviewFindBar` 承接 Ctrl+F；源码匹配仍走 CodeMirror 全文状态，替换入口仅在编辑态出现。Office 搜索 Provider 经 `useOfficeSearchProvider` 的可撤销引用转发，关闭预览后不得保留 iframe 与页面缓存。

## 音视频与独立 Mermaid 预览（docs/design/148）

- 文件面板音视频只走 `FS_IPC.preview` 的 `kind: "media"`；IPC 仅返回 URL 和元信息，原 `fs:read` 不变。扩展名/MIME 只认 `shared/fileKinds`，具体编码由 Electron 解码，失败保留系统打开，不引入整文件 base64 或转码进程。
- `pidesk-av` URL 由 `main/fs/mediaPreview` 签发并绑定磁盘版本，禁止渲染层拼路径；实际读取复用 `main/mediaStream` 的单句柄校验、Range 与取消释放。壁纸保留独立授权，共用底层流。新增协议时开发与生产 CSP 必须同步。
- 播放由用户主动触发；首次可见前不挂载媒体源，隐藏文件面板或窗口时暂停，重新显示不自动续播；切文件、卸载和失败时释放媒体源。目录刷新若签发 URL 未变，必须保留播放器与进度，不能递增重挂载 key。进度/音量沿用原生播放控件，倍速使用 `ui/Select`。
- `.mmd` / `.mermaid` 复用 `MermaidBlock`，源码态走 FilePanel 的 CodeMirror 与保存/离开保护。进入编辑必须固定源码态，避免超限图表缩小保存后编辑器被提前卸载。
- Mermaid 布局预算只认 `utils/mermaidPreview`（与 Markdown 围栏共用），截断/超限文件显示源码，语法错误保留原文。引擎仍只经 `utils/mermaidLoader` 动态加载；复制 PNG 复用共享成像工具，完整宽高不能被侧栏滚动窗口裁断。
- Mermaid 首次接近视口才布局，统一经过 `utils/mermaidRenderer` 的串行队列与有界 LRU（源码 / 主题 / 字体为键），相同在途请求共享布局。卸载或换输入必须取消消费者；SVG 缓存只存字符串，挂载前分配实例 ID 并改写内部引用，禁止多张图直接复用同一组 DOM ID。

## Office 文档只读预览（docs/design/145）

- 首批 DOCX / PPTX / XLSX / XLS / XLSM / XLSB 使用应用内置解析；Office/WPS 保存的兼容格式同路处理。DOC / PPT 与 WPS / DPS / ET 等专有格式明确提示另存为兼容格式，保留系统打开。
- 格式、大小与解析预算只认 `shared/officePreview.ts`。主进程通过 `fs:read` 返回 `kind: "office"`，不得误判为可编辑文本；不增加原文件写入口。
- DOCX/PPTX 只在 `components/ContextSidebar/panels/office/` 的禁脚本 iframe 内呈现，禁止把文档 HTML / CSS 注入应用正文或放宽主页面 CSP。文档原有配色/字号属于内容，宿主控件仍用主题令牌；选区、查找与右键经 `utils/previewDocument.ts` 衔接。
- Excel 解析在按需创建的 Worker 中；先读目录、按需解析选中工作表，最多缓存 3 个预览结果；预览范围内上下连续滚动，每 50 行一个按需渲染块，保留横向查列与原始行列坐标。切文件/卸载必须终止 Worker；每次工作表请求都需超时保护。公式仅显示已保存的结果，不执行宏；行列截断必须显式提示。
- DOCX/PPTX 通过固定版本的 `pnpm patch` 提供按页解析接口（`patches/`）；适配层最多缓存 3 页，页面请求串行并支持取消；沙箱内上下连续滚动，仅挂载可见页和邻近缓冲页，禁止回到全量页面 DOM。升级解析库必须复跑 `pnpm fixtures:office` / `pnpm bench:office`（工具说明见 `scripts/officePreview/README.md`）；Word 的阅读页可能与原文档物理分页不同。
- Office 搜索由预览组件负责：DOCX/PPTX 读取文本索引，禁止为搜索全量生成页面或解码图片；Excel 默认搜索当前预览窗口，全工作簿必须由用户显式启动独立 Worker，取消/换文件必须终止。预算只认 `shared/officePreview.ts`，超过预算明确显示部分结果。
- 选择文本的复制保持原文；引用通过 `TextSelectionSnapshot.getQuoteText` 携带来源，Word 必须标明阅读页不等于打印页，Excel 保留真实行列坐标和实际选中的区间。引用前不清理选区，切文件重置工具条快照。
- 预览关闭时必须释放查找高亮的注册表引用；仅删除 Highlight 条目仍可能让旧 iframe 文档存活。

## 数据持久化

- 用户设置（主题、工作目录等）统一存放在 `app.getPath("userData")` 下的 JSON 文件，由 `src/main/settings/` 模块集中读写并缓存，渲染层只能通过 IPC 访问。
- 禁止在业务代码里散落 `fs.writeFile` 写配置；新增持久化数据先加进 settings 模块的 schema。

## 界面多语言

- 支持 **zh-CN / en-US**，设置项 `locale`（`system` | `zh-CN` | `en-US`）持久化在 `userData/settings.json`。
- **零新依赖**：文案表在 `src/shared/i18n/locales/*.ts`（`defineMessages`，各语言并排）；组件用 `useT()`，非组件代码用 `shared/i18n` 的模块级 `t`。
- 只抽 **用户可见** 字符串；源码注释、测试描述保持原样。键名扁平点分（`common.*` / `settings.*` / `session.*` 等）。
- 新增文案必须同时补 `zh-CN` 与 `en-US`；插值用 `{name}` 占位。

## 主题与颜色令牌

- 所有颜色、间距、字号只允许引用 `src/renderer/styles/tokens.css` 中定义的 CSS 变量（如 `var(--color-bg)`），组件内禁止写死色值。
- 主题切换通过在根元素切换 `data-theme` 属性实现（如 `data-theme="dark"`），tokens.css 为每套主题提供同名变量。
- 磨砂玻璃（顶栏 + 左右侧栏）的**配方**集中在 `src/renderer/styles/glass.module.css`，组件用 CSS Modules 的 `composes` 复用，不要在组件里重写一套玻璃属性；相关令牌为 `--glass-*`。应用背景为纯平色（`--color-bg`），**不得铺彩色环境光/径向渐变**（旧 `--ambient-glow-*` 会在窗口四角透出彩色光斑，已移除）；面板分隔靠各自的 `--glass-border`。
- **唯一例外是用户自选的本地背景壁纸**（设置 → 个性化 → 壁纸，docs/design/111）：壁纸层在 `components/Wallpaper/`，页面底座改用 `--color-canvas`（壁纸开启时透明），遮罩跟主题取色；素材只从本机读取、不进仓库与设置同步。除此之外仍不得铺环境光/渐变。
- tokens.css 当前为占位初始值，调整色板以更新该文件为准。

## 代码风格

- 遵循仓库根目录 `tsconfig.json` 的 strict 配置，不允许用 `any` 逃避类型（必要时用 `unknown` + 收窄）。
- 组件文件用 PascalCase（`SessionView.tsx`），其他模块用 camelCase（`sessionStore.ts`）。
- 状态管理：优先 React 内置（`useState` / `useReducer` / Context），规模变大再统一引入状态库——引入前先在本文件登记。
- 注释只写"为什么"，不写"是什么"；公共 API（导出函数、IPC 接口）写 JSDoc。
- **只读正文必须可鼠标选中复制**：全局 `body { user-select: none }`（拖动窗口 / 双击拖拽时不误选界面文字），
  因此任何「用户要读、要抄」的正文区（会话流、文件预览、diff、进程详情）必须给容器挂
  `data-selectable-text`（`global.css` 里一条统一规则），**不要**在组件 CSS 里再各写一遍 `user-select: text`；
  装饰性内容（行号槽、徽章、按钮 chrome）仍在自身样式里保持 `user-select: none`。
  新开只读面板时这是硬要求，漏了就等于把内容锁死（2026-11 文件面板预览就是这样漏了很久）。
- **换行一律 LF**，仓库根两个文件各管一层：`.gitattributes`（`* text=auto eol=lf`）管 **git 入库/检出**归一，
  `.editorconfig`（`end_of_line = lf`）管**编辑器别写出 CRLF**——`biome check` 读的是工作区文件，只有后者拦得住它。
  另注意 `.gitattributes` 在本机是「无差别」的（`core.autocrlf=true` 恰好也归一），它的价值在别的机器 / CI 上。
  遇到「format 报错但内容只有 CR 字符」，先看 `git ls-files --eol | grep w/crlf`，不要怀疑代码。

## 动效规范

交互动效统一用 **GSAP**（`gsap`），但必须遵守以下约定：

- **动态加载**：只允许通过 `src/renderer/utils/animation.ts` 的 `loadGsap()` 使用，
  禁止 `import { gsap } from "gsap"` 静态引入——GSAP 会被切成独立 chunk 按需下载，
  静态引入会把它塞回主 bundle，拖慢启动。
- **时长与缓动集中在** `src/renderer/utils/motionTokens.ts`（`NAV_MOTION`），
  组件内禁止写裸数字时长。
- **必须尊重 `prefers-reduced-motion`**：调用 `prefersReducedMotion()`，
  命中时直接落到终态、不播动画。
- **颜色/间距仍然只用 `tokens.css` 变量**，GSAP 只负责"随时间的数值变化"。
- **动画不得写死终态到 DOM**：补间结束后清除内联样式（高度/溢出/will-change），
  避免与 CSS 的 `height: auto`、响应式布局冲突。
- **高度展开/收起不要用 CSS**：`grid-template-rows: 0fr → 1fr` 在 Chromium 上
  起始值为 0fr 时不补间，`height: auto` 不可插值；用 `useCollapseAnimation` 走
  `glide()` 定帧时间轴补间实测像素高度（高度每帧触发重排，必须封顶 60fps，
  与 docs/design/53 的尺寸补间同一条曲线；方向反转从当前视觉值接管）。
- **关键可交互元素（按钮等）的可见性不能只依赖 JS**：用 CSS 的
  `:hover` / `:focus-within` 兜底，否则动画中断时键盘用户会聚焦到透明元素上。
  GSAP 只改自定义属性（如 `--reveal`），真实 `opacity` 交给 CSS 决定。

### 下拉浮层例外：定帧独立时间轴（封顶 60fps，docs/design/51）

下拉/浮层的开合、高亮药丸滑行、箭头翻转、按压回弹**不走 GSAP 也不走 CSS transition**，
统一走 `src/renderer/utils/glideMotion.ts` 的定帧时间轴（复刻 `docs/ui-design/glide-select-bezier.html`）：

- **为什么必须自己写**：CSS 只有时长没有帧率，封顶不了——120/144Hz 屏上同一段动效会跑成
  120–144 次重绘；而 `gsap.ticker.fps()` 是**全局**时间轴，一动就连带侧栏折叠、行菜单悬浮揭示
  等已验收动效一起改档。所以浮层单独一条按固定步长推进的时间轴。
- **帧率只有一个真值**：`GLIDE_MOTION.fps`（当前 60）。60Hz 屏上逐帧推进、高刷屏锁 60；
  调档只改这一处，时长（pop/glide/…）与曲线都不跟着变。`src/renderer/utils/glideMotion.test.ts`
  断言 60Hz 喂帧派发 60 帧/秒、144Hz 喂帧不超发。
- 注释与文档里**不要重复写死帧率数字**（会说谎），一律写"定帧时间轴"并指向 `GLIDE_MOTION.fps`。
- **时长/缓动登记在** `motionTokens.ts` 的 `GLIDE_MOTION`（曲线 `cubic-bezier(0.23, 1, 0.32, 1)`），
  组件内不得再写第二套浮层时序。
- 面板进出用 `hooks/useGlideOverlay.ts`（`prime → enter → exit(done)`：收起要演完动画再卸载）；
  列表高亮用 `hooks/useGlidePill.ts`（单处 `translateY` 补间 + 按住擦选）。
- **界面入口固定为**：`ui/Select`（**禁止原生 `<select>`**：系统绘制弹层，加不了动效也改不了圆角）、
  `ui/OptionList`（选项行 + 药丸）、`ui/Popover` / `ui/Menu` / `ui/ContextMenu`、`ui/GlideChevron`。
  外壳配方 `ui/overlayShell.module.css`，行与药丸 `ui/GlideList.module.css`。
- **圆角只用浮层档**：壳 `--radius-overlay`（12px）、行与触发器 `--radius-overlay-item`（8px），
  不再出现 6px / 12px 字面量。
- **站点覆盖 `.field` / `.row` 的尺寸只能走变量**：`--field-min-height` / `--field-padding` /
  `--field-font-size`、`--row-padding` / `--row-gap` / `--row-align` / `--row-font-size` / `--row-space`。
  直接写 `padding` 之类会和公共类同权重打架，谁赢取决于 CSS 打包顺序（站点模块总是排在 `ui/` 之前）。
- 浮层的 `transform-origin` 必须贴着锚点那一角写，否则面板看起来是"原地呼吸"而不是从触发器推开。
- **触发器箭头一律用 `ui/GlideChevron`**（跟随根节点的 `--gs-chev` 翻转，静息 0deg 不依赖 JS）：
  尺寸随行字号——`sm` 文本用 12、`md` 用 14；纯图标「⋯」菜单不加箭头。**禁止再写裸 `CaretDown`
  当下拉箭头**，那等于把"这个控件会展开"的反馈漏掉。
- **对话框里的下拉必须能正常用键盘**：`ui/Modal` 的 Tab 焦点陷阱认 `data-overlay-panel` 标记，
  自绘浮层（不走 Popover 的那些）也要挂这个属性，否则焦点被抢回 Modal、列表再也 Tab 不动。

### 横向分段控件：唯一入口 `ui/Segmented`（docs/design/52）

横向互斥的 Tag / 分段选择（主题、Shell、字号、右侧边栏 tab、页签条…）**一律用 `ui/Segmented`**，
禁止再手写 `.segmented` / `.tab` / `.scopeTab` 那一类"各自一块底色"的分段条——它表达不了"选中项在移动"。

- **动效是裁剪，不是位移**：滑块是铺满轨道的一份文案副本，只由 `clip-path: inset(0 右 0 左 round 圆角)`
  裁出左右两条边，两条边各自补间（张开 → 交接 → 前缘弹簧弹入 → 后缘过冲松弛）。
  因此**不要给它加 `transition`**，位置一律由 JS 写内联 `clip-path`。
- **帧率与浮层同一个真值**：走 `utils/glideMotion` 的定帧时间轴（`GLIDE_MOTION.fps`，60fps），
  时序登记在 `SEGMENT_MOTION`；弹簧用同文件新增的 `glideSpring()`（阻尼振子闭式解），
  不要退回逐帧数值积分或 CSS 近似。
- **槽位必须用 `offsetLeft/offsetWidth`（布局坐标）量**，不能用 `getBoundingClientRect`：
  浮层入场时祖先挂着 `scale(0.95)`，rect 会把槽位量小一档。
- 语义按站点原有表达传 `semantics`（`toggle` / `tab` / `radio`），不要为了统一形态改掉读屏公告；
  尺寸皮肤差异**只走 `--seg-*` 变量**（默认值声明在 `:where()` 里，站点单类名即可覆盖，不要写双类名提权）。
- **可关闭的文档页签不属于它**：项内带关闭 × / 重命名输入框的（终端页签、浏览器页签）留作待统一，
  要转得先给原语加"项内可放交互控件"的形态，别在站点绕。

### 大面板收展：下拉曲线 + 定帧时间轴（docs/design/53）

右侧上下文侧栏与中央工作区底部的终端栏，收起/展开**一律走 `glide()` 定帧时间轴补间尺寸**
（曲线即浮层默认缓动 `GLIDE_MOTION.easeOut`，时长用 `NAV_MOTION.collapseEnter/collapseExit`），
禁止退回瞬时显隐：

- **侧栏补间的是面板几何**（`hooks/useContextSidebarCollapse.ts` → `utils/panelGeometry.ts`）：
  网格 aside 轨道与侧栏自身宽度一起直写（与拖拽把手同路）；**不要**退回在 `.app` 上逐帧改
  `--context-sidebar-width`——继承型自定义属性会让整棵文档树样式失效（80 条消息的会话实测
  ~5ms/帧，docs/design/103）。aside 与 `sidebarClosed` 类**滞后到补间落定**才卸载/生效，
  半途反向切换从 `panelGeometry()` 的当前视觉值接管。
- **终端栏补间的是面板高度**（`TerminalPanel` 内 `animHeight`）：收起演完才 `display:none`
  （pty 全程存活）；拖拽把手真正开始拖动时取消补间、从当前视觉值重新起算。
- 两者都遵守：首次挂载不播动画、`prefers-reduced-motion` 直接落终态（`glide()` 内建）、
  补间的中间产物（inline overflow、动画高度 state）落定后清干净。

### 左侧边栏拖拽调宽（docs/design/137）

左栏展开态宽度是**用户偏好**（`settings.navWidth`，进设置同步白名单），把手贴右缘：

- **玻璃与把手由外壳 `.shell` 承担**：把手保留 `--context-sidebar-resize-gutter` 命中区，
  不盖住导航内容。列表由 `.scrollArea` 滚动，滚动条隐藏，滚轮和触控板仍可用。
  「手机配对」和「设置」（含更新入口）固定在底栏；拖拽贴边滚动和落点都限于列表视口，
  进入底栏不提交排序。窄栏的更新按钮仅显示图标，提示保留状态与进度。
  折叠态取消把手让位带（`.shellCollapsed`），否则图标会与顶栏开关不同轴。
- **写网格轨道只有一个地方**：`utils/panelGeometry.ts`（`nav` / `sidebar` / `monitor` 三个字段）。
  左栏「能有多宽」的判定在独立的 `utils/navGeometry.ts`（`navMaxWidth` / `clampNavWidthToGrid` /
  `readGridTracks`），但落盘必须调 `writePanelGeometry(grid, { nav })`。
  **不要**给左栏单独拼一次 `grid-template-columns`：该属性是整体替换的普通属性，只写一列会把
  右栏正在补间/拖拽的内联宽度打回 CSS 兜底值（两侧把手各写一次就互相覆盖）。
- 合法区间只认 `shared/navWidth`：**下限 180px 是硬下限**（行内「图标 + 标题 + 状态槽 + ⋯」的可读底线），
  上限 = `网格宽 - 右栏宽 - NAV_MAIN_MIN_WIDTH(560)`，与起始宽度无关（用「中央区左缘 x」推导会越拖越松）。
  主进程写入校验、读盘归一、渲染层水合共用同一份 `clampNavWidth`。
- **折叠态不放把手**：`--nav-width-collapsed`（56px）是图标列的固定宽度，拖它没有可表达的结果。
- 语义与右栏把手逐条对齐：4px 阈值内是点击（不提交）、拖拽帧直写轨道不 setState、
  松手一次性 `dispatch` → 设置回写、`pointerup` / `pointercancel` / `blur` 三路兜底收尾。
- 空间变化（窗口变窄、右栏展开、折叠期间变窄后再展开）夹回后必须**先写 DOM 再提交 store**，
  只改 store 不会改变视觉，只改 DOM 会让设置与画面不一致。

### 左侧项目虚拟文件夹

- 虚拟文件夹只增加一层侧栏组织：文件夹 → 项目 → 会话；不得改变项目的 `id` / `dir`、会话 cwd 或真实文件系统。删除文件夹只移除分组，项目回到未分组。
- 配置只经 settings 的 `projectFolders` 保存（名称、Phosphor 图标、令牌颜色、折叠态与有序项目 ID）；随本机项目保留，不进入 Gist 同步。读盘、IPC 和项目删除共用 `shared/projectFolders` 校验，重复或已移除的归属不得隐藏项目。
- `projectStore.sidebarProjects` 是按文件夹与未分组派生的遍历顺序，侧栏和会话导航共用；项目的真实归属仍按现有目录规则判定。新会话揭示时须展开祖先文件夹。
- 项目拖拽沿用 `useLongPressReorder` 的长按、捕获与取消语义，落点由 `utils/projectDropTargets` 判定；折叠文件夹、空文件夹和未分组区均可接收，侧栏固定底栏不可接收。行菜单提供等价的移入/移出与排序入口。

### 右侧会话监控卡：停靠位，不是浮层（docs/design/96）

右侧上下文侧栏收起后，中央区右缘出现「会话监控卡」（`components/SessionMonitor/`）。硬约束：

- **宽度与侧栏互补**：停靠层宽与侧栏宽在 `glide()` 同一条定帧时间轴上互补补间
  （`hooks/useSessionMonitorDock.ts`，出现取 `collapseExit`、让位取 `collapseEnter`，
  即侧栏那一侧的对称值），两边**同值**，所以文档流的内容区宽在开/关侧栏之间**不跳**——
  这是断言项，改宽度/时长先复测。也不要给卡片单独设窗口宽度下限：它和「开侧栏」是同一个挤压程度。
- **几何由 `utils/panelGeometry.ts` 直写消费元素**（docs/design/103）：`--session-monitor-width` /
  `--context-sidebar-width` 只是静态兜底（首帧、无补间时），补间与拖拽一律走
  `writePanelGeometry()` 写 aside / 停靠层 / 正文 `padding-right` / 输入栏与浮钮的 `right`；
  消费元素靠 `data-panel-geo` 标记。**不要**为了"一处写、多处跟"退回在 `.app` 上逐帧写这两个
  继承型变量——每帧会让整棵树失效（实测 ~5ms/帧，doc 103）。
- **停靠层绝对定位，但正文必须按同一宽度让位**：`.monitorDock` 是 `position:absolute` 覆盖层
  （`pointer-events:none`，卡片自己接管指针），正文靠 `SessionView .scroll` 的
  `padding-right` 让位（基准偏移走 `--panel-base-right`，由 panelGeometry 只追加停靠宽），
  悬浮输入栏 / 跳到底部按钮的右偏置也加这一项。
  **不要**改回「页面列 + 并列摆卡」的 flex 布局：滚动盒右缘会被挤到卡片左边，对话流的滚动条就出现在
  屏幕中间（用户确认过要它贴着窗口右缘、卡片右侧）。卡片宽度 = 停靠层宽 − 16px（8px 滚动条槽 + 8px 呼吸，
  卡片写 `calc(100% - 16px)` 跟随停靠层，不单独读变量）。
- **卡片底色 = 会话区底色**（`--color-bg`，不用玻璃）：它要读成「会话区往右多出来的一栏」，
  整张卡只有顶部「本轮概述」（`hero`）浮起一档用 `--color-bg-surface`。
- **显隐只认** `page === "session" && phase !== "empty" && !rightSidebarOpen`；切页 / 回到空态不播动画，
  侧栏收展才播。首次挂载直接落终态（启动不长出卡片）。
- **数据只派生，不新增通道**：摘要 / 来源取会话条目，**改动取 `reviewStore.summary`
  （项目工作区全部未提交改动，不是本轮差集）**，分支与推送读 `gitService`，技能读
  `slashCommandCache`（未命中且进程存活才请求 Runtime 的 `commands`，冷会话不为它启动进程），
  MCP 只读 `mcp.json` 快照（**不运行**独立 MCP 探测任务）。不加请求通道、不加持久化。
- **改动行是进入审阅的入口**（docs/design/99）：有改动时整行渲染为 `<li><button>`（不是给 `li`
  加 role），点击先 `setFilterMode("all")` 对齐口径、再走 `uiStore.openReviewDocked()`
  （浮窗形态先收回停靠，不要在侧栏留一个空白审阅页签）。无改动时行保持只读；
  别改成 `openReview()`，那会按用户当前形态开到浮窗、不进右侧栏。
- **后台作业只有扩展提供的一个管理页**（docs/design/150）：不再注册内置 `procs` 页签。
  监控卡从当前会话的 live `bash-workspace` View 派生摘要，点击先收回该 View 浮窗、再选中作业并打开扩展面板；
  不硬编码扩展包名，不用 OS 进程登记表另建作业列表，也不为监控卡启动额外请求或轮询。
- **作业状态与系统诊断分工明确**：扩展 registry 是作业生命周期、输出、停止动作的唯一来源；
  Desk `procService` 保留跨重启进程归属、退出清理与空闲回收保护。进程树、TCP 端口、CPU/内存作为扩展页的只读补充，
  宿主接口仅接收 live View ID + 作业 ID，复核会话归属和进程创建身份，不接受任意 PID 或路径。
  诊断仅在可见时串行采样，复用新鲜进程快照；端口用 `netstat`，不为每个组件重复全量枚举。
  恢复作业的 OS 存活状态不等于原始退出结果；只有身份匹配的存活进程可由扩展受控停止，不能伪造退出码或重接输出。
  来源调用输出与作业后续日志分开呈现；保存日志从专用目录按稳定所属会话与作业 ID 派生。

### 导航列表选中高亮：一块选中药丸（docs/design/54 / 56）

左侧边栏与设置浮窗左栏的选中底色各只有一块，共用同一个选中药丸 hook
（`hooks/useSelectionPill.ts`，`nav` 是事件委托与定位根，桌面左栏另传独立的 `scrollArea`）。
顶部导航项 / 设置、历史会话行、设置分区行的 `data-side-active` 标记换行时，药丸沿同一条
`GLIDE_MOTION.glide` 时长与 easeOut 曲线、定帧时间轴（封顶 60fps）滑到新行：

- 可承载选中的新行**必须打 `data-side-active` 标记**（页面级 `"page"`、会话行
  `"session"`，查询顺序即 page 先于 session 的优先级），禁止再在行 CSS 里写
  选中 `background`——行上只保留文字强调与强调条，底色一律药丸承担。
- 药丸同时表达「指向」与「选中」，有效落点 = 悬停行 ?? 选中行：指针悬停在
  `data-side-hover` 行（新建任务、选项 / 项目 / 历史 / 设置分区）上时药丸沿曲线跟随，
  离开列表后滑回选中行（不能像下拉那样停在原地——药丸还承担选中高亮）。承担药丸的行
  **不得再写 `:hover` 底色与常驻填充**——newTask 的 bg-surface 常驻底曾被读成
  "一直处于激活态"；标题位移、⋯ 揭示、悬浮卡等其余悬浮反馈仍归行自身。
  不做按住擦选：跨行拖动松手会误开会话。
- 落点由 MutationObserver（属性 + 子树）跟踪。桌面左栏再监听列表滚动及内容尺寸变化，
  高亮仅覆盖实际可见的行段（含折叠裁剪），避免盖住固定底栏。选中行卸载后淡出，
  重新出现时瞬移落位；不在 store 里另存一份高亮状态。
- 瞬移只认「没有停驻目标」或「正在淡出」，**正常换行必须走滑行**——瞬移条件一旦
  误判成"目标变了"，整条曲线就被短路成瞬移，而其余表现（落点、标记、淡入淡出）全部
  正常，极易漏检（docs/design/54 §四）。

## Git 约定

- 分支：`main` 为稳定分支，功能开发用 `feat/<主题>`、修复用 `fix/<主题>`。
- 提交信息遵循 Conventional Commits：`feat:` / `fix:` / `chore:` / `docs:` / `refactor:`。
- **唯一公开仓库是 `yokii89/Pi-Agent-Desktop`**（`yokii89/PiDesk` 已停用，不再推送）：更新源写死在 `electron-builder.yml` 的 `publish.repo` 与 `src/shared/update.ts` 的常量里，改这两处等于改线上客户端的升级通道。
- 本地 `main` 就是发布仓库的 `main`：`git push origin main` 直接生效，提交逐条公开可见。发版是 `pnpm release x.y.z`（本地 bump + commit + tag，不自动推）之后按脚本提示 `git push origin main` 与 `git push origin v<版本>`，推 tag 触发 CI 构建并创建 Release。
- **Release 正文只有一个来源**：`release-notes/v<版本>.md`，**双语**（英文在前、简体中文在后，与 README 顺序一致），面向使用者写「你能做什么」，**不要**出现文件路径、配置键名、docs 编号等内部信息。CI 用 `gh release create --notes-file` 原样发布，不再用 `--generate-notes`（本仓库直推 main、无 PR，自动正文只剩一行 Full Changelog）。`scripts/release.mjs` 在 bump 前校验该文件存在且非空，**必须先把它单独提交再跑发版**——tag 一旦推上去而缺文件，CI 会失败并留下一个没有 Release 的 tag。
