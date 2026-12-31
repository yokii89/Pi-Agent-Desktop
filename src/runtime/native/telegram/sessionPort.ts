import type { AgentCommand } from "../../../shared/agent/protocol";

type Command = Extract<AgentCommand, { op: "telegram" }>;
let receiver: ((command: Command) => Promise<void>) | undefined;
export function bindTelegramSession(handle: NonNullable<typeof receiver>) {
  receiver = handle;
  return () => {
    if (receiver === handle) receiver = undefined;
  };
}
export async function receiveTelegram(command: Command) {
  if (!receiver) throw new Error("Telegram is unavailable in this session");
  await receiver(command);
}
