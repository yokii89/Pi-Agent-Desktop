import { createRoot } from "react-dom/client";
import { ContinuousVoiceInput } from "../../src/renderer/components/Voice/ContinuousVoiceInput";
import { SessionVoiceControls } from "../../src/renderer/components/Voice/SessionVoiceControls";
import type { ContinuousVoiceApi, ContinuousVoiceSnapshot } from "../../src/shared/continuousVoice";
import {
  bindVoiceDraft,
  setControlFixture,
  setControlToastSink,
  useSessionMeta,
} from "./controlFixture";

const pause = () => new Promise((resolve) => setTimeout(resolve, 20));
function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
async function until(test: () => unknown) {
  const until = Date.now() + 5000;
  while (!test()) {
    check(Date.now() < until, "Continuous controls timed out");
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
      <SessionVoiceControls key={activeSessionId} disabled={false} onTranscript={() => {}} />
      <ContinuousVoiceInput />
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
  const publish = (patch: Partial<ContinuousVoiceSnapshot>) => {
    state = { ...state, ...patch, revision: state.revision + 1 };
    for (const receive of listeners) receive(state);
  };
  const api: ContinuousVoiceApi = {
    snapshot: async () => ({ ok: true, data: state }),
    start: async (sessionId) => {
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
    await until(() => document.querySelector('[aria-label="Continuous voice"]'));
    button("Continuous voice").click();
    await until(() => document.body.textContent?.includes("Start listening"));
    check(Array.from(started).length === 0, "opening consent must not capture");
    button("Start listening").click();
    await until(() => started.length === 1);
    check(
      started[0] === "first-session" && viewed[0] === "first-session",
      "initial consent must survive its own composer remount and report viewing identity",
    );
    for (const context of ["generating", "guide", "executing", "idle"] as const) {
      if (state.listening) publish({ listening: { ...state.listening, context } });
      await pause();
      check(
        document.querySelector('aside[aria-label="Continuous voice"]'),
        "listening state must stay visible",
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
    setControlFixture(null);
    await until(() => document.querySelector('[aria-label="Continuous voice"]'));
    button("Continuous voice").click();
    await until(() => document.body.textContent?.includes("Start listening"));
    button("Start listening").click();
    setControlFixture("navigated-during-start");
    await new Promise((resolve) => setTimeout(resolve, 100));
    check(started.length === 1, "navigation during preparation must cancel consent");
    check(errors.length === 0, `Unexpected errors: ${errors.join(",")}`);
  } finally {
    root.unmount();
    container.remove();
    setControlToastSink();
  }
}
