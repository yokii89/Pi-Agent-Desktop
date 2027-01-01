import type { ComputerServiceRequest, ComputerServiceResult } from "./computer/tasks";
import type { NewApiRequest, NewApiResult } from "./nativeNewApi";

export const NATIVE_SERVICE_IPC = {
  skills: "pidesk:native:skills",
  telegram: "pidesk:native:telegram",
} as const;
export const skillOperations = ["install", "update", "repair", "uninstall"] as const;
export type SkillOperation = (typeof skillOperations)[number];
export type SkillsRequest =
  | { action: "list" }
  | { action: "preview" | "apply"; operation: SkillOperation; name: string; revision?: string };
export interface SkillsSnapshot {
  skills: { name: string; installed: boolean }[];
  diagnostics: string[];
  plan?: { target: string; files: number; warnings: string[]; revision: string; canApply: boolean };
}
export type TelegramRequest =
  | { action: "status" | "stop" | "targets" }
  | { action: "connect"; file: string; userId: number; token?: string };
export interface TelegramSnapshot {
  state: "off" | "starting" | "online" | "retrying";
  configured: boolean;
  bot?: string;
  userId?: number;
  target?: string;
  targets?: { file: string; label: string }[];
}
export type NativeServiceCall =
  | { service: "computer"; request: ComputerServiceRequest }
  | { service: "newapi"; request: NewApiRequest }
  | { service: "skills"; request: SkillsRequest; loaded: { name: string; path: string }[] }
  | { service: "telegram"; action: "attach" | "disconnect"; profile?: string };
export type NativeServiceResult =
  | { service: "computer"; value: ComputerServiceResult }
  | SkillsSnapshot
  | { service: "newapi"; value: NewApiResult }
  | null;
