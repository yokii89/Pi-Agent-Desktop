import { describe, expect, it } from "vitest";
import { parseHistoryNotice } from "./features";
import {
  parseHistoryProjection,
  parseHistoryQuery,
  parseHistoryRecord,
  parseHistoryReply,
} from "./history";
import { HISTORY_IMAGE_BYTES } from "./images";

const query = {
  sessionId: "session",
  direction: "latest" as const,
  cursor: null,
  limit: 50,
  tailRevision: null,
};
const projection = { contentMode: "simplified" as const, projectionVersion: 1 as const };
const reply = {
  status: "page",
  messages: [{ id: "answer", position: 0, role: "assistant", text: "Completed", state: "done" }],
  checkpoint: "checkpoint",
  beforeCursor: null,
  more: false,
};

describe("saved model failures", () => {
  const failure = { ...reply.messages[0], modelError: true, text: "" };
  it("round trips a title-only failure in full and simplified history", () => {
    expect(parseHistoryRecord(failure)).toEqual(failure);
    for (const mode of [{}, projection]) {
      const page = { ...reply, ...mode, messages: [failure] };
      expect(parseHistoryReply(page, { ...query, ...mode })).toEqual(page);
    }
  });

  it("rejects live failures and mixed role or tool metadata", () => {
    for (const patch of [
      { role: "tool" },
      { role: "user" },
      { state: "running" },
      { modelError: false },
      { modelError: "true" },
      { modelError: null },
      { toolKind: "read" },
      { toolName: "read" },
      { isError: true },
      { isError: false },
      { images: [] },
    ])
      expect(() => parseHistoryRecord({ ...failure, ...patch })).toThrow("INVALID_FRAME");
    for (const state of ["running", "done"]) {
      const tail = { revision: "live", messages: [{ ...failure, state }] };
      expect(() => parseHistoryReply({ ...reply, tail }, query)).toThrow("INVALID_FRAME");
    }
  });
});

describe("history image descriptions", () => {
  const image = { id: "a".repeat(64), mimeType: "image/png", bytes: HISTORY_IMAGE_BYTES };
  const user = { id: "user", position: 0, role: "user", text: "", state: "done", images: [image] };
  it("accepts eight historical image descriptors in full and simplified history", () => {
    expect(parseHistoryRecord({ ...user, images: Array(8).fill(image) }).images).toHaveLength(8);
    for (const selected of [undefined, "full", "simplified"] as const) {
      const mode = selected ? { contentMode: selected, projectionVersion: 1 as const } : {};
      expect(
        parseHistoryReply({ ...reply, ...mode, messages: [user] }, { ...query, ...mode }),
      ).toMatchObject({ messages: [user] });
    }
  });
  it("strictly rejects role, size, MIME, digest, count and extra descriptor fields", () => {
    const malformed = [
      { ...user, role: "assistant" },
      { ...user, role: "tool" },
      { ...user, images: Array(9).fill(image) },
      { ...user, images: null },
      ...[
        { id: "A".repeat(64) },
        { id: "a".repeat(63) },
        { bytes: 0 },
        { bytes: HISTORY_IMAGE_BYTES + 1 },
        { bytes: 1.5 },
        { mimeType: "image/svg+xml" },
        { data: "YQ==" },
      ].map((bad) => ({ ...user, images: [{ ...image, ...bad }] })),
    ];
    for (const item of malformed) expect(() => parseHistoryRecord(item)).toThrow("INVALID_FRAME");
  });
});

describe("history projection negotiation", () => {
  it("preserves legacy full history and validates explicit paired projection fields", () => {
    expect(parseHistoryProjection({})).toBeUndefined();
    expect(parseHistoryQuery(query)).toEqual(query);
    expect(parseHistoryQuery({ ...query, ...projection })).toEqual({ ...query, ...projection });
    expect(parseHistoryReply(reply, query)).toEqual(reply);
    expect(parseHistoryReply({ ...reply, ...projection }, { ...query, ...projection })).toEqual({
      ...reply,
      ...projection,
    });
  });

  it.each([
    { contentMode: "simplified" },
    { projectionVersion: 1 },
    { contentMode: "other", projectionVersion: 1 },
    { contentMode: "simplified", projectionVersion: 2 },
  ])("rejects unsupported or incomplete projection %j", (fields) => {
    expect(() => parseHistoryQuery({ ...query, ...fields })).toThrow("VERSION_MISMATCH");
  });

  it("requires the desktop to confirm the selected view on every reply kind", () => {
    const selected = { ...query, ...projection };
    expect(() => parseHistoryReply(reply, selected)).toThrow("VERSION_MISMATCH");
    expect(() =>
      parseHistoryReply({ ...reply, ...projection, contentMode: "full" }, selected),
    ).toThrow("VERSION_MISMATCH");
    const after = { ...selected, direction: "after" as const, cursor: "old-checkpoint" };
    for (const status of ["unchanged", "reset_required"] as const) {
      expect(parseHistoryReply({ status, ...projection }, after)).toEqual({
        status,
        ...projection,
      });
      expect(() => parseHistoryReply({ status }, after)).toThrow("VERSION_MISMATCH");
    }
  });

  it("rejects tool content, tool metadata and live tails in simplified history", () => {
    const selected = { ...query, ...projection };
    const records = [
      { ...reply.messages[0], role: "tool", text: "private tool result" },
      { ...reply.messages[0], toolKind: "read" },
      { ...reply.messages[0], toolName: "read" },
      { ...reply.messages[0], isError: true },
    ];
    for (const record of records) {
      expect(() =>
        parseHistoryReply({ ...reply, ...projection, messages: [record] }, selected),
      ).toThrow("INVALID_FRAME");
    }
    expect(() =>
      parseHistoryReply(
        {
          ...reply,
          ...projection,
          tail: { revision: "live", messages: [{ ...reply.messages[0], state: "running" }] },
        },
        selected,
      ),
    ).toThrow("INVALID_FRAME");
  });

  it("accepts only declared notice projections and preserves legacy notices", () => {
    const legacy = { kind: "history_committed", revision: "r" };
    expect(parseHistoryNotice(legacy)).toEqual(legacy);
    expect(parseHistoryNotice({ ...legacy, ...projection })).toEqual({ ...legacy, ...projection });
    expect(() => parseHistoryNotice({ ...legacy, contentMode: "simplified" })).toThrow(
      "VERSION_MISMATCH",
    );
    expect(() =>
      parseHistoryNotice({ kind: "status_changed", changes: ["sessions"], ...projection }),
    ).toThrow("INVALID_FRAME");
  });
});
