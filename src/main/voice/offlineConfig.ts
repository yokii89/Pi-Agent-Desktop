import path from "node:path";
import { VOICE_MODELS, type VoiceLanguage, type VoiceModelId } from "../../shared/voice";

export function offlineRecognizerConfig(
  id: VoiceModelId,
  directory: string,
  language: VoiceLanguage,
) {
  const model = VOICE_MODELS.find((m) => m.id === id);
  if (!model?.languages.includes(language) || !path.isAbsolute(directory))
    throw new Error("VOICE_LANGUAGE");
  const file = (name: string) => path.join(directory, name);
  const common = { numThreads: 2, provider: "cpu", debug: 0 };
  if (id === "whisper:small" || id === "whisper:turbo") {
    const prefix = id === "whisper:small" ? "small" : "turbo";
    return {
      modelConfig: {
        ...common,
        tokens: file(`${prefix}-tokens.txt`),
        whisper: {
          encoder: file(`${prefix}-encoder.int8.onnx`),
          decoder: file(`${prefix}-decoder.int8.onnx`),
          language: language === "auto" ? "" : language,
          task: "transcribe",
        },
      },
    };
  }
  if (id === "parakeet:v3")
    return {
      modelConfig: {
        ...common,
        tokens: file("tokens.txt"),
        modelType: "nemo_transducer",
        transducer: {
          encoder: file("encoder.int8.onnx"),
          decoder: file("decoder.int8.onnx"),
          joiner: file("joiner.int8.onnx"),
        },
      },
    };
  return {
    modelConfig: {
      ...common,
      tokens: file("tokens.txt"),
      canary: {
        encoder: file("encoder.int8.onnx"),
        decoder: file("decoder.int8.onnx"),
        srcLang: language,
        tgtLang: language,
        usePnc: 1,
      },
    },
  };
}
