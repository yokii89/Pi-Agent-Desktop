import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

/** Silent synthesis of our own phrases; never a substitute for physical microphone acceptance. */
export async function prepareContinuousFixtures(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true });
  const quote = (text: string) => `'${text.replaceAll("'", "''")}'`;
  const commands = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.Speech",
    "$speech = New-Object System.Speech.Synthesis.SpeechSynthesizer",
    "$speech.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::NotSet, [System.Speech.Synthesis.VoiceAge]::NotSet, 0, [System.Globalization.CultureInfo]::GetCultureInfo('en-US'))",
    "$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)",
    ...[
      ["short.wav", "Hello guide."],
      [
        "pause.wav",
        '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="en-US">Hello<break time="350ms"/>guide.</speak>',
      ],
      [
        "continuous.wav",
        '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="en-US">Hello guide.<break time="1800ms"/>Hello guide.<break time="1800ms"/></speak>',
      ],
    ].flatMap(([file, phrase]) => [
      `$speech.SetOutputToWaveFile(${quote(path.join(directory, file))}, $format)`,
      `$speech.${file === "short.wav" ? "Speak" : "SpeakSsml"}(${quote(phrase)})`,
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
      Buffer.from(commands, "utf16le").toString("base64"),
    ],
    { windowsHide: true, timeout: 30000 },
  );
  // Chromium's fake capture reader expects the canonical PCM header rather than SAPI's WAVEFORMATEX.
  for (const name of ["short.wav", "pause.wav", "continuous.wav"]) {
    const file = path.join(directory, name);
    const bytes = await readFile(file);
    let format: Buffer | undefined;
    let pcm: Buffer | undefined;
    for (let offset = 12; offset + 8 <= bytes.length; ) {
      const size = bytes.readUInt32LE(offset + 4);
      const tag = bytes.toString("ascii", offset, offset + 4);
      if (tag === "fmt ") format = bytes.subarray(offset + 8, offset + 24);
      if (tag === "data") pcm = bytes.subarray(offset + 8, offset + 8 + size);
      offset += 8 + size + (size % 2);
    }
    if (!format || !pcm) throw new Error("Missing synthesized PCM");
    const header = Buffer.alloc(44);
    header.write("RIFF", 0);
    header.writeUInt32LE(36 + pcm.length, 4);
    header.write("WAVEfmt ", 8);
    header.writeUInt32LE(16, 16);
    format.copy(header, 20);
    header.write("data", 36);
    header.writeUInt32LE(pcm.length, 40);
    await writeFile(file, Buffer.concat([header, pcm]));
  }
}
