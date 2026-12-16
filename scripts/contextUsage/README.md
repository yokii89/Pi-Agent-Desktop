# 上下文用量性能测量

运行入口：

```bash
pnpm exec node scripts/contextUsage/benchmark.ts current
```

不新增依赖，使用项目已有的 Vite、TypeScript、React 和 Electron。测量结果与构建包写入被 Git 忽略的 `temp/context-usage-benchmark/`。

对照某个源码快照时，快照目录须保留以下文件的项目相对路径：

- `src/main/session/sessionIpc.ts`
- `src/renderer/components/SessionArea/ContextUsageChip.tsx`
- `src/renderer/components/SessionArea/ContextUsagePanel.tsx`
- `src/renderer/stores/sessionBuckets.ts`
- `src/renderer/stores/sessionStore.tsx`
- `src/renderer/utils/contextUsageMetrics.ts`

```bash
pnpm exec node scripts/contextUsage/benchmark.ts before --source-root temp/context-usage-benchmark/before-source --build-only
pnpm exec node scripts/contextUsage/benchmark.ts after --compare-with before
```

`--build-only` 保存某一版本的可执行测量包；`--reuse-bundle` 复用已保存的包。`CONTEXT_BENCH_RUNS` 可指定 3–15 轮，默认 5 轮，前后顺序交替，结果取中位数。本轮基线取自优化开始时的工作区，包含此前已有的功能修复；不能用 Git HEAD 直接代替这个基线。

测量包括两层：

- Node：从实际 `sessionIpc.ts` 用 TypeScript AST 提取注册的 `getStats` handler，保留参数校验、信封和处理分支；RPC 用固定 JSON 载荷替代，记录调用次数、UTF-8 载荷大小、JSON 解码及主进程计算耗时。另运行真实会话 reducer 和指标派生函数。
- Electron：生产模式 React、真实 `ContextUsagePanel` 和 CSS、真实会话 reducer；只替换应用导航/进程服务和订阅外壳。先预热，再同步投递 300 次 text/thinking 更新和 1 次完成事件。计时包括 reducer、React 更新和 DOM 提交；窗口隐藏，不测绘制、帧率或整个应用交互延迟。

每个场景使用 500 / 2,500 个用户轮次，即 1,000 / 5,000 条渲染条目。RPC 语料另含每轮一条工具结果和 40 条技能命令。前后会检查统计字段与最终浮窗可见正文一致，测量页还会断言完成事件确实触发订阅更新，避免错误的零重绘结果。

2026-12-16 的 5 轮原始数值、环境和源码/构建包指纹保存在 [results.json](./results.json)，解释见 [性能对比报告](../../docs/reviews/context-usage-performance.md)。完整本地输出为 `temp/context-usage-benchmark/after-comparison.json`。
