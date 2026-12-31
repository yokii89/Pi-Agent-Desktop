import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type ProcessSnapshot,
  type ProcessSnapshotRow,
  ProcessWatcher,
  WATCH_TIMING,
} from "./processWatch";

function row(partial: Partial<ProcessSnapshotRow> & { pid: number }): ProcessSnapshotRow {
  return {
    ppid: 0,
    name: "node.exe",
    commandLine: "",
    startedAt: 1000,
    ...partial,
  };
}

function snap(...rows: ProcessSnapshotRow[]): ProcessSnapshot {
  return new Map(rows.map((r) => [r.pid, r]));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** 根 pi → bash 壳 → vite 服务。 */
const baselineWithService = snap(
  row({ pid: 1, ppid: 0 }),
  row({ pid: 2, ppid: 1, name: "bash.exe", startedAt: 900 }),
  row({ pid: 300, ppid: 2, commandLine: "node vite", startedAt: 1100 }),
);
const baselineWithoutService = snap(
  row({ pid: 1, ppid: 0 }),
  row({ pid: 2, ppid: 1, name: "bash.exe", startedAt: 900 }),
);

describe("ProcessWatcher 边界编排", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("end 先于 baseline 到达：baseline 补齐后仍收口并登记", async () => {
    const baseline = deferred<ProcessSnapshot | null>();
    const enumerate = vi
      .fn<() => Promise<ProcessSnapshot | null>>()
      .mockImplementationOnce(() => baseline.promise)
      .mockResolvedValue(baselineWithService);
    const register = vi.fn();
    const watcher = new ProcessWatcher({ enumerate, register, markExited: vi.fn() });

    const started = watcher.noteBashStart("s1", 1, "t1");
    watcher.noteBashEnd("s1", "t1");
    baseline.resolve(baselineWithService);
    await started;

    await vi.advanceTimersByTimeAsync(WATCH_TIMING.settleMs + WATCH_TIMING.recheckMs[0]);
    expect(register).toHaveBeenCalledTimes(1);
    expect(register.mock.calls[0]?.[0]).toMatchObject({
      sessionId: "s1",
      pid: 300,
      sourceToolCallId: "t1",
    });
    watcher.dispose();
  });

  it.each([false, true])(
    "并发调用分别收口，不因基线返回顺序留下永久保护（逆序 %s）",
    async (reverse) => {
      const first = deferred<ProcessSnapshot | null>();
      const second = deferred<ProcessSnapshot | null>();
      const enumerate = vi
        .fn<() => Promise<ProcessSnapshot | null>>()
        .mockImplementationOnce(() => first.promise)
        .mockImplementationOnce(() => second.promise)
        .mockResolvedValue(baselineWithoutService);
      const watcher = new ProcessWatcher({ enumerate, register: vi.fn(), markExited: vi.fn() });
      const a = watcher.noteBashStart("s1", 1, "a");
      const b = watcher.noteBashStart("s1", 1, "b");
      watcher.noteBashEnd("s1", "b");
      watcher.noteBashEnd("s1", "a");
      if (reverse) {
        second.resolve(baselineWithoutService);
        await b;
        first.resolve(baselineWithoutService);
        await a;
      } else {
        first.resolve(baselineWithoutService);
        await a;
        second.resolve(baselineWithoutService);
        await b;
      }
      await vi.advanceTimersByTimeAsync(WATCH_TIMING.settleMs);
      expect(watcher.hasPotentialBackgroundWork("s1", baselineWithoutService)).toBe(false);
      watcher.dispose();
    },
  );

  it("并发调用中先结束的调用仍登记自己的后台作业，另一调用继续受保护", async () => {
    const enumerate = vi
      .fn<() => Promise<ProcessSnapshot | null>>()
      .mockResolvedValue(baselineWithService);
    const register = vi.fn();
    const watcher = new ProcessWatcher({ enumerate, register, markExited: vi.fn() });
    await watcher.noteBashStart("s1", 1, "a");
    await watcher.noteBashStart("s1", 1, "b");
    watcher.noteBashEnd("s1", "a");
    await vi.advanceTimersByTimeAsync(WATCH_TIMING.settleMs + WATCH_TIMING.recheckMs[0]);
    expect(register).toHaveBeenCalledWith(
      expect.objectContaining({ pid: 300, sourceToolCallId: "a" }),
    );
    expect(watcher.hasPotentialBackgroundWork("s1", baselineWithoutService)).toBe(true);
    watcher.noteBashEnd("s1", "b");
    enumerate.mockResolvedValue(baselineWithoutService);
    await vi.advanceTimersByTimeAsync(WATCH_TIMING.settleMs);
    expect(watcher.hasPotentialBackgroundWork("s1", baselineWithoutService)).toBe(false);
    watcher.dispose();
  });

  it.each([false, true])("被权限拦下的调用不认领随后作业，基线已返回=%s", async (ready) => {
    const first = deferred<ProcessSnapshot | null>();
    const enumerate = vi
      .fn<() => Promise<ProcessSnapshot | null>>()
      .mockImplementationOnce(() => first.promise)
      .mockResolvedValue(baselineWithService);
    const register = vi.fn();
    const watcher = new ProcessWatcher({ enumerate, register, markExited: vi.fn() });
    const started = watcher.noteBashStart("s1", 1, "blocked");
    if (ready) {
      first.resolve(baselineWithoutService);
      await started;
    }
    watcher.noteBashEnd("s1", "blocked", true);
    expect(watcher.hasPotentialBackgroundWork("s1", baselineWithoutService)).toBe(false);
    await watcher.noteBashStart("s1", 1, "actual");
    watcher.noteBashEnd("s1", "actual");
    first.resolve(baselineWithService);
    await started;
    await vi.advanceTimersByTimeAsync(WATCH_TIMING.settleMs + WATCH_TIMING.recheckMs[0]);
    expect(register).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ pid: 300, sourceToolCallId: "actual" }),
    );
    watcher.dispose();
  });

  it("下一调用开始时不会取消上一调用已安排的收口", async () => {
    const watcher = new ProcessWatcher({
      enumerate: async () => baselineWithoutService,
      register: vi.fn(),
      markExited: vi.fn(),
    });
    await watcher.noteBashStart("s1", 1, "a");
    watcher.noteBashEnd("s1", "a");
    await watcher.noteBashStart("s1", 1, "b");
    watcher.noteBashEnd("s1", "b");
    await vi.advanceTimersByTimeAsync(WATCH_TIMING.settleMs);
    expect(watcher.hasPotentialBackgroundWork("s1", baselineWithoutService)).toBe(false);
    watcher.dispose();
  });

  it("无调用 ID 的结束事件只对唯一在途调用收口", async () => {
    const watcher = new ProcessWatcher({
      enumerate: async () => baselineWithoutService,
      register: vi.fn(),
      markExited: vi.fn(),
    });
    await watcher.noteBashStart("s1", 1, "a");
    await watcher.noteBashStart("s1", 1, "b");
    watcher.noteBashEnd("s1");
    await vi.advanceTimersByTimeAsync(WATCH_TIMING.settleMs);
    expect(watcher.hasPotentialBackgroundWork("s1", baselineWithoutService)).toBe(true);
    watcher.noteBashEnd("s1", "a");
    await vi.advanceTimersByTimeAsync(WATCH_TIMING.settleMs);
    expect(watcher.hasPotentialBackgroundWork("s1", baselineWithoutService)).toBe(true);
    watcher.noteBashEnd("s1");
    await vi.advanceTimersByTimeAsync(WATCH_TIMING.settleMs);
    expect(watcher.hasPotentialBackgroundWork("s1", baselineWithoutService)).toBe(false);
    watcher.dispose();
  });

  it("收口快照返回前取消会话，旧调用不能再登记进程或影响同 ID 的新调用", async () => {
    const closing = deferred<ProcessSnapshot | null>();
    const enumerate = vi
      .fn<() => Promise<ProcessSnapshot | null>>()
      .mockResolvedValueOnce(baselineWithoutService)
      .mockImplementationOnce(() => closing.promise)
      .mockResolvedValue(baselineWithService);
    const register = vi.fn();
    const watcher = new ProcessWatcher({ enumerate, register, markExited: vi.fn() });
    await watcher.noteBashStart("s1", 1, "a");
    watcher.noteBashEnd("s1", "a");
    await vi.advanceTimersByTimeAsync(WATCH_TIMING.settleMs);
    watcher.cancelSession("s1");
    await watcher.noteBashStart("s1", 1, "a");
    watcher.noteBashEnd("s1", "a");
    closing.resolve(baselineWithService);
    await vi.advanceTimersByTimeAsync(WATCH_TIMING.settleMs + WATCH_TIMING.jobSurviveMs);
    expect(register).not.toHaveBeenCalled();
    expect(watcher.hasPotentialBackgroundWork("s1", baselineWithoutService)).toBe(false);
    watcher.dispose();
  });

  it("取消所有并发调用后，迟到的基线不会重新加入保护", async () => {
    const baseline = deferred<ProcessSnapshot | null>();
    const watcher = new ProcessWatcher({
      enumerate: () => baseline.promise,
      register: vi.fn(),
      markExited: vi.fn(),
    });
    const a = watcher.noteBashStart("s1", 1, "a");
    const b = watcher.noteBashStart("s1", 1, "b");
    watcher.cancelSession("s1");
    baseline.resolve(baselineWithService);
    await Promise.all([a, b]);
    await vi.advanceTimersByTimeAsync(WATCH_TIMING.settleMs);
    expect(watcher.hasPotentialBackgroundWork("s1", baselineWithService)).toBe(false);
    watcher.dispose();
  });

  it("baseline 晚拍已含新服务：按创建时间判据仍登记", async () => {
    const enumerate = vi
      .fn<() => Promise<ProcessSnapshot | null>>()
      .mockResolvedValue(baselineWithService);
    const register = vi.fn();
    const watcher = new ProcessWatcher({ enumerate, register, markExited: vi.fn() });

    await watcher.noteBashStart("s1", 1, "t1");
    watcher.noteBashEnd("s1", "t1");
    await vi.advanceTimersByTimeAsync(WATCH_TIMING.settleMs + WATCH_TIMING.recheckMs[0]);
    expect(register).toHaveBeenCalledTimes(1);
    expect(register.mock.calls[0]?.[0]).toMatchObject({ pid: 300 });
    watcher.dispose();
  });

  it("baseline 里早于 bash 起点的既有服务不重复登记", async () => {
    const preexisting = snap(
      row({ pid: 1, ppid: 0 }),
      row({ pid: 2, ppid: 1, name: "bash.exe", startedAt: 900 }),
      row({ pid: 300, ppid: 2, commandLine: "node vite", startedAt: 500 }),
    );
    const enumerate = vi.fn<() => Promise<ProcessSnapshot | null>>().mockResolvedValue(preexisting);
    const register = vi.fn();
    const watcher = new ProcessWatcher({ enumerate, register, markExited: vi.fn() });

    await watcher.noteBashStart("s1", 1, "t1");
    watcher.noteBashEnd("s1", "t1");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(register).not.toHaveBeenCalled();
    watcher.dispose();
  });

  it("复核枚举失败不标 exited，后续档继续检查", async () => {
    const enumerate = vi
      .fn<() => Promise<ProcessSnapshot | null>>()
      .mockResolvedValueOnce(baselineWithoutService) // baseline
      .mockResolvedValueOnce(baselineWithService) // boundary
      .mockResolvedValueOnce(baselineWithService) // 1s：登记
      .mockResolvedValueOnce(null) // 5s：枚举失败
      .mockResolvedValue(baselineWithService); // 15s
    const register = vi.fn();
    const markExited = vi.fn();
    const watcher = new ProcessWatcher({ enumerate, register, markExited });

    await watcher.noteBashStart("s1", 1, "t1");
    watcher.noteBashEnd("s1", "t1");
    await vi.advanceTimersByTimeAsync(WATCH_TIMING.settleMs + WATCH_TIMING.recheckMs[2] + 1000);
    expect(register).toHaveBeenCalledTimes(1);
    expect(markExited).not.toHaveBeenCalled();
    watcher.dispose();
  });

  it("第 0 档枚举失败重试一次，成功后登记", async () => {
    const enumerate = vi
      .fn<() => Promise<ProcessSnapshot | null>>()
      .mockResolvedValueOnce(baselineWithoutService) // baseline
      .mockResolvedValueOnce(baselineWithService) // boundary
      .mockResolvedValueOnce(null) // 1s：失败
      .mockResolvedValue(baselineWithService); // 重试成功
    const register = vi.fn();
    const markExited = vi.fn();
    const watcher = new ProcessWatcher({ enumerate, register, markExited });

    await watcher.noteBashStart("s1", 1, "t1");
    watcher.noteBashEnd("s1", "t1");
    await vi.advanceTimersByTimeAsync(
      WATCH_TIMING.settleMs + WATCH_TIMING.recheckMs[0] + WATCH_TIMING.recheckRetryMs,
    );
    expect(register).toHaveBeenCalledTimes(1);
    expect(markExited).not.toHaveBeenCalled();
    watcher.dispose();
  });

  it.each([0, 1])("服务第 %i 档复核不认领复用后的 PID", async (step) => {
    const reused = snap(
      row({ pid: 1 }),
      row({ pid: 300, ppid: 99, name: "msedge.exe", startedAt: 10_000 }),
    );
    const enumerate = vi
      .fn<() => Promise<ProcessSnapshot | null>>()
      .mockResolvedValueOnce(baselineWithoutService)
      .mockResolvedValueOnce(baselineWithService);
    if (step > 0) enumerate.mockResolvedValueOnce(baselineWithService);
    enumerate.mockResolvedValue(reused);
    const register = vi.fn();
    const markExited = vi.fn();
    const watcher = new ProcessWatcher({ enumerate, register, markExited });
    await watcher.noteBashStart("s1", 1, "a");
    watcher.noteBashEnd("s1", "a");
    await vi.advanceTimersByTimeAsync(WATCH_TIMING.settleMs + WATCH_TIMING.recheckMs[step]);
    expect(register).toHaveBeenCalledTimes(step);
    if (step > 0) expect(markExited).toHaveBeenCalledWith(300, "s1");
    else expect(markExited).not.toHaveBeenCalled();
    watcher.dispose();
  });

  it("复核确认 PID 消失时（非枚举失败）标 exited", async () => {
    const withoutService = snap(
      row({ pid: 1, ppid: 0 }),
      row({ pid: 2, ppid: 1, name: "bash.exe", startedAt: 900 }),
    );
    const enumerate = vi
      .fn<() => Promise<ProcessSnapshot | null>>()
      .mockResolvedValueOnce(baselineWithoutService) // baseline
      .mockResolvedValueOnce(baselineWithService) // boundary
      .mockResolvedValueOnce(baselineWithService) // 1s：登记
      .mockResolvedValue(withoutService); // 5s：确实消失
    const register = vi.fn();
    const markExited = vi.fn();
    const watcher = new ProcessWatcher({ enumerate, register, markExited });

    await watcher.noteBashStart("s1", 1, "t1");
    watcher.noteBashEnd("s1", "t1");
    await vi.advanceTimersByTimeAsync(WATCH_TIMING.settleMs + WATCH_TIMING.recheckMs[1]);
    expect(register).toHaveBeenCalledTimes(1);
    expect(markExited).toHaveBeenCalledWith(300, "s1");
    watcher.dispose();
  });
});

/**
 * 第二档「后台作业」（docs/design/133 §2）：命中不了服务启发式的长任务要活满整个复核窗才登记。
 * 这一档存在的理由是 pi-bash-jobs 会让工具调用早退——命令还在跑，turn 已经让开了。
 */
describe("ProcessWatcher 后台作业档", () => {
  const withJob = snap(
    row({ pid: 1, ppid: 0 }),
    row({ pid: 2, ppid: 1, name: "bash.exe", startedAt: 900 }),
    row({
      pid: 400,
      ppid: 2,
      name: "curl.exe",
      commandLine: "curl -o isubs.tar https://x",
      startedAt: 1100,
    }),
  );

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("活满复核窗才登记，且记为 job 而不是 service", async () => {
    const enumerate = vi
      .fn<() => Promise<ProcessSnapshot | null>>()
      .mockResolvedValueOnce(baselineWithoutService) // baseline
      .mockResolvedValueOnce(withJob) // 边界快照
      .mockResolvedValue(withJob); // 15s 复核
    const register = vi.fn();
    const watcher = new ProcessWatcher({ enumerate, register, markExited: vi.fn() });

    await watcher.noteBashStart("s1", 1, "t1");
    watcher.noteBashEnd("s1", "t1");
    await vi.advanceTimersByTimeAsync(WATCH_TIMING.settleMs + WATCH_TIMING.recheckMs[1]);
    expect(register).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(WATCH_TIMING.jobSurviveMs);
    expect(register).toHaveBeenCalledTimes(1);
    expect(register.mock.calls[0]?.[0]).toMatchObject({ pid: 400, origin: "job" });
    watcher.dispose();
  });

  it("15s 内自己退出就不进列表", async () => {
    const enumerate = vi
      .fn<() => Promise<ProcessSnapshot | null>>()
      .mockResolvedValueOnce(baselineWithoutService)
      .mockResolvedValueOnce(withJob)
      .mockResolvedValue(baselineWithoutService); // 15s：已经没了
    const register = vi.fn();
    const watcher = new ProcessWatcher({ enumerate, register, markExited: vi.fn() });

    await watcher.noteBashStart("s1", 1, "t1");
    watcher.noteBashEnd("s1", "t1");
    await vi.advanceTimersByTimeAsync(WATCH_TIMING.settleMs + WATCH_TIMING.jobSurviveMs + 2000);
    expect(register).not.toHaveBeenCalled();
    watcher.dispose();
  });

  it("第二档枚举失败重试一次后登记（失败 ≠ 进程消失）", async () => {
    const enumerate = vi
      .fn<() => Promise<ProcessSnapshot | null>>()
      .mockResolvedValueOnce(baselineWithoutService)
      .mockResolvedValueOnce(withJob)
      .mockResolvedValueOnce(null) // 15s：枚举失败
      .mockResolvedValue(withJob); // 重试
    const register = vi.fn();
    const watcher = new ProcessWatcher({ enumerate, register, markExited: vi.fn() });

    await watcher.noteBashStart("s1", 1, "t1");
    watcher.noteBashEnd("s1", "t1");
    await vi.advanceTimersByTimeAsync(
      WATCH_TIMING.settleMs + WATCH_TIMING.jobSurviveMs + WATCH_TIMING.recheckRetryMs,
    );
    expect(register).toHaveBeenCalledTimes(1);
    watcher.dispose();
  });

  it("15s 时同 pid 已被复用则不登记", async () => {
    const reused = snap(
      ...[
        row({ pid: 1, ppid: 0 }),
        row({ pid: 2, ppid: 1, name: "bash.exe", startedAt: 900 }),
        row({
          pid: 400,
          ppid: 2,
          name: "curl.exe",
          commandLine: "curl -o isubs.tar https://x",
          startedAt: 9000,
        }),
      ],
    );
    const enumerate = vi
      .fn<() => Promise<ProcessSnapshot | null>>()
      .mockResolvedValueOnce(baselineWithoutService)
      .mockResolvedValueOnce(withJob)
      .mockResolvedValue(reused);
    const register = vi.fn();
    const watcher = new ProcessWatcher({ enumerate, register, markExited: vi.fn() });

    await watcher.noteBashStart("s1", 1, "t1");
    watcher.noteBashEnd("s1", "t1");
    await vi.advanceTimersByTimeAsync(WATCH_TIMING.settleMs + WATCH_TIMING.jobSurviveMs + 2000);
    expect(register).not.toHaveBeenCalled();
    watcher.dispose();
  });
});
