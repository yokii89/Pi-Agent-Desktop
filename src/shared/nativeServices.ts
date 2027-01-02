import type { ComputerServiceRequest, ComputerServiceResult } from "./computer/tasks";
import type { NewApiRequest, NewApiResult } from "./nativeNewApi";

export const NATIVE_SERVICE_IPC = {
  telegram: "pidesk:native:telegram",
} as const;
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
  | { service: "telegram"; action: "attach" | "disconnect"; profile?: string };
export type NativeServiceResult =
  | { service: "computer"; value: ComputerServiceResult }
  | { service: "newapi"; value: NewApiResult }
  | null;
