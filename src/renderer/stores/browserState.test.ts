import { describe, expect, it } from "vitest";
import type { BrowserViewport } from "../../shared/browserViewport";
import type { BrowserInstanceInfo } from "../../shared/ipc";
import { browserReducer, initialBrowserState, selectBrowserViewport } from "./browserState";

const follow: BrowserViewport = { width: null, height: null };
const phone: BrowserViewport = { width: 375, height: 667 };
const tallerPhone: BrowserViewport = { width: 375, height: 812 };

function page(id: string, viewport: BrowserViewport = follow): BrowserInstanceInfo {
  return { id, url: "https://same.test/", title: id, started: true, viewport };
}

function pages() {
  return browserReducer(initialBrowserState, {
    type: "setPages",
    pages: [page("a", phone), page("b", tallerPhone)],
    activePageId: "b",
  });
}

describe("per-page browser viewport state", () => {
  it("hydrates the actual active page instead of the first page or an old global preference", () => {
    const state = pages();
    expect(state.activePageId).toBe("b");
    expect(state.url).toBe("https://same.test/");
    expect(state.started).toBe(true);
    expect(selectBrowserViewport(state)).toEqual(tallerPhone);
    expect(selectBrowserViewport(initialBrowserState)).toEqual(follow);
  });

  it("restores each tab's own size immediately on optimistic switches and rollbacks", () => {
    let state = pages();
    state = browserReducer(state, { type: "pageActivated", id: "a" });
    expect(selectBrowserViewport(state)).toEqual(phone);
    state = browserReducer(state, { type: "pageActivated", id: "b" });
    expect(selectBrowserViewport(state)).toEqual(tallerPhone);
  });

  it("updates only the addressed page even if a different same-URL tab is active", () => {
    const previous = pages();
    let state = browserReducer(previous, { type: "setViewport", id: "a", viewport: follow });
    expect(selectBrowserViewport(state)).toEqual(tallerPhone);
    expect(state.pages[0].viewport).toEqual(follow);
    expect(state.pages[1]).toBe(previous.pages[1]);
    expect(previous.pages[0].viewport).toEqual(phone);
    state = browserReducer(state, { type: "pageActivated", id: "a" });
    expect(selectBrowserViewport(state)).toEqual(follow);
  });

  it("synchronizes cross-window size changes without requiring an active-page change", () => {
    const previous = pages();
    const state = browserReducer(previous, {
      type: "pagesChanged",
      pages: [page("a", phone), page("b", follow)],
      activePageId: "b",
    });
    expect(selectBrowserViewport(state)).toEqual(follow);
    expect(state.pages[0].viewport).toEqual(phone);
    expect(state.errors).toBe(previous.errors);
  });

  it("uses the correct viewport when the main process creates or closes an active tab", () => {
    let state = browserReducer(pages(), {
      type: "pagesChanged",
      pages: [page("a", phone), page("b", tallerPhone), page("c")],
      activePageId: "c",
    });
    expect(selectBrowserViewport(state)).toEqual(follow);
    state = browserReducer(state, {
      type: "pagesChanged",
      pages: [page("a", phone), page("b", tallerPhone)],
      activePageId: "b",
    });
    expect(selectBrowserViewport(state)).toEqual(tallerPhone);
  });

  it("keeps viewport choices through navigation, title and favicon updates", () => {
    let state = browserReducer(pages(), {
      type: "navigated",
      url: "https://next.test/",
      title: "Next",
      canGoBack: true,
      canGoForward: false,
      commit: true,
    });
    state = browserReducer(state, { type: "favicon", favicon: "https://next.test/icon.png" });
    expect(selectBrowserViewport(state)).toEqual(tallerPhone);
    expect(state.pages[0].viewport).toEqual(phone);
  });

  it("discards closed-page sizes and defaults new pages to follow-panel mode", () => {
    let state = browserReducer(pages(), { type: "pageClosed", id: "b" });
    expect(selectBrowserViewport(state)).toEqual(phone);
    state = browserReducer(state, {
      type: "pageCreated",
      page: { ...page("c"), url: "", started: false },
    });
    expect(selectBrowserViewport(state)).toEqual(follow);
    state = browserReducer(state, { type: "setViewport", id: "b", viewport: tallerPhone });
    expect(state.pages.map(({ id }) => id)).toEqual(["a", "c"]);
    expect(selectBrowserViewport(state)).toEqual(follow);
    state = browserReducer(state, { type: "pageClosed", id: "c" });
    state = browserReducer(state, { type: "pageClosed", id: "a" });
    expect(selectBrowserViewport(state)).toEqual(follow);
  });

  it("does not overwrite a confirmed page snapshot with a late blank creation response", () => {
    const previous = pages();
    const state = browserReducer(previous, { type: "pageCreated", page: page("b") });
    expect(state).toBe(previous);
    expect(selectBrowserViewport(state)).toEqual(tallerPhone);
  });
});
