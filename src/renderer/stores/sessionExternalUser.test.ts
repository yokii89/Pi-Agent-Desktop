import { describe, expect, it } from "vitest";
import type { PiAgentEvent, PiChatMessage } from "../../shared/ipc";
import { sessionEntriesReducer as reduce, type SessionEntry } from "./sessionTranscript";

const user = (text: string, timestamp = 1): PiChatMessage => ({
  role: "user",
  content: [{ type: "text", text }],
  timestamp,
});
const receive = (entries: SessionEntry[], message: PiChatMessage): SessionEntry[] =>
  reduce(entries, { type: "event", event: { type: "message_start", message } });
const users = (entries: SessionEntry[]) => entries.filter((entry) => entry.kind === "user");

describe("live external user messages", () => {
  it("renders Telegram input before its run and keeps start/end and repeated events to one bubble", () => {
    let entries = reduce([], { type: "event", event: { type: "agent_start" } });
    const message = user("[telegram|thread:Boreal] hi");
    entries = receive(entries, message);
    entries = receive(entries, message);
    entries = reduce(entries, { type: "event", event: { type: "message_end", message } });
    expect(entries.map((entry) => entry.kind)).toEqual(["user", "run"]);
    expect(users(entries)[0].text).toBe("[telegram|thread:Boreal] hi");
  });

  it("preserves a local bubble's context and attachments when the full RPC prompt echoes", () => {
    const images = [
      { src: "data:image/png;base64,AAAA", mimeType: "image/png", name: "local.png" },
    ];
    let entries = reduce([], {
      type: "userMessage",
      id: "local",
      text: "look",
      echoText: "look\npage context",
      images,
      optimistic: true,
    });
    const message = user("look\npage context");
    message.content.push({ type: "image", data: "AAAA", mimeType: "image/png" });
    entries = receive(entries, message);
    entries = receive(entries, message);
    expect(users(entries)).toHaveLength(1);
    expect(users(entries)[0]).toMatchObject({ id: "local", text: "look", images });
  });

  it("keeps identical messages from different turns and does not consume an unrelated local send", () => {
    let entries = reduce([], { type: "userMessage", text: "local", optimistic: true });
    entries = receive(entries, user("remote", 1));
    entries = receive(entries, user("remote", 2));
    entries = receive(entries, user("local", 3));
    expect(users(entries).map((entry) => entry.text)).toEqual(["local", "remote", "remote"]);
    entries = reduce(entries, { type: "userMessage", text: "remote", optimistic: true });
    expect(users(entries)).toHaveLength(4);
  });

  it("deduplicates queue delivery in either event order and keeps local image names", () => {
    for (const rpcFirst of [true, false]) {
      let entries = reduce([], { type: "event", event: { type: "agent_start" } });
      const message = user("queued");
      message.content.push({ type: "image", data: "AAAA", mimeType: "image/png" });
      const action = {
        type: "userMessage",
        text: "queued",
        images: [{ src: "data:image/png;base64,AAAA", mimeType: "image/png", name: "queued.png" }],
      } as const;
      if (rpcFirst) entries = receive(entries, message);
      entries = reduce(entries, { ...action, images: [...action.images] });
      if (!rpcFirst) entries = receive(entries, message);
      expect(users(entries)).toHaveLength(1);
      expect(users(entries)[0].images?.[0].name).toBe("queued.png");
    }
  });

  it("renders image-only input and marks mid-run input as continuing the turn", () => {
    let entries = reduce([], {
      type: "events",
      events: [
        { type: "agent_start" },
        { type: "message_start", message: { role: "assistant", content: [] } },
      ] as PiAgentEvent[],
    });
    entries = receive(entries, {
      role: "user",
      timestamp: 7,
      content: [{ type: "image", data: "AAAA", mimeType: "image/png" }],
    });
    expect(users(entries)[0]).toMatchObject({
      text: "",
      continuesTurn: true,
      images: [{ src: "data:image/png;base64,AAAA" }],
    });
  });
});
