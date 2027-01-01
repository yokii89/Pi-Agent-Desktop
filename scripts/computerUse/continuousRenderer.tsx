import { createRoot } from "react-dom/client";
import { ContinuousVoiceInput } from "../../src/renderer/components/Voice/ContinuousVoiceInput";
import { SessionContinuousVoice } from "../../src/renderer/components/Voice/ContinuousVoiceStatus";
import { SessionVoiceControls } from "../../src/renderer/components/Voice/SessionVoiceControls";
import { VoiceSetupHost } from "../../src/renderer/components/Voice/VoiceSetupDialog";
import { voiceSetupService } from "../../src/renderer/services/voiceSetupService";
import type { ContinuousVoiceApi, ContinuousVoiceSnapshot } from "../../src/shared/continuousVoice";
import { buildCatalog, createTranslate } from "../../src/shared/i18n";
import { DEFAULT_VOICE_SETTINGS } from "../../src/shared/voice";
import {
  bindVoiceDraft,
  setControlFixture,
  setControlToastSink,
  useSessionMeta,
} from "./controlFixture";

const pause = () => new Promise((resolve) => setTimeout(resolve, 20));
const t = createTranslate(buildCatalog(), "en-US");
function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
async function until(test: () => unknown) {
  const until = Date.now() + 5000;
  while (!test()) {
    check(Date.now() < until, `Continuous controls timed out: ${test.toString()}`);
    await pause();
  }
}
const button = (text: string) => {
  const found = [...document.querySelectorAll("button")].find(
    (item) => item.getAttribute("aria-label") === text || item.textContent === text,
  );
  check(found, `Missing button: ${text}`);
  return found;
};
function Controls() {
  const { activeSessionId } = useSessionMeta();
  return (
    <>
      <div id="continuous-voice-composer">
        <SessionContinuousVoice />
        <SessionVoiceControls key={activeSessionId} disabled={false} onTranscript={() => {}} />
      </div>
      <ContinuousVoiceInput />
      <VoiceSetupHost />
    </>
  );
}
/** Actual entry/collector/inbox; only private transports and session contexts are fixtures. */
export async function runContinuous() {
  setControlFixture(null, "en-US", { page: "session" });
  const errors: string[] = [];
  setControlToastSink((text) => errors.push(text));
  let state: ContinuousVoiceSnapshot = { revision: 100, items: [] };
  const listeners = new Set<(value: ContinuousVoiceSnapshot) => void>();
  const started: string[] = [];
  const stopped: string[] = [];
  const viewed: string[] = [];
  let missingModel = false;
  const publish = (patch: Partial<ContinuousVoiceSnapshot>) => {
    state = { ...state, ...patch, revision: state.revision + 1 };
    for (const receive of listeners) receive(state);
  };
  const api: ContinuousVoiceApi = {
    snapshot: async () => ({ ok: true, data: state }),
    start: async (sessionId) => {
      if (missingModel) return { ok: false, error: "VOICE_MODEL_MISSING" };
      started.push(sessionId);
      publish({
        ended: undefined,
        listening: {
          id: "listen",
          sessionId,
          phase: "preparing",
          context: "idle",
          transcribing: false,
          pending: 0,
        },
      });
      return { ok: true, data: state };
    },
    stop: async (id) => {
      stopped.push(id);
      publish({ listening: undefined, ended: { sessionId: "first-session", reason: "stopped" } });
      return { ok: true, data: undefined };
    },
    close: async () => ({ ok: true, data: undefined }),
    finish: async (id) => {
      stopped.push(id);
      publish({ listening: undefined, ended: { sessionId: "first-session", reason: "stopped" } });
      return { ok: true, data: undefined };
    },
    batch: async () => ({ ok: true, data: undefined }),
    action: async ({ id, action }) => {
      if (action === "acknowledge")
        publish({
          items: state.items.map((item) =>
            item.id === id ? { ...item, destination: "saved" } : item,
          ),
        });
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
      continuousVoice: api,
      settings: {
        get: async () => ({ ok: true, data: { voice: DEFAULT_VOICE_SETTINGS } }),
      },
      voice: {
        snapshot: async () => ({ ok: true, data: { models: [] } }),
        onSnapshot: () => () => {},
      },
      browser: { setOverlaySuppressed: async () => ({ ok: true, data: undefined }) },
      runtime: {
        noteViewing: async ({ sessionId }: { sessionId: string }) => {
          viewed.push(sessionId);
          return { ok: true, data: undefined };
        },
      },
    },
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  root.render(<Controls />);
  try {
    await until(() => document.querySelector('[aria-label="Voice input options"]'));
    button("Voice input options").click();
    await until(() => document.body.textContent?.includes(t("voice.continuous.start")));
    check(Array.from(started).length === 0, "opening consent must not capture");
    button(t("voice.continuous.start")).click();
    await until(() => started.length === 1);
    check(
      started[0] === "first-session" && viewed[0] === "first-session",
      "initial consent must survive its own composer remount and report viewing identity",
    );
    for (const context of ["generating", "guide", "executing", "idle"] as const) {
      if (state.listening) publish({ listening: { ...state.listening, context } });
      await pause();
      const status = document.querySelector("#continuous-voice-composer aside");
      check(status, "listening state must stay visible");
      check(
        document.getElementById("continuous-voice-composer")?.contains(status) &&
          getComputedStyle(status).position === "static",
        "voice status must stay in the composer without a floating surface",
      );
    }
    const draft = bindVoiceDraft("first-session");
    const before = draft.getSnapshot().edits.length;
    publish({
      items: [
        {
          id: "draft-item",
          sessionId: "first-session",
          text: "Retained local words",
          destination: "draft",
        },
      ],
    });
    await until(() => draft.getSnapshot().edits.length === before + 1);
    publish({});
    await pause();
    check(draft.getSnapshot().edits.length === before + 1, "draft snapshots must deduplicate");
    setControlFixture("other-session");
    await until(() => !state.listening);
    check(
      stopped.length > 0 && !document.body.textContent?.includes("Retained local words"),
      "navigation must stop capture and hide another session's inbox",
    );
    setControlFixture("first-session");
    await pause();
    check(
      !document.querySelector("#continuous-voice-composer aside"),
      "stopped status and completed transcripts must not keep a surface open",
    );
    publish({
      items: [
        {
          id: "pending-item",
          sessionId: "first-session",
          text: "Unsent words",
          destination: "waiting",
        },
      ],
    });
    await until(() => document.querySelector("#continuous-voice-composer textarea"));
    check(
      document.querySelector<HTMLTextAreaElement>("#continuous-voice-composer textarea")?.value ===
        "Unsent words",
      "unsent transcripts must remain available in the original composer after stopping",
    );
    publish({ items: [] });
    await until(() => !document.querySelector("#continuous-voice-composer aside"));
    missingModel = true;
    setControlFixture(null);
    await until(() => document.querySelector('[aria-label="Voice input options"]'));
    button("Voice input options").click();
    await until(() => document.body.textContent?.includes(t("voice.continuous.start")));
    button(t("voice.continuous.start")).click();
    await until(() => document.querySelector('[role="dialog"][aria-label="Set up voice input"]'));
    check(started.length === 1 && !state.listening, "missing models cannot start capture");
    const setupContent = document.querySelector('[role="dialog"] [data-selectable-text]');
    check(
      setupContent && getComputedStyle(setupContent).userSelect === "text",
      "model setup text must be selectable",
    );
    button("Close").click();
    await until(() => !document.querySelector('[role="dialog"]'));
    missingModel = false;
    setControlFixture(null);
    await until(() => document.querySelector('[aria-label="Voice input options"]'));
    button("Voice input options").click();
    await until(() => document.body.textContent?.includes(t("voice.continuous.start")));
    button(t("voice.continuous.start")).click();
    setControlFixture("navigated-during-start");
    await new Promise((resolve) => setTimeout(resolve, 100));
    check(started.length === 1, "navigation during preparation must cancel consent");
    check(errors.length === 0, `Unexpected errors: ${errors.join(",")}`);
  } finally {
    voiceSetupService.close();
    root.unmount();
    container.remove();
    setControlToastSink();
  }
}
