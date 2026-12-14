import {
  ArrowLeft,
  ArrowRight,
  ArrowSquareOut,
  Copy,
  Eye,
  EyeSlash,
  FloppyDisk,
  Globe,
  House,
  MagnifyingGlass,
  PencilSimple,
  SquareSplitHorizontal,
  X,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  isHtmlPath,
  isMarkdownPath,
  isMermaidPath,
  isNotebookPath,
  isTabularPath,
} from "../../../../shared/fileKinds";
import type { TranslateFn } from "../../../../shared/i18n";
import type { FsPreviewResult, FsSearchHit } from "../../../../shared/ipc";
import { applyLineEnding, toSavedContent } from "../../../../shared/lineEndings";
import type { CodeEditorHandle, CodeScrollAnchor } from "../../../editor/codeEditorTypes";
import { useAsyncFeedback } from "../../../hooks/useAsyncFeedback";
import { useOfficeSearchProvider } from "../../../hooks/useOfficeSearchProvider";
import { usePreviewFind } from "../../../hooks/usePreviewFind";
import { useT } from "../../../hooks/useT";
import type { OfficeSearchProvider } from "../../../office/officeSearchTypes";
import { fsService } from "../../../services/fsService";
import { useBrowserStore } from "../../../stores/browserStore";
import { composerDraftKey } from "../../../stores/composerDrafts";
import { useComposerStore } from "../../../stores/composerStore";
import { useExtensionViewStore } from "../../../stores/extensionViewStore";
import { useProjectStore } from "../../../stores/projectStore";
import { useSessionMeta } from "../../../stores/sessionStore";
import { useUiStore } from "../../../stores/uiStore";
import { copyTextToClipboard } from "../../../utils/clipboard";
import { countCodeLines } from "../../../utils/codeLines";
import { createFileLeaveGuard } from "../../../utils/fileLeaveGuard";
import {
  normalizePathKey,
  parseLineCol,
  pathBasename,
  relativeToPath,
  resolveForPreview,
  resolvePath,
  toNativePath,
} from "../../../utils/fileOpen";
import { canRenderMermaid } from "../../../utils/mermaidPreview";
import { officeSelectionSource } from "../../../utils/officeSelection";
import { normalizeDirPath, parentDirPath } from "../../../utils/paths";
import { previewDocumentRoot } from "../../../utils/previewDocument";
import {
  canGoBack,
  canGoForward,
  emptyPreviewHistory,
  type PreviewHistory,
  pushPreviewHistory,
  stepPreviewHistory,
} from "../../../utils/previewHistory";
import type { TextSelectionSource } from "../../../utils/textSelection";
import { MermaidBlock } from "../../markdown/MermaidBlock";
import { SelectionToolbar } from "../../SessionArea/SelectionToolbar";
import { WorkdirChip } from "../../SessionArea/WorkdirChip";
import { ActionFeedbackIcon } from "../../ui/ActionFeedbackIcon";
import { CodeEditor } from "../../ui/CodeEditor";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { ContextMenu } from "../../ui/ContextMenu";
import { CopyButton } from "../../ui/CopyButton";
import { IconButton } from "../../ui/IconButton";
import type { MenuItem } from "../../ui/Menu";
import styles from "../ContextSidebar.module.css";
import { DelimitedPreview } from "./DelimitedPreview";
import panelStyles from "./FilePanel.module.css";
import { FilePanelLayout } from "./FilePanelLayout";
import { FileTree } from "./FileTree";
import { ImagePreview } from "./ImagePreview";
import { MarkdownPreview, type MarkdownViewMode } from "./MarkdownPreview";
import { MediaPreview } from "./MediaPreview";
import { NotebookPreview } from "./NotebookPreview";
import { OfficePreview } from "./office/OfficePreview";
import { OfficeSearchPanel } from "./office/OfficeSearchPanel";
import { PdfPreview } from "./PdfPreview";
import { PreviewFindBar } from "./PreviewFindBar";
import { SearchPopover, type SearchPopoverHandle } from "./SearchPopover";
import { SourceSearchPanel } from "./SourceSearchPanel";

interface PreviewState {
  /** 所属项目根目录：项目切换后旧预览/搜索结果直接失效，避免误展示。 */
  root: string;
  path: string;
  result: FsPreviewResult;
  /** `path:line` 打开时的目标行（1-based）；树/搜索打开为 null。 */
  focusLine: number | null;
}

interface MatchState {
  root: string;
  hits: FsSearchHit[];
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** 标题栏右侧元信息：文本看行数，图片/二进制看体积（图片加载后补分辨率）。 */
function previewMeta(result: FsPreviewResult, imageSize: string | null, t: TranslateFn): string {
  if (result.kind === "text") {
    return t("panels.files.lineCount", {
      count: countCodeLines(result.content),
    });
  }
  if (result.kind === "image") return imageSize ?? formatBytes(result.byteLength);
  return formatBytes(result.byteLength);
}

/** 刚写完盘的一小段时间内，目录 watch 的回推视为自己引发的（不是外部改动）。 */
const SELF_WRITE_GRACE_MS = 600;

/** 源码与专用排版预览分流；截断源码也走同一视图，但保持只读。 */
function isSourcePreview(
  preview: PreviewState,
  mdMode: MarkdownViewMode,
  mermaidMode: MarkdownViewMode,
): boolean {
  if (preview.result.kind !== "text") return false;
  // 表格 / Notebook 的专用预览是排版结果，与源码不是一一对应的字符流
  if (isTabularPath(preview.path) || isNotebookPath(preview.path)) return false;
  // Markdown 文档流同理：要编辑得先切到源码态
  if (isMarkdownPath(preview.path)) return mdMode === "source";
  if (isMermaidPath(preview.path)) {
    return (
      mermaidMode === "source" ||
      preview.result.truncated ||
      !canRenderMermaid(preview.result.content)
    );
  }
  return true;
}

/** 编辑器文档形态：CodeMirror 按 `\n` 切行，基线必须同一形态才能干净地比脏。 */
function toEditorText(text: string): string {
  return applyLineEnding(text, "lf");
}

/** 右侧"文件"Tab：快速打开搜索 + 项目文件树 + 只读预览 / 就地编辑（docs/design/03 §5）。 */
export function FilePanel({ active = true }: { active?: boolean }) {
  const t = useT();
  const {
    showToast,
    fileSearchTick,
    fileOpenRequest,
    fileRevealRequest,
    browserEnabled,
    registerLeaveGuard,
    openSidebarTab,
  } = useUiStore();
  const browserStore = useBrowserStore();
  const { currentProject } = useProjectStore();
  const { sessionWorkingDir, activeSessionId, switchingTo, phase } = useSessionMeta();
  const { quoteComposer } = useComposerStore();
  const { hasBlockingViewFor } = useExtensionViewStore();
  const rootDir = currentProject?.dir ?? null;

  const [query, setQuery] = useState("");
  const [openBesideTree, setOpenBesideTree] = useState(false);
  /** 异步打开读取最新布局，切换布局本身不取消已消费的打开请求。 */
  const openBesideTreeRef = useRef(openBesideTree);
  openBesideTreeRef.current = openBesideTree;
  const [matches, setMatches] = useState<MatchState | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [imageSize, setImageSize] = useState<string | null>(null);
  /** Markdown 预览/源码两态：提升到面板层，跨文件切换与返回文件树后保持。 */
  const [mdViewMode, setMdViewMode] = useState<MarkdownViewMode>("preview");
  const [mermaidViewMode, setMermaidViewMode] = useState<MarkdownViewMode>("preview");
  /** 预览回退/前进历史：项目切换即整体失效。 */
  const [history, setHistory] = useState<PreviewHistory>(emptyPreviewHistory);
  const searchRef = useRef<HTMLInputElement>(null);
  const [searchFocusTick, setSearchFocusTick] = useState(1);
  const lastSearchTickRef = useRef(fileSearchTick);
  const searchSeqRef = useRef(0);
  /** 源码读写共用 CodeMirror 实例，草稿归编辑器所有。 */
  const [editing, setEditing] = useState(false);
  const [dirty, setDirty] = useState(false);
  /** 编辑器基线（LF 形态，与编辑器文档同形）；预览内容是磁盘原文，可能是 CRLF。 */
  const [editorBaseline, setEditorBaseline] = useState("");
  /** 编辑器重挂载信号：外部版本落到编辑器 = 换实例（撤销历史随之作废）。 */
  const [editorReloadTick, setEditorReloadTick] = useState(0);
  /** 磁盘已变而本地有未保存改动：头部提示，真正拦截在保存时。 */
  const [externalChanged, setExternalChanged] = useState(false);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const editorRef = useRef<CodeEditorHandle | null>(null);
  const previewScrollAnchorRef = useRef<CodeScrollAnchor | undefined>(undefined);
  /** 自己刚写盘的时刻：目录 watch 会回推同一次改动，别把自家保存读成外部改动。 */
  const selfWriteAtRef = useRef(0);
  /** 预览内容落在 panelBody 里：划选工具条容器、全选与右键菜单都按它取范围。 */
  const panelBodyRef = useRef<HTMLDivElement>(null);
  /** 目录独立滚动，切换预览和搜索结果时保留原位置。 */
  const fileListBodyRef = useRef<HTMLDivElement>(null);
  const fileTreeScrollRef = useRef({ root: rootDir, top: 0 });
  // 回根目录时重置展开状态，避免重新挂载后重放上一次「在树中定位」。
  const [treeReset, setTreeReset] = useState<{ key: number; revealTick?: number }>({ key: 0 });
  /** 预览区右键菜单（光标坐标 + 右键时已有的选区文本）。 */
  const [previewMenu, setPreviewMenu] = useState<{
    x: number;
    y: number;
    selected: string;
  } | null>(null);
  /** 预览读取序号：丢弃过期读取结果（快速连开文件 / 历史导航连点）。 */
  const previewSeqRef = useRef(0);
  useEffect(
    () => () => {
      previewSeqRef.current += 1;
    },
    [],
  );
  /** 预览/打开请求的 root 标记：无项目时用 ""，切项目后旧预览失效。 */
  const rootKey = rootDir ?? "";
  /** 上一次已提交的项目根目录；项目切换也必须经过脏草稿离开保护。 */
  const previousRootRef = useRef(rootKey);
  /** 当前有效的预览；项目切换确认期间暂时保留旧预览，避免编辑器先卸载导致草稿丢失。 */
  const activePreview =
    preview && (preview.root === rootKey || (editing && preview.root !== rootKey)) ? preview : null;
  const { state: saveFeedback, run: runSaveFeedback } = useAsyncFeedback(
    JSON.stringify([activePreview?.root, activePreview?.path, editing, editorReloadTick]),
  );
  const saveBusy = saveFeedback === "loading";
  const activePreviewRef = useRef(activePreview);
  activePreviewRef.current = activePreview;
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const sourcePreview =
    activePreview !== null && isSourcePreview(activePreview, mdViewMode, mermaidViewMode);
  const mermaidLimited =
    activePreview?.result.kind === "text" &&
    isMermaidPath(activePreview.path) &&
    (activePreview.result.truncated || !canRenderMermaid(activePreview.result.content));
  const officeFramePreview =
    activePreview?.result.kind === "office" &&
    activePreview.result.status === "ready" &&
    activePreview.result.format !== "spreadsheet";
  const officeReady =
    activePreview?.result.kind === "office" && activePreview.result.status === "ready";
  const [officeSearchProvider, setOfficeSearchProvider] = useOfficeSearchProvider();
  const [searchOpen, setSearchOpen] = useState(false);
  const fileFindRef = useRef<SearchPopoverHandle>(null);
  const officeSelection = useMemo(() => officeSelectionSource(panelBodyRef), []);
  const sourceSelection = useMemo<TextSelectionSource>(
    () => ({
      read: () => editorRef.current?.getSelection() ?? null,
      clear: () => editorRef.current?.clearSelection(),
      subscribe: (listener) => editorRef.current?.subscribeSelection(listener) ?? (() => {}),
    }),
    [],
  );
  /** A single header control owns search visibility for every searchable file surface. */
  const searchablePreview =
    activePreview !== null &&
    (activePreview.result.kind === "text" || activePreview.result.kind === "pdf" || officeReady);
  const searchContentKey = activePreview
    ? `${activePreview.root}:${activePreview.path}:${sourcePreview ? "source" : "preview"}#${editorReloadTick}`
    : null;
  const documentSearch = searchablePreview && !sourcePreview && !officeReady;
  const find = usePreviewFind(panelBodyRef, documentSearch ? searchContentKey : null);
  const openFind = useCallback(() => fileFindRef.current?.openSearch(), []);
  const closeFind = useCallback(() => fileFindRef.current?.closeSearch(), []);
  const handleSearchOpenChange = useCallback(
    (open: boolean): void => {
      setSearchOpen(open);
      if (documentSearch && open) find.openFind();
      else find.close();
    },
    [documentSearch, find.openFind, find.close],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: Content identity and visibility reset the shared search lifecycle.
  useEffect(() => {
    setSearchOpen(false);
    find.close();
  }, [active, searchContentKey, find.close]);

  useEffect(() => {
    if (!active || !searchablePreview) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (event.key.toLowerCase() !== "f") return;
      event.preventDefault();
      openFind();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, searchablePreview, openFind]);

  // 搜索防抖（快速打开：主进程递归文件名匹配）
  useEffect(() => {
    if (!rootDir) return;
    const keyword = query.trim();
    if (!keyword) {
      setMatches(null);
      return;
    }
    const seq = ++searchSeqRef.current;
    const timer = window.setTimeout(() => {
      fsService.search(rootDir, keyword).then((hits) => {
        if (searchSeqRef.current === seq) setMatches({ root: rootDir, hits });
      });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [query, rootDir]);

  const openPreview = useCallback(
    (
      path: string,
      preloaded?: FsPreviewResult,
      focusLine: number | null = null,
      mode: "push" | "silent" = "push",
    ): void => {
      setSelectedPath(path);
      setPreviewLoading(true);
      setPreview((current) =>
        current?.result.kind === "image" || current?.result.kind === "media" ? null : current,
      );
      if (isMermaidPath(path)) setMermaidViewMode(focusLine === null ? "preview" : "source");
      previewScrollAnchorRef.current = undefined;
      setImageSize(null);
      // 换文件即退出编辑：草稿只属于当前文件（脏内容已在 guardLeave 里问过）
      setEditing(false);
      setDirty(false);
      setExternalChanged(false);
      // 序号守卫：快速连开两个文件时，慢的旧读取不得覆盖新内容/历史
      const seq = ++previewSeqRef.current;
      const load = preloaded ? Promise.resolve(preloaded) : fsService.preview(path);
      load
        .then((result) => {
          if (seq !== previewSeqRef.current) return;
          setEditorBaseline(result.kind === "text" ? toEditorText(result.content) : "");
          setEditorReloadTick((n) => n + 1);
          setPreview({ root: rootKey, path, result, focusLine });
          // 历史导航（silent）不重复入栈；读取失败同样不入栈
          if (mode === "push") {
            setHistory((h) => pushPreviewHistory(h, { root: rootKey, path, focusLine }));
          }
        })
        .catch((err: unknown) => {
          if (seq !== previewSeqRef.current) return;
          const message = err instanceof Error ? err.message : t("panels.files.readFailed");
          showToast(message);
          setPreview(null);
        })
        .finally(() => {
          if (seq === previewSeqRef.current) setPreviewLoading(false);
        });
    },
    [rootKey, showToast, t],
  );

  // ---- 就地编辑（docs/design/141）----

  /** 有未保存改动吗：以编辑器文档为准（去抖的 dirty 只是给头部看的一个影子）。 */
  const hasUnsavedDraft = useCallback((): boolean => {
    const editor = editorRef.current;
    if (!editingRef.current || !editor) return false;
    editor.recomputeDirty();
    return editor.isDirty();
  }, []);

  /** 退出编辑态、保留预览（不带确认的那一步）。 */
  const dropEditing = useCallback((): void => {
    const target = activePreviewRef.current;
    if (editingRef.current && target?.result.kind === "text") {
      editorRef.current?.resetDocument(toEditorText(target.result.content));
    }
    editingRef.current = false;
    setEditing(false);
    setDirty(false);
    setExternalChanged(false);
  }, []);

  const leaveGuard = useMemo(
    () =>
      createFileLeaveGuard({
        hasUnsavedDraft,
        discardDraft: dropEditing,
        onPrompt: setLeaveOpen,
      }),
    [hasUnsavedDraft, dropEditing],
  );
  const guardLeave = leaveGuard.request;

  useLayoutEffect(() => {
    registerLeaveGuard((action) =>
      guardLeave(() => {
        dropEditing();
        action();
      }),
    );
    return () => {
      registerLeaveGuard(null);
      leaveGuard.cancel();
    };
  }, [registerLeaveGuard, guardLeave, dropEditing, leaveGuard]);

  // 项目切换后浏览历史整体失效；有脏草稿时必须先确认再清掉旧预览
  useEffect(() => {
    if (previousRootRef.current === rootKey) return;
    previousRootRef.current = rootKey;
    previewSeqRef.current += 1;
    setPreviewLoading(false);
    setHistory(emptyPreviewHistory);

    if (editingRef.current && hasUnsavedDraft()) {
      leaveGuard.cancel();
      guardLeave(() => {
        dropEditing();
        setPreview(null);
        setExternalChanged(false);
      });
      return;
    }

    setEditing(false);
    setDirty(false);
    setExternalChanged(false);
    setPreview(null);
  }, [rootKey, dropEditing, hasUnsavedDraft, guardLeave, leaveGuard]);

  /** 保存草稿。 */
  const saveDraft = useCallback(
    (force = false): Promise<boolean | "conflict"> =>
      runSaveFeedback<boolean | "conflict">(async (isCurrent) => {
        const editor = editorRef.current;
        const target = activePreviewRef.current;
        if (
          !editingRef.current ||
          !editor?.isReady() ||
          !target ||
          target.result.kind !== "text" ||
          target.result.truncated
        )
          return false;
        const edited = editor.getValue();
        // 写盘内容还原原文件的换行风格；编辑器文档本身是纯 LF 形态（基线同形）
        const content = toSavedContent(edited, target.result.content);
        const isCurrentTarget = (): boolean =>
          isCurrent() &&
          editingRef.current &&
          editorRef.current === editor &&
          activePreviewRef.current?.root === target.root &&
          activePreviewRef.current?.path === target.path;
        try {
          const result = await fsService.saveText({
            path: target.path,
            content,
            expectedMtimeMs: target.result.mtimeMs,
            force,
          });
          if (!isCurrentTarget()) return false;
          if (result.status === "conflict") {
            setConflictOpen(true);
            return "conflict";
          }
          selfWriteAtRef.current = Date.now();
          if (editorRef.current !== editor) return false;
          // Save-and-continue may run before React commits this update.
          // Keep the authoritative disk snapshot current before leaving edit mode.
          const current = activePreviewRef.current;
          if (current?.result.kind !== "text" || current.path !== target.path) return false;
          activePreviewRef.current = {
            ...current,
            result: {
              ...current.result,
              content,
              byteLength: result.byteLength,
              mtimeMs: result.mtimeMs,
            },
          };
          setPreview((prev) =>
            prev &&
            prev.result.kind === "text" &&
            normalizePathKey(prev.path) === normalizePathKey(target.path)
              ? {
                  ...prev,
                  result: {
                    ...prev.result,
                    content,
                    byteLength: result.byteLength,
                    mtimeMs: result.mtimeMs,
                  },
                }
              : prev,
          );
          editor.setBaseline(edited);
          setEditorBaseline(edited);
          setDirty(editor.isDirty());
          setExternalChanged(false);
          showToast(t("panels.files.savedToast"));
          return true;
        } catch (err) {
          if (!isCurrentTarget()) return false;
          showToast(
            t("panels.files.saveFailed", {
              message: err instanceof Error ? err.message : String(err),
            }),
          );
          return false;
        }
      }),
    [runSaveFeedback, showToast, t],
  );
  /** Ctrl+S 监听器只注册一次，通过 ref 取最新的保存函数。 */
  const saveDraftRef = useRef(saveDraft);
  saveDraftRef.current = saveDraft;

  /** 把磁盘上的新版本落到面板：无脏内容就静默换，有脏内容只挂提示。 */
  const applyDiskVersion = useCallback(async (): Promise<void> => {
    const target = activePreviewRef.current;
    if (!target) return;
    const result = await fsService.preview(target.path).catch(() => null);
    if (!result) {
      showToast(t("panels.files.fileGone"));
      return;
    }
    // 读完再确认一次目标：期间可能已经切走 / 关了预览
    const latest = activePreviewRef.current;
    if (!latest || latest !== target) return;

    // URL 已绑定路径、大小与 mtime；同版本目录通知不重建图片或播放器。
    if (
      ((latest.result.kind === "media" && result.kind === "media") ||
        (latest.result.kind === "image" && result.kind === "image")) &&
      result.url === latest.result.url
    ) {
      return;
    }

    if (
      latest.result.kind === "text" &&
      result.kind === "text" &&
      result.content === latest.result.content
    ) {
      // 内容没变（常见于自家写入的回推）→ 只同步基线 mtime，免得下次保存误报冲突
      setPreview((prev) =>
        prev &&
        prev.result.kind === "text" &&
        normalizePathKey(prev.path) === normalizePathKey(target.path)
          ? { ...prev, result: { ...prev.result, mtimeMs: result.mtimeMs } }
          : prev,
      );
      return;
    }

    if (editingRef.current && (editorRef.current?.isDirty() ?? false)) {
      setExternalChanged(true);
      return;
    }

    setPreview({ ...latest, result });
    setExternalChanged(false);
    setEditorReloadTick((n) => n + 1);
    if (result.kind === "text") {
      setEditorBaseline(toEditorText(result.content));
      if (editorRef.current) {
        previewScrollAnchorRef.current = editorRef.current.getScrollAnchor();
      }
      setDirty(false);
      if (result.truncated) setEditing(false);
      return;
    }
    // 文件在磁盘上变成了二进制 / 图片：编辑态失效
    dropEditing();
  }, [dropEditing, showToast, t]);

  // 预览打开期间监听所在目录（主进程按引用计数复用文件树已有的 watcher）
  const previewPath = activePreview?.path ?? null;
  useEffect(() => {
    if (!previewPath) return;
    const dir = parentDirPath(previewPath);
    if (!dir) return;
    void fsService.watch(dir);
    return () => {
      void fsService.unwatch(dir);
    };
  }, [previewPath]);

  useEffect(() => {
    const unsubscribe = fsService.onChanged((message) => {
      const target = activePreviewRef.current;
      if (!target || message.dirs.length === 0) return;
      if (
        message.paths &&
        !message.paths.some((file) => normalizePathKey(file) === normalizePathKey(target.path))
      ) {
        return;
      }
      // 自家保存的回推（watcher 是异步的）：不当外部改动处理
      if (Date.now() - selfWriteAtRef.current < SELF_WRITE_GRACE_MS) return;
      const dirKey = normalizeDirPath(parentDirPath(target.path));
      if (!message.dirs.some((dir) => normalizeDirPath(dir) === dirKey)) return;
      void applyDiskVersion();
    });
    return unsubscribe;
  }, [applyDiskVersion]);

  /** 冲突框里的「重新加载」：丢掉本地草稿，换成磁盘版本。 */
  const reloadFromDisk = useCallback(async (): Promise<void> => {
    setConflictOpen(false);
    const target = activePreviewRef.current;
    if (!target) return;
    const result = await fsService.preview(target.path).catch(() => null);
    if (!result) {
      showToast(t("panels.files.fileGone"));
      return;
    }
    if (activePreviewRef.current !== target) return;
    setPreview((prev) =>
      prev && normalizePathKey(prev.path) === normalizePathKey(target.path)
        ? { ...prev, result }
        : prev,
    );
    setExternalChanged(false);
    if (result.kind !== "text") {
      dropEditing();
      return;
    }
    setEditorBaseline(toEditorText(result.content));
    if (editorRef.current) {
      previewScrollAnchorRef.current = editorRef.current.getScrollAnchor();
    }
    setEditorReloadTick((n) => n + 1);
    setDirty(false);
    if (result.truncated) setEditing(false);
  }, [dropEditing, showToast, t]);

  /** 进编辑态只切配置，滚动、选区、查找都留在原视图。 */
  const beginEdit = (): void => {
    const target = activePreviewRef.current;
    if (!target) return;
    if (target.result.kind !== "text" || target.result.truncated || !sourcePreview) return;
    // 超限图表原本是自动源码态，保存缩小后也不能提前卸载正在编辑的视图。
    if (isMermaidPath(target.path)) setMermaidViewMode("source");
    setEditorBaseline(toEditorText(target.result.content));
    setDirty(false);
    setExternalChanged(false);
    setEditing(true);
  };

  /** 退出编辑（脏内容先确认）。 */
  const requestExitEdit = (): void => {
    guardLeave(dropEditing);
  };

  // Ctrl+S 保存：编辑器内部也绑了 Mod-s（它 preventDefault 过，这里靠 defaultPrevented 让位）
  useEffect(() => {
    if (!active || !editing) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      void saveDraftRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, editing]);

  const activeMatches = matches && matches.root === (rootDir ?? "") ? matches.hits : null;
  const fileTreeVisible =
    !!rootDir &&
    (openBesideTree || (activePreview === null && !previewLoading)) &&
    activeMatches === null;

  // 树始终挂载，展开状态仍在；重新显示时在绘制前恢复滚动，且不沿用其他项目的位置。
  useLayoutEffect(() => {
    if (fileTreeScrollRef.current.root !== rootDir) {
      fileTreeScrollRef.current = { root: rootDir, top: 0 };
    }
    if (fileTreeVisible && fileListBodyRef.current) {
      fileListBodyRef.current.scrollTop = fileTreeScrollRef.current.top;
    }
  }, [fileTreeVisible, rootDir]);

  /** 历史导航（后退/前进）：重读目标文件并恢复 :line 定位。 */
  const navigateHistory = useCallback(
    (delta: number): void => {
      const step = stepPreviewHistory(history, delta);
      if (!step) return;
      guardLeave(() => {
        setHistory({ entries: history.entries, index: step.index });
        openPreview(step.entry.path, undefined, step.entry.focusLine, "silent");
      });
    },
    [history, openPreview, guardLeave],
  );

  /** 关闭预览回到文件树：浏览历史一并作废，下次打开重新建栈。 */
  const closePreview = useCallback((): void => {
    previewSeqRef.current += 1;
    setPreviewLoading(false);
    setPreview(null);
    setHistory(emptyPreviewHistory);
    dropEditing();
  }, [dropEditing]);

  const returnToRoot = (): void => {
    guardLeave(() => {
      closePreview();
      searchSeqRef.current += 1;
      setQuery("");
      setMatches(null);
      setSelectedPath(null);
      fileTreeScrollRef.current = { root: rootDir, top: 0 };
      if (fileListBodyRef.current) fileListBodyRef.current.scrollTop = 0;
      setTreeReset((prev) => ({ key: prev.key + 1, revealTick: fileRevealRequest?.tick }));
    });
  };

  // 消费命令 tick 后再改变预览；取消确认不会因组件重渲染重放同一次 Ctrl+P。
  useEffect(() => {
    if (!active || fileSearchTick === lastSearchTickRef.current) return;
    lastSearchTickRef.current = fileSearchTick;
    const showSearch = (): void => {
      if (!openBesideTreeRef.current) closePreview();
      setSearchFocusTick((tick) => tick + 1);
    };
    if (openBesideTreeRef.current) showSearch();
    else guardLeave(showSearch);
  }, [active, fileSearchTick, closePreview, guardLeave]);

  // 预览关闭后的下一次提交才有搜索框；后台确认框也不能被这次聚焦打断。
  useLayoutEffect(() => {
    if (!active || leaveOpen || searchFocusTick === 0) return;
    searchRef.current?.focus();
    searchRef.current?.select();
  }, [active, leaveOpen, searchFocusTick]);

  /** 多命中时退回快速打开列表，不瞎开第一个。 */
  const showSearchMatches = useCallback(
    (hits: FsSearchHit[], keyword: string): void => {
      if (!openBesideTreeRef.current) {
        setPreview(null);
        setHistory(emptyPreviewHistory);
        setSelectedPath(null);
      }
      setPreviewLoading(false);
      setQuery(keyword);
      setMatches({ root: rootDir ?? "", hits });
      window.setTimeout(() => {
        searchRef.current?.focus();
        searchRef.current?.select();
      }, 0);
    },
    [rootDir],
  );

  // 会话区 FileLink 等发起的打开请求（docs/design/03 §5.1）
  // 只响应 tick 递增：root/cwd 变化不重放同一请求
  const openTick = fileOpenRequest?.tick;
  const openRequestRef = useRef(fileOpenRequest);
  openRequestRef.current = fileOpenRequest;
  const lastOpenTickRef = useRef<number | null>(null);

  useEffect(() => {
    if (openTick === undefined || openTick === lastOpenTickRef.current) return;
    lastOpenTickRef.current = openTick;
    const raw = openRequestRef.current?.path;
    if (!raw) return;
    let cancelled = false;
    const seq = ++previewSeqRef.current;
    setPreviewLoading(true);
    setImageSize(null);

    resolveForPreview(raw, sessionWorkingDir, rootDir)
      .then((resolved) => {
        if (cancelled || seq !== previewSeqRef.current) return;
        if (resolved.status === "ok") {
          const { line } = parseLineCol(raw);
          // 有未保存草稿时先问一次，读取结果先挂着（多读一次文件无害）
          if (!guardLeave(() => openPreview(resolved.path, resolved.result, line))) {
            setPreviewLoading(false);
          }
          return;
        }
        setPreviewLoading(false);
        if (resolved.status === "ambiguous") {
          const showMatches = (): void =>
            showSearchMatches(resolved.hits, pathBasename(resolvePath(raw, sessionWorkingDir)));
          if (openBesideTreeRef.current) showMatches();
          else guardLeave(showMatches);
          return;
        }
        setPreviewLoading(false);
        guardLeave(() => {
          setPreview(null);
          showToast(t("panels.files.notFound", { path: raw }));
        });
      })
      .catch(() => {
        if (!cancelled && seq === previewSeqRef.current) {
          setPreviewLoading(false);
          showToast(t("panels.files.openFailed", { path: raw }));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    openTick,
    sessionWorkingDir,
    rootDir,
    openPreview,
    showSearchMatches,
    showToast,
    t,
    guardLeave,
  ]);

  // 树定位请求：双栏仅定位目录，单栏经离开保护退回树视图。
  const revealTick = fileRevealRequest?.tick;
  const lastRevealTickRef = useRef<number | null>(null);
  useEffect(() => {
    if (revealTick === undefined || revealTick === lastRevealTickRef.current) return;
    lastRevealTickRef.current = revealTick;
    if (openBesideTree) {
      setMatches(null);
      setQuery("");
      return;
    }
    guardLeave(() => {
      setPreview(null);
      setMatches(null);
      setQuery("");
      dropEditing();
    });
  }, [revealTick, openBesideTree, guardLeave, dropEditing]);

  const onSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Enter" && matches && matches.root === rootDir && matches.hits.length > 0) {
      guardLeave(() => openPreview(matches.hits[0].path));
    }
  };

  const openInSystem = (path: string): void => {
    fsService.openPath(path).catch((err: unknown) => {
      showToast(err instanceof Error ? err.message : t("panels.files.systemOpenFailed"));
    });
  };

  /** HTML 交由侧栏浏览器渲染（file:// 专用通道）：store 内聚了「打开 + 切 Tab」。 */
  const openInSideBrowser = (filePath: string): void => {
    void browserStore.openLocalFile(filePath);
  };

  /** 可复制的全文：仅文本类预览有（图片/PDF/二进制不提供「复制全文」）。 */
  const previewText = activePreview?.result.kind === "text" ? activePreview.result.content : null;
  /** 当前预览能不能就地编辑（纯文本 + 未截断 + 非表格/Notebook；md 需源码态）。 */
  const editablePreview =
    sourcePreview && activePreview?.result.kind === "text" && !activePreview.result.truncated;

  // 划选工具条的引用落点在输入栏：与会话区同一套置灰口径（切换中 / 阻断浮层 / 无会话）
  const hasBlockingView = hasBlockingViewFor(activeSessionId);
  const quoteDisabled = switchingTo !== null || hasBlockingView || activeSessionId === null;
  const quoteDisabledHint =
    switchingTo !== null
      ? t("session.restoringShort")
      : hasBlockingView
        ? t("session.blockedByOverlay")
        : activeSessionId === null
          ? t("panels.files.quoteNoSession")
          : "";

  /** 写剪贴板 + 双向反馈（与会话区同一范式）。 */
  const copyToClipboard = useCallback(
    (text: string): void => {
      void copyTextToClipboard(text).then((ok) =>
        showToast(ok ? t("toast.copied") : t("toast.copyFailed")),
      );
    },
    [showToast, t],
  );

  /** 复制预览全文的异步边界：只有系统剪贴板实际写入成功才进入成功态。 */
  const copyPreviewContent = useCallback(async (text: string): Promise<void> => {
    if (!(await copyTextToClipboard(text))) throw new Error("clipboard-write-failed");
  }, []);

  /** 「全选预览内容」：直接对滚动容器建选区，不依赖用户光标位置。 */
  const selectAllPreview = useCallback((): void => {
    if (sourcePreview) {
      editorRef.current?.selectAll();
      return;
    }
    const body = previewDocumentRoot(panelBodyRef.current);
    const selection = body?.ownerDocument.defaultView?.getSelection();
    if (!body || !selection) return;
    const range = body.ownerDocument.createRange();
    range.selectNodeContents(body);
    selection.removeAllRanges();
    selection.addRange(range);
  }, [sourcePreview]);

  /**
   * 预览区右键：先抑掉 Chromium 默认菜单，再开自绘菜单（与会话区 docs/design/12 同口径）。
   * 没有预览时（文件树 / 搜索结果）只抑制，不给菜单——那些位置由各自的行菜单负责。
   */
  const openPreviewMenu = (event: React.MouseEvent<HTMLDivElement>): void => {
    // 编辑态交回 Chromium 原生菜单：剪切 / 粘贴是编辑的刚需，自绘菜单还没有剪贴板读写通道
    if (editing || activePreview?.result.kind === "media") return;
    event.preventDefault();
    if (!activePreview) return;
    const selection = window.getSelection();
    const body = panelBodyRef.current;
    const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
    const insideSelection =
      body !== null &&
      selection !== null &&
      range !== null &&
      !selection.isCollapsed &&
      body.contains(range.commonAncestorContainer);
    setPreviewMenu({
      x: event.clientX,
      y: event.clientY,
      selected: officeFramePreview
        ? (officeSelection.read()?.getText() ?? "")
        : sourcePreview
          ? (editorRef.current?.getSelectedText() ?? "")
          : insideSelection
            ? selection.toString()
            : "",
    });
  };

  const previewMenuItems: MenuItem[] = previewMenu
    ? [
        {
          key: "selection",
          label: t("panels.files.copySelection"),
          disabled: previewMenu.selected.trim().length === 0,
          onSelect: () => copyToClipboard(previewMenu.selected),
        },
        { key: "selectAll", label: t("panels.files.selectAll"), onSelect: selectAllPreview },
        ...(editablePreview
          ? [{ key: "edit", label: t("panels.files.edit"), onSelect: beginEdit }]
          : []),
        ...(activePreview
          ? [
              {
                key: "copyPath",
                label: t("panels.files.copyPath"),
                dividerBefore: true,
                onSelect: () => copyToClipboard(toNativePath(activePreview.path)),
              },
              {
                key: "openSystem",
                label: t("panels.files.openInSystem"),
                onSelect: () => openInSystem(activePreview.path),
              },
            ]
          : []),
      ]
    : [];

  /**
   * 引用到输入栏：来源文件加选区快照。Office 快照还包含阅读页/标题或单元格范围。
   */
  const quoteFromPreview = useCallback(
    (text: string): void => {
      if (!activePreview) return;
      const source = toNativePath(relativeToPath(rootDir ?? "", activePreview.path));
      quoteComposer(`${source}\n${text}`, composerDraftKey(activeSessionId, rootDir, phase));
    },
    [activePreview, activeSessionId, phase, quoteComposer, rootDir],
  );

  const layoutToggle = (
    <IconButton
      title={t("panels.files.openBesideTree")}
      className={panelStyles.layoutToggle}
      active={openBesideTree}
      aria-pressed={openBesideTree}
      disabled={!rootDir}
      onClick={() => setOpenBesideTree((current) => !current)}
    >
      <SquareSplitHorizontal size={20} weight={openBesideTree ? "fill" : "regular"} />
    </IconButton>
  );

  const navigation = (
    <div
      className={styles.panelBody}
      ref={fileListBodyRef}
      onScroll={(event) => {
        if (fileTreeVisible) {
          fileTreeScrollRef.current = { root: rootDir, top: event.currentTarget.scrollTop };
        }
      }}
    >
      {!rootDir ? (
        <p className={panelStyles.noMatch}>{t("panels.files.selectProject")}</p>
      ) : activeMatches !== null ? (
        activeMatches.length > 0 ? (
          <ul className={panelStyles.matchList}>
            {activeMatches.map((hit) => (
              <li key={hit.path}>
                <button
                  type="button"
                  className={[
                    panelStyles.matchItem,
                    selectedPath !== null &&
                    normalizePathKey(selectedPath) === normalizePathKey(hit.path)
                      ? panelStyles.selected
                      : "",
                  ].join(" ")}
                  onClick={() => guardLeave(() => openPreview(hit.path))}
                >
                  <span className={panelStyles.matchName}>{hit.displayPath.split("/").at(-1)}</span>
                  <span className={panelStyles.matchPath}>{hit.displayPath}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className={panelStyles.noMatch}>{t("panels.files.noMatch")}</p>
        )
      ) : null}
      {rootDir && (
        <div hidden={!fileTreeVisible}>
          <FileTree
            key={treeReset.key}
            rootDir={rootDir}
            selectedPath={selectedPath}
            onSelectFile={(path) => guardLeave(() => openPreview(path))}
            active={active && fileTreeVisible}
            revealRequest={
              fileRevealRequest?.tick === treeReset.revealTick ? null : fileRevealRequest
            }
          />
        </div>
      )}
    </div>
  );

  return (
    <>
      {(!activePreview || openBesideTree) && (
        <div className={panelStyles.searchToolbar}>
          <div className={panelStyles.searchRow}>
            <MagnifyingGlass size={16} weight="regular" className={panelStyles.searchIcon} />
            <input
              ref={searchRef}
              className={panelStyles.searchInput}
              aria-label={t("panels.files.quickOpenPlaceholder")}
              placeholder={t("panels.files.quickOpenPlaceholder")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={onSearchKeyDown}
              disabled={!rootDir}
            />
          </div>
          {layoutToggle}
          {rootDir && <WorkdirChip dir={rootDir} />}
        </div>
      )}
      <FilePanelLayout
        split={openBesideTree}
        showPreview={activePreview !== null || previewLoading}
        active={active}
        navigation={navigation}
      >
        {activePreview ? (
          <div className={panelStyles.previewHeader}>
            {!editing && (
              <>
                <IconButton
                  title={
                    canGoBack(history)
                      ? t("panels.files.backPrevious")
                      : t(openBesideTree ? "panels.files.closePreview" : "panels.files.backToTree")
                  }
                  onClick={() =>
                    guardLeave(() => (canGoBack(history) ? navigateHistory(-1) : closePreview()))
                  }
                >
                  <ArrowLeft size={16} weight="regular" />
                </IconButton>
                <IconButton
                  title={t("panels.files.forwardNext")}
                  disabled={!canGoForward(history)}
                  onClick={() => guardLeave(() => navigateHistory(1))}
                >
                  <ArrowRight size={16} weight="regular" />
                </IconButton>
                <IconButton
                  title={t("panels.files.returnToRoot")}
                  disabled={!rootDir}
                  onClick={returnToRoot}
                >
                  <House size={16} weight="regular" />
                </IconButton>
              </>
            )}
            <span className={panelStyles.previewPath} title={activePreview.path}>
              {activePreview.path}
            </span>
            <span
              className={[
                panelStyles.previewMeta,
                editing && externalChanged
                  ? panelStyles.warnMeta
                  : editing && dirty
                    ? panelStyles.dirtyMeta
                    : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              {editing
                ? externalChanged
                  ? t("panels.files.externalChanged")
                  : dirty
                    ? t("panels.files.unsaved")
                    : ""
                : previewMeta(activePreview.result, imageSize, t)}
            </span>
            {editing ? (
              <>
                <IconButton
                  title={t(
                    saveBusy
                      ? "panels.files.saving"
                      : saveFeedback === "success"
                        ? "panels.files.savedToast"
                        : "panels.files.saveHint",
                  )}
                  disabled={!dirty && saveFeedback === "idle"}
                  aria-disabled={saveBusy || !dirty || undefined}
                  aria-busy={saveBusy || undefined}
                  data-feedback-state={saveFeedback}
                  onClick={() => {
                    if (dirty) void saveDraft();
                  }}
                >
                  <ActionFeedbackIcon
                    state={saveFeedback}
                    size={16}
                    idleIcon={<FloppyDisk size={16} weight="regular" />}
                  />
                </IconButton>
                <IconButton title={t("panels.files.exitEdit")} onClick={requestExitEdit}>
                  <X size={16} weight="regular" />
                </IconButton>
              </>
            ) : (
              <>
                {isMarkdownPath(activePreview.path) && (
                  <IconButton
                    title={t("panels.files.mdToggle", {
                      mode:
                        mdViewMode === "preview"
                          ? t("panels.files.mdSource")
                          : t("panels.files.mdPreview"),
                    })}
                    onClick={() => {
                      previewScrollAnchorRef.current = undefined;
                      setMdViewMode(mdViewMode === "preview" ? "source" : "preview");
                    }}
                  >
                    {mdViewMode === "preview" ? (
                      <Eye size={16} weight="regular" />
                    ) : (
                      <EyeSlash size={16} weight="regular" />
                    )}
                  </IconButton>
                )}
                {isMermaidPath(activePreview.path) && !mermaidLimited && (
                  <IconButton
                    title={t(
                      mermaidViewMode === "preview"
                        ? "common.mermaid.showSource"
                        : "common.mermaid.showGraph",
                    )}
                    onClick={() => {
                      previewScrollAnchorRef.current = undefined;
                      setMermaidViewMode(mermaidViewMode === "preview" ? "source" : "preview");
                    }}
                  >
                    {mermaidViewMode === "preview" ? (
                      <Eye size={16} weight="regular" />
                    ) : (
                      <EyeSlash size={16} weight="regular" />
                    )}
                  </IconButton>
                )}
                {isHtmlPath(activePreview.path) && browserEnabled && (
                  <IconButton
                    title={t("panels.files.openInBrowser")}
                    onClick={() => openInSideBrowser(activePreview.path)}
                  >
                    <Globe size={16} weight="regular" />
                  </IconButton>
                )}
                {previewText !== null && activePreview && (
                  <CopyButton
                    className={panelStyles.copyButton}
                    title={t("panels.files.copyContent")}
                    onCopy={() => copyPreviewContent(previewText)}
                    onError={() => showToast(t("toast.copyFailed"))}
                    resetKey={`${activePreview.root}:${activePreview.path}:${activePreview.result.kind === "text" ? activePreview.result.mtimeMs : 0}`}
                    idleIcon={<Copy size={16} weight="regular" />}
                    iconSize={16}
                  />
                )}
                {editablePreview && (
                  <IconButton title={t("panels.files.edit")} onClick={beginEdit}>
                    <PencilSimple size={16} weight="regular" />
                  </IconButton>
                )}
                <IconButton
                  title={t("panels.files.openInSystem")}
                  onClick={() => openInSystem(activePreview.path)}
                >
                  <ArrowSquareOut size={16} weight="regular" />
                </IconButton>
              </>
            )}
            {active && searchablePreview && (
              <SearchPopover
                key={searchContentKey}
                ref={fileFindRef}
                title={t("panels.files.findTitle")}
                onOpenChange={handleSearchOpenChange}
              >
                {(close, focusTick) =>
                  sourcePreview ? (
                    <SourceSearchPanel
                      editorRef={editorRef}
                      readOnly={!editing}
                      focusTick={focusTick}
                      onClose={close}
                    />
                  ) : officeReady ? (
                    <OfficeSearchPanel
                      provider={officeSearchProvider}
                      focusTick={focusTick}
                      onClose={close}
                    />
                  ) : (
                    <PreviewFindBar
                      query={find.query}
                      count={find.count}
                      current={find.current}
                      focusTick={focusTick}
                      onQuery={find.setQuery}
                      onStep={find.step}
                      onClose={close}
                    />
                  )
                }
              </SearchPopover>
            )}
            {!openBesideTree && layoutToggle}
          </div>
        ) : null}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: 预览是只读阅读面，右键只用来开复制菜单/抑制浏览器默认菜单，不伪装成交互 role */}
        <div
          className={[styles.panelBody, sourcePreview ? panelStyles.panelBodySource : ""]
            .filter(Boolean)
            .join(" ")}
          ref={panelBodyRef}
          data-selectable-text=""
          onContextMenu={openPreviewMenu}
        >
          {sourcePreview && activePreview?.result.kind === "text" ? (
            <>
              {activePreview.result.truncated && (
                <p className={panelStyles.truncatedNote}>{t("panels.files.truncatedNote")}</p>
              )}
              {mermaidLimited && !activePreview.result.truncated && (
                <p className={panelStyles.truncatedNote}>{t("panels.files.mermaid.tooLarge")}</p>
              )}
              <CodeEditor
                key={`${activePreview.root}:${activePreview.path}#${editorReloadTick}`}
                ref={editorRef}
                filePath={activePreview.path}
                doc={toEditorText(activePreview.result.content)}
                readOnly={!editing}
                baseline={editorBaseline}
                focusLine={activePreview.focusLine}
                scrollAnchor={previewScrollAnchorRef.current}
                loadingLabel={t("panels.files.editorLoading")}
                failedLabel={t("panels.files.editorFailed")}
                ariaLabel={t("panels.files.editorAria", { path: activePreview.path })}
                onDirtyChange={setDirty}
                onSave={() => void saveDraftRef.current()}
                onFind={openFind}
              />
            </>
          ) : activePreview ? (
            <FilePreviewBody
              key={`${activePreview.root}:${activePreview.path}#${editorReloadTick}`}
              active={active}
              preview={activePreview}
              onOfficeSearchProvider={setOfficeSearchProvider}
              searchOpen={searchOpen}
              onCloseSearch={closeFind}
              onImageSize={setImageSize}
              onOpenInSystem={() => openInSystem(activePreview.path)}
              onShowMermaidSource={() => setMermaidViewMode("source")}
            />
          ) : previewLoading ? (
            <p className={panelStyles.noMatch}>{t("panels.files.loading")}</p>
          ) : (
            <p className={panelStyles.noMatch}>{t("panels.files.empty")}</p>
          )}
        </div>
      </FilePanelLayout>
      {previewMenu && (
        <ContextMenu
          position={{ x: previewMenu.x, y: previewMenu.y }}
          items={previewMenuItems}
          onClose={() => setPreviewMenu(null)}
        />
      )}
      {/* 常驻挂载：自身按 selectionchange 命令式显隐，划选预览正文才出现（docs/design/81）。
          编辑态撤掉：工具条会压在正当输入的文本上 */}
      {!editing && (
        <SelectionToolbar
          key={
            sourcePreview
              ? `${activePreview?.path}#${editorReloadTick}`
              : officeReady
                ? `office:${activePreview?.path}#${editorReloadTick}`
                : "document"
          }
          containerRef={panelBodyRef}
          selectionSource={
            sourcePreview ? sourceSelection : officeReady ? officeSelection : undefined
          }
          quoteDisabled={quoteDisabled}
          quoteDisabledHint={quoteDisabledHint}
          onCopy={copyToClipboard}
          onQuote={quoteFromPreview}
        />
      )}
      <ConfirmDialog
        open={leaveOpen}
        title={t("panels.files.discardTitle")}
        message={t("panels.files.discardMessage", { path: activePreview?.path ?? "" })}
        confirmLabel={t("panels.files.discardConfirm")}
        secondaryLabel={t("panels.files.saveAndContinue")}
        cancelLabel={t("panels.files.keepEditing")}
        tone="danger"
        busy={saveBusy}
        onConfirm={leaveGuard.discard}
        onSecondary={() => void leaveGuard.save(() => saveDraft())}
        onCancel={() => {
          leaveGuard.cancel();
          openSidebarTab("files");
        }}
      />
      <ConfirmDialog
        open={conflictOpen}
        title={t("panels.files.conflictTitle")}
        message={t("panels.files.conflictMessage", { path: activePreview?.path ?? "" })}
        confirmLabel={t("panels.files.conflictOverwrite")}
        secondaryLabel={t("panels.files.conflictReload")}
        cancelLabel={t("panels.files.keepEditing")}
        busy={saveBusy}
        onConfirm={() => {
          setConflictOpen(false);
          if (leaveGuard.isPending()) void leaveGuard.save(() => saveDraft(true));
          else void saveDraft(true);
        }}
        onSecondary={() => {
          leaveGuard.cancel();
          void reloadFromDisk();
        }}
        onCancel={() => {
          leaveGuard.cancel();
          setConflictOpen(false);
        }}
      />
    </>
  );
}

/** 专用排版预览：图片、PDF、二进制占位、Markdown、表格与 Notebook。 */
function FilePreviewBody({
  active,
  preview,
  onImageSize,
  onOpenInSystem,
  onOfficeSearchProvider,
  searchOpen,
  onCloseSearch,
  onShowMermaidSource,
}: {
  active: boolean;
  preview: PreviewState;
  onOfficeSearchProvider: (provider: OfficeSearchProvider | null) => void;
  searchOpen: boolean;
  onCloseSearch: () => void;
  onImageSize: (size: string | null) => void;
  onOpenInSystem: () => void;
  onShowMermaidSource: () => void;
}) {
  const t = useT();
  const { result } = preview;

  if (result.kind === "image") {
    if (!active) return null;
    return (
      <ImagePreview
        key={result.url}
        result={result}
        path={preview.path}
        onImageSize={onImageSize}
        onOpenInSystem={onOpenInSystem}
      />
    );
  }

  if (result.kind === "media") {
    return (
      <MediaPreview
        key={result.url}
        result={result}
        path={preview.path}
        active={active}
        onOpenInSystem={onOpenInSystem}
      />
    );
  }

  if (result.kind === "pdf") {
    return <PdfPreview result={result} onCloseSearch={onCloseSearch} />;
  }

  if (result.kind === "office") {
    return (
      <OfficePreview
        result={result}
        onOpenInSystem={onOpenInSystem}
        onSearchProvider={onOfficeSearchProvider}
        searchOpen={searchOpen}
        onCloseSearch={onCloseSearch}
      />
    );
  }

  if (result.kind === "binary") {
    return (
      <div className={panelStyles.binaryWrap}>
        <p className={panelStyles.binaryTitle}>{t("panels.files.cannotPreview")}</p>
        <p className={panelStyles.binaryMeta}>
          {formatBytes(result.byteLength)} · {t("panels.files.binaryFile")}
        </p>
        <button type="button" className={panelStyles.binaryAction} onClick={onOpenInSystem}>
          <ArrowSquareOut size={16} weight="regular" />
          {t("panels.files.openInSystem")}
        </button>
      </div>
    );
  }

  // 这里只承接排版预览，源码已经在上层进入统一视图。
  if (isMarkdownPath(preview.path)) {
    return (
      <MarkdownPreview path={preview.path} content={result.content} truncated={result.truncated} />
    );
  }

  if (isMermaidPath(preview.path)) {
    return (
      <div className={panelStyles.diagramWrap} data-selectable-text="">
        <MermaidBlock
          code={result.content}
          source={<pre>{result.content}</pre>}
          codeCopy={false}
          imageCopy
          onShowSource={onShowMermaidSource}
        />
      </div>
    );
  }

  if (isTabularPath(preview.path)) {
    return (
      <DelimitedPreview
        path={preview.path}
        content={result.content}
        sourceTruncated={result.truncated}
      />
    );
  }

  if (isNotebookPath(preview.path)) {
    return <NotebookPreview path={preview.path} content={result.content} />;
  }

  return null;
}
