/** null 表示尚未询问后台进程的退出策略。 */
let policy: "kill" | "keep" | null = null;
let updateRestartRequested = false;

/** 区分用户选择的立即安装和下次正常退出时的静默安装。 */
export function setUpdateRestartRequested(requested: boolean): void {
  updateRestartRequested = requested;
}

/** 退出确认被取消时不再启动交互式安装器。 */
export function isUpdateRestartRequested(): boolean {
  return updateRestartRequested;
}

/** 读取本次应用退出的后台进程策略。 */
export function getQuitProcPolicy(): "kill" | "keep" | null {
  return policy;
}

/** 退出询问已包含进程处置选择时，跳过重复确认。 */
export function setQuitProcPolicy(next: "kill" | "keep"): void {
  policy = next;
}
