import type { ComputerBounds, ComputerObservation, ComputerTarget } from "./protocol";

export const COMPUTER_GUIDE_LIMITS = {
  marks: 6,
  label: 80,
  waitMs: 60_000,
  settleMs: 350,
} as const;

/** Coordinates refer only to the latest shared screenshot; numbering follows array order. */
export type ComputerGuideAnnotation = { label: string } & (
  | { kind: "box"; elementId: string }
  | { kind: "box"; x: number; y: number; width: number; height: number }
  | { kind: "arrow"; x: number; y: number; toX: number; toY: number }
);
export type ComputerGuideMark = { label: string; number: number } & (
  | { kind: "box"; bounds: ComputerBounds }
  | { kind: "arrow"; from: [number, number]; to: [number, number] }
);
export interface ComputerNativeGuide {
  guideId: string;
  taskId: string;
  generation: string;
  observationId: string;
  target: ComputerTarget;
  marks: ComputerGuideMark[];
  expiresAtMs: number;
}
export const COMPUTER_GUIDE_REASONS = [
  "input",
  "content",
  "geometry",
  "target",
  "expired",
  "cleared",
  "stopped",
  "unavailable",
] as const;
export type ComputerGuideReason = (typeof COMPUTER_GUIDE_REASONS)[number];
export interface ComputerGuideInvalidation {
  guideId: string;
  observationId: string;
  reason: ComputerGuideReason;
}

export function isComputerGuideAnnotation(value: unknown): value is ComputerGuideAnnotation {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const a = value as Record<string, unknown>;
  if (
    typeof a.label !== "string" ||
    !a.label.trim() ||
    a.label.length > COMPUTER_GUIDE_LIMITS.label ||
    Array.from(a.label).some(
      (c) => c.charCodeAt(0) < 32 || (c.charCodeAt(0) >= 127 && c.charCodeAt(0) <= 159),
    )
  )
    return false;
  const coordinate = (key: string) =>
    typeof a[key] === "number" && Number.isFinite(a[key]) && a[key] >= 0 && a[key] <= 100_000;
  let keys: string[];
  if (a.kind === "box" && "elementId" in a) {
    if (typeof a.elementId !== "string" || !a.elementId || a.elementId.length > 80) return false;
    keys = ["kind", "elementId", "label"];
  } else if (a.kind === "box") {
    if (!["x", "y", "width", "height"].every(coordinate) || a.width === 0 || a.height === 0)
      return false;
    keys = ["kind", "x", "y", "width", "height", "label"];
  } else if (a.kind === "arrow") {
    if (!["x", "y", "toX", "toY"].every(coordinate)) return false;
    keys = ["kind", "x", "y", "toX", "toY", "label"];
  } else return false;
  return Object.keys(a).every((key) => keys.includes(key));
}

/** Map to physical pixels inside the selected window, including negative monitor origins. */
export function resolveComputerGuide(
  observation: ComputerObservation,
  annotations: ComputerGuideAnnotation[],
): ComputerGuideMark[] {
  if (observation.source === "uia") throw new Error("COMPUTER_GUIDE_FOREGROUND");
  if (
    !Array.isArray(annotations) ||
    annotations.length < 1 ||
    annotations.length > COMPUTER_GUIDE_LIMITS.marks ||
    !annotations.every(isComputerGuideAnnotation)
  )
    throw new Error("COMPUTER_STEP");
  const { width, height, bounds } = observation.geometry;
  const point = (x: number, y: number): [number, number] => {
    if (x < 0 || y < 0 || x >= width || y >= height) throw new Error("COMPUTER_GUIDE_BOUNDS");
    return [Math.floor((x * bounds[2]) / width), Math.floor((y * bounds[3]) / height)];
  };
  return annotations.map((a, i) => {
    const common = { label: a.label.trim(), number: i + 1 };
    if (a.kind === "arrow") {
      const from = point(a.x, a.y);
      const to = point(a.toX, a.toY);
      if (from[0] === to[0] && from[1] === to[1]) throw new Error("COMPUTER_GUIDE_BOUNDS");
      return { ...common, kind: "arrow", from, to };
    }
    let box: ComputerBounds;
    if ("elementId" in a) {
      const element = observation.elements.find((e) => e.id === a.elementId);
      if (!element || element.offscreen) throw new Error("COMPUTER_ELEMENT");
      box = [
        element.bounds[0] - bounds[0],
        element.bounds[1] - bounds[1],
        element.bounds[2],
        element.bounds[3],
      ];
    } else {
      const [x, y] = point(a.x, a.y);
      if (a.x + a.width > width || a.y + a.height > height)
        throw new Error("COMPUTER_GUIDE_BOUNDS");
      box = [
        x,
        y,
        Math.ceil(((a.x + a.width) * bounds[2]) / width) - x,
        Math.ceil(((a.y + a.height) * bounds[3]) / height) - y,
      ];
    }
    if (
      box[0] < 0 ||
      box[1] < 0 ||
      box[2] <= 0 ||
      box[3] <= 0 ||
      box[0] + box[2] > bounds[2] ||
      box[1] + box[3] > bounds[3]
    )
      throw new Error("COMPUTER_GUIDE_BOUNDS");
    return { ...common, kind: "box", bounds: box };
  });
}
