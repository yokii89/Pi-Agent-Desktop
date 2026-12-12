import type { SessionPushMessage } from "../../shared/ipc";
import {
  normalizeTurnFileChangesHistory,
  type SavedTurnFileChanges,
  type TurnFileChanges,
} from "../../shared/turnFileChanges";
import { TurnFileChangesCoordinator } from "../utils/turnFileChangesCoordinator";
import { gitService } from "./gitService";
import { settingsService } from "./settingsService";

const coordinator = new TurnFileChangesCoordinator(gitService);
const directories = new Map<string, string>();
const sessionFiles = new Map<string, string>();
let saved: SavedTurnFileChanges[] = [];
let loadTask: Promise<void> | null = null;
let writeTask = Promise.resolve();

function key(file: string): string {
  return file.replace(/\\/g, "/").toLowerCase();
}

function load(): Promise<void> {
  loadTask ??= settingsService.get().then((settings) => {
    saved = normalizeTurnFileChangesHistory(settings?.turnFileChangesHistory);
  });
  return loadTask;
}

function save(sessionFile: string, summary: TurnFileChanges): void {
  writeTask = writeTask
    .then(async () => {
      await load();
      saved = normalizeTurnFileChangesHistory([
        { sessionFile, summary },
        ...saved.filter(
          (item) =>
            key(item.sessionFile) !== key(sessionFile) || item.summary.anchor !== summary.anchor,
        ),
      ]);
      const result = await settingsService.set({ turnFileChangesHistory: saved });
      if (!result) console.warn("[file-edits] Could not save turn statistics");
    })
    .catch((error: unknown) => console.warn("[file-edits] Could not save turn statistics", error));
}

coordinator.subscribe((capture) => {
  const file = sessionFiles.get(capture.sessionId);
  if (file && capture.summary) save(file, capture.summary);
});

/** 全会话采样与统计缓存；不与当前选中的审阅/撤销域绑定。 */
export const turnFileChangesService = {
  coordinator,
  register(sessionId: string, cwd?: string, file?: string): void {
    if (cwd) directories.set(sessionId, cwd);
    if (file) this.bindFile(sessionId, file);
  },
  bindFile(sessionId: string, file: string): void {
    if (sessionFiles.get(sessionId) === file) return;
    sessionFiles.set(sessionId, file);
    const summary = coordinator.get(sessionId)?.summary;
    if (summary) save(file, summary);
  },
  async prepare(sessionId: string): Promise<void> {
    const cwd = directories.get(sessionId);
    if (cwd) await coordinator.prepare(sessionId, cwd);
  },
  handle(message: SessionPushMessage): void {
    const cwd = directories.get(message.sessionId);
    if (!cwd) return;
    if (message.type === "event") coordinator.handle(message.sessionId, cwd, message.payload);
    else if (message.type === "eventBatch") {
      for (const event of message.payload) coordinator.handle(message.sessionId, cwd, event);
    } else if (message.type === "exit") void coordinator.settle(message.sessionId);
  },
  async history(file: string): Promise<TurnFileChanges[]> {
    await load();
    await writeTask;
    return saved.filter((item) => key(item.sessionFile) === key(file)).map((item) => item.summary);
  },
};
