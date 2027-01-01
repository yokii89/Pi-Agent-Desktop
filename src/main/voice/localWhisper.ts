import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import {
  localVoiceEndpoint,
  VOICE_LIMITS,
  type VoiceAudio,
  type VoiceSettings,
} from "../../shared/voice";
import { validateVoiceAudio } from "./audio";

/** Direct sockets, agent:false: local audio never follows redirects or environment/system proxies. */
export async function transcribeLocalWhisper(
  settings: VoiceSettings,
  audio: VoiceAudio,
  signal: AbortSignal,
): Promise<string> {
  const url = localVoiceEndpoint(settings.endpoint);
  if (validateVoiceAudio(audio) !== "clip.wav") throw new Error("VOICE_AUDIO");
  const timeout = AbortSignal.timeout(VOICE_LIMITS.transcriptionMs);
  const combined = AbortSignal.any([signal, timeout]);
  combined.throwIfAborted();
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(audio.bytes)], { type: "audio/wav" }), "clip.wav");
  form.append("model", settings.model);
  form.append("response_format", "json");
  if (settings.language !== "auto") form.append("language", settings.language);
  const encoded = new Request(url, { method: "POST", body: form });
  const body = Buffer.from(await encoded.arrayBuffer());
  try {
    return await new Promise<string>((resolve, reject) => {
      const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(
        url,
        {
          method: "POST",
          agent: false,
          signal: combined,
          headers: {
            "Content-Type": encoded.headers.get("content-type") ?? "",
            "Content-Length": body.length,
            Accept: "application/json",
          },
        },
        (response) => {
          if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 300) {
            response.destroy();
            reject(new Error("VOICE_LOCAL_SERVER"));
            return;
          }
          const chunks: Buffer[] = [];
          let length = 0;
          response.on("data", (chunk: Buffer) => {
            length += chunk.length;
            if (length > VOICE_LIMITS.responseBytes) {
              reject(new Error("VOICE_RESPONSE"));
              response.destroy();
            } else chunks.push(chunk);
          });
          response.on("error", () => reject(new Error("VOICE_LOCAL_SERVER")));
          response.on("aborted", () => reject(new Error("VOICE_LOCAL_SERVER")));
          response.on("end", () => {
            try {
              const result: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
              if (
                !result ||
                typeof result !== "object" ||
                !("text" in result) ||
                typeof result.text !== "string" ||
                result.text.length > VOICE_LIMITS.textCharacters
              )
                throw new Error();
              resolve(result.text.trim());
            } catch {
              reject(new Error("VOICE_RESPONSE"));
            }
          });
        },
      );
      request.on("error", () => reject(new Error("VOICE_LOCAL_SERVER")));
      request.end(body);
    });
  } catch (error) {
    if (signal.aborted) throw new Error("VOICE_CANCELLED");
    if (timeout.aborted) throw new Error("VOICE_TIMEOUT");
    throw error;
  } finally {
    body.fill(0);
  }
}
