import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import type { ComputerNativeAction } from "../../src/shared/computer/protocol";
import {
  acceptanceReport,
  BackgroundTask,
  helperExecutable,
  NativeFixture,
  startComputerHelper,
  waitFor,
} from "./backgroundHarness.ts";

const args = process.argv.slice(2);
assert.ok(
  !args.length || (args.length === 2 && args[0] === "--packaged"),
  "Expected [--packaged directory]",
);
const executable = helperExecutable(args[1]);
const report = await acceptanceReport("faults", executable);
interface Receipt {
  op: string;
  pid: number;
  foreground: string;
  cursor: number[];
  pressed: number;
  coverInput: number;
  value: string;
  revision: number;
}
async function fixture() {
  const native = new NativeFixture<Receipt>(["--background"], "background=");
  const helper = startComputerHelper(executable);
  try {
    const ready = await native.state("ready");
    assert.equal(ready.foreground, "cover");
    await helper.ready;
    const windows = (await helper.request("windows", undefined)).filter(
      (w) => w.target.pid === ready.pid && w.title === "PiDesk Background UIA Target",
    );
    assert.equal(windows.length, 1);
    return {
      native,
      helper,
      ready,
      target: windows[0].target,
      close: async () => {
        helper.dispose();
        await native.close();
      },
    };
  } catch (error) {
    helper.dispose();
    await native.close();
    throw error;
  }
}
function unchanged(before: Receipt, after: Receipt) {
  assert.equal(after.foreground, "cover");
  assert.deepEqual(after.cursor, before.cursor);
  assert.equal(after.coverInput, 0);
}

for (const kind of ["click", "type"] as const)
  await report.check(
    `Win32 ${kind} control rebuilt with identical attributes during approval`,
    async () => {
      const f = await fixture();
      const task = new BackgroundTask(f.helper, f.target);
      try {
        await task.begin();
        const selector = { automationId: kind === "click" ? "3" : "1" };
        const pending = await task.pending(selector, (elementId) =>
          kind === "click"
            ? { kind: "click", elementId }
            : { kind: "type", elementId, mode: "replace", text: "must not use the old control" },
        );
        const rebuilt = await f.native.command("rebuild");
        assert.equal(rebuilt.revision, 1);
        await task.broker.confirm(task.sessionId, pending.confirmation.id, true);
        const result = await pending.operation;
        assert.equal(result.kind, "action");
        assert.equal(result.receipt.status, "rejected");
        assert.equal(result.receipt.method, "none");
        const replay = await task.run(pending.request);
        assert.equal(replay.kind, "action");
        assert.deepEqual(replay.receipt, result.receipt);
        let state = await f.native.command("snapshot");
        unchanged(f.ready, state);
        assert.equal(state.pressed, 0);
        assert.equal(state.value, "initial");
        await assert.rejects(
          task.run({
            action: "locate",
            inputId: task.inputId,
            locator: {
              observationId: pending.request.step.observationId,
              selector,
            },
          }),
          /COMPUTER_STALE_OBSERVATION/,
        );
        await task.action(selector, (elementId) =>
          kind === "click"
            ? { kind: "click", elementId }
            : { kind: "type", elementId, mode: "replace", text: "fresh control 中文" },
        );
        state = await f.native.command("snapshot");
        unchanged(f.ready, state);
        assert.equal(state.pressed, kind === "click" ? 1 : 0);
        assert.equal(state.value, kind === "click" ? "initial" : "fresh control 中文");
        assert.equal(task.nativeRequests.length, 2);
        return { stale: result.receipt, rebuilt, state, nativeActions: task.nativeRequests.length };
      } finally {
        task.close();
        await f.close();
      }
    },
  );

await report.check(
  "Target exits during approval; old approval and old target cannot execute",
  async () => {
    const f = await fixture();
    const task = new BackgroundTask(f.helper, f.target);
    try {
      await task.begin();
      const pending = await task.pending({ automationId: "3" }, (elementId) => ({
        kind: "click",
        elementId,
      }));
      const exited = await f.native.command("exit");
      assert.equal(exited.pressed, 0);
      await waitFor(
        () => (f.native.child.exitCode !== null ? true : undefined),
        "target process exit",
      );
      await task.broker.confirm(task.sessionId, pending.confirmation.id, true);
      await assert.rejects(pending.operation, /COMPUTER_STALE_OBSERVATION|COMPUTER_AUTHORITY/);
      assert.equal(task.nativeRequests.length, 0);
      assert.equal(task.broker.holds(task.sessionId), false);
      await assert.rejects(task.observe());
      assert.equal(task.broker.holds(task.sessionId), false);
      await assert.rejects(async () => {
        await task.broker.confirm(task.sessionId, pending.confirmation.id, true);
      }, /COMPUTER_CONFIRMATION/);
      await assert.rejects(task.run(pending.request), /COMPUTER_AUTHORITY/);
      const replacement = startComputerHelper(executable);
      try {
        await replacement.ready;
        await assert.rejects(replacement.request("observeControls", f.target));
      } finally {
        replacement.dispose();
      }
      return { exited, nativeActions: task.nativeRequests.length, grantRestored: false };
    } finally {
      task.close();
      await f.close();
    }
  },
);

for (const reason of ["stopped", "runtime_exit", "helper_exit"] as const)
  await report.check(
    `Revocation ${reason} during confirmation rejects late approval across a new grant`,
    async () => {
      const f = await fixture();
      const old = new BackgroundTask(f.helper, f.target);
      let next: BackgroundTask | undefined;
      try {
        await old.begin();
        const pending = await old.pending({ automationId: "3" }, (elementId) => ({
          kind: "click",
          elementId,
        }));
        if (reason === "stopped") old.broker.stop(old.sessionId);
        else if (reason === "helper_exit") f.helper.dispose();
        else old.broker.invalidate(reason);
        await assert.rejects(pending.operation, /COMPUTER_AUTHORITY/);
        assert.equal(old.broker.holds(old.sessionId), false);
        assert.equal(old.snapshots.at(-1)?.confirmation, undefined);
        await assert.rejects(async () => {
          await old.broker.confirm(old.sessionId, pending.confirmation.id, true);
        }, /COMPUTER_CONFIRMATION/);
        assert.equal(old.nativeRequests.length, 0);
        const helper = startComputerHelper(executable);
        next = new BackgroundTask(helper, f.target);
        await next.begin();
        const fresh = await next.pending({ automationId: "3" }, (elementId) => ({
          kind: "click",
          elementId,
        }));
        await assert.rejects(async () => {
          await next?.broker.confirm(next.sessionId, pending.confirmation.id, true);
        }, /COMPUTER_CONFIRMATION/);
        assert.equal(next.broker.snapshot(next.sessionId)?.confirmation?.id, fresh.confirmation.id);
        await assert.rejects(next.run(pending.request), /COMPUTER_AUTHORITY/);
        const before = await f.native.command("snapshot");
        assert.equal(before.pressed, 0);
        await next.broker.confirm(next.sessionId, fresh.confirmation.id, true);
        const result = await fresh.operation;
        assert.equal(result.kind, "action");
        assert.equal(result.receipt.status, "executed");
        const replay = await next.run(fresh.request);
        assert.equal(replay.kind, "action");
        assert.deepEqual(replay.receipt, result.receipt);
        const state = await f.native.command("snapshot");
        unchanged(f.ready, state);
        assert.equal(state.pressed, 1);
        assert.equal(next.nativeRequests.length, 1);
        return {
          reason,
          state,
          nativeActionsBeforeRevoke: old.nativeRequests.length,
          nativeActionsAfterNewApproval: next.nativeRequests.length,
        };
      } finally {
        next?.close();
        old.close();
        await f.close();
      }
    },
  );

await report.check(
  "Invoke takes effect then blocks: revocation cancels the waiter without replay",
  async () => {
    const f = await fixture();
    const task = new BackgroundTask(f.helper, f.target);
    try {
      await task.begin();
      await f.native.command("hang-invoke");
      const pending = await task.pending({ automationId: "3" }, (elementId) => ({
        kind: "click",
        elementId,
      }));
      const since = f.native.states.length;
      await task.broker.confirm(task.sessionId, pending.confirmation.id, true);
      const blocked = await f.native.state("invoke-blocked", since);
      assert.equal(blocked.pressed, 1);
      task.broker.stop(task.sessionId);
      await assert.rejects(pending.operation, /COMPUTER_AUTHORITY|cancelled|closed/);
      await f.native.command("release-uia");
      await assert.rejects(task.run(pending.request), /COMPUTER_AUTHORITY/);
      await assert.rejects(async () => {
        await task.broker.confirm(task.sessionId, pending.confirmation.id, true);
      }, /COMPUTER_CONFIRMATION/);
      await delay(150);
      const state = await f.native.command("snapshot");
      unchanged(f.ready, state);
      assert.equal(state.pressed, 1);
      assert.equal(task.nativeRequests.length, 1);
      assert.equal(task.broker.holds(task.sessionId), false);
      return { blocked, state, nativeActions: task.nativeRequests.length, grantRestored: false };
    } finally {
      f.native.child.stdin.write("release-uia\n");
      task.close();
      await f.close();
    }
  },
);

await report.check(
  "Real blocked UIA discovery: stop bypasses worker; late observation and old controls expire",
  async () => {
    const f = await fixture();
    try {
      const observation = await f.helper.request("observeControls", f.target);
      const button = observation.elements.find((e) => e.automationId === "3");
      assert.ok(button);
      await f.native.command("hang-uia");
      const since = f.native.states.length;
      const observed = f.helper.request("observeControls", f.target);
      const rejected = assert.rejects(observed, /cancelled/);
      await f.native.state("uia-blocked", since);
      const start = performance.now();
      const stopped = await f.helper.stop();
      const stopMs = performance.now() - start;
      await rejected;
      assert.ok(stopMs < 500, "Stop must complete independently of the blocked UIA thread");
      await f.native.command("release-uia");
      const fresh = await f.helper.request("observeControls", f.target);
      assert.notEqual(fresh.observationId, observation.observationId);
      const action: ComputerNativeAction = {
        mode: "background",
        taskId: "blocked-uia",
        generation: "before-stop",
        sequence: 1,
        target: f.target,
        observationId: observation.observationId,
        action: { kind: "click", elementId: button.id },
      };
      const receipt = await f.helper.request("act", action);
      assert.equal(receipt.status, "rejected");
      assert.equal(receipt.method, "none");
      assert.deepEqual(await f.helper.request("act", action), receipt);
      const state = await f.native.command("snapshot");
      unchanged(f.ready, state);
      assert.equal(state.pressed, 0);
      return { blockedAt: "actual WM_GETOBJECT UIA callback", stopMs, stopped, receipt, state };
    } finally {
      f.native.child.stdin.write("release-uia\n");
      await f.close();
    }
  },
);

await report.check(
  "Real blocked UIA discovery: bounded provider failure revokes the grant and disposes the helper",
  async () => {
    const f = await fixture();
    const task = new BackgroundTask(f.helper, f.target);
    try {
      await task.begin();
      await f.native.command("hang-uia");
      const since = f.native.states.length;
      const start = performance.now();
      const pending = task.observe();
      let failure = "";
      const rejected = assert.rejects(pending, (error: unknown) => {
        failure = error instanceof Error ? error.message : "";
        return /timed out|cancelled|closed|windows_unavailable/.test(failure);
      });
      await f.native.state("uia-blocked", since);
      await rejected;
      const elapsedMs = performance.now() - start;
      assert.equal(task.broker.holds(task.sessionId), false);
      assert.equal(task.nativeRequests.length, 0);
      await f.native.command("release-uia");
      await delay(100);
      await assert.rejects(task.observe(), /COMPUTER_AUTHORITY/);
      await assert.rejects(f.helper.request("observeControls", f.target), /closed/);
      const state = await f.native.command("snapshot");
      unchanged(f.ready, state);
      assert.equal(state.pressed, 0);
      const replacement = startComputerHelper(executable);
      try {
        await replacement.ready;
        const fresh = await replacement.request("observeControls", f.target);
        assert.equal(fresh.source, "uia");
      } finally {
        replacement.dispose();
      }
      return {
        blockedAt: "actual WM_GETOBJECT UIA callback",
        elapsedMs,
        failure,
        hostStopped: task.snapshots.at(-1)?.state,
        state,
        grantRestored: false,
      };
    } finally {
      f.native.child.stdin.write("release-uia\n");
      task.close();
      await f.close();
    }
  },
);
assert.ok(!report.cases.some((c) => c.status === "failed"), `See ${report.directory}`);
