import type { ClockSync, RendererResult, TrialConfig } from "./types";

declare global {
  interface Window {
    prefetchBenchmark: {
      clock(): Promise<number>;
      mark(stage: string, rendererMs: number): void;
      click(x: number, y: number): Promise<void>;
      type(text: string): Promise<void>;
    };
  }
}

/** Serialized into the actual application renderer; no React, store, or IPC is mocked. */
export async function runRendererTrial(config: TrialConfig): Promise<RendererResult> {
  const bridge = window.prefetchBenchmark;
  const marks: Record<string, number> = {};
  const clocks: ClockSync[] = [];
  let stopped = false;
  let hiddenDuringTrial = false;
  let frameCount = 0;
  let maxGapMs = 0;
  let previousFrame = 0;
  const visibility = () => {
    if (document.hidden) hiddenDuringTrial = true;
  };
  document.addEventListener("visibilitychange", visibility);
  const mark = (stage: string) => {
    if (marks[stage] !== undefined) return;
    marks[stage] = performance.now();
    bridge.mark(stage, marks[stage]);
  };
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  function assert(ok: unknown, message: string): asserts ok {
    if (!ok) throw new Error(message);
  }
  const wait = async (test: () => boolean, message: string) => {
    const until = performance.now() + 25000;
    while (!test()) {
      assert(performance.now() < until, message);
      await sleep(8);
    }
  };
  const shown = (element: Element | null): element is HTMLElement => {
    if (!(element instanceof HTMLElement) || !element.isConnected || document.hidden) return false;
    if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = element.getBoundingClientRect();
    if (
      r.width < 1 ||
      r.height < 1 ||
      r.bottom <= 0 ||
      r.top >= innerHeight ||
      r.right <= 0 ||
      r.left >= innerWidth
    )
      return false;
    const x = Math.max(0, Math.min(innerWidth - 1, r.left + r.width / 2));
    const y = Math.max(0, Math.min(innerHeight - 1, r.top + r.height / 2));
    const top = document.elementFromPoint(x, y);
    return top === element || (top !== null && element.contains(top));
  };
  const contentShown = (root: Element, marker: string): boolean => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const index = node.textContent?.indexOf(marker) ?? -1;
      if (index < 0 || !shown(node.parentElement)) continue;
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + marker.length);
      const rect = range.getBoundingClientRect();
      const top = document.elementFromPoint(
        rect.left + Math.min(rect.width / 2, 40),
        rect.top + rect.height / 2,
      );
      if (rect.height > 0 && top && node.parentElement?.contains(top)) return true;
    }
    return false;
  };
  const click = async (element: HTMLElement) => {
    assert(shown(element), "Click target is not visible");
    const r = element.getBoundingClientRect();
    await bridge.click(r.left + r.width / 2, r.top + r.height / 2);
  };
  const navigationButton = (text: string) =>
    Array.from(document.querySelectorAll<HTMLButtonElement>("nav button")).find(
      (button) => button.textContent?.trim() === text,
    );
  const input = () =>
    document.querySelector<HTMLElement>('[role="textbox"][contenteditable="true"]');
  const sendButton = () => document.querySelector<HTMLButtonElement>('button[aria-label="Send"]');
  const synchronize = async () => {
    const samples: ClockSync[] = [];
    for (let i = 0; i < 9; i++) {
      const start = performance.now();
      const mainMs = await bridge.clock();
      const end = performance.now();
      samples.push({
        rendererMs: (start + end) / 2,
        offsetMs: mainMs - (start + end) / 2,
        // Chromium's non-isolated performance clock is quantized; zero observed RTT is not zero error.
        uncertaintyMs: (end - start) / 2 + 0.1,
      });
    }
    samples.sort((a, b) => a.uncertaintyMs - b.uncertaintyMs);
    clocks.push(samples[0]);
  };
  const pendingPaint = new Set<string>();
  const afterPaint = (stage: string, predicate: () => boolean) => {
    if (marks[stage] !== undefined || pendingPaint.has(stage) || !predicate()) return;
    pendingPaint.add(stage);
    // A stable DOM must survive a frame and a post-frame task. DOM commit alone is insufficient.
    requestAnimationFrame(() =>
      setTimeout(() => {
        pendingPaint.delete(stage);
        if (!stopped && predicate()) mark(stage);
      }, 0),
    );
  };
  try {
    await wait(
      () => !!navigationButton("MCP servers") && shown(input()),
      "Application did not become interactive",
    );
    await click(navigationButton("MCP servers") as HTMLElement);
    await wait(() => input() === null, "Navigation did not leave the conversation page");
    if (config.scenario === "history") {
      const tasks = navigationButton("Tasks");
      assert(tasks, "History section is missing");
      await click(tasks);
      await wait(
        () => shown(navigationButton("Historical question 0") ?? null),
        "History row is not visible",
      );
    }
    await synchronize();
    const historicIds = new Set<string>();
    let assistant: HTMLElement | null = null;
    let expansionPending = false;
    let expansionAttempts = 0;
    let lastExpansionMs = -Infinity;
    let previousHeadRect: DOMRect | undefined;
    const scan = (timestamp: number) => {
      if (stopped) return;
      if (marks.open !== undefined) {
        if (previousFrame) maxGapMs = Math.max(maxGapMs, timestamp - previousFrame);
        previousFrame = timestamp;
        frameCount++;
        const composer = input();
        afterPaint("inputUsable", () => shown(composer) && composer.isContentEditable);
      }
      if (marks.send !== undefined) {
        const fresh = Array.from(
          document.querySelectorAll<HTMLElement>('[data-kind="assistant"]'),
        ).filter((element) => !historicIds.has(element.dataset.entryId ?? ""));
        assistant =
          fresh.find(
            (element) =>
              element.textContent?.includes(`ANSWER_${config.id}`) ||
              element.querySelector("section > button[aria-expanded]"),
          ) ?? null;
        if (assistant) {
          const owner = assistant;
          const head = owner.querySelector<HTMLButtonElement>("section > button[aria-expanded]");
          afterPaint("thinkingIndicator", () => shown(head));
          const rect = head?.getBoundingClientRect();
          const stableHead =
            rect &&
            previousHeadRect &&
            Math.abs(rect.top - previousHeadRect.top) < 1 &&
            Math.abs(rect.left - previousHeadRect.left) < 1;
          previousHeadRect = rect;
          if (head?.getAttribute("aria-expanded") === "true") mark("thinkingExpanded");
          if (
            config.thinking === "expand" &&
            head?.getAttribute("aria-expanded") === "false" &&
            shown(head) &&
            stableHead &&
            marks.thinkingIndicator !== undefined &&
            !expansionPending &&
            expansionAttempts < 10 &&
            performance.now() - lastExpansionMs >= 100
          ) {
            expansionPending = true;
            expansionAttempts++;
            lastExpansionMs = performance.now();
            mark("thinkingExpandRequested");
            mark(`thinkingExpandAttempt${expansionAttempts}`);
            // History auto-scroll can move a head while native input crosses IPC. Confirm state
            // on later frames and retry a missed click, as a user would, without DOM .click().
            const attempt = expansionAttempts;
            void click(head)
              .catch(() => mark(`thinkingExpandMissed${attempt}`))
              .finally(() => {
                expansionPending = false;
              });
          }
          afterPaint("visibleThinking", () => contentShown(owner, `THINK_${config.id}`));
          afterPaint("visibleAnswer", () => contentShown(owner, `ANSWER_${config.id}`));
          afterPaint("complete", () => {
            const footer = owner.querySelector("footer");
            const stop = document.querySelector('button[aria-label="Stop"]');
            return (
              shown(footer) &&
              !stop &&
              contentShown(owner, `ANSWER_${config.id}`) &&
              (owner.textContent?.includes("fixed benchmark reply.") ?? false)
            );
          });
        }
      }
      requestAnimationFrame(scan);
    };
    requestAnimationFrame(scan);
    const openTarget =
      config.scenario === "new"
        ? navigationButton("New task")
        : navigationButton("Historical question 0");
    assert(openTarget, "Page open target is missing");
    openTarget.addEventListener("click", () => mark("open"), { once: true, capture: true });
    await click(openTarget);
    await wait(() => marks.inputUsable !== undefined, "Input never became visibly usable");
    if (config.scenario === "history") {
      await wait(
        () =>
          document
            .querySelector('[data-kind="assistant"]')
            ?.textContent?.includes("HISTORICAL_ANSWER") ?? false,
        "History not shown",
      );
      for (const element of document.querySelectorAll<HTMLElement>('[data-kind="assistant"]'))
        historicIds.add(element.dataset.entryId ?? "");
    }
    const hasCaret = () => {
      const composer = input();
      const selection = window.getSelection();
      return !!(
        composer &&
        document.activeElement === composer &&
        selection?.anchorNode &&
        composer.contains(selection.anchorNode)
      );
    };
    for (let attempt = 1; attempt <= 5 && !hasCaret(); attempt++) {
      const composer = input();
      assert(composer, "Missing composer");
      mark(`inputFocusAttempt${attempt}`);
      await click(composer);
      // sendInputEvent acknowledges enqueueing native input, not delivery to the renderer.
      // Wait for the real caret before inserting text; reacquire the element after a miss.
      const deadline = performance.now() + 150;
      while (!hasCaret() && performance.now() < deadline) await sleep(8);
    }
    assert(hasCaret(), "Native click did not focus the composer caret");
    await bridge.type(`PREFETCH_BENCH:${config.id}`);
    await wait(() => !!sendButton() && !sendButton()?.disabled, "Send is not enabled");
    const remaining = marks.open + config.dwellMs - performance.now();
    if (remaining > 0) await sleep(remaining);
    const button = sendButton();
    assert(button, "Send button missing");
    button.addEventListener("click", () => mark("send"), { once: true, capture: true });
    await click(button);
    await wait(() => marks.complete !== undefined, "Current reply never became visibly complete");
    if (config.thinking === "expand")
      await wait(
        () => marks.visibleThinking !== undefined,
        "Expanded thinking content never became visible",
      );
    assert(marks.visibleAnswer !== undefined, "Only user/history/status content was displayed");
    const finalAssistant = document.querySelector<HTMLElement>(
      `[data-entry-id="${(assistant as HTMLElement | null)?.dataset.entryId}"]`,
    );
    assert(finalAssistant, "Current assistant disappeared");
    await synchronize();
    return {
      marks,
      clocks,
      assistantId: finalAssistant.dataset.entryId ?? "",
      historicalAssistantIds: [...historicIds],
      thinkingReason:
        marks.visibleThinking === undefined ? "default-collapsed-content-never-displayed" : null,
      visibleText: finalAssistant.innerText,
      frames: { count: frameCount, maxGapMs },
      hiddenDuringTrial,
    };
  } finally {
    stopped = true;
    document.removeEventListener("visibilitychange", visibility);
  }
}
