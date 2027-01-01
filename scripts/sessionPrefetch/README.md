# 会话按需启动页面回归

2027-01-01 已移除会话 Runtime 自动预热。本目录沿用原隔离 Electron 宿主、本机 SSE 模型 fixture、原生输入和页面可见性检查，现用于验证按需启动。没有开关对比入口或产品诊断旁路，没有新增依赖。

移除前的性能结论和 120 次原始结果见 [RESULTS](./RESULTS.md)，原测量口径见 [历史存档](./HISTORICAL_BENCHMARK.md)。它们对应移除前的代码；当前脚本不再复跑预热开启/关闭矩阵。

本次移除后的完整矩阵、检查结果与未验证范围见 [回归结果](./REGRESSION_RESULTS.md)。早期回归另发现首页新会话的侧栏条目有时未刷新，后续修复与验证见 [侧栏刷新记录](./SIDEBAR_REFRESH_RESULTS.md)。当前首页与历史场景均从侧栏返回原会话，并检查条目可见、选中及无重复；原报告保留当时的验证范围。

## 运行

在仓库根目录运行，会打开专用 PiDesk 窗口。保持窗口可见，不最小化、遮挡或操作它。

~~~powershell
# 默认 1 轮：新会话/冷历史 × 完全访问/计划模式，共 4 个独立应用实例、8 条新助手回复
pnpm check:session-startup

# 已有相同源码和配置的构建时复用；指纹不同会拒绝运行
pnpm check:session-startup --reuse-build --thinking expand --output artifacts/session-startup/repeat-expanded

# 单场景调试；保留失败结果
pnpm check:session-startup --scenario history --mode plan --output artifacts/session-startup/history-plan

# 验证证据判定的负例，不启动窗口
node scripts/sessionPrefetch/verify.ts
~~~

参数：--runs 为 1～30，默认 1；--scenario 为 new 或 history，缺省两者；--mode 为 full 或 plan，缺省两者；--thinking 为 collapsed 或 expand；--dwell 接受逗号分隔的 0、500、1000、3000、5000，默认 5000。停留覆盖启动后的首页和打开目标页面两个阶段。--output 指定新目录，已有 results.json 时拒绝覆盖。默认写入 artifacts/session-startup/时间戳/。

构建使用现有 SDK tsc、主进程 tsc 和真实 Vite 生产配置，不启动 pnpm dev，不覆盖 release/。tsconfig.json 继续包含本目录的 TypeScript 验证代码。

## 验证内容

每个实例使用独立 userData、PI_CODING_AGENT_DIR、工作目录和环境，不读取个人凭据、扩展或会话。临时旧设置特意带 sessionPrefetchEnabled=true，验证遗留字段被忽略。历史 fixture 含八轮保存对话，保存的模式刻意与本轮选择相反，检查发送前确实覆盖旧状态。

1. 首页停留、离开到 MCP 页、打开新任务或冷历史时均核对 Runtime 数为 0。
2. 实际输入 / 并确认命令菜单可见，清空输入；实际选择计划模式、完全访问，最终停在待测模式。操作和停留后仍须为 0，期间还有 100ms 进程采样。
3. 原生鼠标点击发送；只允许一次正常 start IPC。主进程 ready barrier 和默认模型对齐后，在 prompt IPC 前检查 live 访问模式已确认，不能用本地芯片标签代替。
4. 本机模型请求检查本轮唯一输入、保存的历史，以及计划上下文与 write/edit 工具权限；固定 SSE 响应经过真实 SDK 与 React 渲染。
5. 首轮回复后检查侧栏条目可见、选中且仅有一条；离开到 MCP 页后，首页与历史场景均点击侧栏条目返回，再用同一模式发送第二条消息。会话 ID、OS PID 必须一致，不能出现第二次 start；模型须收到本实例第一轮回答。
6. 两次页面回答均要求新的助手 entry ID、本轮唯一正文、完成页脚和退出 Stop 状态，文字在视口内经过帧与帧后任务复核。历史、用户气泡、工具、状态和启动提示均不能通过。
7. 结束后取消采样、释放已启动的会话、等待实际退出并核对 OS PID 消失；关闭本机服务并清理本次临时目录。失败保留截图、页面文本和轨迹。

每个场景输出 result.json、host.log、complete-cold.png、complete-reuse.png，以及 history-cold.json / history-reuse.json（实际 JSONL、元数据与磁盘列表）；汇总为 results.json 和 report.md。失败不会被删除或替换成成功样本。发送等待时间按实测 IPC 校时对齐，模型为固定回环响应，只作为本机链路回归，不代表真实供应商速度。

## 其他检查

~~~powershell
pnpm typecheck
pnpm exec vitest run --config src/main/vitest.config.ts
pnpm exec vitest run --config src/renderer/vitest.config.ts stores/composerAccessMode.test.ts stores/sessionPendingSends.test.ts services/slashCommandMenu.test.ts
node scripts/sessionPrefetch/verify.ts
~~~

对本轮修改的 TypeScript、TSX 和 JSON 文件运行 Biome 检查。页面验证覆盖开发工作区的生产构建，不代表 NSIS 安装、独立 Windows 归档、真实供应商、第三方扩展组合或完整设备矩阵验收。
