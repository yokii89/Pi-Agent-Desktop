import type { ClockSync, RendererResult, TrialConfig, Turn } from "./types";

declare global {
  interface Window {
    sessionStartupCheck: {
      clock(): Promise<number>;
      mark(stage: string, rendererMs: number): void;
      click(x: number, y: number): Promise<void>;
      type(text: string): Promise<void>;
      clear(): Promise<void>;
      check(stage: string): Promise<void>;
    };
  }
}

/** Serialized into the actual application renderer; no React, store, or IPC is mocked. */
export async function runRendererTrial(
  config: TrialConfig & { turn: Turn },
): Promise<RendererResult> {
  const bridge = window.sessionStartupCheck;
  const turn = config.turn;
  const token = `${config.id}_${turn}`;
  const rowTitle =
    config.scenario === "history" ? "Historical question 0" : `SESSION_STARTUP:${config.id}:cold`;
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
    bridge.mark(`${turn}:${stage}`, marks[stage]);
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
    let previous = element.getBoundingClientRect();
    let stable = 0;
    const deadline = performance.now() + 3000;
    while (stable < 3) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const current = element.getBoundingClientRect();
      stable =
        Math.abs(current.left - previous.left) < 0.25 &&
        Math.abs(current.top - previous.top) < 0.25 &&
        Math.abs(current.width - previous.width) < 0.25 &&
        Math.abs(current.height - previous.height) < 0.25
          ? stable + 1
          : 0;
      previous = current;
      assert(performance.now() < deadline && shown(element), "Click target did not settle");
    }
    await bridge.click(previous.left + previous.width / 2, previous.top + previous.height / 2);
  };
  const navigationButton = (text: string) =>
    Array.from(document.querySelectorAll<HTMLButtonElement>("nav button")).find(
      (button) => button.textContent?.trim() === text,
    );
  const historyButton = () =>
    Array.from(document.querySelectorAll<HTMLButtonElement>("nav [data-side-row] button")).find(
      (button) => button.firstElementChild?.textContent?.trim() === rowTitle,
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
    if (turn === "cold") await sleep(config.dwellMs);
    await bridge.check(`${turn}:initial`);
    await click(navigationButton("MCP servers") as HTMLElement);
    await wait(() => input() === null, "Navigation did not leave the conversation page");
    await bridge.check(`${turn}:navigation`);
    if (config.scenario === "history") {
      const tasks = navigationButton("Tasks");
      assert(tasks, "History section is missing");
      if (tasks.getAttribute("aria-expanded") === "false") await click(tasks);
      await wait(() => shown(historyButton() ?? null), "History row is not visible");
    } else if (turn === "reuse") {
      await wait(() => shown(historyButton() ?? null), "New session row disappeared on navigation");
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
        afterPaint("sidebarVisible", () => shown(historyButton() ?? null));
        afterPaint(
          "sidebarSelected",
          () =>
            shown(historyButton() ?? null) &&
            historyButton()?.closest("[data-side-row]")?.getAttribute("data-side-active") ===
              "session",
        );
        const fresh = Array.from(
          document.querySelectorAll<HTMLElement>('[data-kind="assistant"]'),
        ).filter((element) => !historicIds.has(element.dataset.entryId ?? ""));
        assistant =
          fresh.find(
            (element) =>
              element.textContent?.includes(`ANSWER_${token}`) ||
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
          afterPaint("visibleThinking", () => contentShown(owner, `THINK_${token}`));
          afterPaint("visibleAnswer", () => contentShown(owner, `ANSWER_${token}`));
          afterPaint("complete", () => {
            const footer = owner.querySelector("footer");
            const stop = document.querySelector('button[aria-label="Stop"]');
            return (
              shown(footer) &&
              !stop &&
              contentShown(owner, `ANSWER_${token}`) &&
              (owner.textContent?.includes("fixed regression reply.") ?? false)
            );
          });
        }
      }
      requestAnimationFrame(scan);
    };
    requestAnimationFrame(scan);
    const openTarget =
      config.scenario === "history" || turn === "reuse"
        ? historyButton()
        : navigationButton("New task");
    assert(openTarget, "Page open target is missing");
    openTarget.addEventListener("click", () => mark("open"), { once: true, capture: true });
    await click(openTarget);
    await wait(() => marks.inputUsable !== undefined, "Input never became visibly usable");
    if (config.scenario === "history" || turn === "reuse") {
      await wait(
        () =>
          document
            .querySelector('[data-kind="assistant"]')
            ?.textContent?.includes(
              turn === "reuse" && config.scenario === "new"
                ? `ANSWER_${config.id}_cold`
                : "HISTORICAL_ANSWER",
            ) ?? false,
        "History not shown",
      );
      for (const element of document.querySelectorAll<HTMLElement>('[data-kind="assistant"]'))
        historicIds.add(element.dataset.entryId ?? "");
    }
    await bridge.check(`${turn}:opened`);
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
    await bridge.type("/");
    await wait(
      () => shown(document.querySelector('[role="listbox"]')),
      "Command menu did not open",
    );
    await sleep(400);
    await bridge.check(`${turn}:menu`);
    await bridge.clear();
    await wait(() => !input()?.textContent?.trim(), "Composer did not clear");
    if (turn === "cold") {
      const selectMode = async (title: string) => {
        const chip = document.querySelector<HTMLElement>('[data-composer-control="access"]');
        assert(chip, "Missing mode chip");
        await click(chip);
        const row = () =>
          Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find((e) =>
            e.textContent?.includes(title),
          );
        await wait(() => shown(row() ?? null), `Mode option did not open: ${title}`);
        await click(row() as HTMLElement);
        // A new task clears the draft when Full access is selected; the cold chip
        // remains neutral until the Runtime confirms its actual permissions.
        const expectedLabel =
          config.scenario === "new" && title === "Full access" ? "Access mode" : title;
        await wait(
          () => chip.getAttribute("aria-label")?.includes(expectedLabel) ?? false,
          `Mode was not recorded locally: ${title}`,
        );
        await bridge.check(`${turn}:modes`);
        await click(chip);
        await wait(() => !document.querySelector('[role="option"]'), "Mode popup did not close");
      };
      await selectMode("Plan mode");
      await selectMode("Full access");
      if (config.mode === "plan") await selectMode("Plan mode");
      await click(input() as HTMLElement);
      await wait(hasCaret, "Composer focus was not restored");
    }
    await bridge.type(`SESSION_STARTUP:${config.id}:${turn}`);
    await wait(() => !!sendButton() && !sendButton()?.disabled, "Send is not enabled");
    const remaining = marks.open + config.dwellMs - performance.now();
    if (remaining > 0) await sleep(remaining);
    await bridge.check(`${turn}:dwell`);
    const button = sendButton();
    assert(button, "Send button missing");
    button.addEventListener("click", () => mark("send"), { once: true, capture: true });
    await bridge.check(`${turn}:before-send`);
    await click(button);
    await wait(() => marks.complete !== undefined, "Current reply never became visibly complete");
    await wait(
      () => marks.sidebarVisible !== undefined && marks.sidebarSelected !== undefined,
      "Session row never became visibly selected",
    );
    assert(shown(historyButton() ?? null), "Session row disappeared after the reply");
    assert(
      historyButton()?.closest("[data-side-row]")?.getAttribute("data-side-active") === "session",
      "Completed session lost its sidebar selection",
    );
    assert(
      Array.from(document.querySelectorAll("nav [data-side-row] button")).filter(
        (row) => row.firstElementChild?.textContent?.trim() === rowTitle,
      ).length === 1,
      "Session has duplicate pending and saved sidebar rows",
    );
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
      turn,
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
