import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { TerminalWindowsPty } from "../../../shared/ipc";
import { useT } from "../../hooks/useT";
import type { TerminalReplay } from "../../services/terminalHistory";
import { TerminalPlayback } from "../../services/terminalPlayback";
import type { TerminalViewport } from "../../services/terminalViewports";
import { useUiStore } from "../../stores/uiStore";
import { copyTextToClipboard } from "../../utils/clipboard";
import type { LinkSource } from "../../utils/linkSource";
import { createTerminalLinkSource } from "../../utils/terminalLinks";
import { createTerminalSelectionSource } from "../../utils/terminalSelection";
import { readTerminalTheme, subscribeTerminalTheme } from "../../utils/terminalTheme";
import type { TextSelectionSource } from "../../utils/textSelection";
import { LinkToolbar } from "../SessionArea/LinkToolbar";
import { SelectionToolbar } from "../SessionArea/SelectionToolbar";
import styles from "./PtyTerminal.module.css";

interface PtyTerminalProps {
  /** 订阅该 pty 的数据 chunk。 */
  subscribeData: (callback: (chunk: string) => void) => () => void;
  /** 挂载时按原始网格和尺寸变化回放；与订阅同帧取值。 */
  replay: () => TerminalReplay;
  windowsPty?: TerminalWindowsPty;
  onData: (data: string) => void;
  connectViewport: (apply: (cols: number, rows: number) => void) => TerminalViewport;
  visible: boolean;
  ariaLabel: string;
  /** 等宽 font-family 栈：变化时热更新 xterm（xterm 不支持 var()，不能直接吃 tokens）。 */
  fontFamily: string;
}

/** xterm 实例句柄：父组件用于展开面板 / 切换 Tab 时聚焦输入区。 */
export interface PtyTerminalHandle {
  focus(): void;
}

/**
 * pty 终端视图：xterm 渲染 + fit 自适应 + 输出回放。
 * 底部面板与右侧栏共用 pty 输出与字符网格；显示位置的生命周期独立于 pty。
 */
export function PtyTerminal({
  subscribeData,
  replay,
  windowsPty,
  onData,
  connectViewport,
  visible,
  ariaLabel,
  fontFamily,
  ref,
}: PtyTerminalProps & { ref?: React.Ref<PtyTerminalHandle> }) {
  const t = useT();
  const { showToast } = useUiStore();
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const viewportRef = useRef<TerminalViewport | null>(null);
  const fitRef = useRef<(() => void) | null>(null);
  const [selectionSource, setSelectionSource] = useState<TextSelectionSource | null>(null);
  const [linkSource, setLinkSource] = useState<LinkSource | null>(null);
  const handleCopySelection = useCallback(
    (text: string): void => {
      void copyTextToClipboard(text).then((copied) => {
        showToast(t(copied ? "toast.copied" : "toast.copyFailed"));
      });
    },
    [showToast, t],
  );

  useImperativeHandle(
    ref,
    () => ({
      focus: () => {
        fitRef.current?.();
        viewportRef.current?.activate();
        termRef.current?.focus();
      },
    }),
    [],
  );

  // pty 绑定不随渲染变化：仅挂载时建立一次（父层按实例 id 用 key 强制重建）
  // biome-ignore lint/correctness/useExhaustiveDependencies: 生命周期只与挂载相关
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new Terminal({
      fontFamily:
        fontFamily || readToken("--font-family-mono", '"Cascadia Code", Consolas, monospace'),
      fontSize: 13,
      cursorBlink: true,
      scrollback: 5000,
      windowsPty,
      theme: readTerminalTheme(),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(container);
    term.element?.setAttribute("aria-label", ariaLabel);
    termRef.current = term;
    setSelectionSource(createTerminalSelectionSource(term, container));
    const links = createTerminalLinkSource(term);
    setLinkSource(links);
    const playback = new TerminalPlayback(term, replay());
    const viewport = connectViewport((cols, rows) => playback.resize(cols, rows));
    viewportRef.current = viewport;
    viewport.setVisible(visible);
    const unsubscribeTheme = subscribeTerminalTheme((theme) => {
      term.options.theme = theme;
    });

    const fitNow = (): void => {
      // display:none 时 proposeDimensions 仍可能给出最小网格，不能用它覆盖另一处的尺寸。
      if (container.clientWidth === 0 || container.clientHeight === 0) return;
      const dimensions = fit.proposeDimensions();
      if (dimensions) viewport.measure(dimensions.cols, dimensions.rows);
    };
    fitRef.current = fitNow;
    fitNow();

    // 回放不向 shell 回答历史控制查询；实时输出只有当前操作的视图应答一次。
    const unsubscribe = subscribeData((chunk) => playback.write(chunk));

    // 剪贴板：桌面终端惯例走 Ctrl+Shift+C / Ctrl+Shift+V（Ctrl+C 归 SIGINT）。
    // 必须抢在 xterm 之前拦下：xterm 把 Ctrl 字母组合一律折成控制字符写进 pty，
    // 不拦的话这组键等于往 shell 发信号，正在跑的命令会被打断。
    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== "keydown" || !event.ctrlKey || !event.shiftKey) return true;
      if (event.altKey || event.metaKey || event.isComposing) return true;
      if (event.code === "KeyC") {
        const selected = term.getSelection();
        event.preventDefault();
        event.stopPropagation();
        if (selected) void navigator.clipboard.writeText(selected).catch(() => {});
        return false;
      }
      if (event.code === "KeyV") {
        event.preventDefault();
        event.stopPropagation();
        void navigator.clipboard
          .readText()
          .then((text) => {
            // 空剪贴板不注入，避免把 shell 的提示符当成内容处理
            if (text) term.paste(text);
          })
          .catch(() => {});
        return false;
      }
      return true;
    });

    // 用户键盘输入 → 上层写入 pty
    const dataDisposable = term.onData((data) => {
      if (!playback.isReplaying() && viewport.isActive()) onData(data);
    });
    const activate = (): void => {
      fitNow();
      viewport.activate();
    };
    container.addEventListener("focusin", activate);
    const observer = new ResizeObserver(fitNow);
    observer.observe(container);

    return () => {
      observer.disconnect();
      container.removeEventListener("focusin", activate);
      viewport.dispose();
      viewportRef.current = null;
      fitRef.current = null;
      unsubscribeTheme();
      unsubscribe();
      dataDisposable.dispose();
      links.dispose();
      playback.dispose();
      term.dispose();
      termRef.current = null;
    };
  }, []);

  useEffect(() => {
    viewportRef.current?.setVisible(visible);
    if (visible) fitRef.current?.();
  }, [visible]);

  // 等宽字体预设切换时热更新（挂载时已按当时栈初始化）
  useEffect(() => {
    const term = termRef.current;
    if (term && fontFamily) {
      term.options.fontFamily = fontFamily;
      fitRef.current?.();
    }
  }, [fontFamily]);

  return (
    <div className={styles.container} data-selectable-text>
      <div ref={containerRef} className={styles.viewport} />
      {visible && linkSource && <LinkToolbar containerRef={containerRef} linkSource={linkSource} />}
      {visible && selectionSource && (
        <SelectionToolbar
          containerRef={containerRef}
          selectionSource={selectionSource}
          onCopy={handleCopySelection}
        />
      )}
    </div>
  );
}

/** 读取 tokens.css 变量的计算值（xterm 的 canvas 测量不支持 var() 表达式）。 */
function readToken(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}
