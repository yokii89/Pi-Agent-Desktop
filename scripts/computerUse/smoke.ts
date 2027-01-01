import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, ipcMain, session } from "electron";
import type { VoiceAudio } from "../../src/shared/voice";
import { checkLiveComputerSession } from "./liveComputerSmoke";
import { checkComputerSession } from "./sessionSmoke";

const root = process.env.PIDESK_P0_ROOT;
const resultFile = process.env.PIDESK_P0_RESULT;
if (!root || !resultFile) throw new Error("Missing P0 harness binding");
const { validateVoiceAudio }: typeof import("../../src/main/voice/audio") = require(
  path.join(root, "dist/main/voice/audio.js"),
);
const { VoiceSegments }: typeof import("../../src/main/voice/segments") = require(
  path.join(root, "dist/main/voice/segments.js"),
);
const { startComputerHelper }: typeof import("../../src/main/computer/helperClient") = require(
  path.join(root, "dist/main/computer/helperClient.js"),
);
const { computerHelperPath }: typeof import("../../src/main/computer/helperPath") = require(
  path.join(root, "dist/main/computer/helperPath.js"),
);

app.commandLine.appendSwitch("use-fake-device-for-media-stream");
app.commandLine.appendSwitch("disable-features", "HardwareMediaKeyHandling");
const timeout = setTimeout(
  () => app.exit(1),
  process.env.PIDESK_COMPUTER_LIVE_TASK
    ? 540000
    : process.env.PIDESK_COMPUTER_LIVE_MODEL
      ? 240000
      : 90000,
);
app.on("window-all-closed", () => {});
void app
  .whenReady()
  .then(async () => {
    const helper = startComputerHelper(
      computerHelperPath({
        packaged: !!process.env.PIDESK_P0_PACKAGED,
        appPath: root,
        resourcesPath: process.resourcesPath,
      }),
    );
    const html = path.join(__dirname, "renderer.html");
    const url = pathToFileURL(html).href;
    const media = session.fromPartition("p0-microphone");
    let armed = false;
    let submitted = 0;
    let uploads = 0;
    let win: BrowserWindow | undefined;
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const b of req) chunks.push(Buffer.from(b));
      const bytes = Buffer.concat(chunks);
      assert.ok(bytes.includes(Buffer.from("A_OPUS")));
      assert.ok(bytes.includes(Buffer.from('filename="clip.webm"')));
      uploads++;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ text: "P0 编码验证 hello" }));
    });
    const delivered: string[] = [];
    const voice = new VoiceSegments({
      config: () => {
        const a = server.address();
        if (!a || typeof a === "string") throw new Error("No STT fixture");
        return {
          endpoint: `http://127.0.0.1:${a.port}/v1/audio/transcriptions`,
          model: "fixture-transcriber",
          language: "zh",
        };
      },
      destination: () => "draft",
      deliver: (_binding, text, destination) => {
        assert.equal(destination, "draft");
        delivered.push(text);
      },
    });
    try {
      if (process.env.PIDESK_P0_PACKAGED === "1") {
        const computer = path.join(process.resourcesPath, "computer");
        assert.deepEqual((await readdir(computer)).sort(), [
          "THIRD-PARTY-NOTICES.txt",
          "pidesk-computer.exe",
        ]);
        assert.ok(
          (await readFile(path.join(computer, "THIRD-PARTY-NOTICES.txt"), "utf8")).includes(
            "Copyright (c) 2026 Freefall contributors",
          ),
        );
        assert.equal(existsSync(path.join(root, "native")), false);
        assert.equal(existsSync(path.join(root, "scripts/computerUse")), false);
      }
      assert.equal((await helper.ready).fixtureInput, false);
      await helper.request("windows", undefined);
      await helper.stop();
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      media.setPermissionCheckHandler(
        (contents, permission, _origin, details) =>
          !!win &&
          contents === win.webContents &&
          permission === "media" &&
          details.isMainFrame &&
          details.requestingUrl === url &&
          details.mediaType === "audio" &&
          armed,
      );
      media.setPermissionRequestHandler((contents, permission, callback, details) =>
        callback(
          !!win &&
            contents === win.webContents &&
            permission === "media" &&
            details.isMainFrame &&
            details.requestingUrl === url &&
            armed &&
            "mediaTypes" in details &&
            details.mediaTypes?.every((type) => type === "audio") === true,
        ),
      );
      win = new BrowserWindow({
        show: false,
        webPreferences: {
          session: media,
          preload: path.join(__dirname, "preload.js"),
          contextIsolation: true,
          // Overlay exit/focus checks must advance even when another fixture occludes Chromium.
          backgroundThrottling: false,
          sandbox: true,
          nodeIntegration: false,
        },
      });
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.webContents.on("will-navigate", (event) => event.preventDefault());
      ipcMain.handle("pidesk:p0Voice:submit", async (event, value: unknown) => {
        try {
          if (
            !win ||
            event.sender !== win.webContents ||
            event.senderFrame !== win.webContents.mainFrame ||
            !armed ||
            ++submitted > 1
          )
            throw new Error("Invalid P0 capture caller");
          assert.ok(
            value &&
              typeof value === "object" &&
              "mimeType" in value &&
              value.mimeType === "audio/webm" &&
              "bytes" in value &&
              value.bytes instanceof Uint8Array,
          );
          const audio = value as VoiceAudio;
          assert.equal(validateVoiceAudio(audio), "clip.webm");
          const id = voice.begin({
            sessionId: "p0-only",
            runtimeId: "isolated",
            taskId: "p0",
            targetId: "fixture",
            epoch: 0,
          });
          assert.equal(await voice.release(id, audio), "draft");
          return { ok: true, data: null };
        } catch {
          return { ok: false, error: "P0 voice probe failed" };
        }
      });
      await win.loadFile(html);
      armed = true;
      await win.webContents.executeJavaScript("PiDeskVoiceProbe.run()");
      armed = false;
      assert.equal(submitted, 1);
      assert.equal(uploads, 1);
      assert.deepEqual(delivered, ["P0 编码验证 hello"]);
      // Microphone access is revoked when the authorized recording flow has ended.
      assert.equal(
        await win.webContents.executeJavaScript(
          "navigator.mediaDevices.getUserMedia({audio:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return false},()=>true)",
        ),
        true,
      );
      const liveSummary = process.env.PIDESK_COMPUTER_LIVE_MODEL
        ? await checkLiveComputerSession(win)
        : undefined;
      await checkComputerSession(win);
      if (process.env.PIDESK_COMPUTER_SDK_ONLY === "1") {
        await writeFile(
          resultFile,
          "Real SDK computer workflow, independent visual/semantic completion review, fresh evidence, authority and JSONL: OK",
          "utf8",
        );
        app.exit(0);
        return;
      }
      await win.loadFile(path.join(__dirname, "control.html"));
      win.show();
      const control = await win.webContents.executeJavaScript(
        "ComputerControlProbe.run().then(() => ({ ok: true }), error => ({ ok: false, error: error instanceof Error ? error.stack : String(error) }))",
      );
      assert.deepEqual(control, { ok: true });
      console.log(
        "Window sharing UI: compact titlebar/stop, one-click consent, explicit multi-window choice, secondary sharing methods/keyboard focus, stale access/snapshot, panel cancellation, session/page cleanup, Chinese/English and exact action confirmation/default reject/host cancellation: OK",
      );
      const voiceControl = await win.webContents.executeJavaScript(
        "ComputerControlProbe.runVoice().then(() => ({ ok: true }), error => ({ ok: false, error: error instanceof Error ? error.stack : String(error) }))",
      );
      assert.deepEqual(voiceControl, { ok: true });
      const guideControl = await win.webContents.executeJavaScript(
        "ComputerControlProbe.runGuide().then(() => ({ ok: true }), error => ({ ok: false, error: error instanceof Error ? error.stack : String(error) }))",
      );
      assert.deepEqual(guideControl, { ok: true });
      const continuousControl = await win.webContents.executeJavaScript(
        "ComputerControlProbe.runContinuous().then(() => ({ ok: true }), error => ({ ok: false, error: error instanceof Error ? error.stack : String(error) }))",
      );
      assert.deepEqual(continuousControl, { ok: true });
      console.log(
        "Continuous voice UI: explicit consent, first-session remount, missing-model setup after remount without capture, selectable setup text, four contexts, original draft deduplication, navigation/privacy and startup cancellation: OK",
      );
      console.log(
        "Guide request UI: one-click consent, candidate keyboard focus, incomplete/weak matches, refresh, cancellation during startup, expiry, late push/snapshot, unavailable entries and titlebar stop: OK",
      );
      await writeFile(
        resultFile,
        "Opus WebM, trusted-window microphone gate, cancel, multipart STT fixture, original draft, real SDK " +
          (process.env.PIDESK_COMPUTER_GUIDE_REQUEST_ONLY === "1"
            ? "Guide request/one-click consent/two-step observation"
            : process.env.PIDESK_COMPUTER_OBSERVE_ONLY === "1"
              ? "read-only observe/demo"
              : "observe/demo/act/finish") +
          ", foreground confirmation UI and global voice status/original draft/conflict UI: OK" +
          (liveSummary ? `; live ${process.env.PIDESK_COMPUTER_LIVE_MODEL}: ${liveSummary}` : ""),
        "utf8",
      );
      app.exit(0);
    } finally {
      armed = false;
      voice.cancel();
      helper.dispose();
      server.closeAllConnections();
      server.close();
      clearTimeout(timeout);
    }
  })
  .catch(async (error: unknown) => {
    const safeStage =
      error instanceof Error && /^COMPUTER_LIVE_[A-Z_]+$/.test(error.message)
        ? error.message
        : "COMPUTER_HARNESS_FAILED";
    await writeFile(resultFile, safeStage, "utf8").catch(() => {});
    console.error("Computer/voice verification failed", error);
    app.exit(1);
  });
