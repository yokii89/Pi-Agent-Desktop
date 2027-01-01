import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { waitFor } from "./backgroundHarness.ts";

export interface FormState {
  value: string;
  clicks: number;
  revision: number;
  result: string;
}

/** A loopback-only disposable form supplies an oracle independent of UIA receipts. */
export async function startBackgroundForm() {
  const route = `/${randomUUID()}`;
  let state: FormState = { value: "initial", clicks: 0, revision: 0, result: "initial" };
  let rebuild = false;
  let ready = false;
  const script = `
    let clicks = 0, revision = 0, sending = Promise.resolve();
    const field = () => document.getElementById("message");
    const result = () => document.getElementById("result");
    function publish() {
      const body = JSON.stringify({ value: field().value, clicks, revision, result: result().value });
      sending = sending.then(() => fetch("${route}/state", { method: "POST", body })).catch(() => {});
    }
    function bind() {
      document.getElementById("apply").addEventListener("click", (event) => {
        event.preventDefault();
        clicks++;
        result().value = "Applied " + clicks + ": " + field().value;
        publish();
      });
      field().addEventListener("input", publish);
    }
    bind(); publish();
    let polling = false;
    setInterval(async () => {
      if (polling) return;
      polling = true;
      try {
        const response = await fetch("${route}/command");
        if ((await response.text()) === "rebuild") {
          const old = field(), replacement = old.cloneNode(true);
          replacement.value = old.value;
          old.replaceWith(replacement);
          const button = document.getElementById("apply");
          button.replaceWith(button.cloneNode(true));
          revision++; bind();
        }
        publish();
      } finally { polling = false; }
    }, 100);
  `;
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'",
    );
    if (req.method === "GET" && req.url === route) {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>PiDesk Local Background Form</title>
        <link rel="stylesheet" href="${route}/style.css"><h1>Local UIA acceptance</h1>
        <form><label for="message">Test message</label><input id="message" value="initial" autocomplete="off">
        <button id="apply" type="button">Apply once</button><label for="result">Readback</label>
        <textarea id="result" readonly>initial</textarea></form><script src="${route}/form.js"></script></html>`);
    } else if (req.method === "GET" && req.url === `${route}/form.js`) {
      res.setHeader("Content-Type", "application/javascript; charset=utf-8");
      res.end(script);
    } else if (req.method === "GET" && req.url === `${route}/style.css`) {
      res.setHeader("Content-Type", "text/css");
      res.end(
        "body { font: 20px system-ui; margin: 40px; } form { display: grid; gap: 18px; } input, button, textarea { font: inherit; padding: 8px; } textarea { height: 100px; }",
      );
    } else if (req.method === "GET" && req.url === `${route}/command`) {
      res.end(rebuild ? "rebuild" : "");
      rebuild = false;
    } else if (req.method === "POST" && req.url === `${route}/state`) {
      try {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          assert.ok(size <= 8192);
          chunks.push(chunk);
        }
        const candidate = JSON.parse(Buffer.concat(chunks).toString("utf8")) as FormState;
        assert.ok(typeof candidate.value === "string" && candidate.value.length <= 2048);
        assert.ok(typeof candidate.result === "string" && candidate.result.length <= 4096);
        assert.ok(Number.isSafeInteger(candidate.clicks) && candidate.clicks >= state.clicks);
        assert.ok(Number.isSafeInteger(candidate.revision) && candidate.revision >= state.revision);
        state = candidate;
        ready = true;
        res.end("ok");
      } catch {
        res.writeHead(400).end();
      }
    } else {
      res.writeHead(404).end();
    }
  });
  server.requestTimeout = 3000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return {
    url: `http://127.0.0.1:${address.port}${route}`,
    read: () => structuredClone(state),
    ready: () => waitFor(() => (ready ? true : undefined), "local form ready", 15000),
    rebuild: async () => {
      const revision = state.revision;
      rebuild = true;
      await waitFor(
        () => (state.revision === revision + 1 ? true : undefined),
        "DOM controls rebuilt",
      );
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
