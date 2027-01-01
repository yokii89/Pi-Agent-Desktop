import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActivateContributionResult, ExtensionContribution } from "../../shared/contribution";
import { activateContribution, catalogService } from "../services/contributionService";
import { applyComposerAccessMode } from "./composerAccessMode";
import { type ComposerAccessModeChoice, ComposerDraftStore } from "./composerDrafts";
import { isModeTransitioning } from "./modeTransitionBarrier";

vi.mock("../services/contributionService", () => ({
  activateContribution: vi.fn(),
  catalogService: { list: vi.fn() },
}));

const plan = {
  contributionKey: "project-a:access-mode:plan",
  title: "Plan mode",
  icon: "clipboard",
} satisfies ComposerAccessModeChoice;
const confirmed: ActivateContributionResult = {
  sessionId: "a",
  contributionKey: plan.contributionKey,
  liveViewId: "plan-view-a",
  state: "active",
};
const activate = vi.mocked(activateContribution);

function harness(key = "home:project-a") {
  const store = new ComposerDraftStore();
  const draft = store.bind(key);
  draft.setContent([{ kind: "text", text: "inspect the project" }]);
  draft.setAccessMode(plan);
  let cancelled = false;
  const prepare = () => applyComposerAccessMode(draft, plan, "a", "project-a", () => cancelled);
  return {
    store,
    draft,
    prepare,
    cancel: () => {
      cancelled = true;
    },
  };
}

beforeEach(() => {
  activate.mockReset().mockResolvedValue(confirmed);
  vi.mocked(catalogService.list).mockReset().mockResolvedValue({
    contextId: "project-a",
    fingerprint: "test",
    entries: [],
    diagnostics: [],
  });
});

describe("cold history access-mode intent", () => {
  const full: ComposerAccessModeChoice = { contributionKey: null, title: "Full access" };
  const mode = (key: string): ExtensionContribution => ({
    key,
    catalogContextId: "project-a",
    packageId: "test",
    scope: "user",
    placement: "access-mode",
    id: key,
    title: key,
    activation: "onAccessMode",
    workerSafe: false,
  });
  const catalog = (keys: string[]) =>
    vi.mocked(catalogService.list).mockResolvedValue({
      contextId: "project-a",
      fingerprint: "test",
      diagnostics: [],
      entries: keys.map(mode),
    });

  it("keeps a cold session choice separate across navigation and does no activation on selection", () => {
    const store = new ComposerDraftStore();
    store.bind("session:a").setAccessMode(plan);
    store.bind("session:b").setAccessMode(full);
    expect(store.bind("session:a").getAccessMode()).toBe(plan);
    expect(store.bind("session:b").getAccessMode()).toBe(full);
    expect(activate).not.toHaveBeenCalled();
    expect(catalogService.list).not.toHaveBeenCalled();
  });

  it("confirms restored modes are inactive before a full-access history prompt", async () => {
    const { draft } = harness("session:a");
    draft.setAccessMode(full);
    catalog([plan.contributionKey, "second-mode"]);
    activate.mockImplementation(async (request) => ({
      ...confirmed,
      contributionKey: request.contributionKey,
      state: "inactive",
    }));
    const prompt = vi.fn(async () => "started" as const);
    expect(
      await draft.submit(async () =>
        (await applyComposerAccessMode(draft, full, "a", "project-a", () => false))
          ? prompt()
          : null,
      ),
    ).toBe(true);
    expect(catalogService.list).toHaveBeenCalledWith("project-a");
    expect(activate.mock.calls.map(([request]) => request)).toEqual([
      {
        contributionKey: plan.contributionKey,
        actionId: "mode:deactivate",
        sessionId: "a",
        cwd: "project-a",
      },
      {
        contributionKey: "second-mode",
        actionId: "mode:deactivate",
        sessionId: "a",
        cwd: "project-a",
      },
    ]);
    expect(prompt).toHaveBeenCalledOnce();
    expect(draft.getAccessMode()).toBeNull();
    expect(isModeTransitioning("a")).toBe(false);
  });

  it("retains full access and restores text if a restored mode remains active, then permits retry", async () => {
    const { draft } = harness("session:a");
    draft.setAccessMode(full);
    catalog([plan.contributionKey]);
    const prepare = () => applyComposerAccessMode(draft, full, "a", "project-a", () => false);
    const prompt = vi.fn(async () => "started" as const);
    await expect(draft.submit(async () => ((await prepare()) ? prompt() : null))).rejects.toThrow();
    expect(prompt).not.toHaveBeenCalled();
    expect(draft.getAccessMode()).toBe(full);
    expect(draft.getSnapshot().content).toEqual([{ kind: "text", text: "inspect the project" }]);
    expect(isModeTransitioning("a")).toBe(false);
    activate.mockResolvedValue({ ...confirmed, state: "inactive" });
    expect(await prepare()).toBe(true);
  });

  it("does not deactivate or send after a new selection while the catalog is loading", async () => {
    const { draft } = harness("session:a");
    draft.setAccessMode(full);
    let resolve!: (value: Awaited<ReturnType<typeof catalogService.list>>) => void;
    vi.mocked(catalogService.list).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const result = applyComposerAccessMode(draft, full, "a", "project-a", () => false);
    draft.setAccessMode(plan);
    resolve({
      contextId: "a",
      fingerprint: "test",
      diagnostics: [],
      entries: [mode(plan.contributionKey)],
    });
    expect(await result).toBe(false);
    expect(activate).not.toHaveBeenCalled();
    expect(draft.getAccessMode()).toBe(plan);
    expect(isModeTransitioning("a")).toBe(false);
  });
});

describe("composer access-mode intent", () => {
  it("selects, replaces and clears a home choice without activating a Runtime", () => {
    const { store, draft } = harness();
    expect(draft.getAccessMode()).toBe(plan);
    expect(store.bind("home:project-b").getAccessMode()).toBeNull();
    expect(store.bind("session:existing").getAccessMode()).toBeNull();
    draft.setAccessMode({ ...plan, contributionKey: "another-mode" });
    expect(draft.getAccessMode()?.contributionKey).toBe("another-mode");
    draft.setAccessMode(null);
    expect(draft.getAccessMode()).toBeNull();
    expect(activate).not.toHaveBeenCalled();
  });

  it("keeps the choice on the submitted draft across startup failure and migration", async () => {
    const { store, draft } = harness();
    expect(await draft.submit(async () => null)).toBe(false);
    expect(draft.getAccessMode()).toBe(plan);
    expect(store.move("home:project-a", "session:a", draft)).toBe(true);
    expect(store.bind("session:a").getAccessMode()).toBe(plan);
    expect(store.bind("home:project-a").getAccessMode()).toBeNull();
    expect(activate).not.toHaveBeenCalled();
  });

  it("does not overwrite a target whose only draft state is its selected mode", () => {
    const { store } = harness();
    const target = store.bind("session:a");
    const other = { ...plan, contributionKey: "another-mode" };
    target.setAccessMode(other);
    expect(store.move("home:project-a", "session:a")).toBe(false);
    expect(target.getAccessMode()).toBe(other);
  });

  it("waits for the target Runtime to confirm the mode before submitting the first prompt", async () => {
    const { draft, prepare } = harness();
    let confirm!: (result: ActivateContributionResult) => void;
    activate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          confirm = resolve;
        }),
    );
    const prompt = vi.fn(async () => "started" as const);
    const sending = draft.submit(async () => ((await prepare()) ? prompt() : null));
    expect(draft.getSnapshot().sending).toBe(true);
    expect(draft.getAccessMode()).toBe(plan);
    expect(isModeTransitioning("a")).toBe(true);
    expect(isModeTransitioning("b")).toBe(false);
    expect(prompt).not.toHaveBeenCalled();
    expect(activate).toHaveBeenCalledWith({
      contributionKey: plan.contributionKey,
      actionId: "mode:activate",
      sessionId: "a",
      cwd: "project-a",
    });
    confirm(confirmed);
    expect(await sending).toBe(true);
    expect(prompt).toHaveBeenCalledOnce();
    expect(draft.getAccessMode()).toBeNull();
    expect(isModeTransitioning("a")).toBe(false);
  });

  it("restores the prompt and retains the choice when mode activation fails", async () => {
    const { draft, prepare } = harness();
    activate.mockRejectedValueOnce(new Error("extension did not confirm"));
    const prompt = vi.fn(async () => "started" as const);
    await expect(draft.submit(async () => ((await prepare()) ? prompt() : null))).rejects.toThrow(
      "extension did not confirm",
    );
    expect(prompt).not.toHaveBeenCalled();
    expect(draft.getSnapshot().content).toEqual([{ kind: "text", text: "inspect the project" }]);
    expect(draft.getAccessMode()).toBe(plan);
    expect(isModeTransitioning("a")).toBe(false);
    expect(await prepare()).toBe(true);
  });

  it.each([
    { sessionId: "wrong-session" },
    { contributionKey: "wrong-mode" },
    { state: "inactive" as const },
  ])("rejects a confirmation that does not match the target: %j", async (override) => {
    const { draft, prepare } = harness();
    activate.mockResolvedValueOnce({ ...confirmed, ...override });
    await expect(prepare()).rejects.toThrow();
    expect(draft.getAccessMode()).toBe(plan);
    expect(isModeTransitioning("a")).toBe(false);
  });

  it.each(["stop", "change-choice", "clear-choice"] as const)(
    "does not activate an obsolete choice after %s during startup",
    async (action) => {
      const { draft, prepare, cancel } = harness();
      if (action === "stop") cancel();
      else draft.setAccessMode(action === "clear-choice" ? null : { ...plan });
      expect(await prepare()).toBe(false);
      expect(activate).not.toHaveBeenCalled();
    },
  );

  it.each(["stop", "change-choice"] as const)(
    "does not submit or clear a newer choice after %s while confirming",
    async (action) => {
      const { draft, prepare, cancel } = harness();
      let confirm!: (result: ActivateContributionResult) => void;
      activate.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            confirm = resolve;
          }),
      );
      const prompt = vi.fn(async () => "started" as const);
      const sending = draft.submit(async () => ((await prepare()) ? prompt() : null));
      const current = action === "stop" ? plan : { ...plan, contributionKey: "another-mode" };
      if (action === "stop") cancel();
      else draft.setAccessMode(current);
      confirm(confirmed);
      expect(await sending).toBe(false);
      expect(prompt).not.toHaveBeenCalled();
      expect(draft.getAccessMode()).toBe(current);
      expect(isModeTransitioning("a")).toBe(false);
    },
  );
});
