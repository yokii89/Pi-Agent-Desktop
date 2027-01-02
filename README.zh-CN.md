<div align="center">

# PiDesk

**[pi](https://github.com/earendil-works/pi) 的 Windows 桌面客户端**

[![官网](https://img.shields.io/badge/官方网站-pidesk--web.pages.dev-2E6BF0?logo=cloudflare&logoColor=white)](https://pidesk-web.pages.dev/)
[![Release](https://github.com/yokii89/Pi-Agent-Desktop/actions/workflows/release.yml/badge.svg)](https://github.com/yokii89/Pi-Agent-Desktop/releases)
![Platform](https://img.shields.io/badge/platform-Windows%2010%2B-0078D4?logo=windows11&logoColor=white)
![Electron](https://img.shields.io/badge/Electron%20%7C%20React%2019%20%7C%20TypeScript-19354C?logo=electron&logoColor=9FEAF9)
[![License: MIT](https://img.shields.io/badge/license-MIT-3DA639)](./LICENSE)

![PiDesk 主界面：会话区、文件面板与终端分屏](./assets/images/hero-session.webp)

[English](./README.md) ｜ **简体中文** ｜ 🌐 **[官方网站](https://pidesk-web.pages.dev/)**

</div>

> 内置官方 Pi SDK，沿用你的模型配置和会话历史。

PiDesk 是开源 coding agent [pi](https://github.com/earendil-works/pi) 的 Windows 桌面客户端。当前分支使用官方 Pi SDK，每个会话运行在独立的 Electron 子进程中，无需另外安装 Pi CLI。会话历史始终是 pi 原生的 JSONL 文件，终端里的 pi 与 PiDesk 里的 pi 是同一份数据。**[官方网站](https://pidesk-web.pages.dev/)** 有带截图的完整导览和两段真操作演示。

## 只做客户端该做的事

- agent 循环、模型鉴权、上下文压缩、工具执行，全部发生在 pi 进程里。PiDesk 补上的是它们外面的桌面工作台：把事件流渲染成可读的文档，把项目、终端、浏览器和 git 变更摆在旁边。
- **会话历史始终是 pi 原生文件。** 不复制正文、不做二次同步、不存在「两份数据谁为准」；PiDesk 只另存标题、归档、置顶这类标记。卸载 PiDesk，你的会话在终端里照样打得开。
- **MCP 配置写在 pi 的用户级 `mcp.json`**，与 CLI 共用一份。
- **没有 PiDesk 账号，也没有 PiDesk 的模型额度。** 模型鉴权由 pi 自身配置承担；GitHub 登录是可选项，用来同步设置。
- Pi SDK 随 PiDesk 更新，不会因为系统 PATH 中的 pi 版本变化而切换。

## 功能

### 中央会话区

- AI 回复一律按**文档流 Markdown** 渲染：GFM 表格、编号列表、行内 code 芯片、代码块一键复制。不用聊天气泡——一次 200 行的回答是一篇文档，不该被切成 20 个色块。
- 工具调用压成一行紧凑状态行，连续调用自动折叠成摘要头（「已运行 2 条命令 · 已读取 3 个文件」）；思考过程默认收成一行，点开才展开。
- **多会话并行**：默认 8 个 pi 进程同时存活，1–32 可调；切换绝不杀进程，超出上限时是新会话启动失败，而不是挤掉旧会话。
- `@` 文件引用是原子化 token + 只读文件芯片；图片可粘贴、可拖放，任意文件都能作为附件。
- **问题导航分段栏**：每条提问一个跳转锚点，几十轮之后还能一步回到那一问。
- 输入框旁常驻上下文用量；**本轮文件编辑汇总**在同一行给出撤销与审阅；整篇会话可**导出成 Markdown 或 HTML**（Markdown 正文按原顺序排，思考与工具调用折成折叠块，图片只记数量不落盘；HTML 走 pi 原生导出）。
- 访问模式：内置「完全访问」，扩展可通过 SDK 注册自己的模式（计划模式就是一个扩展示例）。
- 流式渲染走约 32ms 合批的事件流，渲染层按 `sessionId` 路由，并行会话互不串台。

![会话区：用户气泡、运行头、思考折叠与工具调用摘要行](./assets/images/session-flow.webp)

*用户气泡 · 运行头（32s · 64.1K tokens）· 思考折叠 · 「已运行 2 条命令」摘要行 · 带 +1 −1 的编辑行*

### 工作台面板

都是真组件，不是 iframe 占位：node-pty 起的真终端、内嵌的真 Chromium、读 git working tree 的真 diff。

| ![文件树与源码预览](./assets/images/file-preview.webp) | ![终端左右分屏](./assets/images/terminal-split.webp) |
| :---: | :---: |
| **文件** —— 项目文件树、模糊搜索快速打开、CodeMirror 源码查看与就地编辑、文档预览、音视频播放与 Mermaid 图表。 | **终端** —— node-pty + xterm，多页签、左右或上下分屏，cwd 跟随当前项目。 |

| ![内嵌浏览器的元素拾取](./assets/images/browser-pick-hover.webp) | ![浮窗形态的代码审查](./assets/images/review-floating.webp) |
| :---: | :---: |
| **浏览器** —— 导入登录态（Cookie）；拾取模式悬停高亮、点选展开检查器，按 Enter 把元素送进输入框；样式可热改。 | **审查** —— working tree 变更列表 + 逐行 diff，可停靠可浮窗，底部直接暂存 / 提交 / 推送，还有可回滚的 git 快照。 |

音视频预览支持拖动进度、音量与倍速，隐藏文件面板时暂停。实际能否播放取决于文件编码；无法播放时可用系统应用打开。独立 `.mmd` / `.mermaid` 文件默认显示图表，可放大查看、复制为图片，也可切换到源码进行编辑。

在**审查**中，可点击 Diff 行旁图标添加批注，也可选中多行后右键批注。跨文件收集意见后，在审查底部编辑批注，再点**添加到输入栏**，统一附上路径、原始代码与新旧行号。代码已变化或无法核对时会先提示确认，并在回填内容中保留警告。批注仅保留在本次应用运行期间；回填会保留原有草稿，由你确认发送。

分屏会优先复用一个已经在跑的终端，而不是再开一个会话；隐藏面板也不会 kill pty——窗格是看终端的方式，不是关终端的方式。

### pi 的生态，装进面板里

PiDesk 不制造生态，只做生态的宿主。

- **扩展** —— 管理 pi packages：安装 / 卸载 / 启停，分全局与当前项目，扩展、技能、提示模板、主题都能按资源级开关。
- **MCP 服务器** —— 配置增删改、状态探测、热重载进正在跑的会话；市场支持官方注册表搜索 + 精选清单一键预填，不用手抄 JSON。会话区用同一套状态行承接 `mcp__*` 调用。
- **View SDK**（`@pidesk/view-sdk`） —— 可序列化的 View 协议 + 宿主能力协商 + 软降级：扩展声明要装在哪个槽位、需要什么能力，宿主逐项裁决，装不下就按声明降级。八个挂载槽位，pi 本体零改动。
- **定时任务**与**用量统计**（汇总卡片 + 按天/按月趋势 + 按模型明细），定时任务复用同一套会话引擎。

| ![扩展页管理 pi packages](./assets/images/extensions.webp) | ![MCP 市场：注册表搜索与精选清单](./assets/images/mcp-market.webp) |
| :---: | :---: |
| **扩展页** —— pi packages，外加扩展 / 技能 / 提示模板 / 主题的资源级开关。 | **MCP 市场** —— 官方注册表搜索与精选清单一键预填。 |

### 桌面体验

中英双语界面、亮暗主题、自定义标题栏、系统托盘、可替换标识 / 文案 / 字体的开屏动画、Windows 桌面通知与分场景提示音、可选的 GitHub 登录同步设置、应用内自动更新（GitHub Releases）——有新版本时，侧栏「设置」旁边会出现一个 **「更新」** 按钮。

### 语音输入

本分支在「设置 → 语音输入」提供两种本机转写方式：下载内置离线模型，或连接本机 Whisper 兼容服务。Whisper small/turbo 支持中英文；Parakeet v3 支持欧洲语言，Canary 180M Flash 支持英语、法语、德语和西班牙语。模型单独下载，不随安装包分发。

保存语音设置后，点击输入栏麦克风开始录音，再次点击结束。识别文字进入可编辑草稿，由你检查后发送；单次最多 30 秒，可按 Escape 取消。本机服务配置与验证范围见[语音输入说明](./scripts/voice/README.md)。

也可在语音设置中启用「全局按住说话」并保存，再从会话顶栏授权桌面窗口。默认按住 Ctrl+Shift+Space 录音，松开转写；原任务仍有效且会话空闲时自动提交，状态变化则保留到原会话草稿。执行中说话会先停止桌面输入，新指令需重新授权后发送。普通麦克风入口保持草稿行为。

## 我们刻意没做的六件事

客户端不该变成第二个 agent。下面每一条都是「本来可以做，但做了就会和 pi 抢职责」。

| 没做 | 为什么 |
| --- | --- |
| 会话正文副本 | 正文始终是 pi 原生 JSONL。PiDesk 只另存标记，外加整篇导出成 Markdown 或 HTML 的能力。 |
| 捆绑外部 CLI | 直接调用 Pi SDK，不必再安装、定位和维护单独的 pi 命令。 |
| 账号体系 | 模型鉴权归 pi。不登录 GitHub 也完全能用。 |
| 聊天气泡 UI | agent 的输出本来就是文档。 |
| 重造 agent 能力 | 子代理、权限门、沙箱属于 pi 的扩展生态。PiDesk 负责把它们渲染出来，并让扩展通过 SDK 注册视图与访问模式。 |
| 跨平台 | 只做 Windows 10/11。省下的预算全花在桌面集成上：托盘、原生通知、分场景提示音、自动更新。 |

## 开始使用

1. 从 [Releases](https://github.com/yokii89/Pi-Agent-Desktop/releases) 下载安装包，或从本分支构建。以下说明适用于「设置 → 配置」显示内置 Pi SDK 的版本；旧版本仍需外部 Pi CLI。
2. 在设置中配置模型凭据，或沿用已有的 Pi 配置。
3. 选择项目目录，新建任务。Bash 工具、远程扩展包及本地 MCP 服务仍需相应的 Shell、Git、包管理器或服务程序。

想先看再装？[官网](https://pidesk-web.pages.dev/#demo)有两段录自运行实例的演示：MCP 全流程，以及把网页元素拾取进对话。

## 本地开发

前置要求：Windows 10/11 · Node.js ≥ 22.19 · [pnpm](https://pnpm.io)（版本由 `packageManager` 字段锁定）

`pnpm build`、`pnpm start` 与 `pnpm dist` 还会构建实验中的 Windows helper，需要 Rust/Cargo 1.96.0 和 MSVC x64 构建工具；安装版用户无需 Rust。当前分支在本机首次同意后支持已授权任务内跨应用连续操作。在设置中启用“桌面操作”并重启会话进程，顶栏可手动选窗共享；前台使用窗口截图，后台仅使用 UIA 控件且不截图。计划模式提供只读观察、定位和普通文字建议，教学需求由自然语言回答，必要时读取当前界面。

输入栏的完全访问允许已授权任务连续执行支持的动作；权限、目标身份、最新观察、接管和生命周期仍逐次校验，操作后获取新证据并独立复核完成结果。顶栏保留共享状态、继续与停止入口。专用 Guide 屏幕标注和逐步等待已移除。[验证结果与剩余验收项](./scripts/computerUse/README.md)单独记录，实体快捷键与真实麦克风的联合验收仍待完成。

```bash
pnpm install   # node-pty 需要针对 Electron ABI 重编译时，先跑 pnpm run rebuild:native
pnpm dev       # 一条命令：tsc 编译主进程 + Vite HMR 渲染层 + 自动重启 Electron
pnpm dist      # 产出 Windows NSIS 安装包与 SHA-256 校验和（release/）
```

| 脚本 | 说明 |
| --- | --- |
| `pnpm dev` / `pnpm dev:renderer` | 完整开发链路 / 只起 Vite dev server（纯浏览器调渲染层） |
| `pnpm build` / `pnpm start` | 构建产物 / 以产物启动 |
| `pnpm dist` / `pnpm release` | 打包 / 本地 bump + tag 触发 CI 发版 |
| `pnpm typecheck` / `pnpm lint` | tsc strict 检查 / Biome 格式化与 Lint |
| `pnpm check:agent-runtime` | 离线验证内置 SDK；[Windows 打包态验证](./scripts/agentRuntime/README.md) |
| `pnpm test:view` / `pnpm test:sdk:coverage` | 协议与 SDK 测试 / SDK 覆盖率 |

推送 `v*` tag 时，GitHub Actions 自动构建并发布到 Releases。更新日志在 `release-notes/<tag>.md`，中英双语。

## 架构一览

| 目录 | 职责 |
| --- | --- |
| `src/main` | Electron 主进程：会话调度、终端 pty、内嵌浏览器、git、MCP、窗口与设置 |
| `src/runtime` | 独立进程：Pi SDK、工具、扩展与一次性任务 |
| `src/preload` | `contextBridge` 白名单 API（`window.pidesk`） |
| `src/renderer` | React 19 界面：会话区、面板、设置、扩展 View 宿主 |
| `src/shared` | IPC 协议、i18n 文案表、共享类型 |
| `packages/view-sdk` | 扩展端 SDK（发布为 `@pidesk/view-sdk`） |

主/渲染通信统一走 `ipcMain.handle`（请求-响应，一律返回 `{ ok, data \| error }`）与 `webContents.send`（推送，如终端流与会话事件流），渲染进程没有 Node 能力。会话推送必带 `sessionId`，多个 pi 进程复用同一条通道。

## 扩展开发

```bash
npm install @pidesk/view-sdk
```

```ts
import { connectDesktopView, viewOnDesktop } from "@pidesk/view-sdk";

const desktop = connectDesktopView(); // 同步探测环境变量，socket 懒连接
if (desktop) {
  await viewOnDesktop(desktop, {
    title: "选择模型",
    root: { type: "list", id: "model", items: [{ value: "a", label: "A" }] },
    actions: [{ id: "cancel", label: "取消", kind: "submit", variant: "ghost" }],
  });
}
```

挂载槽位：`modal` · `stream` · `widget` · `panel` · `sidebar` · `header` · `settings` · `access-mode`。在纯终端 pi 里跑时环境变量探测返回 `null`，扩展自动退回自己的 TUI——同一个包在两种宿主下都能用。

## 文档

- **[官方网站](https://pidesk-web.pages.dev/)** —— 带截图与演示的完整导览（中英双语）
- [AGENTS.md](./AGENTS.md) —— 开发约定、固定技术栈、中央会话区渲染规则
- [@pidesk/view-sdk 参考](./packages/view-sdk/README.md) —— 协议、槽位、能力协商、限额
- [pi](https://github.com/earendil-works/pi) —— PiDesk 驱动的那个 agent

## 开源协议

PiDesk 以 [MIT](./LICENSE) 协议开源。仓库内第三方资产沿用其自身许可：文件类型图标源自 [vscode-jetbrains-icon-theme](https://github.com/peakoss/vscode-jetbrains-icon-theme)（JetBrains Design Resources，Apache 2.0），许可见 [src/renderer/fileIcons/NOTICE.md](./src/renderer/fileIcons/NOTICE.md)。
