import { WebLinksAddon } from "@xterm/addon-web-links";
import type { ILinkHandler, Terminal } from "@xterm/xterm";
import { isExternalHttpUrl } from "./linkify";
import type { LinkSource, LinkTarget } from "./linkSource";

/** 终端网页地址与 OSC 8 链接共用对话流的打开方式浮层，识别器随 xterm 实例释放。 */
export function createTerminalLinkSource(term: Terminal): LinkSource & { dispose(): void } {
  const listeners = new Set<(target: LinkTarget | null) => void>();
  const notify = (target: LinkTarget | null): void => {
    for (const listener of listeners) listener(target);
  };
  const element = term.element;
  const previousTitle = element?.getAttribute("title") ?? null;
  const leave = (): void => {
    if (previousTitle === null) element?.removeAttribute("title");
    else element?.setAttribute("title", previousTitle);
  };
  const activate = (event: MouseEvent, url: string): void => {
    // 拖选链接仍然是选择文本，不能在松手时同时打开网页操作。
    if (event.button !== 0 || term.hasSelection() || !isExternalHttpUrl(url)) return;
    try {
      new URL(url);
    } catch {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const rect = new DOMRect(event.clientX, event.clientY, 0, 0);
    notify({ url, getRect: () => rect, focus: () => term.focus() });
  };
  const hover = (_event: MouseEvent, url: string): void => {
    element?.setAttribute("title", url);
  };
  const handler: ILinkHandler = { activate, hover, leave };
  const addon = new WebLinksAddon(activate, { hover, leave });
  const previousHandler = term.options.linkHandler;
  term.options.linkHandler = handler;
  term.loadAddon(addon);
  const dismiss = (): void => notify(null);
  const subscriptions = [term.onScroll(dismiss), term.onResize(dismiss)];
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      listeners.clear();
      for (const subscription of subscriptions) subscription.dispose();
      addon.dispose();
      if (term.options.linkHandler === handler) term.options.linkHandler = previousHandler;
      leave();
    },
  };
}
