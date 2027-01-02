import path from "node:path";
import { cudaRuntimeDirectory } from "./cudaRuntime";
import type { offlineRecognizerConfig } from "./offlineConfig";

export interface SpeechStream {
  acceptWaveform(wave: { sampleRate: number; samples: Float32Array }): void;
}
export interface SpeechRecognizer {
  createStream(): SpeechStream;
  decode(stream: SpeechStream): void;
  getResult(stream: SpeechStream): { text: string };
}
interface NativeSpeech {
  OfflineRecognizer: new (config: ReturnType<typeof offlineRecognizerConfig>) => SpeechRecognizer;
}
interface NativeAddon {
  createOfflineRecognizer(config: ReturnType<typeof offlineRecognizerConfig>): unknown;
  createOfflineStream(recognizer: unknown): unknown;
  acceptWaveformOffline(stream: unknown, wave: { sampleRate: number; samples: Float32Array }): void;
  decodeOfflineStream(recognizer: unknown, stream: unknown): void;
  getOfflineStreamResultAsJson(stream: unknown): string;
}

/** Loaded only inside the dedicated STT worker; CPU and GPU DLLs never share a process. */
export function createSpeechRecognizer(
  config: ReturnType<typeof offlineRecognizerConfig>,
  directory: string,
  cuda: boolean,
): SpeechRecognizer {
  if (!cuda) {
    const native: NativeSpeech = require("sherpa-onnx-node");
    return new native.OfflineRecognizer(config);
  }
  const addon: NativeAddon = require(
    path.join(cudaRuntimeDirectory(directory), "sherpa-onnx.node"),
  );
  const recognizer = addon.createOfflineRecognizer(config);
  const handles = new WeakMap<SpeechStream, unknown>();
  // The same five calls used by sherpa-onnx-node@2.0.4's non-streaming-asr.js.
  return {
    createStream() {
      const handle = addon.createOfflineStream(recognizer);
      const stream: SpeechStream = {
        acceptWaveform: (wave) => addon.acceptWaveformOffline(handle, wave),
      };
      handles.set(stream, handle);
      return stream;
    },
    decode: (stream) => addon.decodeOfflineStream(recognizer, handles.get(stream)),
    getResult: (stream) =>
      JSON.parse(addon.getOfflineStreamResultAsJson(handles.get(stream))) as { text: string },
  };
}
