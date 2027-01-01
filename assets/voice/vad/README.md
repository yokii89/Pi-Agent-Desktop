# Continuous voice activity model

Silero VAD, MIT, Copyright (c) 2020-present Silero Team. The unmodified ONNX asset is distributed by the sherpa-onnx project and loaded only in the dedicated voice activity utilityProcess through the already registered sherpa-onnx-node dependency. LICENSE contains the upstream license.

- Source: https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx
- Size: 643854 bytes.
- SHA-256: 9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6.
- License source: https://github.com/snakers4/silero-vad/blob/caddb3b7ce1dee88a14d5621a0e9a8fdeb2c2c48/LICENSE.

The host verifies the size and hash before native loading. Changing the release asset does not change the accepted model; any update requires an explicit source, digest and verification change. No model is fetched when listening starts. This small bundled VAD asset is separate from the user-managed speech recognition weights, which remain outside the application archive.
