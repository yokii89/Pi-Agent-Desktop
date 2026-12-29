import { flushSync } from "react-dom";
import { browserService } from "../services/browserService";

// 从一个菜单直接点开另一个时，前者还在退场，原生视图也已摘除。两者共用同一张垫底图。
const freezeOwners = new Set<string>();

/** 等两帧 rAF，确保冻结帧 <img> 已完成布局与绘制。 */
function waitForPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve());
    });
  });
}

/**
 * 预解码冻结帧。
 *
 * data URL 有几百 KB 到 1 MB，`<img>` 挂上后解码是异步的；只等 rAF 只能保证
 * 布局与绘制提交，等不到位图本身。解码没赶上「摘掉原生视图」的那几帧，
 * 露出的就是宿主区棋盘底（浅色主题下是白闪）。先按同一 URL 解码一次，
 * 后面 BrowserPanel 里的 `<img>` 就能直接命中缓存。
 */
async function decodeFreeze(src: string): Promise<void> {
  const image = new Image();
  image.src = src;
  await image.decode().catch(() => {});
}

/**
 * 浮层打开前的防闪流程：
 * 1. 截当前页冻结帧（视图仍可见）
 * 2. 预解码，保证垫底图有像素可画
 * 3. 同步写入 store 并等一帧绘制（垫底画面已就位）
 * 4. 再抑制/隐藏 WebContentsView
 *
 * 若先藏视图再 setState，中间会露一帧宿主底色（闪烁）。
 *
 * resolve 时视图已从窗口摘除，调用方可以安全地绘制浮层；
 * 否则浮层会先被原生视图盖住一两帧再突然露出来。
 */
export async function prepareOverlayFreeze(
  reason: string,
  applyFreeze: (freeze: string | null) => void,
): Promise<void> {
  freezeOwners.add(reason);
  const freeze = await browserService.captureOverlayFreeze();
  if (freeze) {
    await decodeFreeze(freeze);
    if (!freezeOwners.has(reason)) return;
    flushSync(() => applyFreeze(freeze));
    await waitForPaint();
  }
  // 截帧、解码或等待绘制时侧栏可能已经卸载，不能再次隐藏原生视图。
  if (freezeOwners.has(reason)) await browserService.setOverlaySuppressed(true, reason);
}

/**
 * 浮层关闭：先等主进程把视图挂回，再清冻结帧。
 * 顺序反过来（先清帧、后挂回）会露 1–2 帧宿主棋盘底（docs/design/43 F3）。
 * 多来源叠加时主进程只在最后一个 reason 释放后才真正显示视图。
 */
export async function releaseOverlayFreeze(
  reason: string,
  applyFreeze: (freeze: string | null) => void,
): Promise<void> {
  freezeOwners.delete(reason);
  await browserService.setOverlaySuppressed(false, reason);
  if (!freezeOwners.size) applyFreeze(null);
}

/**
 * 浮层交接：先 await 新 reason 抑制成功，再释放旧 reason。
 * 用于「更多菜单 → 导入对话框」：避免菜单 cleanup 先恢复视图，
 * 原生 WebContentsView 在数帧内盖住 Modal。冻结帧保持不动。
 */
export async function handoffOverlaySuppress(
  nextReason: string,
  prevReason: string,
): Promise<void> {
  if (freezeOwners.delete(prevReason)) freezeOwners.add(nextReason);
  await browserService.setOverlaySuppressed(true, nextReason);
  void browserService.setOverlaySuppressed(false, prevReason);
}
