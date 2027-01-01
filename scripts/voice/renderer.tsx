import { useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { VoiceInputButton } from "../../src/renderer/components/SessionArea/VoiceInputButton";
import { VoiceSettingsPanel } from "../../src/renderer/components/Settings/VoiceSettingsPanel";
import { DesktopVoiceCapture } from "../../src/renderer/services/desktopVoiceCapture";
import { VoiceCapture } from "../../src/renderer/services/voiceCapture";
import { voiceService, voiceWav } from "../../src/renderer/services/voiceService";
import { ComposerDraftHandle } from "../../src/renderer/stores/composerDrafts";
import { UiProvider, useUiStore } from "../../src/renderer/stores/uiStore";
import type { DesktopVoiceSnapshot } from "../../src/shared/voice";
import "../../src/renderer/styles/tokens.css";
import "../../src/renderer/styles/global.css";

const original = new ComposerDraftHandle(() => {});
const next = new ComposerDraftHandle(() => {});
const element = document.getElementById("root");
if (!element) throw new Error("Missing fixture root");
const root = createRoot(element);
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
function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
async function waitFor(predicate: () => unknown) {
  const deadline = Date.now() + 10_000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("Speech UI timed out");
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
