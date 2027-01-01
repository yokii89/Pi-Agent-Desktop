import { useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { VoiceInputButton } from "../../src/renderer/components/SessionArea/VoiceInputButton";
import { VoiceSettingsPanel } from "../../src/renderer/components/Settings/VoiceSettingsPanel";
import { ContinuousVoiceStatus } from "../../src/renderer/components/Voice/ContinuousVoiceInput";
import { VoiceSetupDialog } from "../../src/renderer/components/Voice/VoiceSetupDialog";
import { VoiceTranscriptItem } from "../../src/renderer/components/Voice/VoiceTranscriptItem";
import { ContinuousVoiceCapture } from "../../src/renderer/services/continuousVoiceCapture";
import { continuousVoiceService } from "../../src/renderer/services/continuousVoiceService";
import { DesktopVoiceCapture } from "../../src/renderer/services/desktopVoiceCapture";
import { settingsService } from "../../src/renderer/services/settingsService";
import { VoiceCapture } from "../../src/renderer/services/voiceCapture";
import { voiceService, voiceWav } from "../../src/renderer/services/voiceService";
import { ComposerDraftHandle } from "../../src/renderer/stores/composerDrafts";
import { UiProvider, useUiStore } from "../../src/renderer/stores/uiStore";
import type {
  ContinuousVoiceItem,
  ContinuousVoiceSnapshot,
} from "../../src/shared/continuousVoice";
import {
  type DesktopVoiceSnapshot,
  VOICE_LIMITS,
  type VoiceSnapshot,
} from "../../src/shared/voice";
import "../../src/renderer/styles/tokens.css";
import "../../src/renderer/styles/global.css";

const original = new ComposerDraftHandle(() => {});
const next = new ComposerDraftHandle(() => {});
const element = document.getElementById("root");
if (!element) throw new Error("Missing fixture root");
let root = createRoot(element);
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let desktopCapture: DesktopVoiceCapture | undefined;
let desktopSnapshot: DesktopVoiceSnapshot | undefined;
let desktopError: unknown;
let unlistenDesktop: (() => void) | undefined;
const desktopDraftIds = new Set<string>();
export const desktopDrafts: { sessionId: string; text: string }[] = [];
export async function desktopStart() {
  root.unmount();
  desktopCapture = new DesktopVoiceCapture((error) => {
    desktopError = error;
  });
  const receive = (snapshot: DesktopVoiceSnapshot) => {
    if (desktopSnapshot && snapshot.revision <= desktopSnapshot.revision) return;
    desktopSnapshot = snapshot;
    desktopCapture?.receive(snapshot);
    for (const draft of snapshot.drafts) {
      if (!desktopDraftIds.has(draft.id)) {
        desktopDraftIds.add(draft.id);
        desktopDrafts.push({ sessionId: draft.sessionId, text: draft.text });
      }
      void voiceService.desktopAcknowledge(draft.id);
    }
  };
  unlistenDesktop = voiceService.onDesktopChanged(receive);
  receive(await voiceService.desktopReady());
}
export async function desktopRecording() {
  await waitFor(() => desktopError || desktopSnapshot?.clip?.phase === "recording");
  if (desktopError) throw desktopError;
}
export async function desktopIdle() {
  await waitFor(() => desktopError || !desktopSnapshot?.clip);
  if (desktopError) throw desktopError;
}
export async function desktopStop() {
  unlistenDesktop?.();
  desktopCapture?.dispose();
}
let continuousCapture: ContinuousVoiceCapture | undefined;
let continuousSnapshot: ContinuousVoiceSnapshot = { revision: -1, items: [] };
let continuousError: unknown;
let continuousTaskStops = 0;
let unlistenContinuous: (() => void) | undefined;
let changeLocale: (locale: "en-US" | "zh-CN") => void;
let syntheticSpeech: AudioContext | undefined;
let syntheticSource: AudioBufferSourceNode | undefined;
let restoreMicrophone: (() => void) | undefined;
export async function setContinuousSpeech(wav: string) {
  const bytes = Uint8Array.from(atob(wav), (char) => char.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const context = new AudioContext({ sampleRate: 16000 });
  syntheticSpeech = context;
  const audio = context.createBuffer(1, (bytes.length - 44) / 2, 16000);
  const samples = audio.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(44 + i * 2, true) / 32768;
  const source = context.createBufferSource();
  source.buffer = audio;
  source.loop = true;
  syntheticSource = source;
  const output = context.createMediaStreamDestination();
  source.connect(output);
  source.start();
  await context.resume();
  const microphone = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    const granted = await microphone(constraints);
    for (const track of granted.getTracks()) track.stop();
    return output.stream;
  };
  restoreMicrophone = () => {
    navigator.mediaDevices.getUserMedia = microphone;
  };
}
function ContinuousShell() {
  const ui = useUiStore();
  changeLocale = (preference) => ui.dispatch({ type: "setLocalePreference", preference });
  return (
    <ContinuousVoiceStatus
      snapshot={continuousSnapshot}
      onStopTask={() => {
        continuousTaskStops++;
      }}
      onError={(error) => {
        continuousError = error;
      }}
    />
  );
}
export async function continuousStart() {
  if (!element) throw new Error("Missing fixture root");
  root = createRoot(element);
  continuousCapture = new ContinuousVoiceCapture((error) => {
    continuousError = error;
  });
  const receive = (snapshot: ContinuousVoiceSnapshot) => {
    if (snapshot.revision <= continuousSnapshot.revision) return;
    continuousSnapshot = snapshot;
    continuousVoiceService.receive(snapshot);
    continuousCapture?.receive(snapshot);
    flushSync(() =>
      root.render(
        <UiProvider>
          <ContinuousShell />
        </UiProvider>,
      ),
    );
  };
  unlistenContinuous = continuousVoiceService.onChanged(receive);
  receive(await continuousVoiceService.snapshot());
  await continuousVoiceService.start("continuous-session");
  await waitFor(
    () =>
      continuousError ||
      continuousSnapshot.ended ||
      continuousSnapshot.items.filter((item) => item.destination === "waiting").length >= 2,
    20_000,
  );
  if (continuousError) throw continuousError;
  check(!continuousSnapshot.ended, `Continuous ended: ${continuousSnapshot.ended?.reason}`);
  check(document.body.textContent?.includes("Not sent"), "Busy voice destination missing");
  check(
    document.body.textContent?.includes("Sent to the original session"),
    "Idle voice destination missing",
  );
}
export async function continuousChinese() {
  flushSync(() => changeLocale("zh-CN"));
  await pause(50);
  check(document.body.textContent?.includes("尚未发送"), "Chinese voice inbox missing");
}
export async function continuousStopTask() {
  const id = continuousSnapshot.listening?.id;
  const stop = Array.from(document.querySelectorAll("button")).find((button) =>
    button.textContent?.includes("停止 AI"),
  );
  check(id && stop, "Independent task stop missing");
  stop.click();
  await pause(50);
  check(continuousTaskStops === 1, "Task stop callback was not delivered exactly once");
  check(continuousSnapshot.listening?.id === id, "Stopping a task closed the microphone");
}
export async function continuousStop() {
  const stop = document.querySelector<HTMLButtonElement>('button[aria-label="关闭麦克风"]');
  check(stop, "Independent immediate stop missing");
  stop.click();
  await waitFor(() => !continuousSnapshot.listening);
  continuousCapture?.dispose();
  restoreMicrophone?.();
  syntheticSource?.stop();
  await syntheticSpeech?.close();
  check(
    !document.querySelector('button[aria-label="关闭麦克风"]'),
    "Late listening UI survived stop",
  );
}
const correctedSupplement = "校正后的补充 edited supplement";
const correctedDraft = "留在原会话的草稿 corrected draft";
function editSupplement(editor: HTMLTextAreaElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  check(setter, "Native textarea value setter missing");
  editor.focus();
  flushSync(() => {
    setter.call(editor, text);
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
export async function continuousEdit() {
  const editor = document.querySelector<HTMLTextAreaElement>("textarea");
  check(editor, "Stopped-listener editor missing");
  editSupplement(editor, "intermediate correction");
  editor.blur();
  await waitFor(() =>
    continuousSnapshot.items.some((item) => item.text === "intermediate correction"),
  );
  editSupplement(editor, correctedSupplement);
  // Unmount a focused composer to exercise edit preservation without blur.
  flushSync(() =>
    root.render(
      <UiProvider>
        <p>Another composer</p>
      </UiProvider>,
    ),
  );
  await waitFor(() => continuousSnapshot.items.some((item) => item.text === correctedSupplement));
  await waitFor(
    () => document.querySelector<HTMLTextAreaElement>("textarea")?.value === correctedSupplement,
  );
}
export async function continuousSend() {
  const item = continuousSnapshot.items.find((item) => item.text === correctedSupplement);
  check(item?.canSend, "Idle send action did not refresh after microphone closure");
  const editor = Array.from(document.querySelectorAll<HTMLTextAreaElement>("textarea")).find(
    (editor) => editor.value === correctedSupplement,
  );
  const send = Array.from(editor?.closest("li")?.querySelectorAll("button") ?? []).find(
    (button) => button.textContent === "发送",
  );
  check(send && !send.disabled, "Explicit send action missing");
  send.click();
  await waitFor(
    () => continuousSnapshot.items.find((entry) => entry.id === item.id)?.destination === "sent",
  );
}
export async function continuousSave() {
  const item = continuousSnapshot.items.find((item) => item.destination === "waiting");
  const editor = document.querySelector<HTMLTextAreaElement>("textarea");
  check(item && editor, "Draft supplement missing");
  editSupplement(editor, correctedDraft);
  const save = Array.from(editor.closest("li")?.querySelectorAll("button") ?? []).find(
    (button) => button.textContent === "保存到草稿",
  );
  check(save, "Save-to-draft action missing");
  // No blur first: the action must include the editor's final text atomically.
  save.click();
  await waitFor(() =>
    continuousSnapshot.items.some(
      (entry) =>
        entry.id === item.id && entry.destination === "draft" && entry.text === correctedDraft,
    ),
  );
}
export async function continuousComplete() {
  for (const item of continuousSnapshot.items) {
    if (item.destination === "draft") await continuousVoiceService.action(item.id, "acknowledge");
    else if (item.destination === "waiting")
      await continuousVoiceService.action(item.id, "discard");
  }
  await waitFor(() => !document.querySelector("aside"));
  unlistenContinuous?.();
}
export async function transcriptEditing() {
  const originalAction = continuousVoiceService.action;
  const actions: Parameters<typeof originalAction>[] = [];
  continuousVoiceService.action = async (...args) => {
    actions.push(args);
  };
  const originalText = "Original supplement";
  let item: ContinuousVoiceItem = {
    id: "editing-race",
    sessionId: "original-session",
    text: originalText,
    destination: "waiting",
  };
  const errors: unknown[] = [];
  const render = () =>
    flushSync(() =>
      root.render(
        <UiProvider>
          <ol>
            <VoiceTranscriptItem
              key={item.id}
              item={item}
              onError={(error) => errors.push(error)}
            />
          </ol>
        </UiProvider>,
      ),
    );
  try {
    render();
    const editor = document.querySelector<HTMLTextAreaElement>("textarea");
    check(editor, "Supplement editor missing");
    editSupplement(editor, "First correction");
    editor.blur();
    check(actions[0]?.[2] === "First correction", "Blur must save the current edit");
    editSupplement(editor, originalText);
    editor.blur();
    check(
      actions.at(-1)?.[2] === originalText,
      "A revert before acknowledgement must also be saved",
    );
    item = { ...item, text: "First correction" };
    render();
    await pause(20);
    check(editor.value === originalText, "A late edit acknowledgement overwrote a newer revert");
    editor.blur();
    check(actions.at(-1)?.[2] === originalText, "The newer revert must remain available to save");
    editSupplement(editor, "Second correction");
    editor.blur();
    editSupplement(editor, originalText);
    item = { ...item, text: originalText };
    render();
    await pause(20);
    item = { ...item, text: "Second correction" };
    render();
    await pause(20);
    check(
      editor.value === originalText,
      "An earlier matching echo let a later save overwrite typing",
    );
    item = { ...item, id: "editing-unmount", text: originalText };
    render();
    const remountedEditor = document.querySelector<HTMLTextAreaElement>("textarea");
    check(remountedEditor, "Remounted supplement editor missing");
    editSupplement(remountedEditor, "Pending correction");
    remountedEditor.blur();
    editSupplement(remountedEditor, originalText);
    flushSync(() => root.render(<p />));
    check(
      actions.at(-1)?.[0] === item.id && actions.at(-1)?.[2] === originalText,
      "Unmounting before acknowledgement must preserve a newer revert",
    );
    check(errors.length === 0, "Editing raised an unexpected error");
  } finally {
    flushSync(() => root.render(<p />));
    continuousVoiceService.action = originalAction;
  }
}
function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
async function waitFor(predicate: () => unknown, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Speech UI timed out: ${predicate.toString()}`);
    await pause(25);
  }
}
function Toast() {
  const { toast } = useUiStore();
  return <p role="status">{toast?.message}</p>;
}
function Composer({ draftKey, recordKey = draftKey }: { draftKey: string; recordKey?: string }) {
  const draft = draftKey === "original" ? original : next;
  return (
    <div id="composer">
      <VoiceInputButton
        key={recordKey}
        labelled
        onTranscript={(text) => draft.enqueue({ kind: "text", text })}
      />
      <Toast />
    </div>
  );
}
let changeDraft: (value: string) => void;
function Shell() {
  const [draftKey, setDraftKey] = useState("original");
  changeDraft = setDraftKey;
  return <Composer draftKey={draftKey} />;
}
export async function permissionDenied() {
  return navigator.mediaDevices.getUserMedia({ audio: true }).then(
    (stream) => {
      for (const track of stream.getTracks()) track.stop();
      return false;
    },
    () => true,
  );
}
export async function capture() {
  const { id } = await voiceService.begin();
  const microphone = new VoiceCapture();
  try {
    await microphone.start();
    console.log("Microphone acquired");
    await pause(450);
    const webm = await microphone.stop();
    console.log(`Captured ${webm.bytes.length} Opus bytes`);
    check(webm.mimeType === "audio/webm", "Expected real Opus capture");
    const wav = await voiceWav(webm, new AbortController().signal);
    const view = new DataView(wav.bytes.buffer, wav.bytes.byteOffset, wav.bytes.byteLength);
    check(
      wav.mimeType === "audio/wav" && view.getUint32(24, true) === 16000,
      "Expected converted 16 kHz WAV",
    );
    check((await voiceService.transcribe(id, wav)) === "本机转写 hello", "Wrong local transcript");
  } finally {
    microphone.cancel();
    await voiceService.cancel(id);
  }
  const cancelled = await voiceService.begin();
  const permission = microphone.start();
  microphone.cancel();
  await voiceService.cancel(cancelled.id);
  const rejected = await permission.then(
    () => false,
    () => true,
  );
  check(rejected, "Late microphone permission was accepted after cancellation");
}
export async function composer() {
  flushSync(() =>
    root.render(
      <UiProvider>
        <Shell />
      </UiProvider>,
    ),
  );
  await pause(150);
  const button = () => document.querySelector<HTMLButtonElement>("#composer button");
  button()?.click();
  await waitFor(() => button()?.dataset.recording === "true");
  await pause(450);
  button()?.click();
  await waitFor(() => original.getSnapshot().edits.length === 1);
  check(
    original.getSnapshot().edits[0].text === "本机转写 hello",
    "Transcript did not reach the original draft",
  );
  check(next.getSnapshot().edits.length === 0, "Transcript reached another draft");
  await waitFor(() => button()?.disabled === false);
  button()?.click();
  await waitFor(() => button()?.dataset.recording === "true");
  await pause(450);
  button()?.click();
  await pause(50);
  flushSync(() => changeDraft("next"));
  await pause(400);
  check(
    original.getSnapshot().edits.length === 1 && next.getSnapshot().edits.length === 0,
    "Cancelled draft switch accepted a late result",
  );
  button()?.click();
  await waitFor(() => button()?.dataset.recording === "true");
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await waitFor(() => !button()?.dataset.recording);
  check(next.getSnapshot().edits.length === 0, "Escape created a draft");
  const renderStable = (draftKey: string) =>
    flushSync(() =>
      root.render(
        <UiProvider>
          <Composer draftKey={draftKey} recordKey="stable" />
        </UiProvider>,
      ),
    );
  renderStable("original");
  button()?.click();
  await waitFor(() => button()?.dataset.recording === "true");
  await pause(450);
  renderStable("next");
  button()?.click();
  await waitFor(() => original.getSnapshot().edits.length === 2);
  check(
    next.getSnapshot().edits.length === 0,
    "A reused composer key redirected the original recording",
  );
  renderStable("original");
  button()?.click();
  await waitFor(() => button()?.dataset.recording === "true");
  await waitFor(
    () => document.body.textContent?.includes("Finishing soon"),
    VOICE_LIMITS.recordingMs,
  );
  check(button()?.dataset.recording === "true", "Warning arrived after recording ended");
  check(document.body.textContent?.includes("/ 0:30"), "Final recording countdown missing");
  await waitFor(() => original.getSnapshot().edits.length === 3);
  await waitFor(() => button()?.disabled === false);
  await pause(250);
  check(original.getSnapshot().edits.length === 3, "Automatic finish duplicated the transcript");
  check(!button()?.dataset.recording, "Automatic finish left the microphone running");
}
function SetupShell() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <VoiceInputButton
        labelled
        onTranscript={() => {
          throw new Error("Setup must never record");
        }}
        onSetup={() => setOpen(true)}
      />
      {open && <VoiceSetupDialog onClose={() => setOpen(false)} />}
      <Toast />
    </>
  );
}
export async function setup() {
  const settings = await settingsService.get();
  check(settings, "Fixture settings missing");
  const originalService = {
    snapshot: voiceService.snapshot,
    install: voiceService.install,
    onSnapshot: voiceService.onSnapshot,
  };
  let installs = 0;
  let receive: ((snapshot: VoiceSnapshot) => void) | undefined;
  let snapshot = await originalService.snapshot();
  snapshot = {
    models: snapshot.models.map((model) => ({
      ...model,
      state: "missing" as const,
      downloaded: 0,
    })),
  };
  voiceService.snapshot = async () => snapshot;
  voiceService.onSnapshot = (listener) => {
    receive = listener;
    return () => {
      receive = undefined;
    };
  };
  voiceService.install = async (id) => {
    installs++;
    snapshot = {
      models: snapshot.models.map((model) =>
        model.id === id ? { ...model, state: "downloading", downloaded: 1024 } : model,
      ),
    };
    return snapshot;
  };
  try {
    await settingsService.set({ voice: { ...settings.voice, provider: "local" } });
    flushSync(() =>
      root.render(
        <UiProvider>
          <SetupShell />
        </UiProvider>,
      ),
    );
    document.querySelector<HTMLButtonElement>("button")?.click();
    await waitFor(() => document.body.textContent?.includes("Download and enable"));
    check(installs === 0, "Opening setup downloaded a model");
    check(await permissionDenied(), "Opening setup acquired the microphone");
    const prepare = Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent === "Download and enable",
    );
    check(prepare, "Explicit model preparation missing");
    await waitFor(() => !prepare.disabled);
    prepare.click();
    await waitFor(() => installs === 1 && document.querySelector("progress"));
    snapshot = {
      models: snapshot.models.map((model) => ({
        ...model,
        state: "ready" as const,
        downloaded: model.total,
      })),
    };
    receive?.(snapshot);
    await waitFor(() => document.body.textContent?.includes("Ready. Close this window"));
    const done = Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent === "Done",
    );
    check(done, "Model preparation completion missing");
    done.click();
    await waitFor(() => !document.querySelector('[role="dialog"]'));
    check(await permissionDenied(), "Finishing setup acquired the microphone");
    check(!document.querySelector('[data-recording="true"]'), "Finishing setup started recording");
  } finally {
    Object.assign(voiceService, originalService);
    await settingsService.set({ voice: settings.voice });
  }
}
export async function settings() {
  flushSync(() =>
    root.render(
      <UiProvider>
        <VoiceSettingsPanel />
      </UiProvider>,
    ),
  );
  await waitFor(() => document.querySelector("h2") && document.querySelector("input"));
  check(
    document.body.textContent?.includes("Whisper small") &&
      document.body.textContent.includes("Canary 180M Flash"),
    "Model settings missing",
  );
}
