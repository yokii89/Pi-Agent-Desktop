# 移除自动预热后的回归结果

验证日期：2027-01-01。会话 Runtime 的推测性提前启动已删除。本记录对应移除后的实现；移除前的性能测量与 120 次原始结果仍保留在 [RESULTS](./RESULTS.md) 和其引用的原始目录中。

## 实现范围

- 删除自动预热调度、候选与待用新会话 ID、在途预热复用、隐藏实例与晋升、预热回收分支、专属诊断与计数。
- 删除预热设置、同步字段、IPC、preload 与渲染层 API、共享类型和专属文案。旧设置中的 sessionPrefetchEnabled 只兼容忽略，不透传或再次写回。
- 保留正常发送初始化、ready barrier、同会话 ID／JSONL 的存活实例复用，以及显式需要 Runtime 的操作。发送前仍应用并确认本地暂存的模式。
- 保留正常激活锁、空闲回收、启动失败及退出清理，不调整其他服务缓存或资源加载。没有新增依赖。
- 原 bench:prefetch 开关比较入口已移除，活动命令为 pnpm check:session-startup；本目录 TypeScript 验证代码继续由现有 tsconfig.json 包含。

## 真实页面结果

主证据为 [完整报告](../../artifacts/session-startup/removal-verified/report.md) 和 [原始结果](../../artifacts/session-startup/removal-verified/results.json)。默认矩阵共 4 个隔离 Electron 应用实例、8 次发送，全部通过。

| 场景 | 冷发送至新助手正文 ms | 复用发送至新助手正文 ms | 同一 Runtime PID | 退出清理 |
|---|---:|---:|---:|---|
| 冷历史／计划模式 | 2077.2 | 429.7 | 16152 | 通过 |
| 首页新会话／计划模式 | 1906.4 | 416.1 | 19696 | 通过 |
| 首页新会话／完全访问 | 1769.4 | 389.2 | 27028 | 通过 |
| 冷历史／完全访问 | 1944.7 | 433.2 | 22908 | 通过 |

每个场景使用真实生产 App、原生点击与文本输入、真实 Pi SDK 和本机回环 SSE 模型。userData、agent 目录、工作目录和环境均隔离，不使用个人会话或凭据。旧配置故意保留 sessionPrefetchEnabled=true，历史保存模式故意与本轮选项相反。

核对结果：

1. 首页停留、MCP 切页、打开目标会话、打开命令菜单和仅切换模式都没有创建 Runtime。发送前检查点及 100ms 连续采样均为零。
2. 每个实例只有一次 start IPC，发生在首次发送之后；两次 prompt 均获受理。首页首次发送与冷历史续发均能启动并显示本轮回复。
3. prompt 前检查实际 Runtime 的 live 访问模式已确认。本机模型同时检查计划上下文和 write/edit 工具权限；计划模式和完全访问均与本轮选择一致。
4. 两次回复均要求新的助手 entry ID、各自唯一的 ANSWER 标记、可见正文、完成页脚及无 Stop 按钮语义。历史助手 ID、用户气泡、工具、状态或启动提示不能通过，第二次回复也不能复用第一次正文。
5. 离开到 MCP 后返回原会话，第二次发送保留相同会话 ID 和 OS PID，没有再次 start。首页场景走顶栏 Back；历史场景再次点击已有历史行。
6. 四个场景均释放会话、等待实际进程退出并核对 PID 消失，remainingSessions=0、cleanup.completed=true；随后经过 app.quit 生命周期退出。

各场景的 complete-cold.png、complete-reuse.png、result.json、host.log 和 history-cold.json／history-reuse.json 与报告一并保留。后两者记录实际 JSONL 路径、元数据和主进程磁盘列表。

上述时间包含固定回环模型响应，仅作为本机发送链路回归证据，不代表真实供应商速度，也不是新的预热开关性能对比。

## 代码与断言验证

- pnpm typecheck：通过；最终脚本调整后另跑 pnpm exec tsc -p tsconfig.json --noEmit，通过。
- 修改文件 Biome：47 个 TypeScript、TSX 和 JSON 文件通过，无诊断；没有格式化工作区并发语音修改。
- 主进程现有 Vitest 全套：2041 通过、4 跳过，188 个文件通过、2 个文件跳过。包含正常启动复用、ready 失败与重试、模式门禁、回收及退出相关断言。
- 相关渲染层纯逻辑断言：7 个文件、112 项通过，覆盖 composerAccessMode、sessionPendingSends、slashCommandMenu、useRuntimeReconciliation、composerDrafts、sessionRunSignals 和 sessionSoundTriggers。
- node scripts/sessionPrefetch/verify.ts：通过，包含提前启动、错模式、历史或用户内容误认、复用时更换 PID 等负例。
- git diff --check：通过；依赖和 lockfile 无改动，package.json 只替换验证命令。

复跑入口与参数见 [README](./README.md)。使用新的输出目录；脚本会拒绝覆盖已有 results.json。调试失败产物（包括 removal-regression、removal-regression-final）继续保留，不能作为本轮通过报告；通过结论以 removal-verified 为准。

## 额外发现与验证边界

首页新会话首轮回复后，侧栏有时未刷新出新会话条目。已确认新 JSONL 存在且主进程 listAllSessions 能列出它，但页面侧栏只显示旧历史。证据见 [调试磁盘快照](../../artifacts/session-startup/removal-new-plan-history-debug/r1-new-plan-5000/history-cold.json)，最终首页截图也保留该现象。本轮没有修复这个额外问题，也未验证它在移除前是否存在，不能认定为已证实的既有问题。

首页复用通过现有顶栏 Back 返回原会话完成；没有据此声称新会话侧栏条目的刷新和再次点击路径已通过。冷历史的侧栏进入与返回路径已完成页面验证。

后续已修复该侧栏刷新问题，并将首页复用改为真实点击侧栏条目返回，补充可见、选中和去重检查。原因、改动及独立验证证据见 [侧栏刷新记录](./SIDEBAR_REFRESH_RESULTS.md)；上述原始回归结论保留。

未执行真实页面故障注入（启动失败、重试或取消的完整页面流程），也未执行真实供应商、第三方扩展组合、NSIS 安装、独立 Windows 归档或完整设备矩阵验收。相关异常路径以现有主进程、待发送和模式断言覆盖为限。

移除后的用户代价是冷会话发送时再等待 Runtime 启动。按移除前的本机实测，相比停留后命中预热约多等待 1.2 秒，换取不提前启动一个 Runtime、不提前占用约 128MiB 私有内存；具体等待随机器、扩展和系统状态变化。
