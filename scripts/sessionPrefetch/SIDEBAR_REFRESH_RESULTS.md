# 首页新会话侧栏刷新修复

日期：2027-01-01。对应早期会话启动回归发现的「新 JSONL 已保存，侧栏仍只有旧历史」问题。

## 原因与改动

SDK 会在首次消息落盘前分配 sessionFile，主进程读取状态后将路径推给 Renderer。原侧栏将「Runtime 已返回路径」当作「磁盘列表已接上」，立即停止生成 pending 行；同时 claimSessionFile 看到路径就提前返回，不再更新磁盘列表。两者的先后顺序导致新条目消失，甚至首轮完成后仍不出现。

- 发送时按是否已有磁盘摘要登记 pending 行，兼容显式操作提前启动的空会话。Runtime 提供路径后，继续保留发送时的标题、时间、项目与名字，直到同一文件出现在磁盘列表中；选中态跟随当前展示的行。
- 认领与收口始终重新读取历史列表，只有磁盘列表包含对应文件才结束有限重试；使用真实磁盘摘要，避免重新生成时间或覆盖标题。
- 历史读取串行合并，在途期间的新请求补读后再交付，避免旧结果覆盖新会话；读取完成立即释放在途状态，保留完成瞬间发起的下一次刷新。
- 页面回归改为首页与历史场景都从侧栏返回，增加条目可见、选中和无重复检查；分析器拒绝缺少侧栏证据的结果。

## 验证

先新增断言复现修复前的三种漏显：已有路径但列表为空、列表仅含其他文件、图片标题与改名在路径切换时丢失。修复后这些断言通过，且缺失的旧历史不会被重新生成。

- pnpm typecheck：通过。
- Renderer 现有 Vitest 全套：145 个文件、1482 项通过，包括 17 项侧栏合并/认领断言和 5 项刷新并发断言。
- 本次修改的 7 个 TypeScript/TSX 文件 Biome 检查：通过。
- node scripts/sessionPrefetch/verify.ts：通过，包含缺失侧栏可见或选中证据的负例。
- git diff --check：通过。

最终生产构建的真实页面回归：

~~~powershell
pnpm check:session-startup --dwell 5000 --output artifacts/session-startup/sidebar-refresh-final
~~~

| 场景 | 两轮回复 | 侧栏显示、选中与去重 | 离开后点击侧栏返回 | 同一 Runtime/PID | 退出清理 |
|---|---|---|---|---|---|
| 首页新会话／计划模式 | 通过 | 通过 | 通过 | 通过 | 通过 |
| 首页新会话／完全访问 | 通过 | 通过 | 通过 | 通过 | 通过 |
| 冷历史／计划模式 | 通过 | 通过 | 通过 | 通过 | 通过 |
| 冷历史／完全访问 | 通过 | 通过 | 通过 | 通过 | 通过 |

共 4 个隔离 Electron 实例、8 次正常发送。每个实例只启动一次 Runtime，退出时均 remainingSessions=0、cleanup.completed=true。使用真实 React 页面、Pi SDK、原生输入与本机回环模型，不读取个人会话或凭据。

证据见 [最终报告](../../artifacts/session-startup/sidebar-refresh-final/report.md) 与 [原始结果](../../artifacts/session-startup/sidebar-refresh-final/results.json)，各场景目录保留完成截图、JSONL/磁盘列表快照与轨迹。先前的立即发送和停留矩阵保留于 sidebar-refresh-new、sidebar-refresh-matrix，不替代最终构建证据。

验证范围为开发工作区的生产构建；图片标题、改名和项目归属由纯逻辑断言覆盖，未单独执行这些入口的真实页面矩阵。未执行 NSIS 安装或独立 Windows 归档验收。
