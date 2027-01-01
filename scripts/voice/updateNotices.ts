import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";

// npm's gitHead for sherpa-onnx-node@2.0.4. Native dependency versions come from this revision's cmake/.
const sherpa = "4d40f91e0ddedf4bc7937aee5a2ca5862785a745";
const github = (repository: string, revision: string, file: string) =>
  `https://raw.githubusercontent.com/${repository}/${revision}/${file}`;
const sources = [
  ["node-addon-api-MIT.txt", github("nodejs/node-addon-api", "v8.3.0", "LICENSE.md")],
  ["sherpa-onnx-Apache-2.0.txt", github("k2-fsa/sherpa-onnx", sherpa, "LICENSE")],
  ["onnxruntime-MIT.txt", github("microsoft/onnxruntime", "v1.28.2", "LICENSE")],
  [
    "onnxruntime-ThirdPartyNotices.txt",
    github("microsoft/onnxruntime", "v1.28.2", "ThirdPartyNotices.txt"),
  ],
  [
    "kaldi-native-fbank-Apache-2.0.txt",
    github("csukuangfj/kaldi-native-fbank", "v1.23.3", "LICENSE"),
  ],
  ["kaldi-native-io-Apache-2.0.txt", github("csukuangfj/kaldi_native_io", "v1.23.2", "LICENSE")],
  ["kaldi-decoder-Apache-2.0.txt", github("k2-fsa/kaldi-decoder", "v0.6.5", "LICENSE")],
  ["kaldi-hmm-gmm-Apache-2.0.txt", github("csukuangfj/kaldi-hmm-gmm", "v1.4.0", "LICENSE")],
  ["nlohmann-json-MIT.txt", github("nlohmann/json", "v3.12.0", "LICENSE.MIT")],
  ["kaldifst-Apache-2.0.txt", github("k2-fsa/kaldifst", "v1.9.2", "LICENSE")],
  ["openfst-Apache-2.0.txt", github("csukuangfj/openfst", "v1.8.5-2026-11-21", "COPYING")],
  [
    "simple-sentencepiece-Apache-2.0.txt",
    github("pkufool/simple-sentencepiece", "v0.7", "LICENSE"),
  ],
  [
    "kissfft-BSD-3-Clause.txt",
    github("mborgerding/kissfft", "febd4caeed32e33ad8b2e0bb5ea77542c40f18ec", "COPYING"),
  ],
  [
    "kissfft-BSD-3-Clause-full.txt",
    github(
      "mborgerding/kissfft",
      "febd4caeed32e33ad8b2e0bb5ea77542c40f18ec",
      "LICENSES/BSD-3-Clause",
    ),
  ],
  ["utf8proc-MIT.txt", github("JuliaStrings/utf8proc", "v2.12.0", "LICENSE.md")],
  ["hclust-cpp-BSD.txt", github("csukuangfj/hclust-cpp", "2026-02-25", "LICENSE")],
  ["whisper-MIT.txt", github("openai/whisper", "v20250625", "LICENSE")],
  ["models-CC-BY-4.0.txt", "https://creativecommons.org/licenses/by/4.0/legalcode.txt"],
  [
    "parakeet-v3-model-card.md",
    "https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/raw/1b9656b62082e659d631466eedad15e7fa75b2e0/README.md",
  ],
  [
    "canary-180m-model-card.md",
    "https://huggingface.co/nvidia/canary-180m-flash/raw/b12ab418510d093e83890178fd0e8b0d0f7918a6/README.md",
  ],
  [
    "Freefall-MIT.txt",
    github("walidboulanouar/freefall", "fa158a33c32015ba89e0bc81e23e38678ca09824", "LICENSE"),
  ],
] as const;
const target = new URL("../../assets/voice/", import.meta.url);
await mkdir(target, { recursive: true });
const manifest = [];
for (const [file, url] of sources) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  assert.ok(response.ok, `${response.status}: ${url}`);
  const text = (await response.text()).replaceAll("\r\n", "\n");
  assert.ok(text.length > 100, `Empty notice: ${url}`);
  await writeFile(new URL(file, target), text, "utf8");
  manifest.push({ file, url, sha256: createHash("sha256").update(text).digest("hex") });
  console.log(`Saved ${file}`);
}
await writeFile(new URL("SOURCES.json", target), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
