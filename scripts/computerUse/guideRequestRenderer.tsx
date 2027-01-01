import { createRoot } from "react-dom/client";
import { ComputerGuideRequest } from "../../src/renderer/components/ComputerUse/ComputerGuideRequest";
import { TitleBar } from "../../src/renderer/components/TitleBar/TitleBar";
import type {
  ComputerGuideDecision,
  ComputerGuideRequestSnapshot,
} from "../../src/shared/computer/guideRequest";
import type { ComputerApi, ComputerTaskSnapshot } from "../../src/shared/computer/tasks";
import { controlSettingsOpens, setControlAccess, setControlFixture } from "./controlFixture";

const pause = () => new Promise((resolve) => setTimeout(resolve, 20));
function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
async function until(test: () => boolean) {
  const deadline = Date.now() + 3000;
  while (!test()) {
    check(Date.now() < deadline, `Guide request DOM did not settle: ${test}`);
    await pause();
  }
}
const button = (text: string) => {
  const found = [...document.querySelectorAll("button")].find(
    (item) => item.textContent === text || item.getAttribute("aria-label") === text,
  );
  check(found, `Missing Guide button: ${text}`);
  return found;
};

/** Chromium renders the actual host confirmation component; only its private transport is a fixture. */
export async function runGuide(): Promise<void> {
  setControlFixture("guide-session", "zh-CN", { page: "session" });
  setControlAccess("read");
  const listeners = new Set<(value: ComputerGuideRequestSnapshot) => void>();
  const taskListeners = new Set<(value: ComputerTaskSnapshot) => void>();
  const decisions: ComputerGuideDecision[] = [];
  let initialSnapshot:
    | ((value: Awaited<ReturnType<ComputerApi["guideSnapshot"]>>) => void)
    | undefined;
  let releaseApproval: (() => void) | undefined;
  let delayedApproval = false;
  let task: ComputerTaskSnapshot | null = null;
  let revision = 0;
  let requestSerial = 0;
  let current!: ComputerGuideRequestSnapshot;
  const choice = {
    choiceId: "local-choice",
    application: "Microsoft Excel",
    title: "<img src=x onerror=alert(1)>预算表.xlsx - Excel",
    bounds: [-800, 0, 800, 600] as [number, number, number, number],
    match: "strong" as const,
  };
  const publish = (update: Partial<ComputerGuideRequestSnapshot>) => {
    current = { ...current, ...update, revision: ++revision };
    for (const listener of listeners) listener(current);
  };
  const request = (update: Partial<ComputerGuideRequestSnapshot> = {}) => {
    current = {
      requestId: `local-request-${++requestSerial}`,
      sessionId: "guide-session",
      revision: ++revision,
      state: "choosing",
      purpose: "导出为 PDF",
      modelLabel: "Actual receiving vision model",
      choices: [choice],
      complete: true,
      expiresAt: Date.now() + 120000,
      ...update,
    };
    for (const listener of listeners) listener(current);
  };
  const api = {
    guideSnapshot: async () =>
      new Promise<Awaited<ReturnType<ComputerApi["guideSnapshot"]>>>((resolve) => {
        initialSnapshot = resolve;
      }),
    onGuideChanged: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    guideDecide: async (decision) => {
      decisions.push(decision);
      check(
        decision.requestId === current.requestId,
        "only the current host-issued request is returned",
      );
      if (decision.action === "approve") {
        check(
          current.choices.some((c) => c.choiceId === decision.choiceId),
          "return an actual choice reference",
        );
        if (delayedApproval) {
          publish({ state: "starting" });
          await new Promise<void>((resolve) => {
            releaseApproval = resolve;
          });
        } else {
          publish({ state: "shared", choices: [] });
          task = {
            id: "guide-task",
            sessionId: "guide-session",
            title: choice.title,
            modelLabel: current.modelLabel,
            permission: "read",
            technique: "foreground",
            state: "active",
            observations: 0,
            steps: [],
            startedAt: Date.now(),
          };
          for (const listener of taskListeners) listener(task);
        }
      } else if (decision.action === "cancel") publish({ state: "cancelled", choices: [] });
      else publish({ state: "choosing", choices: [choice], complete: true, reason: undefined });
      return { ok: true, data: undefined };
    },
    snapshot: async () => ({ ok: true, data: task }),
    onChanged: (listener) => {
      taskListeners.add(listener);
      return () => {
        taskListeners.delete(listener);
      };
    },
    stop: async () => {
      if (task) for (const listener of taskListeners) listener({ ...task, state: "stopped" });
      task = null;
      return { ok: true, data: undefined };
    },
  } satisfies Pick<
    ComputerApi,
    "guideSnapshot" | "guideDecide" | "onGuideChanged" | "snapshot" | "stop" | "onChanged"
  >;
  Object.defineProperty(window, "pidesk", {
    configurable: true,
    value: { computer: api, browser: { setOverlaySuppressed: async () => ({ ok: true }) } },
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = (sessionId = "guide-session") =>
    root.render(
      <>
        <TitleBar />
        <ComputerGuideRequest sessionId={sessionId} />
      </>,
    );
  render();
  try {
    await until(() => listeners.size === 1);
    request();
    await until(() => document.querySelector('[data-computer-guide="choosing"]') !== null);
    const stale = { ...current, revision: 0, state: "notFound" as const };
    initialSnapshot?.({ ok: true, data: stale });
    await pause();
    check(
      !document.querySelector('input[type="checkbox"], [role="combobox"]'),
      "one candidate requires only the explicit share button",
    );
    check(!document.querySelector("img"), "window titles render as literal text");
    check(document.body.textContent?.includes(choice.title), "show the actual title");
    check(
      document.body.textContent?.includes("Actual receiving vision model"),
      "show the actual receiving model",
    );
    check(
      document.body.textContent?.includes("保存在本次会话中"),
      "disclose model and history use",
    );
    button("共享并开始引导").click();
    await until(() => task !== null);
    check(
      decisions.length === 1 && Object.keys(decisions[0]).length === 4,
      "one click sends only session/request/choice/action",
    );
    await until(() => document.querySelector('[aria-label="停止桌面共享"]') !== null);
    button("停止桌面共享").click();
    await until(() => task === null);

    setControlFixture("guide-session", "en-US");
    request({ choices: [choice, { ...choice, choiceId: "second", bounds: [0, 0, 800, 600] }] });
    await until(() => document.querySelector('[role="combobox"]') !== null);
    check(
      button("Share and start guidance").disabled,
      "multiple candidates have no default authorization target",
    );
    button("Application window").dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
    );
    await until(() => document.activeElement?.getAttribute("role") === "option");
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
    );
    const option = document.activeElement;
    check(
      option instanceof HTMLButtonElement && option.getAttribute("data-glide-index") === "1",
      "keyboard focus can reach the second same-title candidate",
    );
    option.click();
    await until(() => !button("Share and start guidance").disabled);
    button("Share and start guidance").click();
    await until(() => decisions.at(-1)?.action === "approve");
    const approved = decisions.at(-1);
    check(
      approved?.action === "approve" && approved.choiceId === "second",
      "confirm exactly the selected candidate",
    );
    await api.stop();

    request({ choices: [choice, { ...choice, choiceId: "before-refresh" }], complete: true });
    await until(() => document.querySelector('[role="combobox"]') !== null);
    button("Search again").click();
    await until(() => decisions.at(-1)?.action === "refresh");
    publish({
      choices: [{ ...choice, choiceId: "renamed", title: "Renamed.xlsx - Excel" }],
      reason: "target_changed",
    });
    await until(() => document.body.textContent?.includes("Renamed.xlsx") === true);
    check(
      document.body.textContent?.includes("previous selection is invalid"),
      "explain changed titles before fresh consent",
    );
    button("Share and start guidance").click();
    await until(() => decisions.at(-1)?.action === "approve");
    const renewed = decisions.at(-1);
    check(
      renewed?.action === "approve" && renewed.choiceId === "renamed",
      "title changes use the fresh choice reference",
    );
    await api.stop();

    request({ complete: false, choices: [{ ...choice, match: "possible" }] });
    await until(() => document.querySelector('[role="combobox"]') !== null);
    check(
      button("Share and start guidance").disabled,
      "partial enumeration cannot imply a unique target",
    );
    check(document.body.textContent?.includes("incomplete"), "disclose incomplete search");
    button("Application window").click();
    await until(() => document.querySelector('[role="option"]') !== null);
    (document.querySelector('[role="option"]') as HTMLButtonElement).click();
    await until(() => document.body.textContent?.includes("Possibly related") === true);
    button("Cancel").click();
    await until(() => document.querySelector('[data-computer-guide="cancelled"]') !== null);

    request({ state: "notFound", choices: [] });
    await until(() => document.querySelector('[data-computer-guide="notFound"]') !== null);
    button("Search again").click();
    await until(() => document.querySelector('[data-computer-guide="choosing"]') !== null);
    delayedApproval = true;
    button("Share and start guidance").click();
    await until(() => releaseApproval !== undefined);
    button("Cancel").click();
    await until(() => document.querySelector('[data-computer-guide="cancelled"]') !== null);
    check(
      decisions.at(-1)?.action === "cancel",
      "cancellation reaches the host during native startup",
    );
    releaseApproval?.();
    await pause();
    check(!task, "late startup completion cannot restore sharing");

    request({ expiresAt: Date.now() + 50 });
    await until(() => document.querySelector('[data-computer-guide="timedOut"]') !== null);
    check(
      ![...document.querySelectorAll("button")].some(
        (item) => item.textContent === "Share and start guidance",
      ),
      "expiry removes authorization controls",
    );
    const settingsBefore = controlSettingsOpens();
    request({ state: "unavailable", choices: [], reason: "disabled" });
    await until(() => document.querySelector('[data-computer-guide="unavailable"]') !== null);
    check(
      controlSettingsOpens() === settingsBefore,
      "showing unavailable state does not open settings",
    );
    button("Open Settings").click();
    check(controlSettingsOpens() === settingsBefore + 1, "settings entry requires a user click");
    for (const reason of ["vision", "access"] as const) {
      let opened = false;
      const control = document.createElement("button");
      control.dataset.composerControl = reason === "vision" ? "model" : "access";
      control.onclick = () => {
        opened = true;
      };
      document.body.append(control);
      request({ state: "unavailable", choices: [], reason });
      await pause();
      check(!opened, "missing prerequisites never change model or permission automatically");
      button(reason === "vision" ? "Choose a vision model" : "Review access mode").click();
      check(opened, "the explicit entry opens the matching composer control");
      control.remove();
    }
    const old = current;
    render("other-session");
    await until(() => document.querySelector("[data-computer-guide]") === null);
    for (const listener of listeners) listener({ ...old, revision: ++revision, state: "choosing" });
    initialSnapshot?.({ ok: true, data: old });
    await pause();
    check(
      !document.querySelector("[data-computer-guide]"),
      "late snapshots and pushes cannot restore another session's request",
    );
  } finally {
    root.unmount();
    container.remove();
  }
}
