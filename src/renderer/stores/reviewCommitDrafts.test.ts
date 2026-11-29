import { describe, expect, it } from "vitest";
import { ReviewCommitDrafts } from "./reviewCommitDrafts";

describe("review commit drafts", () => {
  it("retains drafts across host unsubscribe/remount and normalizes Windows repo roots", () => {
    const drafts = new ReviewCommitDrafts();
    let notifications = 0;
    const unmount = drafts.subscribe(() => notifications++);
    drafts.set("D:\\Repos\\Demo\\", "first draft");
    const snapshot = drafts.get("d:/repos/demo");
    expect(snapshot.text).toBe("first draft");
    unmount();
    expect(drafts.get("d:/repos/demo/")).toBe(snapshot);
    drafts.set("d:/repos/demo", "edit after remount");
    expect(notifications).toBe(1);
    expect(drafts.get("D:/Repos/Demo").text).toBe("edit after remount");
  });

  it("clears only the submitted repository after switching to another repository", () => {
    const drafts = new ReviewCommitDrafts();
    drafts.set("D:/A", "commit A");
    const submitted = drafts.get("D:/A");
    drafts.set("D:/B", "keep B");
    drafts.clearSubmitted("d:/a/", submitted);
    expect(drafts.get("D:/A").text).toBe("");
    expect(drafts.get("D:/B").text).toBe("keep B");
  });

  it("preserves new input even when the user edits back to the submitted text", () => {
    const drafts = new ReviewCommitDrafts();
    drafts.set("D:/A", "same text");
    const submitted = drafts.get("D:/A");
    drafts.set("D:/A", "replacement");
    drafts.set("D:/A", "same text");
    drafts.clearSubmitted("D:/A", submitted);
    expect(drafts.get("D:/A").text).toBe("same text");
  });

  it("ignores an older completion after a second draft is submitted", () => {
    const drafts = new ReviewCommitDrafts();
    drafts.set("D:/A", "first");
    const first = drafts.get("D:/A");
    drafts.clearSubmitted("D:/A", first);
    drafts.set("D:/A", "second");
    const second = drafts.get("D:/A");
    drafts.clearSubmitted("D:/A", first);
    expect(drafts.get("D:/A")).toBe(second);
    drafts.clearSubmitted("D:/A", second);
    expect(drafts.get("D:/A").text).toBe("");
  });

  it("does not create a shared draft while no repository is known", () => {
    const drafts = new ReviewCommitDrafts();
    drafts.set(null, "unknown repository");
    drafts.set("  ", "unknown repository");
    expect(drafts.get(null).text).toBe("");
    expect(drafts.get("D:/A").text).toBe("");
  });
});
