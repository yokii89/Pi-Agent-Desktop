import type { VoiceShortcut } from "../voice";
import type { ComputerAction, ComputerReceipt } from "./actions";
import {
  COMPUTER_GUIDE_REASONS,
  type ComputerGuideInvalidation,
  type ComputerNativeGuide,
} from "./guide";

/** Private native transport. Task authorization lives in the host, never in these raw methods. */
export const COMPUTER_PROTOCOL_VERSION = 2;
export const COMPUTER_LIMITS = {
  requestBytes: 64 * 1024,
  responseBytes: 4 * 1024 * 1024,
  imageBytes: 2 * 1024 * 1024,
  imageEdge: 1280,
  elements: 128,
  requestTimeoutMs: 5000,
  stopTimeoutMs: 500,
} as const;

export interface ComputerTarget {
  pid: number;
  created: string;
  hwnd: string;
}
export type ComputerBounds = [number, number, number, number];
export interface ComputerWindow {
  target: ComputerTarget;
  title: string;
  bounds: ComputerBounds;
  dpi: number;
  /** Optional for old v2 helpers. Full executable paths remain inside the native process. */
  application?: { executable: string; name?: string };
}
export interface ComputerWindowSearch {
  windows: ComputerWindow[];
  complete: boolean;
}
export interface ComputerElement {
  id: string;
  role: number;
  name: string;
  automationId: string;
  bounds: ComputerBounds;
  value?: string;
  enabled?: boolean;
  offscreen?: boolean;
  patterns?: { invoke: boolean; setValue: boolean };
}
interface ComputerObservationBase {
  observationId: string;
  target: ComputerTarget;
  captureStartedAtMs: number;
  capturedAtMs: number;
  geometry: { bounds: ComputerBounds; dpi: number; width: number; height: number };
  elements: ComputerElement[];
}
export type ComputerObservation = ComputerObservationBase &
  (
    | { source?: "window"; image: { mimeType: "image/jpeg"; base64: string } }
    | { source: "uia"; image?: never }
  );
export interface ComputerNativeAction {
  mode?: "foreground" | "background";
  taskId: string;
  generation: string;
  sequence: number;
  target: ComputerTarget;
  observationId: string;
  action: ComputerAction;
}
export interface ComputerHello {
  protocolVersion: 2;
  phase: "p2";
  epoch: number;
  capabilities: string[];
  fixtureInput: boolean;
  maxRequestBytes: number;
  maxResponseBytes: number;
}
export interface ComputerMethods {
  hello: { params: undefined; result: ComputerHello };
  windows: { params: undefined; result: ComputerWindow[] };
  guideWindows: { params: undefined; result: ComputerWindowSearch };
  observe: { params: ComputerTarget; result: ComputerObservation };
  observeControls: { params: ComputerTarget; result: ComputerObservation };
  act: { params: ComputerNativeAction; result: ComputerReceipt };
  guide: { params: ComputerNativeGuide; result: { guideId: string; observationId: string } };
  clearGuide: { params: { guideId: string }; result: null };
  watch: { params: { enabled: boolean }; result: null };
  voiceShortcut: { params: { shortcut: VoiceShortcut | null }; result: null };
  fixtureInput: {
    params: { target: ComputerTarget; text: string };
    result: { status: "executed"; finishedAtMs: number };
  };
  fixtureDelay: { params: { milliseconds: number }; result: null };
  fixtureHold: { params: ComputerTarget; result: null };
  stop: { params: undefined; result: { epoch: number; stoppedAtMs: number } };
}
export type ComputerMethod = keyof ComputerMethods;
interface ComputerEventBase {
  v: 2;
  epoch: number;
  atMs: number;
}
export type ComputerEvent = ComputerEventBase &
  (
    | { event: "voicePressed" | "voiceReleased" | "voiceCancelled"; gestureId: number }
    | { event: "stopped" | "takeover"; gestureId?: never }
    | ({ event: "guideInvalidated"; gestureId?: never } & ComputerGuideInvalidation)
  );

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function integer(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}
function text(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max;
}
function target(value: unknown): value is ComputerTarget {
  return (
    record(value) &&
    integer(value.pid, 1, 0xffffffff) &&
    text(value.created, 20) &&
    /^[0-9]+$/.test(value.created) &&
    text(value.hwnd, 20) &&
    /^-?[1-9][0-9]*$/.test(value.hwnd)
  );
}
function bounds(value: unknown): value is ComputerBounds {
  return (
    Array.isArray(value) && value.length === 4 && value.every((n) => integer(n, -100000, 100000))
  );
}

/** Validate the complete native result before it can be consumed by host code. */
export function isComputerResult(method: ComputerMethod, value: unknown): boolean {
  switch (method) {
    case "hello": {
      if (!record(value) || !Array.isArray(value.capabilities)) return false;
      const capabilities = value.capabilities;
      return (
        value.protocolVersion === COMPUTER_PROTOCOL_VERSION &&
        value.phase === "p2" &&
        integer(value.epoch) &&
        typeof value.fixtureInput === "boolean" &&
        value.maxRequestBytes === COMPUTER_LIMITS.requestBytes &&
        value.maxResponseBytes === COMPUTER_LIMITS.responseBytes &&
        capabilities.length <= 16 &&
        capabilities.every((c) => text(c, 32)) &&
        [
          "windows",
          "windowCapture",
          "uiaRead",
          "holdToTalk",
          "configurableVoice",
          "stop",
          "foregroundInput",
          "takeover",
          "inputGuardian",
          "backgroundUia",
          "uiaLocate",
          "guideOverlay",
        ].every((c) => capabilities.includes(c))
      );
    }
    case "guideWindows":
      return (
        record(value) &&
        typeof value.complete === "boolean" &&
        isComputerResult("windows", value.windows) &&
        (value.windows as ComputerWindow[]).every((window) => window.application !== undefined)
      );
    case "windows":
      return (
        Array.isArray(value) &&
        value.length <= 128 &&
        value.every(
          (w) =>
            record(w) &&
            target(w.target) &&
            text(w.title, 256) &&
            bounds(w.bounds) &&
            integer(w.dpi, 1, 960) &&
            (w.application === undefined ||
              (record(w.application) &&
                text(w.application.executable, 128) &&
                w.application.executable.length > 0 &&
                !/[\\/:\p{Cc}]/u.test(w.application.executable) &&
                (w.application.name === undefined || text(w.application.name, 128)))),
        )
      );
    case "observe":
    case "observeControls": {
      if (
        !record(value) ||
        !target(value.target) ||
        !text(value.observationId, 64) ||
        !integer(value.captureStartedAtMs) ||
        !integer(value.capturedAtMs, value.captureStartedAtMs) ||
        !record(value.geometry)
      )
        return false;
      const g = value.geometry;
      const i = value.image;
      const uia = method === "observeControls";
      const surface = uia
        ? value.source === "uia" && i === undefined
        : (value.source === undefined || value.source === "window") &&
          record(i) &&
          i.mimeType === "image/jpeg" &&
          text(i.base64, Math.ceil(COMPUTER_LIMITS.imageBytes / 3) * 4) &&
          i.base64.startsWith("/9j/") &&
          i.base64.length % 4 === 0 &&
          /^[A-Za-z0-9+/]+={0,2}$/.test(i.base64);
      return (
        surface &&
        bounds(g.bounds) &&
        g.bounds[2] > 0 &&
        g.bounds[3] > 0 &&
        integer(g.dpi, 1, 960) &&
        integer(g.width, 1, COMPUTER_LIMITS.imageEdge) &&
        integer(g.height, 1, COMPUTER_LIMITS.imageEdge) &&
        Array.isArray(value.elements) &&
        value.elements.length <= COMPUTER_LIMITS.elements &&
        value.elements.every(
          (e) =>
            record(e) &&
            text(e.id, 80) &&
            integer(e.role, 1, 100000) &&
            text(e.name, 512) &&
            text(e.automationId, 256) &&
            bounds(e.bounds) &&
            (e.value === undefined || text(e.value, 1024)) &&
            (e.enabled === undefined ? !uia : typeof e.enabled === "boolean") &&
            (e.offscreen === undefined ? !uia : typeof e.offscreen === "boolean") &&
            (e.patterns === undefined
              ? !uia
              : record(e.patterns) &&
                typeof e.patterns.invoke === "boolean" &&
                typeof e.patterns.setValue === "boolean"),
        )
      );
    }
    case "fixtureInput":
      return record(value) && value.status === "executed" && integer(value.finishedAtMs);
    case "fixtureDelay":
    case "fixtureHold":
    case "watch":
    case "voiceShortcut":
    case "clearGuide":
      return value === null;
    case "guide":
      return (
        record(value) &&
        text(value.guideId, 64) &&
        value.guideId.length > 0 &&
        text(value.observationId, 64) &&
        value.observationId.length > 0
      );
    case "act":
      return (
        record(value) &&
        text(value.taskId, 64) &&
        text(value.generation, 64) &&
        integer(value.sequence, 1, 32) &&
        ["executed", "rejected", "cancelled", "uncertain"].includes(String(value.status)) &&
        ["passed", "failed", "unknown"].includes(String(value.verification)) &&
        ["uia", "input", "none"].includes(String(value.method)) &&
        integer(value.startedAtMs) &&
        integer(value.finishedAtMs, value.startedAtMs) &&
        (value.reason === undefined || (text(value.reason, 64) && /^[a-z_]+$/.test(value.reason)))
      );
    case "stop":
      return record(value) && integer(value.epoch) && integer(value.stoppedAtMs);
  }
}

/** Messages never include ordinary key values or native error details. */
export function parseComputerMessage(
  value: unknown,
):
  | ComputerEvent
  | { v: 2; id: string; ok: true; data: unknown }
  | { v: 2; id: string; ok: false; error: string } {
  if (record(value) && value.v === COMPUTER_PROTOCOL_VERSION) {
    if (
      value.event === "guideInvalidated" &&
      integer(value.epoch) &&
      integer(value.atMs) &&
      text(value.guideId, 64) &&
      value.guideId.length > 0 &&
      text(value.observationId, 64) &&
      value.observationId.length > 0 &&
      COMPUTER_GUIDE_REASONS.some((reason) => reason === value.reason)
    ) {
      return {
        v: 2,
        event: "guideInvalidated",
        epoch: value.epoch,
        atMs: value.atMs,
        guideId: value.guideId,
        observationId: value.observationId,
        reason: value.reason as ComputerGuideInvalidation["reason"],
      };
    }
    if (
      (value.event === "voicePressed" ||
        value.event === "voiceReleased" ||
        value.event === "voiceCancelled" ||
        value.event === "stopped" ||
        value.event === "takeover") &&
      integer(value.epoch) &&
      integer(value.atMs) &&
      (!String(value.event).startsWith("voice") || integer(value.gestureId, 1))
    ) {
      const base = { v: 2 as const, epoch: value.epoch, atMs: value.atMs };
      if (value.event === "stopped" || value.event === "takeover")
        return { ...base, event: value.event };
      if (integer(value.gestureId, 1))
        return { ...base, event: value.event, gestureId: value.gestureId };
    }
    if (text(value.id, 64) && /^[A-Za-z0-9-]+$/.test(value.id)) {
      if (value.ok === true && "data" in value)
        return { v: 2, id: value.id, ok: true, data: value.data };
      if (value.ok === false && text(value.error, 64) && /^[a-z_]+$/.test(value.error))
        return { v: 2, id: value.id, ok: false, error: value.error };
    }
  }
  throw new Error("Invalid computer helper message");
}

/** Coordinates use the captured window geometry, including monitors with negative origins. */
export function observationPoint(
  observation: ComputerObservation,
  x: number,
  y: number,
): { x: number; y: number } {
  if (observation.source === "uia") throw new Error("UIA observations have no image coordinates");
  const { width, height, bounds: b } = observation.geometry;
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= width || y >= height)
    throw new Error("Point outside observation");
  return { x: b[0] + Math.floor((x * b[2]) / width), y: b[1] + Math.floor((y * b[3]) / height) };
}
