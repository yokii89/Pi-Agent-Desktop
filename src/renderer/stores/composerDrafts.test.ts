import { describe, expect, it, vi } from "vitest";
import type { PromptDisposition } from "../../shared/ipc";
import { MAX_PROMPT_IMAGES, readPromptImages } from "../../shared/promptImages";
import type { BrowserContextItem } from "../services/browserService";
import { type ComposerImageAttachment, toPiImageContent } from "../utils/imageAttach";
import {
  type ComposerDraft,
  type ComposerDraftContent,
  type ComposerDraftHandle,
  type ComposerDraftPart,
  ComposerDraftStore,
  composerDraftKey,
  MAX_CHAT_ELEMENTS,
  sameComposerContent,
  snapshotComposerDraft,
} from "./composerDrafts";

function save(store: ComposerDraftStore, key: string, text: string): ComposerDraft {
  store.update(key, (draft) => ({ ...draft, content: [{ kind: "text", text }] }));
  return store.get(key);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function saveAttachments(store: ComposerDraftStore, key: string): ComposerDraft {
  store.update(key, (draft) => ({
    ...draft,
    content: [
      ...draft.content,
      { kind: "file", path: "C:/project/src/index.ts" },
      { kind: "slash", name: "skill:review" },
    ],
    fileMentions: [{ path: "C:/project/src/index.ts", displayPath: "src/index.ts" }],
    fileAttachments: [
      {
        id: "file-1",
        name: "notes.md",
        path: "C:/project/notes.md",
        displayPath: "notes.md",
        kind: "file",
      },
    ],
    imageAttachments: [
      {
        id: "image-1",
        name: "screenshot.png",
        mimeType: "image/png",
        width: 1,
        height: 1,
        byteLength: 1,
        data: "AA==",
        previewUrl: "data:image/png;base64,AA==",
      },
    ],
  }));
  return store.get(key);
}

describe("composer drafts", () => {
  it("keeps home and session drafts separate across navigation and project changes", () => {
    const store = new ComposerDraftStore();
    const home = composerDraftKey(null, "C:/project");
    const a = composerDraftKey("a", "C:/project");
    const b = composerDraftKey("b", "C:/project");
    const otherHome = composerDraftKey(null, "D:/other");
    const homeDraft = save(store, home, "首页还未提交\n第二行");
    const aDraft = save(store, a, "会话 A 未提交");
    save(store, b, "会话 B 需要介入");
    save(store, otherHome, "另一项目的草稿");
    expect(store.get(home)).toBe(homeDraft);
    expect(store.get(a)).toBe(aDraft);
    expect(composerDraftKey("a", "D:/other")).toBe(a);
  });

  it("preserves the complete home draft when the process limit rejects a new session", async () => {
    const store = new ComposerDraftStore();
    const key = composerDraftKey(null, "C:/project");
    save(store, key, "  保留原始提示词\n\n以及空行  ");
    const before = saveAttachments(store, key);
    expect(await store.submit(key, async () => null)).toBe(false);
    expect(store.get(key)).toEqual({ ...before, edits: [{ kind: "focus", text: "" }] });
    expect(store.get(key).sending).toBe(false);
  });

  it("preserves the draft and unlocks retry if sending throws", async () => {
    const store = new ComposerDraftStore();
    const before = save(store, "home:", "retry me");
    await expect(
      store.submit("home:", async () => {
        throw new Error("limit reached");
      }),
    ).rejects.toThrow("limit reached");
    expect(store.get("home:")).toEqual({ ...before, edits: [{ kind: "focus", text: "" }] });
    expect(await store.submit("home:", async () => "started")).toBe(true);
    expect(store.get("home:").content).toEqual([]);
  });

  it.each<PromptDisposition>(["started", "queued", "handled"])(
    "clears the composer before sending and keeps the full snapshot for %s",
    async (disposition) => {
      const store = new ComposerDraftStore();
      save(store, "session:a", "发送的正文");
      const before = saveAttachments(store, "session:a");
      const pending = deferred<PromptDisposition | null>();
      const send = vi.fn((submitted: ComposerDraftContent) => {
        expect(submitted).toEqual(snapshotComposerDraft(before));
        expect(store.get("session:a").content).toEqual([]);
        expect(store.get("session:a").fileMentions).toEqual([]);
        expect(store.get("session:a").imageAttachments).toEqual([]);
        expect(store.get("session:a").fileAttachments).toEqual([]);
        return pending.promise;
      });
      const sent = store.submit("session:a", send);
      expect(send).toHaveBeenCalledTimes(1);
      expect(store.get("session:a").content).toEqual([]);
      expect(store.get("session:a").sending).toBe(true);
      pending.resolve(disposition);
      expect(await sent).toBe(true);
      expect(store.get("session:a")).toEqual({
        content: [],
        fileMentions: [],
        imageAttachments: [],
        fileAttachments: [],
        chatElements: [],
        edits: [],
        sending: false,
        pendingAttachments: 0,
      });
    },
  );

  it("does not let a delayed receipt erase another session or a newer home draft", async () => {
    const store = new ComposerDraftStore();
    save(store, "home:", "first message");
    const pending = deferred<PromptDisposition | null>();
    const sent = store.submit("home:", () => pending.promise);
    const other = save(store, "session:b", "intervene here");
    save(store, "home:", "new draft typed while starting");
    pending.resolve("started");
    await sent;
    expect(store.get("session:b")).toBe(other);
    expect(store.get("home:").content).toEqual([
      { kind: "text", text: "new draft typed while starting" },
    ]);
    expect(store.get("home:").sending).toBe(false);
  });

  it("protects attachments added while a send is pending", async () => {
    const store = new ComposerDraftStore();
    save(store, "session:a", "original");
    const pending = deferred<PromptDisposition | null>();
    const sent = store.submit("session:a", () => pending.promise);
    const newer = saveAttachments(store, "session:a");
    pending.resolve("queued");
    await sent;
    expect(store.get("session:a")).toEqual({ ...newer, sending: false });
  });

  it.each(["rejected", "thrown"])(
    "merges a %s send back without replacing newer text or attachments",
    async (failure) => {
      const store = new ComposerDraftStore();
      const draft = store.bind("session:a");
      save(store, "session:a", "original prompt");
      const original = saveAttachments(store, "session:a");
      const other = save(store, "session:b", "another session");
      const receipt = deferred<PromptDisposition | null>();
      const sending = draft.submit(() => receipt.promise);
      save(store, "session:a", "new draft");
      const newerImage = imageAttachment("newer");
      draft.update((current) => ({ ...current, imageAttachments: [newerImage] }));

      if (failure === "thrown") {
        const rejected = expect(sending).rejects.toThrow("send failed");
        receipt.reject(new Error("send failed"));
        await rejected;
      } else {
        receipt.resolve(null);
        expect(await sending).toBe(false);
      }

      expect(draft.getSnapshot().content).toEqual([
        { kind: "text", text: "new draft" },
        { kind: "text", text: "\n\n" },
        ...original.content,
      ]);
      expect(draft.getSnapshot().imageAttachments).toEqual([
        newerImage,
        ...original.imageAttachments,
      ]);
      expect(draft.getSnapshot().fileMentions).toEqual(original.fileMentions);
      expect(draft.getSnapshot().fileAttachments).toEqual(original.fileAttachments);
      expect(draft.getSnapshot().sending).toBe(false);
      expect(store.get("session:b")).toBe(other);
      expect(await draft.submit(async () => "started")).toBe(true);
    },
  );

  it("restores a failed startup to its migrated draft when the home key is reused", async () => {
    const store = new ComposerDraftStore();
    save(store, "home:", "first task");
    const owner = store.bind("home:");
    const receipt = deferred<PromptDisposition | null>();
    const sending = owner.submit(async () => {
      expect(store.move("home:", "session:first", owner)).toBe(true);
      await receipt.promise;
      expect(store.move("session:first", "home:", owner)).toBe(false);
      return null;
    });
    const nextHome = save(store, "home:", "next task");
    owner.setContent([{ kind: "text", text: "follow up while starting" }]);
    receipt.resolve(null);
    expect(await sending).toBe(false);
    expect(store.bind("session:first")).toBe(owner);
    expect(owner.getSnapshot().content).toEqual([
      { kind: "text", text: "follow up while starting" },
      { kind: "text", text: "\n\n" },
      { kind: "text", text: "first task" },
    ]);
    expect(store.get("home:")).toBe(nextHome);
  });

  it("keeps pending quote edits separate from the submitted snapshot", async () => {
    const store = new ComposerDraftStore();
    save(store, "session:a", "prompt");
    const draft = store.bind("session:a");
    draft.enqueue({ kind: "quote", text: "quote waiting for the composer" });
    await draft.submit(async (submitted) => {
      expect(submitted.content).toEqual([{ kind: "text", text: "prompt" }]);
      return "started";
    });
    expect(draft.takeEdits()).toEqual([{ kind: "quote", text: "quote waiting for the composer" }]);
  });

  it("deduplicates sends even when the input unmounts and remounts", async () => {
    const store = new ComposerDraftStore();
    save(store, "home:", "send once");
    const pending = deferred<PromptDisposition | null>();
    const send = vi.fn(() => pending.promise);
    const first = store.submit("home:", send);
    expect(await store.submit("home:", send)).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    pending.resolve("started");
    await first;
  });

  it("migrates the draft and its in-flight receipt when a bucket gets its authoritative id", async () => {
    const store = new ComposerDraftStore();
    save(store, "session:temporary", "do not lose me");
    const pending = deferred<PromptDisposition | null>();
    const sent = store.submit("session:temporary", () => pending.promise);
    store.move("session:temporary", "session:real");
    store.move("session:real", "session:final");
    expect(store.get("session:final").content).toEqual([]);
    save(store, "session:final", "new input after migration");
    pending.resolve("started");
    await sent;
    expect(store.get("session:final").content).toEqual([
      { kind: "text", text: "new input after migration" },
    ]);
    expect(store.get("session:final").sending).toBe(false);
  });

  it("retains a newer authoritative draft when remapping an older bucket", () => {
    const store = new ComposerDraftStore();
    save(store, "session:temporary", "old draft");
    const newer = save(store, "session:real", "newer draft");
    store.move("session:temporary", "session:real");
    expect(store.get("session:real")).toBe(newer);
  });

  it("keeps both drafts reachable when a failed home send cannot reclaim the occupied home key", () => {
    const store = new ComposerDraftStore();
    const original = save(store, "home:C:/project", "first task");
    const originalHandle = store.bind("home:C:/project");
    expect(store.move("home:C:/project", "session:first", originalHandle)).toBe(true);

    const nextTask = save(store, "home:C:/project", "next task");
    expect(store.move("session:first", "home:C:/project", originalHandle)).toBe(false);
    expect(store.get("home:C:/project")).toBe(nextTask);
    expect(store.get("session:first")).toBe(original);
  });

  it("keeps snapshot identity stable until content changes and supports unsubscription", () => {
    const store = new ComposerDraftStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    const before = store.get("home:");
    expect(store.get("home:")).toBe(before);
    store.update("home:", (current) => current);
    expect(listener).not.toHaveBeenCalled();
    save(store, "home:", "draft");
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    save(store, "home:", "new draft");
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

function contextItem(id: string): BrowserContextItem {
  return {
    id,
    kind: "element",
    url: "http://localhost:3000",
    at: 1,
    tag: "div",
    selector: "#example",
    label: "example",
    outerHTML: "<div>Example</div>",
    textSummary: "Example",
    a11y: null,
    rect: null,
    viewport: { width: 800, height: 600 },
    styles: "",
    screenshot: null,
    attached: false,
    stale: false,
  };
}

describe("draft ownership across startup and asynchronous work", () => {
  it("keeps explicit startup on the home draft and migrates the same object only on submission", () => {
    const store = new ComposerDraftStore();
    save(store, "home:", "draft before opening / or changing model");
    const original = store.bind("home:");
    expect(composerDraftKey("warmed", null, "empty")).toBe("home:");
    expect(store.bind(composerDraftKey("warmed", null, "empty"))).toBe(original);
    expect(store.bind(composerDraftKey(null, null))).toBe(original);
    store.move("home:", "session:warmed", original);
    expect(store.bind("session:warmed")).toBe(original);
    expect(store.bind("home:")).not.toBe(original);
    save(store, "home:", "next task");
    original.enqueue({ kind: "text", text: "late result for the warmed session" });
    expect(store.get("home:").edits).toEqual([]);
    expect(store.get("session:warmed").edits).toHaveLength(1);
  });

  it("does not let an old home send clear or unlock a new home send", async () => {
    const store = new ComposerDraftStore();
    save(store, "home:", "first task");
    const firstResponse = deferred<PromptDisposition | null>();
    const first = store.submit("home:", () => firstResponse.promise);
    store.move("home:", "session:first");
    save(store, "home:", "second task");
    const secondResponse = deferred<PromptDisposition | null>();
    const second = store.submit("home:", () => secondResponse.promise);
    firstResponse.resolve("started");
    await first;
    expect(store.get("home:").sending).toBe(true);
    expect(store.get("home:").content).toEqual([]);
    expect(await store.submit("home:", async () => "started")).toBe(false);
    secondResponse.resolve(null);
    await second;
    expect(store.get("home:").content).toEqual([{ kind: "text", text: "second task" }]);
    expect(store.get("home:").sending).toBe(false);
  });

  it("does not let a remap collision unlock an authoritative session's pending send", async () => {
    const store = new ComposerDraftStore();
    save(store, "session:temporary", "old");
    const oldResponse = deferred<PromptDisposition | null>();
    const oldSend = store.submit("session:temporary", () => oldResponse.promise);
    save(store, "session:real", "new");
    const currentResponse = deferred<PromptDisposition | null>();
    const currentSend = store.submit("session:real", () => currentResponse.promise);
    store.move("session:temporary", "session:real");
    oldResponse.resolve("started");
    await oldSend;
    expect(store.get("session:real").sending).toBe(true);
    expect(await store.submit("session:real", async () => "queued")).toBe(false);
    currentResponse.resolve(null);
    await currentSend;
  });

  it("does not migrate a new home draft when a late startup belongs to a previous one", () => {
    const store = new ComposerDraftStore();
    const old = store.bind("home:");
    store.move("home:", "session:first");
    const newer = store.bind("home:");
    save(store, "home:", "keep this in home");
    store.move("home:", "session:late", old);
    expect(store.bind("home:")).toBe(newer);
    expect(store.get("home:").content).toEqual([{ kind: "text", text: "keep this in home" }]);
    expect(store.get("session:late").content).toEqual([]);
  });

  it("queues every quote and recovered message in its own session, consuming only once", () => {
    const store = new ComposerDraftStore();
    const a = store.bind("session:a");
    a.enqueue({ kind: "text", text: "first recovered message" });
    a.enqueue({ kind: "text", text: "second recovered message" });
    a.enqueue({ kind: "quote", text: "selected quote" });
    store.bind("session:b").enqueue({ kind: "quote", text: "quote for B" });
    expect(a.takeEdits().map((edit) => edit.text)).toEqual([
      "first recovered message",
      "second recovered message",
      "selected quote",
    ]);
    expect(a.takeEdits()).toEqual([]);
    expect(store.get("session:b").edits).toEqual([{ kind: "quote", text: "quote for B" }]);
  });

  it("delivers focus without text while ignoring empty content edits", () => {
    const store = new ComposerDraftStore();
    const draft = store.bind("session:original");
    draft.enqueue({ kind: "text", text: "  " });
    draft.enqueue({ kind: "quote", text: "" });
    draft.enqueue({ kind: "focus", text: "" });
    expect(draft.takeEdits()).toEqual([{ kind: "focus", text: "" }]);
    expect(draft.takeEdits()).toEqual([]);
    expect(store.get("session:other").edits).toEqual([]);
  });

  it("keeps a quote that arrives while the previous prompt is being accepted", async () => {
    const store = new ComposerDraftStore();
    const a = store.bind("session:a");
    save(store, "session:a", "prompt");
    const response = deferred<PromptDisposition | null>();
    const send = a.submit(() => response.promise);
    a.enqueue({ kind: "quote", text: "new quote" });
    response.resolve("started");
    await send;
    expect(a.takeEdits()).toEqual([{ kind: "quote", text: "new quote" }]);
  });
});

describe("browser context belongs to its draft", () => {
  it("isolates elements and clears only the draft accepted by pi", async () => {
    const store = new ComposerDraftStore();
    const a = store.bind("session:a");
    const b = store.bind("session:b");
    a.addChatElement(contextItem("same-node"));
    b.addChatElement(contextItem("same-node"));
    expect(await a.submit(async () => "started")).toBe(true);
    expect(a.getSnapshot().chatElements).toEqual([]);
    expect(b.getSnapshot().chatElements).toHaveLength(1);
  });

  it("restores submitted browser references as stale after navigation during startup", async () => {
    const store = new ComposerDraftStore();
    const draft = store.bind("home:");
    draft.addChatElement(contextItem("submitted"));
    draft.setContent([{ kind: "element", id: "submitted" }]);
    const receipt = deferred<PromptDisposition | null>();
    const sending = draft.submit((submitted) => {
      expect(submitted.chatElements[0].stale).toBe(false);
      expect(draft.getSnapshot().chatElements).toEqual([]);
      return receipt.promise;
    });
    store.move("home:", "session:a", draft);
    store.markChatElementsStale();
    draft.addChatElement(contextItem("newer"));
    receipt.resolve(null);
    expect(await sending).toBe(false);
    expect(draft.getSnapshot().chatElements.map((item) => [item.id, item.stale])).toEqual([
      ["newer", false],
      ["submitted", true],
    ]);
  });

  it("removes only its own chips and keeps the existing attachment cap", () => {
    const store = new ComposerDraftStore();
    const draft = store.bind("session:a");
    for (let index = 0; index <= MAX_CHAT_ELEMENTS; index += 1) {
      draft.addChatElement(contextItem(`node-${index}`));
    }
    expect(draft.getSnapshot().chatElements).toHaveLength(MAX_CHAT_ELEMENTS);
    expect(draft.getSnapshot().chatElements[0].id).toBe("node-1");
    const before = draft.getSnapshot();
    draft.addChatElement(contextItem("node-1"));
    draft.removeChatElement("not-present");
    expect(draft.getSnapshot()).toBe(before);
    draft.update((current) => ({ ...current, content: [{ kind: "element", id: "node-1" }] }));
    draft.removeChatElement("node-1");
    expect(draft.getSnapshot().content).toEqual([]);
  });

  it("marks inactive drafts stale after navigation without duplicating or dropping elements", () => {
    const store = new ComposerDraftStore();
    store.bind("session:a").addChatElement(contextItem("a"));
    store.bind("session:b").addChatElement(contextItem("b"));
    store.markChatElementsStale();
    expect(store.get("session:a").chatElements[0].stale).toBe(true);
    expect(store.get("session:b").chatElements[0].stale).toBe(true);
    const before = store.get("session:b");
    store.markChatElementsStale();
    expect(store.get("session:b")).toBe(before);
  });
});

describe("recovered attachment boundaries", () => {
  it("keeps every recovered image when merged drafts exceed the single-message send limit", async () => {
    const store = new ComposerDraftStore();
    const draft = store.bind("session:a");
    const sample = saveAttachments(store, "session:a").imageAttachments[0];
    draft.update((current) => ({
      ...current,
      imageAttachments: Array.from({ length: MAX_PROMPT_IMAGES }, (_, index) => ({
        ...sample,
        id: `current-${index}`,
      })),
    }));
    draft.restore({
      content: [{ kind: "text", text: "recovered" }],
      fileMentions: [],
      imageAttachments: [{ ...sample, id: "recovered" }],
      fileAttachments: [],
      chatElements: [],
    });
    const recovered = draft.getSnapshot().imageAttachments;
    expect(recovered).toHaveLength(MAX_PROMPT_IMAGES + 1);
    await expect(
      draft.submit(async (submitted) => {
        readPromptImages(submitted.imageAttachments.map(toPiImageContent));
        return "queued";
      }),
    ).rejects.toThrow();
    expect(draft.getSnapshot().imageAttachments).toEqual(recovered);
    expect(draft.getSnapshot().sending).toBe(false);
    draft.update((current) => ({
      ...current,
      imageAttachments: current.imageAttachments.slice(1),
    }));
    expect(await draft.submit(async () => "queued")).toBe(true);
    expect(draft.getSnapshot().imageAttachments).toEqual([]);
  });

  it("marks recovered browser references stale after navigation while the draft was queued", async () => {
    const store = new ComposerDraftStore();
    const draft = store.bind("session:a");
    draft.addChatElement(contextItem("element"));
    const captured = draft.capture();
    expect(await draft.submit(async () => "queued")).toBe(true);
    store.markChatElementsStale();
    // Queue conversion replaces the content object while retaining attachment identities.
    draft.restore({ ...captured, content: [{ kind: "element", id: "element" }] });
    expect(draft.getSnapshot().chatElements[0].stale).toBe(true);
    expect(captured.chatElements[0].stale).toBe(false);
    expect(draft.getSnapshot().content).toEqual([{ kind: "element", id: "element" }]);
  });

  it("retains browser freshness without navigation and after a draft is remapped", async () => {
    const store = new ComposerDraftStore();
    const draft = store.bind("session:temporary");
    draft.addChatElement(contextItem("element"));
    const captured = draft.capture();
    expect(await draft.submit(async () => "queued")).toBe(true);
    store.move("session:temporary", "session:real", draft);
    draft.restore(captured);
    expect(draft.getSnapshot().chatElements[0].stale).toBe(false);
    const recaptured = draft.capture();
    expect(await draft.submit(async () => "queued")).toBe(true);
    store.markChatElementsStale();
    draft.restore(recaptured);
    expect(store.get("session:real").chatElements[0].stale).toBe(true);
  });
});

describe("native undo reference reconciliation", () => {
  const mention = {
    path: "C:/project/example.ts",
    displayPath: "example.ts",
    kind: "file" as const,
  };
  const content: ComposerDraftPart[] = [
    { kind: "text", text: "inspect " },
    { kind: "file", path: mention.path },
    { kind: "element", id: "picked" },
  ];

  function seed(draft: ComposerDraftHandle): void {
    draft.update((current) => ({
      ...current,
      content,
      fileMentions: [mention],
      chatElements: [{ ...contextItem("picked"), attached: true }],
    }));
  }

  function removeInline(draft: ComposerDraftHandle): void {
    // Composer.onInput removes missing browser elements before reporting the DOM content.
    draft.removeChatElement("picked");
    draft.setContent([{ kind: "text", text: "inspect " }]);
  }

  it("shares file metadata until the last occurrence is deleted and restores both on undo", () => {
    const store = new ComposerDraftStore();
    const draft = store.bind("session:a");
    const chip = { kind: "file", path: mention.path } as const;
    const first: ComposerDraftPart[] = [{ kind: "text", text: "查看 " }, chip];
    const both: ComposerDraftPart[] = [...first, { kind: "text", text: "，帮我修改 " }, chip];
    draft.setContent(first, mention);
    draft.setContent(both, { ...mention });
    expect(store.bind("session:a").capture()).toMatchObject({
      content: both,
      fileMentions: [mention],
    });
    draft.setContent(first);
    expect(draft.capture()).toMatchObject({ content: first, fileMentions: [mention] });
    draft.setContent([]);
    expect(draft.capture().fileMentions).toEqual([]);
    draft.setContent(both);
    expect(draft.capture()).toMatchObject({ content: both, fileMentions: [mention] });
  });

  it("restores file and element metadata on undo for both remount and immediate send", async () => {
    const store = new ComposerDraftStore();
    const draft = store.bind("session:a");
    seed(draft);
    const element = draft.getSnapshot().chatElements[0];
    removeInline(draft);
    expect(draft.getSnapshot().fileMentions).toEqual([]);
    expect(draft.getSnapshot().chatElements).toEqual([]);

    draft.setContent(content);
    const remounted = store.bind("session:a");
    expect(remounted.getSnapshot().content).toEqual(content);
    expect(remounted.getSnapshot().fileMentions).toEqual([mention]);
    expect(remounted.getSnapshot().chatElements).toEqual([element]);
    const send = vi.fn(async (captured: ComposerDraftContent) => {
      expect(captured.fileMentions).toEqual([mention]);
      expect(captured.chatElements).toEqual([element]);
      return "started" as const;
    });
    expect(await remounted.submit(send)).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("keeps redo deleted, supports another undo and does not duplicate metadata", () => {
    const draft = new ComposerDraftStore().bind("session:a");
    seed(draft);
    removeInline(draft);
    draft.setContent(content);
    const restored = draft.getSnapshot();
    draft.setContent(structuredClone(content));
    expect(draft.getSnapshot()).toBe(restored);
    removeInline(draft);
    expect(draft.capture().fileMentions).toEqual([]);
    expect(draft.capture().chatElements).toEqual([]);
    draft.setContent(content);
    expect(draft.capture().fileMentions).toEqual([mention]);
    expect(draft.capture().chatElements).toHaveLength(1);
  });

  it("preserves reference array identities while typing so browser subscribers stay isolated", () => {
    const draft = new ComposerDraftStore().bind("session:a");
    seed(draft);
    const before = draft.getSnapshot();
    draft.setContent([...content, { kind: "text", text: "more typing" }]);
    expect(draft.getSnapshot().fileMentions).toBe(before.fileMentions);
    expect(draft.getSnapshot().chatElements).toBe(before.chatElements);
  });

  it("does not resurrect explicit removals without a chip returning to DOM", () => {
    const draft = new ComposerDraftStore().bind("session:a");
    seed(draft);
    removeInline(draft);
    draft.setContent([{ kind: "text", text: `inspect @${mention.path} picked` }]);
    draft.enqueue({ kind: "quote", text: "a later quote" });
    expect(draft.capture().fileMentions).toEqual([]);
    expect(draft.capture().chatElements).toEqual([]);
  });

  it("reconciles identical content if another update removed its metadata", () => {
    const draft = new ComposerDraftStore().bind("session:a");
    seed(draft);
    draft.update((current) => ({ ...current, fileMentions: [], chatElements: [] }));
    draft.setContent(content);
    expect(draft.capture().fileMentions).toEqual([mention]);
    expect(draft.capture().chatElements).toHaveLength(1);
  });

  it("marks an undone element stale when navigation occurred while it was deleted", () => {
    const store = new ComposerDraftStore();
    const draft = store.bind("session:a");
    seed(draft);
    const original = draft.getSnapshot().chatElements[0];
    removeInline(draft);
    store.markChatElementsStale();
    store.markChatElementsStale();
    draft.setContent(content);
    expect(draft.capture().chatElements[0]).toEqual({ ...original, stale: true });
    expect(original.stale).toBe(false);
    removeInline(draft);
    draft.setContent(content);
    expect(draft.capture().chatElements[0].stale).toBe(true);
  });

  it("retains stale metadata if navigation happened before deletion", () => {
    const store = new ComposerDraftStore();
    const draft = store.bind("session:a");
    seed(draft);
    store.markChatElementsStale();
    removeInline(draft);
    draft.setContent(content);
    expect(draft.capture().chatElements[0].stale).toBe(true);
  });

  it("only recognizes real metadata in its own draft, including after home migration", () => {
    const store = new ComposerDraftStore();
    const draft = store.bind("home:C:/project");
    seed(draft);
    removeInline(draft);
    store.move("home:C:/project", "session:a", draft);
    const other = store.bind("home:C:/project");
    other.setContent(content);
    expect(other.capture().fileMentions).toEqual([]);
    expect(other.capture().chatElements).toEqual([]);
    store.bind("session:a").setContent(content);
    expect(draft.capture().fileMentions).toEqual([mention]);
    expect(draft.capture().chatElements).toHaveLength(1);
  });

  it("does not manufacture references from unknown chip ids or paths", () => {
    const draft = new ComposerDraftStore().bind("session:a");
    seed(draft);
    removeInline(draft);
    draft.setContent([
      { kind: "file", path: "C:/unseen.ts" },
      { kind: "element", id: "unseen" },
    ]);
    expect(draft.capture().fileMentions).toEqual([]);
    expect(draft.capture().chatElements).toEqual([]);
  });

  it("preserves the newer draft's undo references when an earlier send succeeds", async () => {
    const draft = new ComposerDraftStore().bind("session:a");
    draft.setContent([{ kind: "text", text: "submitted" }]);
    const receipt = deferred<PromptDisposition | null>();
    const sending = draft.submit(() => receipt.promise);
    seed(draft);
    removeInline(draft);
    receipt.resolve("started");
    expect(await sending).toBe(true);
    draft.setContent(content);
    expect(draft.capture().fileMentions).toEqual([mention]);
    expect(draft.capture().chatElements).toHaveLength(1);
  });

  it("forgets undo metadata after accepted clearing but keeps rejected draft history", async () => {
    const draft = new ComposerDraftStore().bind("session:a");
    seed(draft);
    removeInline(draft);
    expect(await draft.submit(async () => null)).toBe(false);
    draft.setContent(content);
    expect(draft.capture().fileMentions).toEqual([mention]);
    expect(draft.capture().chatElements).toHaveLength(1);
    expect(await draft.submit(async () => "queued")).toBe(true);
    draft.setContent(content);
    expect(draft.capture().fileMentions).toEqual([]);
    expect(draft.capture().chatElements).toEqual([]);
  });
});

function imageAttachment(id: string): ComposerImageAttachment {
  return {
    id,
    name: `${id}.png`,
    mimeType: "image/png",
    width: 1,
    height: 1,
    byteLength: 1,
    data: "AA==",
    previewUrl: "data:image/png;base64,AA==",
  };
}

describe("pending attachments belong to their initiating draft", () => {
  it("locks send before the first await and permits a complete, single retry after decoding", async () => {
    const store = new ComposerDraftStore();
    const draft = store.bind("session:a");
    save(store, "session:a", "body pasted before image");
    const decoding = deferred<ComposerImageAttachment>();
    const processing = draft.processAttachments(async () => {
      const image = await decoding.promise;
      draft.update((current) => ({ ...current, imageAttachments: [image] }));
    });
    const send = vi.fn(async () => "started" as const);
    expect(draft.getSnapshot().pendingAttachments).toBe(1);
    expect(await draft.submit(send)).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(draft.getSnapshot().sending).toBe(false);
    decoding.resolve(imageAttachment("pasted"));
    await processing;
    expect(draft.getSnapshot().pendingAttachments).toBe(0);
    expect(draft.capture().imageAttachments.map((image) => image.id)).toEqual(["pasted"]);

    const accepted = deferred<PromptDisposition | null>();
    const completeSend = vi.fn((_submitted: ComposerDraftContent) => accepted.promise);
    const sending = draft.submit(completeSend);
    expect(await draft.submit(completeSend)).toBe(false);
    expect(draft.capture().imageAttachments).toEqual([]);
    expect(completeSend.mock.calls[0][0].imageAttachments).toHaveLength(1);
    accepted.resolve("started");
    expect(await sending).toBe(true);
    expect(completeSend).toHaveBeenCalledTimes(1);
    expect(draft.getSnapshot().imageAttachments).toEqual([]);
    expect(draft.getSnapshot().pendingAttachments).toBe(0);
  });

  it("keeps the lock across overlapping batches and releases it after rejection", async () => {
    const draft = new ComposerDraftStore().bind("session:a");
    const first = deferred<void>();
    const second = deferred<void>();
    const batchA = draft.processAttachments(() => first.promise);
    const batchB = draft.processAttachments(() => second.promise);
    const rejected = expect(batchB).rejects.toThrow("decode failed");
    expect(draft.getSnapshot().pendingAttachments).toBe(2);
    first.resolve();
    await batchA;
    expect(draft.getSnapshot().pendingAttachments).toBe(1);
    expect(await draft.submit(async () => "started")).toBe(false);
    second.reject(new Error("decode failed"));
    await rejected;
    expect(draft.getSnapshot().pendingAttachments).toBe(0);
    expect(await draft.submit(async () => "started")).toBe(true);
  });

  it("releases the lock for early returns and synchronous failures", async () => {
    const draft = new ComposerDraftStore().bind("session:a");
    expect(await draft.processAttachments(async () => false)).toBe(false);
    expect(draft.getSnapshot().pendingAttachments).toBe(0);
    await expect(
      draft.processAttachments(() => {
        throw new Error("canvas unavailable");
      }),
    ).rejects.toThrow("canvas unavailable");
    expect(draft.getSnapshot().pendingAttachments).toBe(0);
    expect(await draft.submit(async () => "queued")).toBe(true);
  });

  it("survives remount and migration without locking or attaching to another draft", async () => {
    const store = new ComposerDraftStore();
    const original = store.bind("home:");
    const decode = deferred<ComposerImageAttachment>();
    const processing = original.processAttachments(async () => {
      const image = await decode.promise;
      original.update((draft) => ({ ...draft, imageAttachments: [image] }));
    });
    expect(store.move("home:", "session:a", original)).toBe(true);
    const remounted = store.bind("session:a");
    const nextHome = store.bind("home:");
    save(store, "home:", "next task");
    expect(remounted.getSnapshot().pendingAttachments).toBe(1);
    expect(nextHome.getSnapshot().pendingAttachments).toBe(0);
    expect(await remounted.submit(async () => "started")).toBe(false);
    expect(await nextHome.submit(async () => "started")).toBe(true);
    decode.resolve(imageAttachment("original"));
    await processing;
    expect(remounted.capture().imageAttachments[0].id).toBe("original");
    expect(nextHome.capture().imageAttachments).toEqual([]);
    expect(nextHome.getSnapshot().pendingAttachments).toBe(0);
  });

  it("restores failed attachments without releasing a newer decoding batch", async () => {
    const draft = new ComposerDraftStore().bind("session:a");
    const original = imageAttachment("original");
    draft.update((current) => ({ ...current, imageAttachments: [original] }));
    const receipt = deferred<PromptDisposition | null>();
    const sending = draft.submit(() => receipt.promise);
    const decode = deferred<ComposerImageAttachment>();
    const processing = draft.processAttachments(async () => {
      const image = await decode.promise;
      draft.update((current) => ({
        ...current,
        imageAttachments: [...current.imageAttachments, image],
      }));
    });
    receipt.resolve(null);
    expect(await sending).toBe(false);
    expect(draft.getSnapshot().imageAttachments).toEqual([original]);
    expect(draft.getSnapshot().pendingAttachments).toBe(1);
    decode.resolve(imageAttachment("newer"));
    await processing;
    expect(draft.getSnapshot().imageAttachments.map((image) => image.id)).toEqual([
      "original",
      "newer",
    ]);
    expect(draft.getSnapshot().pendingAttachments).toBe(0);
  });

  it("preserves attachments begun after a send started while retaining acceptance semantics", async () => {
    const store = new ComposerDraftStore();
    const draft = store.bind("session:a");
    save(store, "session:a", "already being sent");
    const receipt = deferred<PromptDisposition | null>();
    const sending = draft.submit(() => receipt.promise);
    const decode = deferred<ComposerImageAttachment>();
    const processing = draft.processAttachments(async () => {
      const image = await decode.promise;
      draft.update((current) => ({ ...current, imageAttachments: [image] }));
    });
    receipt.resolve("queued");
    expect(await sending).toBe(true);
    expect(draft.getSnapshot().sending).toBe(false);
    expect(draft.getSnapshot().pendingAttachments).toBe(1);
    decode.resolve(imageAttachment("new"));
    await processing;
    expect(draft.capture().imageAttachments[0].id).toBe("new");
    expect(draft.getSnapshot().pendingAttachments).toBe(0);
  });
});

describe("sameComposerContent", () => {
  it("compares text, whitespace, inline chip identities and ordering", () => {
    const content: ComposerDraftPart[] = [
      { kind: "text", text: "first\n\n" },
      { kind: "file", path: "C:/index.ts" },
      { kind: "slash", name: "skill:review" },
      { kind: "element", id: "element-1" },
    ];
    expect(sameComposerContent(content, structuredClone(content))).toBe(true);
    for (let index = 0; index < content.length; index += 1) {
      const changed = content.map((part, i) =>
        i === index ? { kind: "text" as const, text: "different" } : part,
      );
      expect(sameComposerContent(content, changed)).toBe(false);
    }
    expect(sameComposerContent(content, [...content].reverse())).toBe(false);
    expect(sameComposerContent(content, content.slice(1))).toBe(false);
  });
});
