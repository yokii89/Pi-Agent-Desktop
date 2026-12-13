import type { ClipboardEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  readUserMessageClipboard: vi.fn(),
  showToast: vi.fn(),
}));
vi.mock("./userMessageClipboard", () => ({
  readUserMessageClipboard: mocks.readUserMessageClipboard,
}));
vi.mock("../stores/uiStore", () => ({ useUiStore: () => ({ showToast: mocks.showToast }) }));
vi.mock("../hooks/useT", () => ({ useT: () => (key: string) => key }));
const { useComposerPaste } = await import("../hooks/useComposerPaste");

const image = new File([new Uint8Array([1, 2, 3])], "image.png", { type: "image/png" });

function pasteEvent(files: File[], text: string, html = ""): ClipboardEvent<HTMLDivElement> {
  return {
    preventDefault: vi.fn(),
    currentTarget: { isContentEditable: true },
    clipboardData: {
      files,
      getData: (type: string) => (type === "text/html" ? html : text),
    },
  } as unknown as ClipboardEvent<HTMLDivElement>;
}

describe("pasting copied user messages", () => {
  const insertText = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.readUserMessageClipboard.mockReturnValue(null);
    vi.stubGlobal("document", { execCommand: insertText });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("restores all rich-text images and text without duplicating the native first image", () => {
    const second = new File(["gif"], "second.gif", { type: "image/gif" });
    const originals = [image, second, image];
    mocks.readUserMessageClipboard.mockReturnValue({
      text: "看看这几张图\n第二行",
      images: originals,
    });
    const onFiles = vi.fn();
    const onImages = vi.fn();
    const { onPaste } = useComposerPaste({ disabled: false, onFiles, onImages });
    const event = pasteEvent([image], "看看这几张图\n第二行", "copied message html");
    onPaste(event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(onFiles).toHaveBeenCalledExactlyOnceWith(originals);
    expect(onImages).not.toHaveBeenCalled();
    expect(insertText).toHaveBeenCalledExactlyOnceWith("insertText", false, "看看这几张图\n第二行");
  });

  it("supports image handlers without a general file handler", () => {
    mocks.readUserMessageClipboard.mockReturnValue({ text: "图文", images: [image] });
    const onImages = vi.fn();
    useComposerPaste({ disabled: false, onImages }).onPaste(pasteEvent([], "图文"));
    expect(onImages).toHaveBeenCalledExactlyOnceWith([image], ["image.png"]);
    expect(insertText).toHaveBeenCalledExactlyOnceWith("insertText", false, "图文");
  });

  it("does not insert image placeholders into an image-only draft", () => {
    mocks.readUserMessageClipboard.mockReturnValue({ text: "", images: [image] });
    const onFiles = vi.fn();
    useComposerPaste({ disabled: false, onFiles }).onPaste(pasteEvent([image], "[图片]"));
    expect(onFiles).toHaveBeenCalledExactlyOnceWith([image]);
    expect(insertText).not.toHaveBeenCalled();
  });

  it("retains plain-text fallback for consumers without attachment handlers", () => {
    mocks.readUserMessageClipboard.mockReturnValue({ text: "", images: [image] });
    useComposerPaste({ disabled: false }).onPaste(pasteEvent([image], "[图片]"));
    expect(insertText).toHaveBeenCalledExactlyOnceWith("insertText", false, "[图片]");
  });

  it("keeps the caption when pasting native images without message HTML", () => {
    const onFiles = vi.fn();
    const onImages = vi.fn();
    const files = [image, new File(["gif"], "second.gif")];
    useComposerPaste({ disabled: false, onFiles, onImages }).onPaste(pasteEvent(files, "图片说明"));
    expect(onFiles).toHaveBeenCalledExactlyOnceWith(files);
    expect(onImages).not.toHaveBeenCalled();
    expect(insertText).toHaveBeenCalledExactlyOnceWith("insertText", false, "图片说明");
  });

  it("does not insert file names when pasting images and ordinary files together", () => {
    const onFiles = vi.fn();
    const files = [image, new File(["file"], "notes.txt", { type: "text/plain" })];
    useComposerPaste({ disabled: false, onFiles }).onPaste(
      pasteEvent(files, "image.png\nnotes.txt"),
    );
    expect(onFiles).toHaveBeenCalledExactlyOnceWith(files);
    expect(insertText).not.toHaveBeenCalled();
  });

  it("keeps ordinary file paste and plain-text paste behavior", () => {
    const onFiles = vi.fn();
    const { onPaste } = useComposerPaste({ disabled: false, onFiles });
    const file = new File(["file"], "notes.txt", { type: "text/plain" });
    onPaste(pasteEvent([file], "notes.txt"));
    expect(onFiles).toHaveBeenCalledExactlyOnceWith([file]);
    expect(insertText).not.toHaveBeenCalled();
    onPaste(pasteEvent([], "普通文字"));
    expect(insertText).toHaveBeenCalledExactlyOnceWith("insertText", false, "普通文字");
  });

  it("does not read or insert clipboard content while disabled", () => {
    const onFiles = vi.fn();
    useComposerPaste({ disabled: true, onFiles }).onPaste(pasteEvent([image], "正文"));
    expect(mocks.readUserMessageClipboard).not.toHaveBeenCalled();
    expect(onFiles).not.toHaveBeenCalled();
    expect(insertText).not.toHaveBeenCalled();
  });
});
