import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";
import type { VoiceModelId } from "../../src/shared/voice";

const require = createRequire(import.meta.url);
const root = process.cwd();
const { VoiceModelStore }: typeof import("../../src/main/voice/modelStore") = require(
  path.join(root, "dist/main/voice/modelStore.js"),
);
const { validateVoiceAudio }: typeof import("../../src/main/voice/audio") = require(
  path.join(root, "dist/main/voice/audio.js"),
);
const { encodeVoiceWav }: typeof import("../../src/shared/voiceWav") = require(
  path.join(root, "dist/shared/voiceWav.js"),
);
const args = process.argv.slice(2);
assert.ok(args.length === 0 || (args.length === 1 && args[0] === "--all"));
const directory = path.join(root, "temp/voice-verification");
await mkdir(directory, { recursive: true });

// Windows voices synthesize our own test phrases directly to disk, without playing audio.
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
const command = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName System.Speech",
  "$speech = New-Object System.Speech.Synthesis.SpeechSynthesizer",
  "$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)",
  ...(
    [
      ["en-US", "Hello, this is a local speech recognition test.", "english.wav"],
      ["zh-CN", "你好，这是一个本地语音识别测试。", "chinese.wav"],
    ] as const
  ).flatMap(([culture, phrase, filename]) => [
    `$speech.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::NotSet, [System.Speech.Synthesis.VoiceAge]::NotSet, 0, [System.Globalization.CultureInfo]::GetCultureInfo(${quote(culture)}))`,
    `$speech.SetOutputToWaveFile(${quote(path.join(directory, filename))}, $format)`,
    `$speech.Speak(${quote(phrase)})`,
    "$speech.SetOutputToNull()",
  ]),
  "$speech.Dispose()",
].join("\n");
await promisify(execFile)(
  "powershell.exe",
  [
    "-NoProfile",
    "-NonInteractive",
    "-EncodedCommand",
    Buffer.from(command, "utf16le").toString("base64"),
  ],
  { windowsHide: true, timeout: 30_000 },
);
for (const filename of ["english.wav", "chinese.wav"]) {
  const source = await readFile(path.join(directory, filename));
  let samples: Float32Array | undefined;
  for (let offset = 12; offset + 8 <= source.length; ) {
    const size = source.readUInt32LE(offset + 4);
    if (source.toString("ascii", offset, offset + 4) === "fmt ") {
      assert.equal(source.readUInt16LE(offset + 8), 1);
      assert.equal(source.readUInt16LE(offset + 10), 1);
      assert.equal(source.readUInt32LE(offset + 12), 16000);
      assert.equal(source.readUInt16LE(offset + 22), 16);
    }
    if (source.toString("ascii", offset, offset + 4) === "data") {
      samples = Float32Array.from(
        { length: size / 2 },
        (_, i) => source.readInt16LE(offset + 8 + i * 2) / 32768,
      );
    }
    offset += 8 + size + (size % 2);
  }
  assert.ok(samples);
  const audio = encodeVoiceWav(samples);
  await writeFile(path.join(directory, filename), audio.bytes);
  assert.equal(validateVoiceAudio(audio), "clip.wav");
}

let settled: (() => void) | undefined;
let lastProgress = 0;
const models = new VoiceModelStore({
  root: path.join(directory, "models"),
  changed: (snapshot) => {
    const active = snapshot.models.find((m) => ["downloading", "verifying"].includes(m.state));
    if (active && Date.now() - lastProgress > 10_000) {
      lastProgress = Date.now();
      console.log(
        `${active.id}: ${Math.round(active.downloaded / 1024 / 1024)}/${Math.ceil(active.total / 1024 / 1024)} MiB (${active.state})`,
      );
    }
    if (!active) settled?.();
  },
});
const ids: VoiceModelId[] =
  args[0] === "--all"
    ? ["whisper:small", "whisper:turbo", "parakeet:v3", "canary:180m-flash"]
    : ["whisper:small"];
try {
  for (const id of ids) {
    await new Promise<void>((resolve) => {
      settled = resolve;
      models.startInstall(id);
    });
    const status = models.snapshot().models.find((m) => m.id === id);
    assert.equal(status?.state, "ready", `${id}: ${status?.error}`);
    await models.ensure(id, new AbortController().signal);
    console.log(`${id}: pinned size/SHA-256 verified`);
  }
} finally {
  settled = undefined;
  await models.cancelDownload();
}
console.log(`Speech fixtures ready in ${directory}`);
