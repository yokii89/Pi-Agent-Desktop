import { globalShortcut } from "electron";
import type { ComputerEvent } from "../../shared/computer/protocol";
import type { ComputerTaskSnapshot } from "../../shared/computer/tasks";
import { VOICE_IPC, type VoiceShortcut } from "../../shared/voice";
import type { ComputerHelperClient } from "../computer/helperClient";
import type { ComputerTaskBroker, ComputerVoiceBinding } from "../computer/taskBroker";
import { getSessionProcessToken, interruptSession, promptSession } from "../session/piSession";
import type { SessionActivity } from "../session/sessionActivity";
import { getSettings, subscribeVoiceSettings } from "../settings/settings";
import { getMainWindow } from "../window/createMainWindow";
import { setVoiceTrayStatus } from "../window/tray";
import { DesktopVoiceController } from "./desktopVoice";
import { createVoiceDictation } from "./voiceHost";

/** Joins the shared native monitor, OS shortcut reservation and the host-owned voice gesture. */
export function createDesktopVoiceHost(deps: {
  broker: ComputerTaskBroker;
  helper: () => ComputerHelperClient | undefined;
  retain: () => () => void;
}) {
  let registered: VoiceShortcut | undefined;
  let configured: { helper: ComputerHelperClient; shortcut: VoiceShortcut | null } | undefined;
  let pending = Promise.resolve();
  let closed = false;
  let revision = 0;
  let grace:
    | { binding: ComputerVoiceBinding; timer: ReturnType<typeof setTimeout>; release: () => void }
    | undefined;
  const clearGrace = () => {
    const previous = grace;
    grace = undefined;
    if (previous) {
      clearTimeout(previous.timer);
      previous.release();
    }
  };
  const controller = new DesktopVoiceController({
    dictation: createVoiceDictation,
    owner: () => {
      const win = getMainWindow();
      return win && !win.isDestroyed() && win.isVisible() && !win.isMinimized()
        ? win.webContents.id
        : undefined;
    },
    binding: () => deps.broker.voiceBinding() ?? grace?.binding,
    valid: (binding) => deps.broker.validateVoice(binding),
    submit: (binding, text) => {
      if (!deps.broker.voiceMatches(binding)) throw new Error("VOICE_CANCELLED");
      return promptSession(binding.sessionId, text, { source: "local", requireIdle: true });
    },
    pause: (binding) => {
      const sameTask = deps.broker.snapshot(binding.sessionId)?.id === binding.taskId;
      if (sameTask) deps.broker.invalidate("voice_interrupted");
      if (
        (sameTask || binding.interrupted) &&
        getSessionProcessToken(binding.sessionId) === binding.token
      )
        interruptSession(binding.sessionId);
    },
    retain: deps.retain,
    changed: (snapshot) => {
      const clip = snapshot.clip;
      setVoiceTrayStatus(
        clip ? { phase: clip.phase, cancel: () => controller.cancel() } : undefined,
      );
      const win = getMainWindow();
      if (win && !win.isDestroyed()) win.webContents.send(VOICE_IPC.desktopChanged, snapshot);
      refresh();
    },
  });
  const unregister = () => {
    if (registered) globalShortcut.unregister(registered);
    registered = undefined;
  };
  async function syncShortcut(generation: number) {
    if (closed || generation !== revision) return;
    const settings = getSettings();
    const enabled = settings.voice.holdToTalk && settings.nativeFeatures.computer;
    const shortcut = settings.voice.shortcut;
    const wanted = enabled && (!!deps.broker.voiceBinding() || !!grace || controller.retaining);
    const helper = deps.helper();
    if (!wanted || !helper) {
      unregister();
      if (helper && configured?.helper === helper && configured.shortcut !== null) {
        try {
          await helper.request("voiceShortcut", { shortcut: null });
        } catch {}
        configured = { helper, shortcut: null };
      }
      if (closed || generation !== revision) return;
      controller.availability(shortcut, enabled ? "waiting" : "disabled");
      return;
    }
    if (registered !== shortcut) {
      unregister();
    }
    try {
      if (
        configured?.helper === helper &&
        configured.shortcut !== null &&
        configured.shortcut !== shortcut
      ) {
        await helper.request("voiceShortcut", { shortcut: null });
        configured = { helper, shortcut: null };
      }
      if (closed || generation !== revision) return;
      if (!registered) {
        if (!globalShortcut.register(shortcut, () => {})) {
          controller.availability(shortcut, "conflict");
          return;
        }
        registered = shortcut;
      }
      if (configured?.helper !== helper || configured.shortcut !== shortcut) {
        await helper.request("voiceShortcut", { shortcut });
        configured = { helper, shortcut };
      }
      if (!closed && generation === revision) controller.availability(shortcut, "ready");
    } catch {
      unregister();
      if (!closed && generation === revision) controller.availability(shortcut, "unavailable");
    }
  }
  function refresh() {
    const generation = ++revision;
    pending = pending
      .then(() => syncShortcut(generation))
      .catch(() => {
        unregister();
      });
  }
  function shortcutEnabled() {
    const settings = getSettings();
    return (
      !closed &&
      settings.nativeFeatures.computer &&
      settings.voice.holdToTalk &&
      registered === settings.voice.shortcut &&
      configured?.helper === deps.helper() &&
      configured?.shortcut === registered
    );
  }
  const unsettings = subscribeVoiceSettings(() => {
    controller.cancel();
    clearGrace();
    refresh();
  });
  return {
    controller,
    refresh,
    activity(event: SessionActivity) {
      if (
        controller.snapshot().clip?.sessionId === event.sessionId &&
        ["reload", "exit", "model", "access"].includes(event.kind)
      )
        controller.cancel();
      if (
        grace?.binding.sessionId === event.sessionId &&
        ["input", "reload", "exit", "model", "access"].includes(event.kind)
      ) {
        clearGrace();
        refresh();
      }
    },
    viewing(sessionId: string | null) {
      const clip = controller.snapshot().clip;
      if (clip && clip.sessionId !== sessionId) controller.cancel();
      if (grace && grace.binding.sessionId !== sessionId) clearGrace();
    },
    changed(snapshot: ComputerTaskSnapshot) {
      controller.taskChanged(snapshot);
      if (
        ["stopped", "disabled", "window_hidden", "suspended", "closed", "helper_exit"].includes(
          snapshot.reason ?? "",
        )
      )
        controller.cancel();
      refresh();
    },
    event(event: ComputerEvent) {
      if (event.event === "voicePressed") {
        if (shortcutEnabled()) controller.press(event.gestureId);
        clearGrace();
      } else if (event.event === "voiceReleased") controller.released(event.gestureId);
      else if (event.event === "voiceCancelled") controller.cancelled(event.gestureId);
      else if (event.event === "stopped") {
        controller.cancel();
        clearGrace();
        deps.broker.invalidate("stopped");
      } else {
        const binding = deps.broker.voiceBinding();
        // A chord starts with physical modifiers, which must already stop desktop input.
        // Keep only that original binding briefly so the completed chord can collect a draft.
        if (binding && shortcutEnabled()) {
          clearGrace();
          grace = {
            binding: { ...binding, interrupted: true },
            release: deps.retain(),
            timer: setTimeout(() => {
              clearGrace();
              refresh();
            }, 1500),
          };
          grace.timer.unref?.();
        }
        deps.broker.invalidate("user_takeover");
      }
      refresh();
    },
    cancel(disconnect = false) {
      if (disconnect) controller.disconnect();
      else controller.cancel();
      clearGrace();
      refresh();
    },
    close() {
      closed = true;
      unsettings();
      unregister();
      controller.dispose();
      clearGrace();
    },
  };
}
