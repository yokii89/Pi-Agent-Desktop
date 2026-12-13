import { describe, expect, it } from "vitest";
import type { PiImageContent, PiQueuedMessages, PromptDisposition } from "../../shared/ipc";
import { QueuedImages } from "./queuedImages";

const image = (data: string): PiImageContent[] => [{ type: "image", data, mimeType: "image/png" }];
const snapshot = (followUp: string[], steering: string[] = []): PiQueuedMessages => ({
  steering,
  followUp,
});
const EMPTY = snapshot([]);

function enqueue(queue: QueuedImages, text: string, images: PiImageContent[], texts: string[]) {
  const prompt = queue.beginPrompt(text, "followUp", images);
  const result = queue.update(snapshot(texts));
  queue.finishPrompt(prompt, "queued");
  return result;
}

describe("QueuedImages", () => {
  it("keeps FIFO images for duplicate text and separates queue intents", () => {
    const queue = new QueuedImages();
    const a = queue.beginPrompt("same", "followUp", image("a"));
    const b = queue.beginPrompt("same", "followUp", image("b"));
    const steer = queue.beginPrompt("same", "steer", image("steer"));
    expect(queue.update(snapshot(["same", "same"], ["same"])).imagePayloads).toEqual({
      steering: [image("steer")],
      followUp: [image("a"), image("b")],
    });
    for (const prompt of [a, b, steer]) queue.finishPrompt(prompt, "queued");
    expect(queue.update(snapshot(["same"], ["same"])).imagePayloads?.followUp).toEqual([
      image("b"),
    ]);
    expect(queue.update(EMPTY)).toEqual(EMPTY);
    expect(queue.update(snapshot(["same"]))).toEqual(snapshot(["same"]));
  });

  it("claims images before ack and never reuses a delivered in-flight prompt", () => {
    const queue = new QueuedImages();
    const prompt = queue.beginPrompt("same", "followUp", image("a"));
    expect(queue.update(snapshot(["same"])).imagePayloads?.followUp).toEqual([image("a")]);
    queue.update(EMPTY);
    queue.finishPrompt(prompt, "queued");
    expect(queue.update(snapshot(["same"]))).toEqual(snapshot(["same"]));
  });

  it("handles ack before queue_update", () => {
    const queue = new QueuedImages();
    const prompt = queue.beginPrompt("same", "followUp", image("a"));
    queue.finishPrompt(prompt, "queued");
    expect(queue.update(snapshot(["same"])).imagePayloads?.followUp).toEqual([image("a")]);
  });

  it.each([undefined, "started", "handled"] as const)(
    "removes a failed or %s prompt before the next same-text message",
    (disposition: PromptDisposition | undefined) => {
      const queue = new QueuedImages();
      const prompt = queue.beginPrompt("same", "followUp", image("failed"));
      queue.finishPrompt(prompt, disposition);
      expect(enqueue(queue, "same", image("next"), ["same"]).imagePayloads?.followUp).toEqual([
        image("next"),
      ]);
    },
  );

  it("removes images from a claimed entry when prompt subsequently fails", () => {
    const queue = new QueuedImages();
    const prompt = queue.beginPrompt("same", "followUp", image("failed"));
    queue.update(snapshot(["same"]));
    queue.finishPrompt(prompt);
    expect(queue.update(snapshot(["same"]))).toEqual(snapshot(["same"]));
  });

  it("tracks text-only pending prompts so duplicate text cannot steal a later image", () => {
    const queue = new QueuedImages();
    queue.beginPrompt("same", "followUp");
    queue.beginPrompt("same", "followUp", image("second"));
    expect(queue.update(snapshot(["same", "same"])).imagePayloads?.followUp).toEqual([
      null,
      image("second"),
    ]);
  });

  it("supports the sole pending slash expansion without guessing unknown external images", () => {
    const queue = new QueuedImages();
    queue.beginPrompt("/skill:review", "followUp", image("skill"));
    expect(queue.update(snapshot(["expanded"])).imagePayloads?.followUp).toEqual([image("skill")]);
    expect(queue.update(snapshot(["expanded", "external.png"])).imagePayloads?.followUp).toEqual([
      image("skill"),
      null,
    ]);
  });

  it("does not guess slash expansion when multiple prompts are pending", () => {
    const queue = new QueuedImages();
    queue.beginPrompt("/one", "followUp", image("one"));
    queue.beginPrompt("/two", "followUp", image("two"));
    expect(queue.update(snapshot(["expanded"]))).toEqual(snapshot(["expanded"]));
  });

  it("takes the actual duplicate-text suffix after delivery and clear race", () => {
    const queue = new QueuedImages();
    enqueue(queue, "same", image("first"), ["same"]);
    enqueue(queue, "same", image("second"), ["same", "same"]);
    const clearing = queue.beginClear();
    queue.update(snapshot(["same"]));
    queue.update(EMPTY);
    enqueue(queue, "same", image("newer"), ["same"]);
    expect(queue.finishClear(clearing, snapshot(["same"])).imagePayloads?.followUp).toEqual([
      image("second"),
    ]);
    expect(queue.update(snapshot(["same"])).imagePayloads?.followUp).toEqual([image("newer")]);
  });

  it("takes images when clear receipt precedes the empty queue event", () => {
    const queue = new QueuedImages();
    enqueue(queue, "same", image("first"), ["same"]);
    enqueue(queue, "same", image("second"), ["same", "same"]);
    const clearing = queue.beginClear();
    expect(queue.finishClear(clearing, snapshot(["same"])).imagePayloads?.followUp).toEqual([
      image("second"),
    ]);
    queue.update(EMPTY);
    expect(queue.update(snapshot(["same"]))).toEqual(snapshot(["same"]));
  });

  it("keeps current images after clear failure and releases all process state on reset", () => {
    const queue = new QueuedImages();
    enqueue(queue, "same", image("queued"), ["same"]);
    const clearing = queue.beginClear();
    queue.cancelClear(clearing);
    expect(queue.update(snapshot(["same"])).imagePayloads?.followUp).toEqual([image("queued")]);
    const pending = queue.beginPrompt("pending", "steer", image("pending"));
    const lateClear = queue.beginClear();
    queue.update(EMPTY);
    queue.reset();
    queue.finishPrompt(pending, "queued");
    expect(queue.finishClear(lateClear, snapshot(["same"]))).toEqual(snapshot(["same"]));
    expect(queue.update(snapshot(["same"], ["pending"]))).toEqual(snapshot(["same"], ["pending"]));
  });
});
