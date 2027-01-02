import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { app, BrowserWindow, ipcMain, utilityProcess } from "electron";
import type { VoiceAudio, VoiceModelId, VoiceSettings } from "../../src/shared/voice";
import { checkContinuousVad } from "./continuousProbe";

const root = process.env.PIDESK_VOICE_ROOT;
const report = process.env.PIDESK_VOICE_REPORT;
if (!root || !report) throw new Error("Missing speech harness bindings");
const load = (name: string) => require(path.join(root, "dist", name));
const { getVoiceHost, disposeVoiceHost }: typeof import("../../src/main/voice/voiceHost") =
  load("main/voice/voiceHost.js");
const { installVoicePermissions }: typeof import("../../src/main/voice/voicePermissions") = load(
  "main/voice/voicePermissions.js",
);
const { registerVoiceIpc }: typeof import("../../src/main/voice/voiceIpc") =
  load("main/voice/voiceIpc.js");
const { validateVoiceAudio }: typeof import("../../src/main/voice/audio") =
  load("main/voice/audio.js");
const { VoiceModelStore }: typeof import("../../src/main/voice/modelStore") = load(
  "main/voice/modelStore.js",
);
const { VoiceService }: typeof import("../../src/main/voice/voiceService") = load(
  "main/voice/voiceService.js",
);
const { getSettings, updateSettings }: typeof import("../../src/main/settings/settings") = load(
  "main/settings/settings.js",
);
const { transcribeLocalWhisper }: typeof import("../../src/main/voice/localWhisper") = load(
  "main/voice/localWhisper.js",
);
const { DesktopVoiceController }: typeof import("../../src/main/voice/desktopVoice") = load(
  "main/voice/desktopVoice.js",
);
const { VOICE_IPC }: typeof import("../../src/shared/voice") = load("shared/voice.js");
const { DICTATION_IPC }: typeof import("../../src/shared/dictation") = load("shared/dictation.js");
const { DictationController }: typeof import("../../src/main/voice/dictation") =
  load("main/voice/dictation.js");
const { ContinuousVoiceController }: typeof import("../../src/main/voice/continuousVoice") = load(
  "main/voice/continuousVoice.js",
);
const { registerContinuousVoiceIpc }: typeof import("../../src/main/voice/continuousVoiceIpc") =
  load("main/voice/continuousVoiceIpc.js");
const { VoiceVadRuntime }: typeof import("../../src/main/voice/vadRuntime") = load(
  "main/voice/vadRuntime.js",
);
const { ensureVoiceVadModel }: typeof import("../../src/main/voice/vadModel") =
  load("main/voice/vadModel.js");
const { CONTINUOUS_VOICE_IPC }: typeof import("../../src/shared/continuousVoice") = load(
  "shared/continuousVoice.js",
);

app.commandLine.appendSwitch("use-fake-device-for-media-stream");
app.on("window-all-closed", () => {});
const timeout = setTimeout(() => app.exit(1), 280_000);
void app
  .whenReady()
  .then(async () => {
    const results: string[] = [];
    const probe = utilityProcess.fork(path.join(__dirname, "nativeProbe.js"), [root], {
      stdio: "ignore",
      serviceName: "Speech binary verification",
    });
    await new Promise<void>((resolve, reject) => {
      let loaded = false;
      const timer = setTimeout(() => {
        probe.kill();
        reject(new Error("Native addon probe timed out"));
      }, 15_000);
      probe.on("message", (value: unknown) => {
        loaded = !!value && typeof value === "object" && "ok" in value && value.ok === true;
        if (loaded) probe.postMessage({ done: true });
      });
      probe.once("exit", (code) => {
        clearTimeout(timer);
        if (loaded && code === 0) resolve();
        else reject(new Error("Native addon or DLL load failed"));
      });
    });
    const notices = [
      ...JSON.parse(await readFile(path.join(root, "assets/voice/SOURCES.json"), "utf8")),
      ...JSON.parse(await readFile(path.join(root, "assets/voice/CUDA-SOURCES.json"), "utf8")),
    ] as { file: string; sha256: string }[];
    for (const notice of notices) {
      assert.equal(
        createHash("sha256")
          .update(await readFile(path.join(root, "assets/voice", notice.file)))
          .digest("hex"),
        notice.sha256,
      );
    }
    results.push(
      "Native N-API/ONNX Runtime DLL load in utility process and preserved license assets: PASS",
    );
    assert.ok(process.env.PIDESK_VOICE_SEGMENTS);
    results.push(...(await checkContinuousVad(root, process.env.PIDESK_VOICE_SEGMENTS)));
    let uploads = 0;
    const server = createServer(async (request, response) => {
      try {
        assert.equal(request.url, "/v1/audio/transcriptions");
        assert.equal(request.headers.authorization, undefined);
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(Buffer.from(chunk));
        const form = await new Request("http://127.0.0.1/", {
          method: "POST",
          headers: { "Content-Type": request.headers["content-type"] ?? "" },
          body: Buffer.concat(chunks),
        }).formData();
        const file = form.get("file");
        assert.ok(file instanceof File);
        assert.equal(file.name, "clip.wav");
        const bytes = new Uint8Array(await file.arrayBuffer());
        assert.equal(validateVoiceAudio({ mimeType: "audio/wav", bytes }), "clip.wav");
        assert.equal(Buffer.from(bytes).readUInt32LE(24), 16000);
        assert.equal(form.get("model"), "whisper-1");
        uploads++;
        setTimeout(() => {
          response.setHeader("Content-Type", "application/json");
          response.end(JSON.stringify({ text: "本机转写 hello" }));
        }, 180);
      } catch (error) {
        console.error(error);
        response.writeHead(500).end();
      }
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    updateSettings({
      locale: "en-US",
      voice: {
        ...getSettings().voice,
        provider: "whisper-local",
        endpoint: `http://127.0.0.1:${address.port}/v1/audio/transcriptions`,
      },
    });
    const win = new BrowserWindow({
      show: true,
      width: 960,
      height: 1100,
      webPreferences: {
        preload: path.join(root, "dist/preload/index.js"),
        contextIsolation: true,
        sandbox: false,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    win.webContents.on("console-message", (event) => console.log(`renderer: ${event.message}`));
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    let desktopValid = true;
    const desktopPrompts: { sessionId: string; text: string }[] = [];
    const desktop = new DesktopVoiceController({
      dictation: (changed) =>
        new DictationController({
          service: getVoiceHost().service,
          vad: new VoiceVadRuntime(() =>
            utilityProcess.fork(path.join(root, "dist/main/voice/vadWorker.js"), [], {
              stdio: "ignore",
            }),
          ),
          model: () => ensureVoiceVadModel(root),
          audio: () => getVoiceHost().audio.create(),
          changed: (_owner, update) => changed(update),
        }),
      owner: () => win.webContents.id,
      binding: () => ({
        sessionId: "original-desktop",
        token: win,
        taskId: "synthetic-task",
        target: { pid: process.pid, hwnd: "1", created: "1" },
        generation: "1",
        title: "Isolated speech fixture",
        interrupted: false,
      }),
      valid: async () => desktopValid,
      submit: async (binding, text) => {
        desktopPrompts.push({ sessionId: binding.sessionId, text });
        return "started";
      },
      pause: () => {},
      retain: () => () => {},
      changed: (snapshot) => win.webContents.send(VOICE_IPC.desktopChanged, snapshot),
    });
    desktop.availability("Control+Shift+Space", "ready");
    const dictation = new DictationController({
      service: getVoiceHost().service,
      vad: new VoiceVadRuntime(() =>
        utilityProcess.fork(path.join(root, "dist/main/voice/vadWorker.js"), [], {
          stdio: "ignore",
        }),
      ),
      model: () => ensureVoiceVadModel(root),
      audio: () => getVoiceHost().audio.create(),
      changed: (_owner, update) => win.webContents.send(DICTATION_IPC.changed, update),
    });
    registerVoiceIpc(
      () => win,
      () => desktop,
      () => dictation,
    );
    installVoicePermissions(win);
    let continuousBusy = false;
    let continuousBatches = 0;
    const continuousPrompts: string[] = [];
    const vad = new VoiceVadRuntime(() =>
      utilityProcess.fork(path.join(root, "dist/main/voice/vadWorker.js"), [], { stdio: "ignore" }),
    );
    const continuous = new ContinuousVoiceController({
      service: getVoiceHost().service,
      audio: () => getVoiceHost().audio.create(),
      vad: {
        start: (model, signal) => vad.start(model, signal),
        stop: () => vad.stop(),
        flush: () => vad.flush(),
        accept: (samples) => {
          continuousBatches++;
          return vad.accept(samples);
        },
      },
      model: () => ensureVoiceVadModel(root),
      bind: (sessionId) => {
        assert.equal(sessionId, "continuous-session");
        return { sessionId, token: win };
      },
      current: () => !win.isDestroyed() && win.isVisible() && !win.isMinimized(),
      context: () => ({ kind: continuousBusy ? "generating" : "idle" }),
      submit: async (_binding, text) => {
        continuousPrompts.push(text);
        continuousBusy = true;
      },
      interrupt: async () => {
        continuousBusy = false;
      },
      changed: (snapshot) => {
        win.webContents.send(CONTINUOUS_VOICE_IPC.changed, snapshot);
      },
    });
    registerContinuousVoiceIpc(
      () => win,
      () => continuous,
    );
    ipcMain.handle("pidesk:settings:get", () => ({ ok: true, data: getSettings() }));
    ipcMain.handle("pidesk:settings:set", (_event, patch) => ({
      ok: true,
      data: updateSettings(patch),
    }));
    ipcMain.handle("pidesk:theme:getSystemAccentColor", () => ({ ok: true, data: null }));
    // The fixture has no embedded browser, but the shared model-setup Modal suppresses overlays.
    ipcMain.handle("pidesk:browser:setOverlaySuppressed", () => ({ ok: true, data: undefined }));
    try {
      const renderer = async (method: string) => {
        win.focus();
        win.webContents.focus();
        const result = await win.webContents.executeJavaScript(
          `VoiceProbe.${method}().then(() => ({ok:true}), error => ({ok:false, message:String(error), stack:error?.stack}))`,
        );
        assert.equal(result.ok, true, JSON.stringify(result));
      };
      await win.loadFile(path.join(__dirname, "renderer.html"));
      win.show();
      assert.equal(win.isVisible(), true);
      await renderer("engineNotices");
      results.push(
        "CPU fallback notices render in both languages, deduplicate continuous segments and release subscriptions: PASS",
      );
      console.log("Checking microphone permission and WAV conversion");
      assert.equal(await win.webContents.executeJavaScript("VoiceProbe.permissionDenied()"), true);
      await renderer("capture");
      assert.equal(uploads, 1);
      assert.equal(await win.webContents.executeJavaScript("VoiceProbe.permissionDenied()"), true);
      console.log("Checking composer recording and cancellation");
      await win.webContents.executeJavaScript(
        `VoiceProbe.setContinuousSpeech(${JSON.stringify((await readFile(path.join(process.env.PIDESK_VOICE_SEGMENTS, "continuous.wav"))).toString("base64"))})`,
      );
      await renderer("transcriptEditing");
      results.push(
        "Transcript editing: delayed and successive save acknowledgements, reverting before acknowledgement and focused unmount preserve the latest local text: PASS",
      );
      await renderer("composer");
      await renderer("draftEditing");
      results.push(
        "Real editable composer: incremental voice preserves caret/focus and keyboard edits; one undo removes owned insertions while retaining modified voice text: PASS",
      );
      results.push(
        "Synthetic microphone: PCM worklet, bundled VAD and multipart local STT; live draft increments; manual finish and tail flush; pauses beyond 30 seconds; cancellation/Escape and original draft isolation: PASS",
      );
      await renderer("settings");
      await new Promise((resolve) => setTimeout(resolve, 200));
      await writeFile(
        path.join(report, "settings.png"),
        (await win.webContents.capturePage()).toPNG(),
      );
      await renderer("setup");
      results.push(
        "First-use model preparation: real missing-model entry, explicit download action, progress/completion UI with mocked download snapshots, no microphone permission or automatic recording: PASS (no model downloaded)",
      );
      console.log("Checking bound desktop voice capture using synthetic gesture edges");
      await win.webContents.executeJavaScript(
        `VoiceProbe.setContinuousSpeech(${JSON.stringify((await readFile(path.join(process.env.PIDESK_VOICE_SEGMENTS, "short.wav"))).toString("base64"))})`,
      );
      await renderer("desktopStart");
      desktop.press(1);
      await renderer("desktopRecording");
      await new Promise((resolve) => setTimeout(resolve, 31_500));
      assert.equal(desktop.snapshot().clip?.phase, "recording");
      assert.ok((desktop.snapshot().clip?.transcript?.length ?? 0) > "本机转写 hello".length);
      assert.equal(desktopPrompts.length, 0);
      desktop.released(1);
      await renderer("desktopIdle");
      assert.equal(desktopPrompts.length, 1);
      assert.equal(desktopPrompts[0].sessionId, "original-desktop");
      assert.ok(desktopPrompts[0].text.includes("本机转写 hello"));
      desktopValid = false;
      desktop.press(2);
      await renderer("desktopRecording");
      await new Promise((resolve) => setTimeout(resolve, 1400));
      desktop.released(2);
      await renderer("desktopIdle");
      assert.equal(desktopPrompts.length, 1);
      const heldDrafts = await win.webContents.executeJavaScript("VoiceProbe.desktopDrafts");
      assert.equal(heldDrafts.length, 1);
      assert.equal(heldDrafts[0].sessionId, "original-desktop");
      assert.ok(heldDrafts[0].text.includes("本机转写 hello"));
      desktop.press(3);
      desktop.released(3);
      await renderer("desktopIdle");
      assert.equal(desktopPrompts.length, 1);
      desktop.press(4);
      await renderer("desktopRecording");
      desktop.disconnect();
      await renderer("desktopIdle");
      assert.equal(await win.webContents.executeJavaScript("VoiceProbe.permissionDenied()"), true);
      await renderer("desktopStop");
      results.push(
        "Bound desktop voice: synthetic gesture held beyond 30 seconds -> shared PCM/VAD/segmented STT -> one original-session submission after release and tail drain; revoked binding -> original draft; early release/disconnect cancel: PASS (physical keys and model execution are separate checks)",
      );
      console.log("Checking continuous AudioWorklet capture, real VAD, bounded STT and inbox");
      const speech = await readFile(path.join(process.env.PIDESK_VOICE_SEGMENTS, "continuous.wav"));
      await win.webContents.executeJavaScript(
        `VoiceProbe.setContinuousSpeech(${JSON.stringify(speech.toString("base64"))})`,
      );
      await renderer("continuousStart");
      assert.ok(continuousBatches > 5);
      assert.deepEqual(continuousPrompts, ["本机转写 hello"]);
      assert.ok(continuous.snapshot().items.some((item) => item.destination === "waiting"));
      await writeFile(
        path.join(report, "continuous-en.png"),
        (await win.webContents.capturePage()).toPNG(),
      );
      await renderer("continuousChinese");
      await writeFile(
        path.join(report, "continuous-zh.png"),
        (await win.webContents.capturePage()).toPNG(),
      );
      await renderer("continuousStopTask");
      await renderer("continuousStop");
      assert.equal(continuous.snapshot().listening, undefined);
      assert.equal(await win.webContents.executeJavaScript("VoiceProbe.permissionDenied()"), true);
      await renderer("continuousEdit");
      continuousBusy = false;
      continuous.reconcile();
      await renderer("continuousSend");
      assert.deepEqual(continuousPrompts, ["本机转写 hello", "校正后的补充 edited supplement"]);
      await renderer("continuousSave");
      assert.ok(
        continuous
          .snapshot()
          .items.some(
            (item) =>
              item.destination === "draft" &&
              item.text === "留在原会话的草稿 corrected draft" &&
              item.sessionId === "continuous-session",
          ),
      );
      await writeFile(
        path.join(report, "continuous-stopped.png"),
        (await win.webContents.capturePage()).toPNG(),
      );
      await renderer("continuousComplete");
      results.push(
        "Continuous input: production AudioWorklet -> real bundled VAD -> local STT -> one idle submission and visible ordinary-busy inbox; bilingual destinations; separate task-stop callback and microphone closure; edit preservation across focused composer unmount; explicit idle send after closure; atomic edited draft action; immediate dismissal without pending items: PASS (synthetic microphone)",
      );
      const fixtures = process.env.PIDESK_VOICE_MODELS;
      if (fixtures) {
        const models = new VoiceModelStore({
          root: path.join(fixtures, "models"),
          changed: () => {},
          fetch: async () => {
            throw new Error("Inference must remain offline");
          },
        });
        const runtime = getVoiceHost().runtime;
        const english: VoiceAudio = {
          mimeType: "audio/wav",
          bytes: await readFile(path.join(fixtures, "english.wav")),
        };
        const chinese: VoiceAudio = {
          mimeType: "audio/wav",
          bytes: await readFile(path.join(fixtures, "chinese.wav")),
        };
        const ids: VoiceModelId[] = [
          "whisper:small",
          "whisper:turbo",
          "parakeet:v3",
          "canary:180m-flash",
        ];
        for (const id of ids) {
          if (models.snapshot().models.find((m) => m.id === id)?.state !== "ready") continue;
          for (const language of id.startsWith("whisper:")
            ? (["en", "zh"] as const)
            : (["en"] as const)) {
            const settings: VoiceSettings = {
              ...getSettings().voice,
              provider: "local",
              localModel: id,
              language,
            };
            const service = new VoiceService({ settings: () => settings, models, runtime });
            const { id: capture } = service.begin(win.webContents.id);
            const started = Date.now();
            const text = await service.transcribe(
              win.webContents.id,
              capture,
              language === "zh" ? chinese : english,
            );
            assert.match(
              text,
              language === "zh" ? /语音|語音|测试|測試/ : /hello|local|recognition/i,
            );
            const result = `${id} ${language}: ${Date.now() - started} ms, ${text}`;
            results.push(result);
            console.log(result);
            await service.dispose();
          }
        }
        const directory = await models.ensure("whisper:small", new AbortController().signal);
        const controller = new AbortController();
        const cancelled = runtime.transcribe(
          "whisper:small",
          "en",
          directory,
          english,
          controller.signal,
        );
        const rejected = assert.rejects(cancelled, /VOICE_CANCELLED/);
        setTimeout(() => controller.abort(), 100);
        await rejected;
        await runtime.reset();
        const local = createServer(async (request, response) => {
          try {
            const chunks: Buffer[] = [];
            for await (const chunk of request) chunks.push(Buffer.from(chunk));
            const form = await new Request("http://127.0.0.1/", {
              method: "POST",
              headers: { "Content-Type": request.headers["content-type"] ?? "" },
              body: Buffer.concat(chunks),
            }).formData();
            const file = form.get("file");
            assert.ok(file instanceof File);
            const text = await runtime.transcribe(
              "whisper:small",
              "zh",
              directory,
              { mimeType: "audio/wav", bytes: new Uint8Array(await file.arrayBuffer()) },
              new AbortController().signal,
            );
            response.setHeader("Content-Type", "application/json");
            response.end(JSON.stringify({ text }));
          } catch {
            response.writeHead(500).end();
          }
        });
        local.listen(0, "127.0.0.1");
        await once(local, "listening");
        try {
          const bound = local.address();
          assert.ok(bound && typeof bound !== "string");
          const text = await transcribeLocalWhisper(
            {
              ...getSettings().voice,
              endpoint: `http://127.0.0.1:${bound.port}/v1/audio/transcriptions`,
              language: "zh",
            },
            chinese,
            new AbortController().signal,
          );
          assert.match(text, /语音|語音|测试|測試/);
          results.push(
            "Local Whisper-compatible HTTP endpoint backed by real offline inference, cancellation and process recovery: PASS",
          );
        } finally {
          local.closeAllConnections();
          local.close();
          await runtime.reset();
        }
      }
      if (root.endsWith("app.asar")) {
        const native = path.join(`${root}.unpacked`, "node_modules/sherpa-onnx-win-x64");
        assert.ok((await readdir(native)).some((name) => name.endsWith(".node")));
        assert.ok((await readdir(native)).some((name) => name.endsWith(".dll")));
        assert.equal(existsSync(path.join(root, "scripts/voice")), false);
        results.push(
          "Packaged Windows EXE/asar: native addon and DLLs unpacked; developer harness excluded: PASS",
        );
      }
      await writeFile(path.join(report, "result.txt"), `${results.join("\n")}\n`, "utf8");
    } finally {
      continuous.stop();
      await vad.stop();
      await disposeVoiceHost();
      win.destroy();
      server.closeAllConnections();
      server.close();
      clearTimeout(timeout);
    }
    app.exit(0);
  })
  .catch((error: unknown) => {
    console.error(error);
    app.exit(1);
  });
