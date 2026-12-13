import { describe, expect, it } from "vitest";
import { type ProjectDropLayout, resolveProjectDropTarget } from "./projectDropTargets";

function layout(): ProjectDropLayout {
  return {
    top: 100,
    bottom: 380,
    folders: [
      { id: "closed", top: 100, bottom: 130, headerBottom: 130, projectIds: ["a"], rows: [] },
      {
        id: "open",
        top: 130,
        bottom: 300,
        headerBottom: 160,
        projectIds: ["b", "c"],
        rows: [
          { id: "b", top: 160, titleHeight: 30, bottom: 260 },
          { id: "c", top: 260, titleHeight: 30, bottom: 300 },
        ],
      },
    ],
    root: {
      id: "",
      top: 300,
      bottom: 380,
      headerBottom: 330,
      projectIds: ["d"],
      rows: [{ id: "d", top: 330, titleHeight: 30, bottom: 380 }],
    },
  };
}

describe("project folder drop targets", () => {
  it("accepts a collapsed folder without exposing its hidden project rows", () => {
    expect(resolveProjectDropTarget(layout(), "d", 115)).toEqual({
      scope: "closed",
      index: 1,
      lineY: null,
      highlightId: "closed",
    });
  });

  it("appends to a folder header excluding the dragged project", () => {
    expect(resolveProjectDropTarget(layout(), "b", 145)).toMatchObject({ scope: "open", index: 1 });
    expect(resolveProjectDropTarget(layout(), "d", 145)).toMatchObject({ scope: "open", index: 2 });
  });

  it("uses the destination folder order when moving between scopes", () => {
    expect(resolveProjectDropTarget(layout(), "d", 165)).toEqual({
      scope: "open",
      index: 0,
      lineY: 59,
    });
    expect(resolveProjectDropTarget(layout(), "d", 285)).toEqual({
      scope: "open",
      index: 2,
      lineY: 199,
    });
  });

  it("keeps insertion lines outside an expanded project's session history", () => {
    expect(resolveProjectDropTarget(layout(), "d", 210)).toMatchObject({
      scope: "open",
      index: 1,
      lineY: 159,
    });
  });

  it("does not draw a line for the source row's two equivalent insertion slots", () => {
    expect(resolveProjectDropTarget(layout(), "b", 165)).toMatchObject({ index: 0, lineY: null });
    expect(resolveProjectDropTarget(layout(), "b", 210)).toMatchObject({ index: 0, lineY: null });
  });

  it("receives an ungroup operation from the root header and allows sorting at root", () => {
    expect(resolveProjectDropTarget(layout(), "b", 315)).toEqual({
      scope: "",
      index: 1,
      lineY: null,
      highlightId: "",
    });
    expect(resolveProjectDropTarget(layout(), "b", 335)).toMatchObject({ scope: "", index: 0 });
    expect(resolveProjectDropTarget(layout(), "b", 375)).toMatchObject({ scope: "", index: 1 });
  });

  it("accepts empty folders and an empty ungrouped area", () => {
    const empty = layout();
    empty.folders[0].projectIds = [];
    empty.root.rows = [];
    empty.root.projectIds = [];
    expect(resolveProjectDropTarget(empty, "b", 115)).toMatchObject({ scope: "closed", index: 0 });
    expect(resolveProjectDropTarget(empty, "b", 355)).toMatchObject({ scope: "", index: 0 });
  });

  it("rejects points outside the project list and gaps outside a scope", () => {
    expect(resolveProjectDropTarget(layout(), "d", 99)).toBeNull();
    expect(resolveProjectDropTarget(layout(), "d", 380)).toBeNull();
    const gap = layout();
    gap.root.top = 320;
    expect(resolveProjectDropTarget(gap, "d", 310)).toBeNull();
  });
});
