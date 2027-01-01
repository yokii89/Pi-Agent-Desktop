import fs from "node:fs/promises";
import path from "node:path";
import type { TrialResult } from "./types";

export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[Math.max(0, Math.ceil(ordered.length * p) - 1)];
}

/** Retain failures and individual trials; aggregates never substitute missing observations with zero. */
export async function writeReport(directory: string, trials: TrialResult[], metadata: object) {
  const groups = new Map<string, TrialResult[]>();
  for (const trial of trials) {
    const key = `${trial.config.scenario}/${trial.config.enabled ? `on-${trial.config.dwellMs}` : "off-0"}`;
    const group = groups.get(key) ?? [];
    group.push(trial);
    groups.set(key, group);
  }
  const summaries = [...groups]
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([key, group]) => {
      const passed = group.filter((trial) => trial.status === "passed");
      const metricKeys = Object.keys(passed[0]?.metrics ?? {}) as (keyof NonNullable<
        TrialResult["metrics"]
      >)[];
      const metrics = Object.fromEntries(
        metricKeys.map((key) => {
          const values = passed.flatMap((trial) => {
            const value = trial.metrics?.[key];
            return typeof value === "number" ? [value] : [];
          });
          return [
            key,
            { n: values.length, p50: percentile(values, 0.5), p95: percentile(values, 0.95) },
          ];
        }),
      );
      const resourceKeys = [
        "runtimeCountBeforeSend",
        "runtimeWorkingSetBeforeSendMiB",
        "runtimePrivateBeforeSendMiB",
        "peakRuntimeWorkingSetMiB",
        "peakRuntimePrivateMiB",
        "idleRuntimePrivateMiBSeconds",
        "extraProcessSecondsBeforeSend",
        "startupMs",
        "prefetchStartupMs",
      ] as const;
      const resources = Object.fromEntries(
        resourceKeys.map((key) => {
          const values = passed.flatMap((trial) => {
            const value = trial.prefetch?.[key];
            return typeof value === "number" ? [value] : [];
          });
          return [
            key,
            { n: values.length, p50: percentile(values, 0.5), p95: percentile(values, 0.95) },
          ];
        }),
      );
      const outcomes = Object.fromEntries(
        ["hit-ready", "waited-inflight", "cold"].map((outcome) => [
          outcome,
          passed.filter((trial) => trial.prefetch?.outcome === outcome).length,
        ]),
      );
      const paired = passed.flatMap((trial) => {
        const baseline = trials.find(
          (other) =>
            other.status === "passed" &&
            other.config.round === trial.config.round &&
            other.config.scenario === trial.config.scenario &&
            !other.config.enabled,
        );
        return baseline?.metrics && trial.metrics
          ? [
              {
                round: trial.config.round,
                answerSavedMs:
                  baseline.metrics.sendToVisibleAnswerMs - trial.metrics.sendToVisibleAnswerMs,
                completeSavedMs: baseline.metrics.sendToCompleteMs - trial.metrics.sendToCompleteMs,
              },
            ]
          : [];
      });
      return {
        key,
        n: passed.length,
        failed: group.length - passed.length,
        metrics,
        resources,
        outcomes,
        paired,
      };
    });
  await fs.writeFile(
    path.join(directory, "results.json"),
    `${JSON.stringify({ ...metadata, summaries, trials }, null, 2)}\n`,
  );
  const columns = [
    "trial",
    "scenario",
    "enabled",
    "requestedDwellMs",
    "thinking",
    "status",
    "outcome",
    "reason",
    "skipReasons",
    ...Object.keys(trials.find((trial) => trial.metrics)?.metrics ?? {}),
    "runtimeCountBeforeSend",
    "runtimeWorkingSetBeforeSendMiB",
    "runtimePrivateBeforeSendMiB",
    "prefetchStartupMs",
    "idleRuntimePrivateMiBSeconds",
  ];
  const csv = (value: unknown) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  const rows = trials.map((trial) => ({
    trial: trial.config.id,
    scenario: trial.config.scenario,
    enabled: trial.config.enabled,
    requestedDwellMs: trial.config.dwellMs,
    thinking: trial.config.thinking,
    status: trial.status,
    ...trial.prefetch,
    skipReasons: trial.prefetch?.skipReasons.join(";"),
    ...trial.metrics,
  }));
  await fs.writeFile(
    path.join(directory, "trials.csv"),
    `${[
      columns.join(","),
      ...rows.map((row) => columns.map((column) => csv(Reflect.get(row, column))).join(",")),
    ].join("\n")}\n`,
  );
  const fmt = (value: number | null | undefined) => (value == null ? "N/A" : value.toFixed(1));
  const cell = (group: (typeof summaries)[number], key: string) => {
    const metric = group.metrics[key];
    return metric ? `${fmt(metric.p50)} / ${fmt(metric.p95)}` : "N/A";
  };
  const output = [
    "# 自动预热页面性能实测",
    "",
    "> 自动生成；所有时间为 ms。等待指标为 p50 / p95。小样本 p95 接近最大值，不代表稳定尾延迟。",
    "",
    "| 场景/组别 | 成功/失败 | 输入可用 | 实际停留 | 发送→Runtime就绪 | 发送→受理 | 发送→可见思考正文 | 发送→可见回答 | 发送→完成 | 打开→完成 | 命中/在途等待/冷启动 |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
    ...summaries.map(
      (group) =>
        "| " +
        group.key +
        " | " +
        group.n +
        "/" +
        group.failed +
        " | " +
        [
          "inputUsableMs",
          "actualDwellMs",
          "sendToRuntimeReadyMs",
          "sendToAcceptedMs",
          "sendToVisibleThinkingMs",
          "sendToVisibleAnswerMs",
          "sendToCompleteMs",
          "openToCompleteMs",
        ]
          .map((key) => cell(group, key))
          .join(" | ") +
        " | " +
        Object.values(group.outcomes).join("/") +
        " |",
    ),
    "",
    "资源为 p50；内存单位 MiB。发送前数值取实际发送点击附近的同步采样；峰值和积分来自 100ms 采样。",
    "",
    "| 组别 | 发送前Runtime数 | 发送前工作集 | 发送前私有内存 | 峰值私有内存 | Runtime启动ms | 预热尝试→就绪ms | 发送前私有内存MiB·s | 提前占用进程s |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ...summaries.map(
      (group) =>
        "| " +
        group.key +
        " | " +
        [
          "runtimeCountBeforeSend",
          "runtimeWorkingSetBeforeSendMiB",
          "runtimePrivateBeforeSendMiB",
          "peakRuntimePrivateMiB",
          "startupMs",
          "prefetchStartupMs",
          "idleRuntimePrivateMiBSeconds",
          "extraProcessSecondsBeforeSend",
        ]
          .map((key) => fmt(group.resources[key]?.p50))
          .join(" | ") +
        " |",
    ),
    "",
    "每轮真实页面导航、预热通知、发送 IPC、utilityProcess、Pi SDK 和生产 React UI 均保留。本机 HTTP 固定在请求后 80ms 发思考、240ms 发正文、400ms 结束，不代表真实供应商响应速度。",
    "",
    "可见时间要求本轮助手条目、唯一内容标记、视口命中检查，并经过一帧及帧后任务；完成要求完整正文、本轮页脚可见且按钮退出 Stop 语义，图标形变可能在此后收尾。截图 complete.png 在计时后生成。测量是 Chromium 已有绘制机会的保守上界，不能证明显示器物理扫描时刻。",
    "",
    "思考为 collapsed 时正文保持产品默认折叠，N/A 表示未显示；thinkingIndicator 另存于 JSON/CSV。expand 会在本轮思考头出现后用原生点击展开，时间包含该交互和展开动画。",
    "",
    "主进程时钟通过测试私有 IPC 的 9 次往返最小 RTT 校准，测试前后各一次并插值；原始时间、偏移、半 RTT 不确定性与漂移均保留。页面各阶段直接使用同一个 Renderer 时钟。",
    "",
    "hit-ready 只认实际被发送消费、且点击前已就绪的预热进程；waited-inflight 只认实际消费了仍在启动的预热进程；cold 即显式冷启动。各轮保留原始 hintId、进程 sessionId、真实 inputId、跳过/取消原因与进程资源轨迹。",
    "",
    "比较目标是发送后的等待；停留 5 秒并非总耗时减少 5 秒。openToCompleteMs 把用户输入停留也计算在内。工作集可能重复计共享页；私有内存和 MiB·s 用于资源成本比较。100ms 采样可能漏掉更短峰值。",
    "",
    "每组使用同样的内置能力默认值、8轮固定历史、隔离配置、无用户扩展、英文界面，关闭启动动画和提示音。每轮新建 Electron 进程，顺序按固定种子轮换；OS 文件缓存未清空，因此这是应用冷 Runtime、系统缓存逐渐变热的比较。",
    "",
    "详细口径与复跑命令见 scripts/sessionPrefetch/README.md。results.json 包含环境、构建指纹、配置、失败样本与配对差值；trials.csv 可直接导入表格。",
    "",
  ];
  await fs.writeFile(path.join(directory, "report.md"), output.join("\n"));
  return summaries;
}
