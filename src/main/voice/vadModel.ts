import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

export const VOICE_VAD_MODEL = {
  file: "silero_vad.onnx",
  bytes: 643854,
  sha256: "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6",
} as const;

/** Fixed application asset, verified before native loading; never downloaded during listening. */
export async function ensureVoiceVadModel(appPath: string): Promise<string> {
  // Native ORT does not use Electron's patched fs API. Return an actual unpacked file.
  const assetRoot = appPath.endsWith(".asar") ? `${appPath}.unpacked` : appPath;
  const file = path.join(assetRoot, "assets/voice/vad", VOICE_VAD_MODEL.file);
  const bytes = await readFile(file);
  if (
    bytes.length !== VOICE_VAD_MODEL.bytes ||
    createHash("sha256").update(bytes).digest("hex") !== VOICE_VAD_MODEL.sha256
  )
    throw new Error("VOICE_VAD");
  return file;
}
