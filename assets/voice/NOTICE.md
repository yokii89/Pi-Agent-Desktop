# PiDesk speech transcription notices

PiDesk's speech UI, IPC, model manager and process supervision are implemented in TypeScript. The two provider behaviors were informed by Freefall 0.6.0, revision fa158a33c32015ba89e0bc81e23e38678ca09824, specifically src/freefall/audio/stt.py and local_speech.py. Freefall's application, Python brain, servers and runtime dependencies are not included. Its MIT notice is retained in Freefall-MIT.txt.

The Windows x64 inference binaries are the unmodified sherpa-onnx-node and sherpa-onnx-win-x64 2.0.4 npm distributions. Their source revision is 4d40f91e0ddedf4bc7937aee5a2ca5862785a745 (npm gitHead). Sherpa is Apache-2.0; node-addon-api is MIT. The native build links ONNX Runtime 1.28.2 and the upstream Kaldi, OpenFst, FFT, sentencepiece, Unicode, JSON and clustering components. Their notices, including ONNX Runtime's complete third-party notices, are preserved alongside this file. The upstream Node build disables standalone binaries, WebSocket and PortAudio. PiDesk loads only the offline speech recognition API, in a separate utility process. No native binary has been modified.

Model weights are downloaded separately, only at the user's request. PiDesk does not redistribute them in its installer. The fixed repositories, revisions, artifact sizes and SHA-256 hashes are defined in src/main/voice/modelCatalog.ts. The models are:

| PiDesk choice | Training/source attribution | Export and changes | License |
| --- | --- | --- | --- |
| Whisper small | OpenAI Whisper small | csukuangfj/sherpa-onnx-whisper-small; ONNX conversion and int8 quantization | MIT; whisper-MIT.txt |
| Whisper turbo | OpenAI Whisper large-v3-turbo | csukuangfj/sherpa-onnx-whisper-turbo; ONNX conversion and int8 quantization | MIT; whisper-MIT.txt |
| Parakeet v3 | NVIDIA parakeet-tdt-0.6b-v3 | csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8; ONNX conversion and int8 quantization | CC BY 4.0; models-CC-BY-4.0.txt and parakeet-v3-model-card.md |
| Canary 180M Flash | NVIDIA canary-180m-flash | csukuangfj/sherpa-onnx-nemo-canary-180m-flash-en-es-de-fr-int8; ONNX conversion and int8 quantization | CC BY 4.0; models-CC-BY-4.0.txt and canary-180m-model-card.md |

PiDesk does not change the downloaded graphs or token tables. Model conversion and quantization were performed upstream. The original model cards identify the authors, intended use and limitations; this integration does not imply their endorsement.

The optional Whisper small NVIDIA CUDA choice uses the same pinned Whisper small export in float32. It downloads unmodified sherpa-onnx 2.0.4 / ONNX Runtime 1.28.2 Windows CUDA binaries from the official release, CUDA 12.8 redistributable cuDART/cuBLAS/cuFFT DLLs and cuDNN 9.8.0.87 from NVIDIA. These optional binaries and the model are not included in the installer. Only the packaged, same-version N-API adapter is copied alongside them; no binary is modified. `src/main/voice/cudaCatalog.ts` records exact archives, members, byte lengths and SHA-256 hashes. NVIDIA's complete SDK and component terms are preserved in the four NVIDIA-*-LICENSE.txt files. `CUDA-SOURCES.json` identifies their pinned archive URLs, original members and content hashes; regenerate with `node scripts/voice/updateCudaCatalog.ts <downloaded-archives-directory>`.

SOURCES.json records the source URL and SHA-256 of each preserved notice. Regenerate these checked-in assets with node scripts/voice/updateNotices.ts. This maintenance command accesses upstream notice sources; application startup, model inference and packaging never run it. The original version control references and complete model artifact manifest remain in the source distribution.
