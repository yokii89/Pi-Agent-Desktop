import { createRoot } from "react-dom/client";
import appStyles from "../../src/renderer/App.module.css";
import { ComputerConsentDialog } from "../../src/renderer/components/ComputerUse/ComputerConsentDialog";
import { ComputerSessionTask } from "../../src/renderer/components/ComputerUse/ComputerSessionTask";
import { DesktopVoiceInput } from "../../src/renderer/components/ComputerUse/DesktopVoiceInput";
import { TaskInputToolbar } from "../../src/renderer/components/SessionArea/TaskInputToolbar";
import { ToolResultRouter } from "../../src/renderer/components/SessionArea/tools/ToolResultRouter";
import { ComputerTechniqueSetting } from "../../src/renderer/components/Settings/ComputerTechniqueSetting";
import { TitleBar } from "../../src/renderer/components/TitleBar/TitleBar";
import type { ToolAssistantBlock } from "../../src/renderer/stores/sessionTranscript";
import type { ComputerConsentSnapshot } from "../../src/shared/computer/access";
import "../../src/renderer/styles/tokens.css";
import "../../src/renderer/styles/global.css";
import type {
  ComputerApi,
  ComputerTaskReveal,
  ComputerTaskSnapshot,
  ComputerTechnique,
} from "../../src/shared/computer/tasks";
import type { DesktopVoiceSnapshot, VoiceApi } from "../../src/shared/voice";
import {
  bindVoiceDraft,
  setControlAccess,
  setControlFixture,
  setControlToastSink,
  useUiStore,
} from "./controlFixture";

export { runContinuous } from "./continuousRenderer";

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
        <ComputerSessionTask />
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

/** Production titlebar and first-use dialog in Chromium; application IPC is a fixture. */
export async function run(): Promise<void> {
  const listeners = new Set<(value: ComputerTaskSnapshot) => void>();
  const revealListeners = new Set<(value: ComputerTaskReveal) => void>();
  const consentListeners = new Set<(value: ComputerConsentSnapshot) => void>();
  let consent: ComputerConsentSnapshot = { enabled: false, accepted: false };
  let granted: ComputerTaskSnapshot | null = null;
  const stopped: string[] = [];
  let consentRequests = 0;
  let decisions = 0;
  let begins = 0;
  let selectionRequests = 0;
  const techniques: ComputerTechnique[] = [];
  let technique: ComputerTechnique = "foreground";
  let failTechnique = false;
  let failedSave = false;
  const recent = new Map<string, ComputerTaskSnapshot>();
  let adjustments = 0;
  const publishConsent = () => {
    for (const listener of consentListeners) listener(consent);
  };
  const publish = (value: ComputerTaskSnapshot) => {
    recent.set(value.sessionId, value);
    granted = value.state === "stopped" || value.state === "finished" ? null : value;
    for (const listener of listeners) listener(value);
  };
  const api: ComputerApi = {
    consentSnapshot: async () => ({ ok: true, data: consent }),
    requestConsent: async () => {
      consentRequests++;
      if (!consent.accepted) consent = { ...consent, requestId: "first-use" };
      else consent = { ...consent, enabled: true };
      publishConsent();
      return { ok: true, data: consent };
    },
    decideConsent: async ({ accept, requestId }) => {
      check(requestId === consent.requestId, "only the current dialog may decide");
      if (accept && failedSave) return { ok: false, error: "disk full" };
      decisions++;
      consent = { enabled: accept, accepted: accept };
      publishConsent();
      return { ok: true, data: consent };
    },
    resetConsent: async () => {
      consent = { enabled: false, accepted: false };
      publishConsent();
      return { ok: true, data: consent };
    },
    onConsentChanged: (listener) => {
      consentListeners.add(listener);
      return () => {
        consentListeners.delete(listener);
      };
    },
    active: async () => ({ ok: true, data: granted }),
    pause: async ({ sessionId, taskId }) => {
      if (granted?.id !== taskId || granted.sessionId !== sessionId)
        return { ok: false, error: "COMPUTER_AUTHORITY" };
      publish({ ...granted, state: "paused", reason: "user_paused" });
      return { ok: true, data: undefined };
    },
    endForAdjustment: async ({ sessionId, taskId }) => {
      if (granted?.id !== taskId || granted.sessionId !== sessionId || granted.state !== "paused")
        return { ok: false, error: "COMPUTER_AUTHORITY" };
      adjustments++;
      stopped.push(sessionId);
      publish({ ...granted, state: "stopped" });
      return { ok: true, data: undefined };
    },
    resume: async () => {
      if (granted) publish({ ...granted, state: "active", reason: undefined });
      return { ok: true, data: undefined };
    },
    technique: async (value) => {
      if (value !== undefined) {
        if (failTechnique) return { ok: false, error: "COMPUTER_UNAVAILABLE" };
        techniques.push(value);
        technique = value;
        if (granted)
          publish({ ...granted, state: "paused", technique: value, reason: "technique_changed" });
      }
      return { ok: true, data: technique };
    },
    choices: async () => {
      selectionRequests++;
      return { ok: false, error: "Manual starting windows are unavailable" };
    },
    snapshot: async (id) => ({ ok: true, data: recent.get(id) ?? null }),
    begin: async () => {
      begins++;
      return { ok: false, error: "Manual starting windows are unavailable" };
    },
    stop: async (sessionId) => {
      stopped.push(sessionId);
      if (granted) publish({ ...granted, state: "stopped" });
      return { ok: true, data: undefined };
    },
    onChanged: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    onReveal: (listener) => {
      revealListeners.add(listener);
      return () => {
        revealListeners.delete(listener);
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
  setControlFixture(null, "zh-CN");
  setControlAccess("write");
  const container = document.createElement("div");
  container.style.height = "600px";
  document.body.append(container);
  const root = createRoot(container);
  root.render(
    <>
      <ControlScene composerKey="first" />
      <ComputerConsentDialog />
    </>,
  );
  await waitFor(() => consentListeners.size > 0 && listeners.size > 0);
  await pause();
  check(!findButton("桌面操作"), "an idle titlebar has no desktop entry");
  check(!document.querySelector('[role="dialog"]'), "idle does not open desktop controls");
  check(selectionRequests === 0 && begins === 0, "mounting the titlebar remains passive");
  const entryDraft = bindVoiceDraft("first-session");
  entryDraft.enqueue({ kind: "text", text: "Keep my unfinished request" });
  const originalDraft = entryDraft.getSnapshot();
  // Model tools request the same app-wide consent without an idle titlebar entry.
  await api.requestConsent();
  await waitFor(() => findButton("同意并启用") !== undefined);
  check(document.body.textContent?.includes("在应用间切换"), "first use describes its scope");
  check(document.body.textContent?.includes("会话历史"), "first use describes retained evidence");
  failedSave = true;
  button("同意并启用").click();
  await waitFor(() => document.body.textContent?.includes("无法保存授权") === true);
  check(!consent.accepted && begins === 0, "failed persistence must not enable the feature");
  failedSave = false;
  button("暂不开启").click();
  await waitFor(() => document.querySelector('[role="dialog"]') === null);
  check(!findButton("桌面操作"), "declining consent leaves the titlebar empty");
  setControlFixture(null, "en-US");
  await api.requestConsent();
  await waitFor(() => findButton("Agree and enable") !== undefined);
  check(document.body.textContent?.includes("switching applications"), "English first use renders");
  button("Agree and enable").click();
  await waitFor(() => consent.accepted && document.querySelector('[role="dialog"]') === null);
  const acceptedDecisions = decisions;
  check(!findButton("Computer use"), "saved consent does not create an idle entry");
  check(!findButton("Go to conversation"), "there is no redundant conversation navigation");
  root.render(
    <>
      <ControlScene composerKey="first" />
      <ComputerConsentDialog />
      <aside data-method-settings>
        <ComputerTechniqueSetting />
      </aside>
    </>,
  );
  await waitFor(() => findButton("Interaction method")?.disabled === false);
  button("Interaction method").click();
  await waitFor(() => findOption("Control interaction (no screenshots)") !== undefined);
  findOption("Control interaction (no screenshots)")?.click();
  await waitFor(
    () =>
      techniques.at(-1) === "background" &&
      !button("Interaction method").disabled &&
      !findOption("Control interaction (no screenshots)"),
  );
  root.render(
    <>
      <ControlScene composerKey="first" />
      <ComputerConsentDialog />
    </>,
  );
  await waitFor(() => findButton("Interaction method") === undefined);
  root.render(
    <>
      <ControlScene composerKey="first" />
      <ComputerConsentDialog />
      <aside data-method-settings>
        <ComputerTechniqueSetting />
      </aside>
    </>,
  );
  await waitFor(
    () => findButton("Interaction method")?.textContent?.includes("no screenshots") === true,
  );
  check(
    techniques.length === 1,
    "reopening settings reads the host preference without changing it",
  );
  failTechnique = true;
  button("Interaction method").click();
  await waitFor(() => findOption("Screen interaction") !== undefined);
  findOption("Screen interaction")?.click();
  await waitFor(
    () =>
      document.querySelector("[data-method-settings] [role=alert]") !== null &&
      !button("Interaction method").disabled &&
      !findOption("Screen interaction"),
  );
  const savedTechnique = await api.technique();
  check(
    savedTechnique.ok && savedTechnique.data === "background",
    "a rejected update preserves the saved interaction method",
  );
  failTechnique = false;
  button("Interaction method").click();
  await waitFor(() => findOption("Screen interaction") !== undefined);
  findOption("Screen interaction")?.click();
  await waitFor(
    () =>
      techniques.at(-1) === "foreground" &&
      !button("Interaction method").disabled &&
      !findOption("Screen interaction"),
  );
  setControlFixture(null, "zh-CN");
  await waitFor(() => findButton("操作方式") !== undefined);
  check(document.body.textContent?.includes("屏幕操作"), "Chinese interaction settings render");
  check(
    selectionRequests === 0 && begins === 0,
    "interaction settings neither discover windows nor start a task",
  );
  check(entryDraft.getSnapshot() === originalDraft, "consent and preferences preserve the draft");
  check(!findButton("桌面操作"), "idle settings do not reveal desktop controls");
  setControlFixture("first-session", "en-US");
  root.render(
    <>
      <ControlScene composerKey="first" />
      <ComputerConsentDialog />
    </>,
  );
  await waitFor(() => findButton("Interaction method") === undefined);
  const active: ComputerTaskSnapshot = {
    id: "task-from-runtime",
    sessionId: "first-session",
    permission: "write",
    technique: "foreground",
    state: "active",
    title: "PiDesk Computer Fixture",
    modelLabel: "Fixture vision",
    observations: 1,
    steps: [],
    startedAt: Date.now(),
  };
  publish(active);
  const requestsBeforeTask = consentRequests;
  for (let i = 1; i <= 64; i++) {
    publish({
      ...active,
      state: "active",
      title: i % 2 ? "Application A" : "Application B",
      totalSteps: i,
      observations: i * 2,
      steps: Array.from({ length: Math.min(i, 50) }, (_, n) => ({
        id: String(i - n),
        description: `Step ${i - n}`,
        at: Date.now(),
      })),
    });
  }
  publish({
    ...active,
    state: "active",
    title: "Application B",
    goal: "Move the requested data between two apps",
    progress: {
      activity: "verifying",
      totalStages: 2,
      verifiedStages: 1,
      stages: [
        {
          windowId: "a",
          title: "Application A",
          summary: "Source data checked",
          status: "verified",
        },
        {
          windowId: "b",
          title: "Application B",
          summary: "Destination needs checking",
          status: "pending",
        },
      ],
    },
  });
  await waitFor(() => document.body.textContent?.includes("Checking results") === true);
  const card = document.querySelector<HTMLElement>("[data-control-composer] [data-computer-task]");
  check(card, "the original conversation contains its task card");
  check(
    card?.textContent?.includes("Checked outcomes in 1 of 2 windows"),
    "the original conversation shows checked progress",
  );
  check(!card.querySelector("details")?.open, "long-task outcomes stay collapsed in the composer");
  check(
    card.getBoundingClientRect().height < 250,
    "the compact task card leaves room for the conversation",
  );
  await pause();
  check(
    document.querySelector('[role="dialog"]') === null,
    "cross-window progress never repeats consent",
  );
  const stops = stopped.length;
  setControlFixture("another-session", "en-US", { page: "extensions" });
  await waitFor(() => findButton("Stop desktop task") !== undefined);
  check(stopped.length === stops, "session and page navigation must preserve execution");
  check(
    document.querySelector('[role="status"]')?.textContent?.includes("Application B"),
    "global target stays visible",
  );
  root.render(
    <>
      <ControlScene composerKey="remounted" />
      <ComputerConsentDialog />
    </>,
  );
  await pause();
  check(stopped.length === stops && granted !== null, "composer remount preserves execution");
  publish({ ...active, title: "Application B", state: "paused", reason: "user_takeover" });
  await waitFor(() => findButton("Resume desktop task") !== undefined);
  button("Resume desktop task").click();
  await waitFor(() => findButton("Resume desktop task") === undefined);
  button("Computer use").click();
  await waitFor(() => findButton("Close panel") !== undefined);
  const panel = document.querySelector('[role="dialog"]');
  const panelPause = [...(panel?.querySelectorAll("button") ?? [])].find(
    (item) => item.textContent === "Pause task",
  );
  check(panelPause, "the task details provide pause alongside stop");
  panelPause.click();
  await waitFor(() => document.body.textContent?.includes("You paused this task") === true);
  button("Return to task").click();
  await waitFor(() => findButton("Adjust request") !== undefined);
  check(stopped.length === stops, "return does not end or replace the task");
  setControlFixture("another-session", "en-US", { page: "extensions" });
  await pause();
  for (const listener of revealListeners)
    listener({ sessionId: active.sessionId, taskId: "old-task" });
  await pause();
  check(!findButton("Adjust request"), "stale tray navigation is ignored");
  for (const listener of revealListeners)
    listener({ sessionId: active.sessionId, taskId: active.id });
  await waitFor(() => findButton("Adjust request") !== undefined);
  button("Computer use").click();
  await waitFor(() => findButton("Close panel") !== undefined);
  button("Close panel").click();
  await waitFor(() => document.querySelector('[role="dialog"]') === null);
  check(granted !== null, "closing the panel preserves the task");
  button("Computer use").click();
  await waitFor(() => findButton("Close panel") !== undefined);
  button("Stop desktop task").click();
  await waitFor(
    () =>
      granted === null &&
      !findButton("Computer use") &&
      document.querySelector('[role="dialog"]') === null,
  );
  check(stopped.at(-1) === active.sessionId, "global Stop targets the original owner session");
  check(
    document.querySelector('[data-control-composer] [data-state="stopped"]'),
    "ended results remain in the original conversation",
  );
  check(
    decisions === acceptedDecisions && consentRequests === requestsBeforeTask,
    "later use reuses one persisted decision",
  );
  publish({ ...active, id: "finishing-task", state: "active" });
  await waitFor(() => findButton("Computer use") !== undefined);
  check(
    !document.querySelector('[role="dialog"]'),
    "a new task does not inherit the old open panel",
  );
  button("Computer use").click();
  await waitFor(() => findButton("Close panel") !== undefined);
  publish({ ...active, id: "finishing-task", state: "finished", verified: true });
  await waitFor(
    () => !findButton("Computer use") && document.querySelector('[role="dialog"]') === null,
  );
  check(
    document.querySelector('[data-control-composer] [data-state="finished"]'),
    "completed results remain in the original conversation",
  );
  setControlFixture("another-session", "en-US", { page: "extensions" });
  await pause();
  check(!findButton("Computer use"), "finished tasks stay absent on other pages");
  setControlFixture(active.sessionId, "en-US", { page: "session" });
  await pause();
  check(
    !findButton("Computer use"),
    "reading the ended snapshot does not restore titlebar controls",
  );
  setControlFixture(active.sessionId, "zh-CN", { page: "session" });
  publish({ ...active, id: "adjust-task", state: "active", goal: "把网页数据整理到表格" });
  await waitFor(() => findButton("补充要求") !== undefined);
  button("补充要求").click();
  await waitFor(() => document.querySelector("textarea") !== null);
  check(recent.get(active.sessionId)?.state === "paused", "adjustment first pauses the exact task");
  const edit = document.querySelector("textarea");
  check(edit, "adjustment editor exists");
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  check(setter, "native textarea setter exists");
  setter.call(edit, "只整理本月的数据");
  edit.dispatchEvent(new Event("input", { bubbles: true }));
  await waitFor(() => findButton("结束本次执行并存入草稿")?.disabled === false);
  const notices: string[] = [];
  setControlToastSink((message) => notices.push(message));
  button("结束本次执行并存入草稿").click();
  await waitFor(() => adjustments === 1 && granted === null && notices.length === 1);
  const draft = bindVoiceDraft(active.sessionId).getSnapshot().edits;
  check(
    draft.some(
      (item) =>
        item.text.includes("只整理本月的数据") && item.text.includes("把网页数据整理到表格"),
    ),
    "original goal and changes remain in the original editable draft",
  );
  check(
    draft.some((item) => item.kind === "focus"),
    "the original composer receives focus after saving the changes",
  );
  check(notices.length === 1, "draft readiness is reported once");
  setControlToastSink();
  const history: ToolAssistantBlock = {
    kind: "tool",
    toolCallId: "saved-finish",
    name: "computer_finish",
    toolKind: "generic",
    action: "",
    subject: "",
    argsText: "{}",
    args: {},
    status: "ok",
    result: null,
    resultText: JSON.stringify({
      kind: "finish",
      status: "verified",
      task: {
        goal: "Saved original goal",
        progress: {
          activity: "thinking",
          totalStages: 1,
          verifiedStages: 1,
          stages: [
            {
              windowId: "a",
              title: "Saved app",
              summary: "Saved checked outcome",
              status: "verified",
            },
          ],
          verification: { method: "model", reason: "conditions_met" },
        },
      },
    }),
    startedAt: null,
    endedAt: null,
    durationMs: null,
    contentIndex: 0,
  };
  root.render(<ToolResultRouter block={history} />);
  await waitFor(() => document.body.textContent?.includes("已核对完成") === true);
  check(
    document.body.textContent?.includes("Saved checked outcome"),
    "saved window outcomes are readable in history",
  );
  setControlFixture("history", "en-US");
  await waitFor(() => document.body.textContent?.includes("Completed and checked") === true);
  root.render(
    <ToolResultRouter
      block={{ ...history, resultText: '{"kind":"finish","status":"verified"}' }}
    />,
  );
  await waitFor(() => document.body.textContent?.includes("does not include per-window") === true);
  root.render(<ToolResultRouter block={{ ...history, name: "another_tool" }} />);
  await waitFor(() => document.querySelector("[data-computer-result]") === null);
  root.unmount();
  container.remove();
}
