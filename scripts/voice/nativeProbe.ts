const port = process.parentPort;
if (!port) throw new Error("Native speech probe requires a utility process");
port.on("message", () => process.exit(0));
try {
  const root = process.argv[2];
  if (!root) throw new Error("Missing archive root");
  const native = require(require.resolve("sherpa-onnx-node", { paths: [root] }));
  if (typeof native.OfflineRecognizer !== "function") throw new Error("Missing recognizer");
  port.postMessage({ ok: true });
} catch {
  process.exit(1);
}

export {};
