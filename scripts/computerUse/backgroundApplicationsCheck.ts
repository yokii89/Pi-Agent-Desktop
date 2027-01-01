import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { startBackgroundForm } from "./backgroundForm.ts";
import {
  acceptanceReport,
  BackgroundTask,
  helperExecutable,
  NativeFixture,
  startComputerHelper,
  waitFor,
} from "./backgroundHarness.ts";

const args = process.argv.slice(2);
const options = new Map<string, string>();
for (let i = 0; i < args.length; i += 2) {
  const flag = args[i];
  const value = args[i + 1];
  assert.ok(
    ["--packaged", "--browser", "--only"].includes(flag) &&
      value &&
      !value.startsWith("--") &&
      !options.has(flag),
    "Expected [--packaged directory] [--browser chrome|edge] [--only charmap|browser]",
  );
  options.set(flag, value);
}
const packaged = options.get("--packaged");
const browser = options.get("--browser") ?? "chrome";
const only = options.get("--only");
assert.ok(["chrome", "edge"].includes(browser), "Expected browser chrome or edge");
assert.ok(
  only === undefined || ["charmap", "browser"].includes(only),
  "Expected only charmap or browser",
);
const executable = helperExecutable(packaged);
const report = await acceptanceReport("applications", executable);
interface MonitorReceipt {
  op: string;
  targetPid: number;
  targetHwnd: string;
  coverHwnd: string;
  foreground: string;
  focus: string;
  focusKnown: boolean;
  cursor: number[];
  coverInput: number;
  covered: boolean;
  targetValid: boolean;
  targetBounds: number[];
  coverBounds: number[];
}
function checkMonitor(before: MonitorReceipt, after = before) {
  assert.equal(after.targetValid, true);
  assert.equal(after.foreground, before.coverHwnd, "The target must remain unfocused");
  assert.equal(after.focusKnown, true);
  assert.equal(after.focus, before.focus, "The foreground app must retain keyboard focus");
  assert.deepEqual(after.cursor, before.cursor);
  assert.equal(after.coverInput, 0);
  const [l, t, r, b] = after.targetBounds;
  const [cl, ct, cr, cb] = after.coverBounds;
  if (after.covered)
    assert.ok(cl <= l && ct <= t && cr >= r && cb >= b, "Cover must fully obscure the target");
  else
    assert.ok(
      cr <= l || cl >= r || cb <= t || ct >= b,
      "Unfocused phase must leave the target unobscured",
    );
}
async function select(monitor: NativeFixture<MonitorReceipt>, covered: boolean) {
  await monitor.state("ready", 0, 18000);
  await monitor.command(covered ? "cover" : "uncover");
  await delay(100);
  const baseline = await monitor.command("snapshot");
  checkMonitor(baseline);
  const helper = startComputerHelper(executable);
  await helper.ready;
  const windows = (await helper.request("windows", undefined)).filter(
    (w) => w.target.pid === baseline.targetPid && w.target.hwnd === baseline.targetHwnd,
  );
  if (windows.length !== 1) {
    helper.dispose();
    throw new Error("The exact launcher-selected window is unavailable");
  }
  return { baseline, task: new BackgroundTask(helper, windows[0].target), window: windows[0] };
}

async function checkCharacterMap() {
  const charmap = new NativeFixture<MonitorReceipt>(["--background-app"], "monitor=", {
    ...process.env,
    PIDESK_BACKGROUND_APP: "charmap",
  });
  try {
    for (const covered of [false, true])
      await report.check(
        `Character Map ${covered ? "covered" : "unfocused"} observe/locate/replace/Invoke/readback`,
        async () => {
          const { baseline, task, window } = await select(charmap, covered);
          try {
            await task.begin();
            const text = covered ? "后台遮挡 English" : "后台失焦 English";
            const replacement = await task.action(
              { automationId: "104", role: 50004 },
              (elementId) => ({ kind: "type", elementId, mode: "replace", text }),
            );
            const field = await task.locate({ automationId: "104", role: 50004 });
            // RichEdit exposes its final paragraph marker. Keep the precise mismatch visible.
            assert.equal(field.value, `${text}\r`);
            assert.equal(replacement.receipt.verification, "failed");
            checkMonitor(baseline, await charmap.command("snapshot"));
            const selected = await task.locate({ automationId: "501", role: 50020 });
            const code = /U\+([0-9A-Fa-f]{4,6})/.exec(selected.name);
            assert.ok(code, "Read the actual selected character before invoking Select");
            const expected = `${String.fromCodePoint(Number.parseInt(code[1], 16))}${text}\r`;
            const click = await task.action({ automationId: "103", role: 50000 }, (elementId) => ({
              kind: "click",
              elementId,
            }));
            assert.equal(
              (await task.locate({ automationId: "104", role: 50004 })).value,
              expected,
              "Select must insert the observed character exactly once at the replacement caret",
            );
            await delay(200);
            await task.observe();
            assert.equal((await task.locate({ automationId: "104", role: 50004 })).value, expected);
            const finish = await task.finish(
              { automationId: "104", role: 50004 },
              "value",
              expected,
            );
            const final = await charmap.command("snapshot");
            checkMonitor(baseline, final);
            return {
              target: window,
              baseline,
              final,
              replacement: replacement.receipt,
              click: click.receipt,
              expected,
              finish: finish.status,
              nativeActions: task.nativeRequests.length,
              replay: "host and native duplicates returned existing receipts",
            };
          } finally {
            task.close();
          }
        },
      );
    if (report.cases.some((c) => c.status === "passed"))
      await report.limited(
        "Character Map RichEdit exact replacement",
        "The application appends a CR paragraph marker. UIA effects and result readback work, but exact replacement verification correctly reports failed. No trimming, fallback or retry is applied.",
      );
  } finally {
    await charmap.close();
  }
}

async function checkBrowser() {
  const form = await startBackgroundForm();
  // The medium-integrity browser creates its own profile; an elevated runner must not precreate it.
  const profile = path.resolve(os.tmpdir(), `PiDesk background browser ${randomUUID()}`);
  const page = new NativeFixture<MonitorReceipt>(["--background-app"], "monitor=", {
    ...process.env,
    PIDESK_BACKGROUND_APP: browser,
    PIDESK_BACKGROUND_URL: form.url,
    PIDESK_BACKGROUND_PROFILE: profile,
  });
  try {
    for (const covered of [false, true])
      await report.check(
        `${browser} local form ${covered ? "covered" : "unfocused"} exact replacement and one submission`,
        async () => {
          const { baseline, task, window } = await select(page, covered);
          try {
            await form.ready();
            await task.begin();
            const previous = form.read();
            const text = covered ? "网页遮挡 English" : "网页失焦 English";
            const replacement = await task.action(
              { automationId: "message", role: 50004 },
              (elementId) => ({ kind: "type", elementId, mode: "replace", text }),
            );
            assert.equal(replacement.receipt.verification, "passed");
            await waitFor(
              () => (form.read().value === text ? true : undefined),
              "independent DOM input readback",
            );
            checkMonitor(baseline, await page.command("snapshot"));
            await task.action({ automationId: "apply", role: 50000 }, (elementId) => ({
              kind: "click",
              elementId,
            }));
            const expected = `Applied ${previous.clicks + 1}: ${text}`;
            await waitFor(
              () => (form.read().result === expected ? true : undefined),
              "independent form submission",
            );
            await delay(250);
            assert.equal(form.read().clicks, previous.clicks + 1);
            assert.equal(
              (await task.locate({ automationId: "result", role: 50004 })).value,
              expected,
            );
            const finish = await task.finish(
              { automationId: "result", role: 50004 },
              "value",
              expected,
            );
            const final = await page.command("snapshot");
            checkMonitor(baseline, final);
            return {
              target: window,
              baseline,
              final,
              independent: form.read(),
              nativeActions: task.nativeRequests.length,
              replacement: replacement.receipt,
              finish: finish.status,
            };
          } finally {
            task.close();
          }
        },
      );
    await report.check(
      `${browser} rebuild during confirmation rejects old DOM controls without duplicate clicks`,
      async () => {
        const { baseline, task } = await select(page, true);
        try {
          await form.ready();
          await task.begin();
          const previous = form.read();
          const pending = await task.pending(
            { automationId: "apply", role: 50000 },
            (elementId) => ({
              kind: "click",
              elementId,
            }),
          );
          await form.rebuild();
          await task.broker.confirm(task.sessionId, pending.confirmation.id, true);
          const stale = await pending.operation;
          assert.equal(stale.kind, "action");
          assert.equal(stale.receipt.status, "rejected");
          assert.equal(stale.receipt.method, "none");
          const replay = await task.run(pending.request);
          assert.equal(replay.kind, "action");
          assert.deepEqual(replay.receipt, stale.receipt);
          await delay(250);
          assert.equal(form.read().clicks, previous.clicks);
          await assert.rejects(
            task.run({
              action: "locate",
              inputId: task.inputId,
              locator: {
                observationId: pending.request.step.observationId,
                selector: { automationId: "apply" },
              },
            }),
            /COMPUTER_STALE_OBSERVATION/,
          );
          await task.action({ automationId: "apply", role: 50000 }, (elementId) => ({
            kind: "click",
            elementId,
          }));
          await waitFor(
            () => (form.read().clicks === previous.clicks + 1 ? true : undefined),
            "fresh control invoked once",
          );
          await delay(250);
          assert.equal(form.read().clicks, previous.clicks + 1);
          const finish = await task.finish(
            { automationId: "result", role: 50004 },
            "value",
            form.read().result,
          );
          const final = await page.command("snapshot");
          checkMonitor(baseline, final);
          return {
            baseline,
            final,
            stale: stale.receipt,
            independent: form.read(),
            finish: finish.status,
            nativeActions: task.nativeRequests.length,
          };
        } finally {
          task.close();
        }
      },
    );
  } finally {
    await page.close();
    await form.close();
    assert.equal(path.dirname(profile), path.resolve(os.tmpdir()));
    assert.ok(path.basename(profile).startsWith("PiDesk background browser "));
    await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
    await report.save();
  }
}
if (only !== "browser") await checkCharacterMap();
if (only !== "charmap") await checkBrowser();
assert.ok(!report.cases.some((c) => c.status === "failed"), `See ${report.directory}`);
