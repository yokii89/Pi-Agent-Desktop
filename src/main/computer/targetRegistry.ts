import { randomUUID } from "node:crypto";
import type {
  ComputerNativeWindowPage,
  ComputerTarget,
  ComputerWindow,
} from "../../shared/computer/protocol";
import type { ComputerWindowPage } from "../../shared/computer/tasks";
import { computerApplicationLabel, sameComputerTarget } from "./windowMatch";

export interface ComputerWindowBackend {
  windows(signal: AbortSignal): Promise<ComputerWindow[]>;
  desktopWindows?(
    query: { query?: string; offset?: number },
    signal: AbortSignal,
  ): Promise<ComputerNativeWindowPage>;
  window?(target: ComputerTarget, signal: AbortSignal): Promise<ComputerWindow>;
}
/** Opaque page references and visited identities belong to one task, never to model-supplied HWNDs. */
export class ComputerTargetRegistry {
  known(id: string): ComputerWindow | undefined {
    return this.visited.get(id) ?? this.page.get(id);
  }
  private page = new Map<string, ComputerWindow>();
  private next?: { id: string; query?: string; offset: number };
  readonly visited = new Map<string, ComputerWindow>();
  constructor(private backend: ComputerWindowBackend) {}
  async list(
    query: string | undefined,
    cursor: string | undefined,
    signal: AbortSignal,
  ): Promise<ComputerWindowPage> {
    if (
      query !== undefined &&
      (typeof query !== "string" || query.length > 128 || /\p{Cc}/u.test(query))
    )
      throw new Error("COMPUTER_SELECTION");
    if (cursor && (cursor !== this.next?.id || (query !== undefined && query !== this.next.query)))
      throw new Error("COMPUTER_SELECTION");
    const offset = cursor ? this.next?.offset : undefined;
    const filter = cursor ? this.next?.query : query;
    const result = this.backend.desktopWindows
      ? await this.backend.desktopWindows({ query: filter, offset }, signal)
      : {
          windows: (await this.backend.windows(signal)).filter(
            (w) =>
              !filter ||
              `${w.title} ${computerApplicationLabel(w)}`
                .toLocaleLowerCase()
                .includes(filter.toLocaleLowerCase()),
          ),
        };
    signal.throwIfAborted();
    this.page.clear();
    for (const window of result.windows) {
      const known = [...this.visited].find(([, item]) =>
        sameComputerTarget(item.target, window.target),
      );
      this.page.set(known?.[0] ?? randomUUID(), structuredClone(window));
    }
    this.next =
      result.nextOffset === undefined
        ? undefined
        : { id: randomUUID(), query: filter, offset: result.nextOffset };
    return {
      kind: "windows",
      windows: [...this.page].map(([id, window]) => ({
        id,
        title: window.title,
        application: computerApplicationLabel(window),
      })),
      ...(this.next ? { cursor: this.next.id } : {}),
    };
  }
  async resolve(id: string, signal: AbortSignal): Promise<ComputerWindow> {
    const selected = this.page.get(id) ?? this.visited.get(id);
    if (!selected) throw new Error("COMPUTER_SELECTION");
    const current = await this.current(selected.target, signal);
    signal.throwIfAborted();
    return current;
  }
  async current(target: ComputerTarget, signal: AbortSignal): Promise<ComputerWindow> {
    let window: ComputerWindow | undefined;
    try {
      window = this.backend.window
        ? await this.backend.window(target, signal)
        : (await this.backend.windows(signal)).find((w) => sameComputerTarget(target, w.target));
    } catch (error) {
      if (
        error instanceof Error &&
        /^Computer helper: (stale_target|elevated_target)$/.test(error.message)
      )
        throw new Error("COMPUTER_TARGET");
      throw error;
    }
    if (!window || !sameComputerTarget(target, window.target)) throw new Error("COMPUTER_TARGET");
    return structuredClone(window);
  }
  remember(window: ComputerWindow, id?: string): string {
    const key =
      [...this.visited].find(([, item]) => sameComputerTarget(item.target, window.target))?.[0] ??
      id ??
      randomUUID();
    this.visited.set(key, structuredClone(window));
    return key;
  }
}
