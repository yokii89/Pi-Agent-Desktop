import { createRoot } from "react-dom/client";
import appStyles from "../../src/renderer/App.module.css";
import { DesktopVoiceInput } from "../../src/renderer/components/ComputerUse/DesktopVoiceInput";
import { TaskInputToolbar } from "../../src/renderer/components/SessionArea/TaskInputToolbar";
import { TitleBar } from "../../src/renderer/components/TitleBar/TitleBar";
import "../../src/renderer/styles/tokens.css";
import "../../src/renderer/styles/global.css";
import type {
  ComputerApi,
  ComputerChoice,
  ComputerTaskSnapshot,
} from "../../src/shared/computer/tasks";
import type { DesktopVoiceSnapshot, VoiceApi } from "../../src/shared/voice";
import {
  bindVoiceDraft,
  controlPermission,
  setControlAccess,
  setControlFixture,
  setControlToastSink,
  useUiStore,
} from "./controlFixture";

export { runContinuous } from "./continuousRenderer";
export { runGuide } from "./guideRequestRenderer";

const pause = () => new Promise((resolve) => setTimeout(resolve, 20));
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/** Real global voice surface and draft delivery bridge; microphone capture has its own speech check. */
export async function runVoice(): Promise<void> {
  setControlFixture("voice-original", "zh-CN");
  const toasts: string[] = [];
  setControlToastSink((message) => toasts.push(message));
  let state: DesktopVoiceSnapshot = {
    revision: 0,
    shortcut: "Control+Shift+Space",
    availability: "ready",
    drafts: [],
  };
  const listeners = new Set<(snapshot: DesktopVoiceSnapshot) => void>();
  const cancelled: string[] = [];
  const acknowledged: string[] = [];
  const voice: Pick<
    VoiceApi,
    "desktopReady" | "onDesktopChanged" | "desktopCancel" | "desktopAcknowledge"
  > = {
    desktopReady: async () => ({ ok: true, data: state }),
    onDesktopChanged: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    desktopCancel: async (id) => {
      cancelled.push(id);
      return { ok: true, data: undefined };
    },
    desktopAcknowledge: async (id) => {
      acknowledged.push(id);
      return { ok: true, data: undefined };
    },
  };
  Object.defineProperty(window, "pidesk", { configurable: true, value: { voice } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  root.render(<DesktopVoiceInput />);
  await waitFor(() => document.body.textContent?.includes("松开提交") === true);
  const publish = (update: Partial<DesktopVoiceSnapshot>) => {
    state = { ...state, ...update, revision: state.revision + 1 };
    for (const listener of listeners) listener(state);
  };
  publish({
    clip: {
      id: "voice-clip",
      sessionId: "voice-original",
      title: "Selected desktop window",
      phase: "transcribing",
    },
  });
  await waitFor(() => document.body.textContent?.includes("正在转写") === true);
  setControlFixture("another-session", "en-US", { page: "extensions" });
  await waitFor(() => document.body.textContent?.includes("Transcribing") === true);
  check(
    document.body.textContent?.includes("Selected desktop window"),
    "the original voice target must survive page/session navigation",
  );
  button("Cancel voice input").click();
  await waitFor(() => cancelled.includes("voice-clip"));
  publish({
    clip: undefined,
    drafts: [
      { id: "voice-draft", sessionId: "voice-original", text: "中文 task", interrupted: true },
    ],
  });
  await waitFor(() => acknowledged.includes("voice-draft"));
  for (const listener of listeners) listener(state);
  await pause();
  check(
    bindVoiceDraft("voice-original").getSnapshot().edits.length === 1,
    "repeated snapshots must deliver one original-session draft",
  );
  check(
    bindVoiceDraft("another-session").getSnapshot().edits.length === 0,
    "switching sessions must not redirect voice text",
  );
  check(toasts.length === 1, "show the interrupted-task draft notice once");
  publish({ drafts: [], availability: "conflict" });
  await waitFor(() => document.body.textContent?.includes("is in use") === true);
  root.unmount();
  container.remove();
  setControlToastSink();
}
async function waitFor(test: () => boolean, message = "Computer control DOM did not settle") {
  const until = Date.now() + 3000;
  while (!test()) {
    check(Date.now() < until, `${message}: ${test.toString()}`);
    await pause();
  }
}
const findButton = (label: string) =>
  [...document.querySelectorAll("button")].find(
    (item) => item.getAttribute("aria-label") === label || item.textContent === label,
  );
const button = (label: string) => {
  const element = findButton(label);
  check(element, `Missing button: ${label}`);
  return element;
};
const findOption = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("[data-glide-label]")].find(
    (item) => item.dataset.glideLabel === label,
  );
async function chooseSharingContent(label: string) {
  button("More sharing options").click();
  await waitFor(() => findOption(label) !== undefined);
  const option = findOption(label);
  check(option, `Missing sharing option: ${label}`);
  option.focus();
  option.click();
  await waitFor(() => document.querySelector('[role="menu"]') === null);
}

function ControlScene({ composerKey }: { composerKey: string }) {
  const { rightSidebarOpen } = useUiStore();
  return (
    <div
      className={[
        appStyles.app,
        appStyles.navCollapsed,
        rightSidebarOpen ? "" : appStyles.sidebarClosed,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <TitleBar />
      <main className={appStyles.main} data-control-composer>
        <TaskInputToolbar
          key={composerKey}
          draft={bindVoiceDraft(composerKey)}
          running={false}
          canSend={false}
          onPlusAction={() => {}}
          onAttachImages={() => {}}
          onSend={() => {}}
          onQueueSend={() => {}}
          onStop={() => {}}
        />
      </main>
    </div>
  );
}

/** Production titlebar, composer toolbar and panel in Chromium; application contexts/IPC are fixtures. */
export async function run(): Promise<void> {
  const listeners = new Set<(value: ComputerTaskSnapshot) => void>();
  const stopped: string[] = [];
  const approved: { sessionId: string; confirmationId: string; approve: boolean }[] = [];
  let granted: ComputerTaskSnapshot | null = null;
  let staleSnapshot: ((value: Awaited<ReturnType<ComputerApi["snapshot"]>>) => void) | undefined;
  let beginPending: (() => void) | undefined;
  let delayBegin = false;
  let foregroundAvailable = true;
  let targetChoices: ComputerChoice[] = [{ id: "opaque", title: "PiDesk Computer Fixture" }];
  let delayChoices = false;
  const pendingChoices: (() => void)[] = [];
  let begins = 0;
  const api: ComputerApi = {
    guideSnapshot: async () => ({ ok: true, data: null }),
    guideDecide: async () => ({ ok: true, data: undefined }),
    onGuideChanged: () => () => {},
    confirm: async (response) => {
      approved.push(response);
      check(
        granted?.confirmation?.id === response.confirmationId,
        "confirm the displayed action only",
      );
      granted = { ...granted, confirmation: undefined };
      for (const listener of listeners) listener(granted);
      return { ok: true, data: undefined };
    },
    choices: async () => {
      const data = {
        choices: targetChoices,
        permission: controlPermission() ?? "read",
        foregroundAvailable,
      };
      if (delayChoices)
        await new Promise<void>((resolve) => {
          pendingChoices.push(resolve);
        });
      return { ok: true, data };
    },
    snapshot: async () =>
      new Promise((resolve) => {
        staleSnapshot = resolve;
      }),
    begin: async ({ sessionId, choiceId, consent, permission, technique }) => {
      check(consent === true, "consent must reach the host API");
      const selected = targetChoices.find((target) => target.id === choiceId);
      check(selected, "only the explicitly selected target can be shared");
      begins++;
      if (delayBegin)
        await new Promise<void>((resolve) => {
          beginPending = resolve;
        });
      const value: ComputerTaskSnapshot = {
        id: `task-${begins}`,
        sessionId,
        permission,
        technique,
        state: "armed",
        title: selected.title,
        modelLabel: "Fixture vision",
        observations: 0,
        steps: [],
        startedAt: Date.now(),
      };
      if (!delayBegin) {
        granted = value;
        for (const listener of listeners) listener(value);
      }
      return { ok: true, data: value };
    },
    stop: async (sessionId) => {
      stopped.push(sessionId);
      granted = null;
      return { ok: true, data: undefined };
    },
    onChanged: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  Object.defineProperty(window, "pidesk", {
    configurable: true,
    value: {
      computer: api,
      browser: { setOverlaySuppressed: async () => ({ ok: true, data: undefined }) },
    },
  });
  document.documentElement.dataset.theme = "dark";
  const container = document.createElement("div");
  container.style.height = "600px";
  document.body.append(container);
  const root = createRoot(container);
  root.render(<ControlScene composerKey="first" />);
  await waitFor(() => document.querySelector('[aria-label="窗口共享"]') !== null);
  const composer = document.querySelector("[data-control-composer]");
  check(composer, "the production composer toolbar must render");
  check(
    !composer.querySelector('[aria-label="窗口共享"], [data-sharing]'),
    "the composer must not expose desktop controls",
  );
  check(begins < 1, "mounting the titlebar must not grant sharing");
  check(
    button("窗口共享").getBoundingClientRect().top < 40,
    "the desktop manager must be reachable from the titlebar even before the first session",
  );
  button("窗口共享").click();
  await waitFor(() => findButton("应用窗口")?.textContent?.includes("Fixture") === true);
  await waitFor(() => !button("确认共享").disabled);
  check(
    !document.querySelector('input[type="checkbox"], [role="menu"]') &&
      !findOption("仅共享控件文字"),
    "first use presents one confirmation and keeps other sharing methods secondary",
  );
  check(begins < 1, "opening the panel and selecting its only candidate must not grant sharing");
  check(document.body.textContent?.includes("会话历史"), "history disclosure must be visible");
  check(document.body.textContent?.includes("Fixture vision"), "show the receiving model");
  button("确认共享").click();
  await waitFor(() => granted !== null && document.querySelector('[role="dialog"]') === null);
  staleSnapshot?.({ ok: true, data: null });
  await pause();
  check(button("停止桌面共享"), "a stale snapshot cannot hide a newer grant");
  const titlebarTrigger = button("窗口共享");
  const stopCount = stopped.length;
  root.render(<ControlScene composerKey="remounted" />);
  await pause();
  check(
    button("窗口共享") === titlebarTrigger && granted !== null && stopped.length === stopCount,
    "remounting the composer must preserve the titlebar and the active grant",
  );
  check(
    !composer.querySelector('[data-sharing], [aria-label="停止桌面共享"]'),
    "sharing status and the stop action must stay outside the composer",
  );
  check(
    titlebarTrigger
      .querySelector('[role="status"]')
      ?.textContent?.includes("PiDesk Computer Fixture"),
    "the selected target must remain visible while the panel is closed",
  );
  check(
    titlebarTrigger.querySelector('[role="status"]')?.textContent ===
      "仅查看·PiDesk Computer Fixture" && titlebarTrigger.title.includes("前台窗口"),
    "the titlebar keeps scope and target compact and exposes method details on hover",
  );
  for (const rightSidebarOpen of [true, false]) {
    setControlFixture("first-session", "zh-CN", { rightSidebarOpen });
    await pause();
    const stop = button("停止桌面共享");
    check(
      stop.getBoundingClientRect().top < 40 && stop.getBoundingClientRect().width > 0,
      "the titlebar stop action must remain visible with either sidebar layout",
    );
  }
  button("窗口共享").click();
  await waitFor(() => document.querySelector('[role="dialog"]') !== null);
  button("关闭面板").click();
  await pause();
  check(granted !== null, "closing the active task panel must preserve sharing");
  button("停止桌面共享").click();
  await waitFor(() => granted === null);
  delayBegin = true;
  button("窗口共享").click();
  await waitFor(() => findButton("确认共享")?.disabled === false);
  button("确认共享").click();
  await waitFor(() => beginPending !== undefined);
  button("关闭面板").click();
  beginPending?.();
  await pause();
  check(!document.querySelector("[data-sharing]"), "cancelled begin cannot display a late grant");
  check(
    begins === 2 && stopped.includes("first-session"),
    "stop and cancelled selection must reach the host",
  );
  setControlFixture("another-session", "en-US");
  await waitFor(() => document.querySelector('[aria-label="Window sharing"]') !== null);
  button("Window sharing").click();
  await waitFor(() => findButton("Confirm sharing")?.disabled === false);
  check(!granted && begins === 2, "a new session cannot inherit or automatically renew sharing");
  check(
    document.body.textContent?.includes("Selected frames remain in session history"),
    "English disclosure must render",
  );
  check(
    !composer.querySelector('[aria-label="Window sharing"]'),
    "the English composer must not expose the removed desktop entry",
  );
  button("Close panel").click();
  await waitFor(() => document.querySelector('[role="dialog"]') === null);
  delayBegin = false;
  button("Window sharing").click();
  await waitFor(() => findButton("Confirm sharing")?.disabled === false);
  check(
    !findButton("View only") && !findButton("Allow control"),
    "the titlebar must not duplicate access-mode permission choices",
  );
  targetChoices = [
    { id: "opaque", title: "PiDesk Computer Fixture" },
    { id: "second", title: "Second Computer Fixture" },
  ];
  button("Refresh windows").click();
  await waitFor(() => button("Application window").textContent === "Choose a window to share");
  check(button("Confirm sharing").disabled, "multiple windows require an explicit choice");
  button("Application window").dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
  );
  await waitFor(() => findOption("Second Computer Fixture") !== undefined);
  findOption("Second Computer Fixture")?.click();
  await waitFor(() => !button("Confirm sharing").disabled);
  check(
    button("Application window").textContent === "Second Computer Fixture" && begins === 2,
    "choosing a window alone cannot establish sharing",
  );
  await waitFor(
    () => findButton("Application window")?.getAttribute("aria-expanded") === "false",
    "choosing a candidate closes its window picker",
  );
  await waitFor(
    () => document.querySelector('[role="listbox"][aria-label="Application window"]') === null,
    "the window picker finishes its exit animation",
  );
  delayChoices = true;
  button("Refresh windows").click();
  await waitFor(() => pendingChoices.length === 1);
  setControlAccess("write");
  await waitFor(() => pendingChoices.length === 2);
  check(button("Confirm sharing").disabled, "access changes invalidate the displayed scope");
  pendingChoices[0]();
  await pause();
  check(
    button("Confirm sharing").disabled && !findButton("Share and allow control"),
    "a stale read-only selection response cannot confirm changed access",
  );
  pendingChoices[1]();
  delayChoices = false;
  await waitFor(() => findButton("Share and allow control") !== undefined);
  check(
    button("Share and allow control").disabled && begins === 2,
    "changing access must refresh the target and never grant control automatically",
  );
  button("Application window").click();
  await waitFor(() => findOption("PiDesk Computer Fixture") !== undefined);
  findOption("PiDesk Computer Fixture")?.click();
  await waitFor(() => !button("Share and allow control").disabled);
  button("Share and allow control").click();
  await waitFor(
    () =>
      granted?.technique === "foreground" &&
      granted.permission === "write" &&
      document.querySelector('[role="dialog"]') === null,
    "foreground authorization must settle before the first action request",
  );
  const authorized = granted as ComputerTaskSnapshot | null;
  check(authorized, "a foreground task must be authorized explicitly");
  targetChoices = [targetChoices[0]];
  const confirmation: NonNullable<ComputerTaskSnapshot["confirmation"]> = {
    id: "exact-action",
    targetLabel: "Name (1)",
    step: {
      observationId: "fresh-frame",
      description: "Replace the Name field",
      action: { kind: "type", elementId: "name", text: "中文 English", mode: "replace" },
    },
    expiresAt: Date.now() + 60000,
  };
  const publish = (value: ComputerTaskSnapshot) => {
    granted = value;
    for (const listener of listeners) listener(value);
  };
  publish({ ...authorized, state: "active", confirmation });
  await waitFor(
    () => document.querySelector('[aria-label="Confirm desktop action"]') !== null,
    "the first action confirmation must appear",
  );
  check(approved.length === 0, "rendering a request must never approve it");
  check(document.activeElement === button("Reject and stop"), "default focus must be on rejection");
  check(
    document.querySelector("pre")?.textContent === "中文 English",
    "show exact text to be inserted",
  );
  check(
    document.body.textContent?.includes("Replace the complete control value"),
    "show replacement semantics",
  );
  button("Execute this action").click();
  await waitFor(() => approved.length === 1);
  check(
    approved[0].sessionId === "another-session" &&
      approved[0].confirmationId === "exact-action" &&
      approved[0].approve,
    "approval must identify the exact action and session",
  );
  await waitFor(() => document.querySelector('[aria-label="Confirm desktop action"]') === null);
  publish({
    ...authorized,
    state: "active",
    confirmation: { ...confirmation, id: "cancelled-action" },
  });
  await waitFor(() => document.querySelector('[aria-label="Confirm desktop action"]') !== null);
  publish({ ...authorized, state: "stopped", reason: "stopped" });
  await waitFor(() => document.querySelector('[aria-label="Confirm desktop action"]') === null);
  check(Number(approved.length) === 1, "host stop dismisses the request without approving it");
  button("Window sharing").click();
  await waitFor(() => findButton("Share and allow control")?.disabled === false);
  const beforeBackground = begins;
  const moreOptions = button("More sharing options");
  moreOptions.focus();
  moreOptions.click();
  await waitFor(() => findOption("Control text only") !== undefined);
  findOption("Control text only")?.focus();
  document.activeElement?.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  await waitFor(() => document.querySelector('[role="menu"]') === null);
  check(
    document.querySelector('[role="dialog"]') && document.activeElement === moreOptions,
    "Escape closes only the sharing-options menu and returns focus to its trigger",
  );
  await chooseSharingContent("Control text only");
  check(
    document.body.textContent?.includes("This mode sends no screenshots"),
    "background privacy must describe controls-only observation",
  );
  check(
    !document.querySelector("[data-sharing]") && begins === beforeBackground,
    "selecting a sharing method cannot grant background access",
  );
  await waitFor(() => !button("Share and allow control").disabled);
  button("Share and allow control").click();
  await waitFor(
    () => granted?.technique === "background" && document.querySelector('[role="dialog"]') === null,
  );
  const background = granted as ComputerTaskSnapshot | null;
  check(background, "background task must be explicitly authorized");
  publish({
    ...background,
    state: "active",
    confirmation: { ...confirmation, id: "background-action" },
  });
  await waitFor(() => document.body.textContent?.includes("Background control action") === true);
  check(
    document.querySelector("pre")?.textContent === "中文 English",
    "background confirmation shows exact replacement text",
  );
  check(Number(approved.length) === 1, "background authorization cannot approve a pending action");
  publish({ ...background, state: "stopped", reason: "session_changed" });
  await waitFor(() => document.querySelector('[aria-label="Confirm desktop action"]') === null);
  foregroundAvailable = false;
  setControlAccess("read");
  button("Window sharing").click();
  await waitFor(() => findButton("Confirm sharing")?.disabled === false);
  check(
    document.body.textContent?.includes("Current access is read-only"),
    "background read-only scope must be disclosed",
  );
  const beforeReadSharing = begins;
  setControlAccess(null);
  await waitFor(() => button("Confirm sharing").disabled);
  check(
    !document.body.textContent?.includes("Desktop access: control with confirmation"),
    "unresolved access must never appear as confirmed write access",
  );
  setControlAccess("read");
  await waitFor(() => !button("Confirm sharing").disabled);
  check(
    begins === beforeReadSharing && !document.querySelector("[data-sharing]"),
    "resolving access requires another explicit share click",
  );
  button("Confirm sharing").click();
  await waitFor(
    () =>
      granted?.permission === "read" &&
      granted.technique === "background" &&
      document.querySelector('[role="dialog"]') === null,
  );
  const readShare = granted as ComputerTaskSnapshot | null;
  check(readShare, "background read-only sharing must be explicitly created");
  button("Window sharing").click();
  await waitFor(() => document.querySelector('[role="dialog"]') !== null);
  const beforeTechniqueStop = stopped.length;
  await chooseSharingContent("Window content");
  await waitFor(() => granted === null && findButton("Confirm sharing") !== undefined);
  check(stopped.length > beforeTechniqueStop, "changing technique must stop the active share");
  check(button("Confirm sharing").disabled, "unsupported foreground sharing stays unavailable");
  await waitFor(
    () => document.body.textContent?.includes("Window content requires a vision model") === true,
  );
  const beforeRenewal = begins;
  await chooseSharingContent("Control text only");
  await waitFor(() => !button("Confirm sharing").disabled);
  check(
    !granted && begins === beforeRenewal,
    "returning to background cannot reuse the previous task's authorization",
  );
  button("Confirm sharing").click();
  await waitFor(
    () => granted?.permission === "read" && document.querySelector('[role="dialog"]') === null,
  );
  const renewedReadShare = granted as ComputerTaskSnapshot | null;
  check(
    renewedReadShare && renewedReadShare.id !== readShare.id,
    "a technique switch creates a separate task",
  );
  setControlAccess("write");
  publish({ ...renewedReadShare, state: "stopped", reason: "access_changed" });
  await waitFor(() => document.querySelector("[data-sharing]") === null);
  setControlFixture("another-session", "zh-CN");
  await waitFor(() => document.querySelector('[aria-label="窗口共享"]') !== null);
  button("窗口共享").click();
  await waitFor(() => findButton("共享并允许操作") !== undefined);
  check(
    document.body.textContent?.includes("此模式不发送截图"),
    "Chinese background notice renders",
  );
  button("关闭面板").click();
  setControlFixture("another-session", "en-US");
  await waitFor(() => document.querySelector('[aria-label="Window sharing"]') !== null);
  const pageStopCount = stopped.length;
  setControlFixture("another-session", "en-US", { page: "extensions" });
  await pause();
  check(
    !document.querySelector('[aria-label="Window sharing"]') && stopped.length > pageStopCount,
    "leaving the session page must retain the original cleanup behavior",
  );
  setControlFixture("another-session", "en-US", { page: "session" });
  await waitFor(() => document.querySelector('[aria-label="Window sharing"]') !== null);
  root.unmount();
  container.remove();
}
