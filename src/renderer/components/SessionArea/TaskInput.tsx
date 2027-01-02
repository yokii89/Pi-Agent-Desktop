import { Folder } from "@phosphor-icons/react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { FsSearchHit, PiSlashCommand } from "../../../shared/ipc";
import { FileIcon } from "../../fileIcons/FileIcon";
import { useGlideOverlay } from "../../hooks/useGlideOverlay";
import { useGlidePill } from "../../hooks/useGlidePill";
import { useT } from "../../hooks/useT";
import { fsService } from "../../services/fsService";
import { useBrowserStore } from "../../stores/browserStore";
import { useComposerStore } from "../../stores/composerStore";
import { useExtensionViewStore } from "../../stores/extensionViewStore";
import { useProjectStore } from "../../stores/projectStore";
import { useSessionMeta, useSessionQueue } from "../../stores/sessionStore";
import { usePendingUiSessionIds } from "../../stores/sessionUiStore";
import { useUiStore } from "../../stores/uiStore";
import { useComposerDraft } from "../../stores/useComposerDraft";
import { prepareBrowserImages } from "../../utils/browserImages";
import { buildComposerPrompt } from "../../utils/composerPrompt";
import { ComposerSendPreparation } from "../../utils/composerSendPreparation";
import { type ComposerSuggestionQuery, ComposerSuggestions } from "../../utils/composerSuggestions";
import {
  createFileAttachmentId,
  MAX_ATTACH_FILES,
  routeAttachFiles,
  toDisplayPath,
} from "../../utils/fileAttach";
import { loadComposerImage, MAX_ATTACH_IMAGES, toPiImageContent } from "../../utils/imageAttach";
import {
  imageCapabilityFromInput,
  imageCapabilityHint,
  imageCapabilityToast,
} from "../../utils/imageCapability";
import { ComputerSessionTask } from "../ComputerUse/ComputerSessionTask";
import { Button } from "../ui/Button";
import glideStyles from "../ui/GlideList.module.css";
import { SessionContinuousVoice } from "../Voice/ContinuousVoiceStatus";
import { SessionVoiceControls } from "../Voice/SessionVoiceControls";
import { Composer, type ComposerHandle } from "./Composer";
import { FileAttachStrip } from "./FileAttachStrip";
import { ImageAttachStrip } from "./ImageAttachStrip";
import { InputAura } from "./InputAura";
import auraStyles from "./InputAura.module.css";
import { InputBuddy, type InputBuddyHandle } from "./InputBuddy/InputBuddy";
import styles from "./TaskInput.module.css";
import { TaskInputContextBar } from "./TaskInputContextBar";
import { TaskInputToolbar } from "./TaskInputToolbar";

interface SuggestItem {
  id: string;
  label: string;
  hint?: string;
  kind?: string;
  file?: FsSearchHit;
  group?: "local" | "commands" | "skills";
}

function slashSuggestionItems(
  commands: PiSlashCommand[],
  query: string,
  steerDescription: string,
  skillDescription: string,
): SuggestItem[] {
  const q = query.trim().toLowerCase();
  const toItem = (command: PiSlashCommand): SuggestItem => ({
    id: command.name,
    label: `/${command.name}`,
    hint: command.description || (command.source === "skill" ? skillDescription : ""),
    group: command.source === "skill" ? "skills" : "commands",
  });
  return [
    { id: "steer", label: "/steer", hint: steerDescription, group: "local" as const },
    ...commands.filter((command) => command.source !== "skill").map(toItem),
    ...commands.filter((command) => command.source === "skill").map(toItem),
  ].filter(
    (item) => !q || item.label.toLowerCase().includes(q) || item.hint?.toLowerCase().includes(q),
  );
}

interface TaskInputProps {
  variant: "empty" | "session";
  draftKey: string;
  /** SessionArea 持有的聚焦请求；工作目录变更导致输入栏重挂载时仍可恢复焦点。 */
  workspaceFocusSeq: number;
  /** Clear a historical reading location when the user submits a follow-up. */
  onSubmit?: () => void;
  onWorkspaceSelected: () => void;
}

/**
 * 任务输入栏：empty 显示工作区/Git 顶栏；running/idle 为底部停靠精简版。
 * 元素芯片内联嵌在文本中间；@ 文件与 / 命令走上方建议列表。
 */
export function TaskInput({
  variant,
  draftKey,
  workspaceFocusSeq,
  onSubmit,
  onWorkspaceSelected,
}: TaskInputProps) {
  const t = useT();
  const {
    phase,
    compacting,
    send,
    stop,
    getSlashCommands,
    processAlive,
    switchingTo,
    modelInput,
    modelLabel,
    readUserHistory,
    readNavigationRevision,
  } = useSessionMeta();
  const { showToast, inputBuddy, inputEffect } = useUiStore();
  const browser = useBrowserStore();
  const { currentProject } = useProjectStore();
  const cwd = currentProject?.dir ?? null;
  const { thinkingLevel, thinkingLevels } = useComposerStore();
  const {
    content: draftContent,
    record,
    setContent: setDraftContent,
    sending,
    pendingAttachments,
    processAttachments,
    submit,
    edits,
    takeEdits,
    fileMentions,
    imageAttachments,
    addImageAttachment,
    removeImageAttachment,
    fileAttachments,
    addFileAttachment,
    removeFileAttachment,
    reorderImageAttachments,
    reorderFileAttachments,
  } = useComposerDraft(draftKey);

  const [staleConfirm, setStaleConfirm] = useState(false);
  const [hasContent, setHasContent] = useState(false);
  const [focusSeq, setFocusSeq] = useState(0);
  const [insertTrigger, setInsertTrigger] = useState<{ kind: "@" | "/"; seq: number } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 草稿/工作区变化必须拥有新的查询生命周期
  const suggestions = useMemo(() => new ComposerSuggestions<SuggestItem>(), [record, cwd]);
  const {
    query: suggest,
    request: suggestRequest,
    items: suggestItems,
    loading: suggestLoading,
    index: suggestIndex,
  } = useSyncExternalStore(suggestions.subscribe, suggestions.getSnapshot);
  const suggestPanelRef = useRef<HTMLDivElement | null>(null);
  const slashCommandsRef = useRef<{
    owner: ComposerSuggestions<SuggestItem>;
    processAlive: boolean;
    promise: Promise<PiSlashCommand[]>;
  } | null>(null);
  const setSuggestAndReset = useCallback(
    (next: ComposerSuggestionQuery | null) => {
      if (next) suggestions.open(next);
      else suggestions.clear();
    },
    [suggestions],
  );
  const prevLenRef = useRef(0);
  const composerRef = useRef<ComposerHandle | null>(null);
  const running = phase === "running" || compacting;
  /** 顶档 = 当前模型可用档位的最高档；单档（模型不支持思考）不算顶档。 */
  const thinkingAtTop =
    thinkingLevels.length > 1 && thinkingLevel === thinkingLevels[thinkingLevels.length - 1];
  const auraActive = thinkingAtTop && inputEffect !== "none";
  // P0：modal / floating widget 打开期间禁用任务输入发送，避免与工具 Promise 双写
  // （docs/design/08 §12.1；floating widget 与 modal 同属阻断交互）
  const { hasBlockingViewFor, modeTransitioning, sendBlockedReason } = useExtensionViewStore();
  const { activeSessionId } = useSessionMeta();
  const { queue } = useSessionQueue();
  // 排队托盘占住输入卡上方时，伙伴会压住托盘右侧的编辑/删除，先收起来
  const queueOccupied = queue.steering.length + queue.followUp.length > 0;
  // 仅阻断「当前会话」的 floating 表单；新建空态（activeSessionId=null）不因后台问卷禁用输入
  const hasBlockingView = hasBlockingViewFor(activeSessionId);
  const pendingUiSessionIds = usePendingUiSessionIds();
  const awaitingAnswer = activeSessionId !== null && pendingUiSessionIds.has(activeSessionId);
  const sendPreparation = useRef(new ComposerSendPreparation());
  const [voicePhase, setVoicePhase] = useState<"idle" | "preparing" | "recording" | "transcribing">(
    "idle",
  );
  const voiceBusy = voicePhase !== "idle";
  const sendStateRef = useRef({ record, blocked: false, mounted: true });
  sendStateRef.current.record = record;
  sendStateRef.current.blocked =
    hasBlockingView || switchingTo !== null || modeTransitioning || compacting || voiceBusy;
  useLayoutEffect(() => {
    sendStateRef.current.mounted = true;
    return () => {
      sendStateRef.current.mounted = false;
    };
  }, []);

  const chatElements = browser.chatElements;
  const staleCount = chatElements.filter((item) => item.stale).length;
  // 切换会话未完成时禁用发送：避免在错误 cwd / 未就绪进程上误发
  const switching = switchingTo !== null;
  // 访问模式激活期间禁发送：门禁确认前 prompt 不得抢跑（docs/design/16 §7.5）
  // 图片附件单独放行空正文（docs/design/21：「看这张图」合法）
  // 软门禁：目录 input 只作信号，任何能力态都允许发送；declared-no 仅轻提示
  const imageCapability = imageCapabilityFromInput(modelInput);
  const imageHint = imageAttachments.length > 0 ? imageCapabilityHint(imageCapability) : null;
  const visionToastShownFor = useRef<Set<string>>(new Set());
  // 伙伴的情绪走命令式：误触发送只是「它替你生气一下」，不该让整个输入栏重渲染
  const buddyRef = useRef<InputBuddyHandle | null>(null);
  const canSend =
    (hasContent ||
      fileMentions.length > 0 ||
      imageAttachments.length > 0 ||
      fileAttachments.length > 0) &&
    !hasBlockingView &&
    !switching &&
    !modeTransitioning &&
    !compacting &&
    !sending &&
    !voiceBusy &&
    pendingAttachments === 0;

  const placeholder = switching
    ? t("session.restoring")
    : modeTransitioning
      ? (sendBlockedReason ?? t("session.input.placeholder.switchingMode"))
      : compacting
        ? t("session.context.compacting")
        : running
          ? // running 可编辑草稿的外显（docs/design/12 P1-1 / 13 P2-2）：能力不靠 toast 才被发现
            t("session.input.placeholder.runningDraft")
          : variant === "empty"
            ? t("session.input.placeholder.ask")
            : t("session.input.placeholder.followUp");

  useEffect(() => {
    if (chatElements.length > prevLenRef.current) setFocusSeq((n) => n + 1);
    prevLenRef.current = chatElements.length;
  }, [chatElements.length]);

  useEffect(() => {
    if (!suggestRequest) return;
    const request = suggestRequest;
    let cancelled = false;
    const resolve = (items: SuggestItem[], loading = false): void => {
      if (!cancelled) suggestions.resolve(request, items, loading);
    };
    if (request.kind === "slash") {
      const toItems = (commands: PiSlashCommand[]): SuggestItem[] =>
        slashSuggestionItems(
          commands,
          request.query,
          t("session.queue.steerDesc"),
          t("session.input.group.skills"),
        );
      resolve(toItems([]), true);
      // 同一草稿/工作区复用命令表请求，逐字筛选不重复发 RPC；响应仍逐 token 校验。
      if (
        slashCommandsRef.current?.owner !== suggestions ||
        slashCommandsRef.current.processAlive !== processAlive
      ) {
        slashCommandsRef.current = {
          owner: suggestions,
          processAlive,
          promise: getSlashCommands(),
        };
      }
      const cached = slashCommandsRef.current;
      void cached.promise.then(
        (commands) => {
          resolve(toItems(commands));
          if (commands.length === 0 && slashCommandsRef.current === cached) {
            slashCommandsRef.current = null;
          }
        },
        () => {
          resolve(toItems([]));
          if (slashCommandsRef.current === cached) slashCommandsRef.current = null;
        },
      );
      return () => {
        cancelled = true;
      };
    }
    if (!cwd) {
      resolve([]);
      return;
    }
    const q = request.query.trim();
    const timer = window.setTimeout(
      () => {
        void fsService.search(cwd, q).then(
          (hits) =>
            resolve(
              hits.slice(0, 16).map((hit) => ({
                id: hit.path,
                label: hit.displayPath.split("/").pop() || hit.displayPath,
                hint: hit.displayPath.includes("/")
                  ? hit.displayPath.slice(0, hit.displayPath.lastIndexOf("/"))
                  : ".",
                kind: hit.kind,
                file: hit,
              })),
            ),
          () => resolve([]),
        );
      },
      q ? 180 : 0,
    );
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [suggestRequest, suggestions, cwd, getSlashCommands, processAlive, t]);

  const slashGroups = useMemo(
    () =>
      [
        {
          title: t("session.input.group.local"),
          items: suggestItems.filter((i) => i.group === "local"),
        },
        {
          title: t("session.input.group.commands"),
          items: suggestItems.filter((i) => i.group === "commands"),
        },
        {
          title: t("session.input.group.skills"),
          items: suggestItems.filter((i) => i.group === "skills"),
        },
      ].filter((group) => group.items.length > 0),
    [suggestItems, t],
  );

  const onComposerReady = useCallback((handle: ComposerHandle) => {
    composerRef.current = handle;
  }, []);

  const focusWorkspaceInput = useCallback(() => {
    composerRef.current?.focus();
    onWorkspaceSelected();
  }, [onWorkspaceSelected]);

  useEffect(() => {
    composerRef.current?.focus();
  }, []);

  // 回填属于发起操作的草稿；多个异步结果按顺序消费，后台会话等再次打开再恢复。
  useEffect(() => {
    const composer = composerRef.current;
    if (!composer || edits.length === 0) return;
    for (const edit of takeEdits()) {
      if (edit.kind === "quote") composer.appendQuote(edit.text);
      else if (edit.kind === "text") composer.appendText(edit.text);
      else if (edit.kind === "voice" && edit.voiceId) composer.appendVoice(edit.voiceId, edit.text);
      else if (edit.kind === "undoVoice" && edit.voiceId) composer.undoVoice(edit.voiceId);
      else composer.focus(true);
    }
  }, [edits, takeEdits]);

  /**
   * ↑ / ↓ 历史召回（docs/design/127）：进入召回时快照一份当前会话的用户输入（最新在前），
   * 之后只要编辑器内容与召回那条逐字相同就继续翻页；一旦被手动改动即作废、交还原生光标移动。
   * 存 ref 不存 state：召回文字本来就在 contenteditable 里，再存一份只会多一次重渲染。
   */
  const historyNavRef = useRef<{ entries: string[]; index: number; recalled: string } | null>(null);
  // 换会话 = 换历史：手上这份快照作废
  // biome-ignore lint/correctness/useExhaustiveDependencies: activeSessionId 是重置信号，不在闭包内读取
  useEffect(() => {
    historyNavRef.current = null;
  }, [activeSessionId]);

  const showHistoryEntry = useCallback((entries: string[], index: number): void => {
    const text = entries[index] ?? "";
    historyNavRef.current = { entries, index, recalled: text };
    composerRef.current?.setDraftText(text);
  }, []);

  const onHistoryKey = useCallback(
    (key: "ArrowUp" | "ArrowDown"): boolean => {
      const composer = composerRef.current;
      if (!composer) return false;
      // 阻断浮层 / 会话切换 / 模式门禁连发送都拦，不该再往里灌召回文字
      if (hasBlockingView || switching || modeTransitioning) return false;

      const nav = historyNavRef.current;
      // 逐字比对（trim 会把 Shift+Enter 加出的空行判成「未编辑」，下一条就把它覆盖了）
      if (nav && composer.read().text !== nav.recalled) {
        historyNavRef.current = null;
        return false;
      }
      if (!nav) {
        if (key !== "ArrowUp") return false;
        // 编辑器真空才接管。附件条不在编辑器 DOM 里：挂着旧附件召回会把
        // 它们和召回文字一起发出去，所以也算「不是真空」
        if (!composer.isBlank() || imageAttachments.length > 0 || fileAttachments.length > 0) {
          return false;
        }
        const entries = readUserHistory();
        if (entries.length === 0) return false;
        showHistoryEntry(entries, 0);
        return true;
      }
      if (key === "ArrowDown") {
        if (nav.index === 0) {
          // 退回空栏走 clear（不是 setDraftText("")）：顺带关闭建议面板及当前请求
          historyNavRef.current = null;
          composer.clear();
          return true;
        }
        showHistoryEntry(nav.entries, nav.index - 1);
        return true;
      }
      // 已到最早一条就停在原地，不让光标跳到首行
      showHistoryEntry(nav.entries, Math.min(nav.index + 1, nav.entries.length - 1));
      return true;
    },
    [
      hasBlockingView,
      switching,
      modeTransitioning,
      imageAttachments.length,
      fileAttachments.length,
      readUserHistory,
      showHistoryEntry,
    ],
  );

  /**
   * 建议列表的进出场（docs/design/51）。面板是父级条件渲染的，收起要演完动画再卸载，
   * 所以这里**延迟置空** `suggest`：动画期间行内容原样保留，不动任何数据流；
   * 用户在淡出过程中继续打字就中止收起、从当前值演回展开。
   */
  const suggestOverlay = useGlideOverlay(suggestPanelRef);
  const suggestClosing = useRef(false);
  const suggestShown = useRef(false);

  useEffect(() => {
    suggestClosing.current = false;
    suggestShown.current = false;
    return () => {
      suggestions.clear();
      suggestOverlay.cancel();
    };
  }, [suggestions, suggestOverlay]);

  useLayoutEffect(() => {
    const panel = suggestPanelRef.current;
    if (!panel || !suggest || suggestClosing.current || suggestShown.current) return;
    suggestShown.current = true;
    // 面板长在输入框上方，缩放要从贴近输入框的那一角推开
    panel.style.transformOrigin = "bottom left";
    suggestOverlay.prime();
    suggestOverlay.enter();
  }, [suggest, suggestOverlay]);

  const abortSuggestClose = useCallback((): void => {
    if (!suggestClosing.current) return;
    suggestClosing.current = false;
    suggestOverlay.enter();
  }, [suggestOverlay]);

  const closeSuggest = useCallback((): void => {
    if (!suggestions.getSnapshot().query || suggestClosing.current) return;
    suggestions.close();
    suggestClosing.current = true;
    suggestOverlay.exit(() => {
      suggestClosing.current = false;
      suggestShown.current = false;
      setSuggestAndReset(null);
    });
  }, [suggestions, setSuggestAndReset, suggestOverlay]);

  /** 不演动画直接收：发送后整栏清空，留着过期条目淡出会闪一下。 */
  const hideSuggestNow = useCallback((): void => {
    suggestClosing.current = false;
    suggestShown.current = false;
    suggestOverlay.cancel();
    setSuggestAndReset(null);
  }, [setSuggestAndReset, suggestOverlay]);

  const applySuggestItem = useCallback(
    (item: SuggestItem) => {
      const composer = composerRef.current;
      if (!composer || !suggestions.contains(item)) return;
      if (suggestions.getSnapshot().request?.kind === "file") {
        const hit = item.file;
        if (!hit || !composer.insertFileMention(hit)) return;
      } else {
        composer.insertSlashCommand(item.id);
      }
      closeSuggest();
      composer.focus();
    },
    [suggestions, closeSuggest],
  );

  const onComposerTextChange = useCallback(
    (text: string) => {
      // 仅在光标附近的尾部 token 触发
      const fileMatch = text.match(/(^|\s)@([^\s@]*)$/);
      const slashMatch = text.match(/(^|\s)\/([^\s/]*)$/);
      if (fileMatch) {
        abortSuggestClose();
        setSuggestAndReset({ kind: "file", query: fileMatch[2] ?? "" });
        return;
      }
      if (slashMatch) {
        abortSuggestClose();
        setSuggestAndReset({ kind: "slash", query: slashMatch[2] ?? "" });
        return;
      }
      // 删掉 @ 或 / 让 token 消失：走动画收起，与点开条目一致
      closeSuggest();
    },
    [setSuggestAndReset, abortSuggestClose, closeSuggest],
  );

  const doSend = async (): Promise<void> => {
    const composer = composerRef.current;
    if (!composer) return;
    // modal 打开时忽略发送（abort 仍可用，走 toolbar stop）；切换中同样忽略
    const draft = record.getSnapshot();
    if (
      hasBlockingView ||
      switching ||
      modeTransitioning ||
      compacting ||
      voiceBusy ||
      draft.sending ||
      draft.pendingAttachments > 0
    ) {
      buddyRef.current?.nudge("angry");
      return;
    }
    // 多条消息取回后可超过单条上限；保留全部附件，发送前明确要求用户调整。
    const { imageAttachments, fileAttachments, chatElements } = draft;
    const { text: rawText, itemIds, filePaths, fileMentions: orderedFiles } = composer.read();
    const {
      text: finalText,
      body: text,
      intent,
    } = buildComposerPrompt(
      rawText,
      orderedFiles,
      fileAttachments.map((file) => file.path),
    );
    const ordered = itemIds
      .map((id) => chatElements.find((item) => item.id === id))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
    const imageCount = imageAttachments.length + ordered.filter((item) => item.screenshot).length;
    if (imageCount > MAX_ATTACH_IMAGES) {
      showToast(t("session.input.tooManyImages", { count: MAX_ATTACH_IMAGES }));
      return;
    }
    const body = text.trim();
    if (
      !body &&
      ordered.length === 0 &&
      filePaths.length === 0 &&
      imageAttachments.length === 0 &&
      fileAttachments.length === 0
    ) {
      if (intent === "steer") showToast(t("session.queue.steerNeedsText"));
      return;
    }
    if (imageCount > 0) {
      const toastMsg = imageCapabilityToast(imageCapability);
      const toastKey = `${modelLabel ?? ""}|${imageCapability}`;
      if (toastMsg && !visionToastShownFor.current.has(toastKey)) {
        visionToastShownFor.current.add(toastKey);
        showToast(toastMsg);
      }
    }
    if (ordered.some((item) => item.stale) && !staleConfirm) {
      setStaleConfirm(true);
      return;
    }
    const navigationRevision = readNavigationRevision();
    const browserRevision = browser.readContextRevision();
    await sendPreparation.current.run(
      () =>
        sendStateRef.current.mounted &&
        sendStateRef.current.record === record &&
        !sendStateRef.current.blocked &&
        record.getSnapshot() === draft &&
        !draft.sending &&
        draft.pendingAttachments === 0 &&
        composerRef.current === composer &&
        readNavigationRevision() === navigationRevision &&
        browser.readContextRevision() === browserRevision,
      () => prepareBrowserImages(ordered),
      async (prepared) => {
        if (!prepared.ok) {
          showToast(prepared.message);
          return;
        }
        const images = [...imageAttachments.map(toPiImageContent), ...prepared.images];
        const displayImages = [
          ...imageAttachments.map((img) => ({
            src: img.previewUrl,
            mimeType: img.mimeType,
            name: img.name,
          })),
          ...prepared.displayImages,
        ];
        const contextPayload = {
          ...(prepared.items.length > 0
            ? { items: prepared.items, consoleErrors: browser.errors }
            : {}),
          ...(images.length > 0 ? { images, displayImages } : {}),
        };
        // Only the unchanged draft may be consumed after image decoding completes.
        historyNavRef.current = null;
        setStaleConfirm(false);
        hideSuggestNow();
        composer.focus();
        onSubmit?.();
        await submit((submitted) =>
          send(finalText, { ...contextPayload, draft: submitted }, intent),
        );
      },
    );
  };

  const onImages = useCallback(
    async (blobs: Blob[], names?: string[]): Promise<void> => {
      if (blobs.length === 0) return;
      await processAttachments(async () => {
        for (let i = 0; i < blobs.length; i += 1) {
          const blob = blobs[i];
          if (!blob) continue;
          if (record.getSnapshot().imageAttachments.length >= MAX_ATTACH_IMAGES) {
            showToast(t("session.input.maxImages", { count: MAX_ATTACH_IMAGES }));
            return;
          }
          let result: Awaited<ReturnType<typeof loadComposerImage>>;
          try {
            result = await loadComposerImage(blob, names?.[i]);
          } catch {
            showToast(t("image.decodeFailed"));
            continue;
          }
          if (!result.ok) {
            showToast(result.message);
            continue;
          }
          if (!addImageAttachment(result.attachment)) {
            showToast(t("session.input.maxImages", { count: MAX_ATTACH_IMAGES }));
            return;
          }
        }
      });
    },
    [addImageAttachment, processAttachments, record, showToast, t],
  );

  /** + 菜单 / 粘贴 / 拖入统一入口：图片与路径附件分别应用各自的限额。 */
  const onAttachFiles = useCallback(
    (files: File[]): void => {
      const draft = record.getSnapshot();
      const batch = routeAttachFiles(
        files,
        [...draft.fileMentions, ...draft.fileAttachments].map((item) => item.path),
        MAX_ATTACH_FILES - draft.fileAttachments.length,
      );
      for (const key of batch.rejectedMessageKeys) showToast(t(key));
      let fileLimitReached = batch.fileLimitReached;
      for (const file of batch.files) {
        if (
          !addFileAttachment({
            id: createFileAttachmentId(file.path),
            name: file.name,
            path: file.path,
            displayPath: toDisplayPath(file.path, cwd),
            kind: "file",
          })
        ) {
          fileLimitReached = true;
        }
      }
      if (fileLimitReached) {
        showToast(t("session.input.maxFiles", { count: MAX_ATTACH_FILES }));
      }
      if (batch.images.length > 0) {
        void onImages(
          batch.images,
          batch.images.map((file) => file.name),
        );
      }
    },
    [addFileAttachment, cwd, record, onImages, showToast, t],
  );

  const removeStale = (): void => {
    for (const item of chatElements) {
      if (item.stale) browser.removeChatElement(item.id);
    }
    setStaleConfirm(false);
  };

  const onPlusAction = (action: "mention" | "slash"): void => {
    const composer = composerRef.current;
    if (!composer) return;
    // 上一次收起可能还在淡出中
    abortSuggestClose();
    if (action === "mention") {
      setInsertTrigger({ kind: "@", seq: Date.now() });
      setSuggestAndReset({ kind: "file", query: "" });
    } else {
      setInsertTrigger({ kind: "/", seq: Date.now() });
      setSuggestAndReset({ kind: "slash", query: "" });
    }
    composer.focus();
  };

  /** 系统选附件（+ 菜单）：File 即 Blob；图片与路径附件分流。 */
  const onAttachImages = useCallback(
    (files: File[]) => {
      onAttachFiles(files);
    },
    [onAttachFiles],
  );

  // 建议列表的高亮由滑动的药丸承担（焦点必须留在输入框，所以不抢焦点）。
  // 指向行 = 键盘光标 suggestIndex，**只有一个写入方**：悬停改了指向就经 onActiveChange
  // 同步回 state，effect 不再反向把药丸拽回上一行——两边各写一次会互相取消补间，
  // 实测过那种写法：悬停末行（offsetTop 582）药丸却卡在 32px 不动，视觉上就是频闪。
  const pillIndex = useRef(-1);
  const suggestPill = useGlidePill(suggestPanelRef, {
    onPick: (index) => {
      const item = suggestItems[index];
      if (item) applySuggestItem(item);
    },
    onActiveChange: (index) => {
      if (index === null || index === pillIndex.current) return;
      pillIndex.current = index;
      suggestions.select(index);
    },
  });

  const onEnterIntercept = useCallback((): boolean => {
    const result = suggestions.enter();
    if (result.handled && result.item) applySuggestItem(result.item);
    return result.handled;
  }, [suggestions, applySuggestItem]);

  const onSuggestKey = useCallback(
    (key: "ArrowUp" | "ArrowDown" | "Escape"): boolean => {
      if (!suggestions.getSnapshot().request) return false;
      // Esc 立即交还发送权，淡出中的行和迟到结果均不能重新接管。
      if (key === "Escape") {
        closeSuggest();
        return true;
      }
      return suggestions.move(key === "ArrowDown" ? 1 : -1);
    },
    [suggestions, closeSuggest],
  );

  // 高亮变化时把选中项滚进面板可视区；只调 panel.scrollTop，
  // 避免 scrollIntoView 牵动外层会话流滚动。
  // biome-ignore lint/correctness/useExhaustiveDependencies: index/列表长度/分组是「DOM 已更新」重跑信号，不在闭包内读取
  useEffect(() => {
    if (!suggest) return;
    const panel = suggestPanelRef.current;
    if (!panel) return;
    const active = panel.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
    if (!active) return;
    // 只有键盘/换查询改了光标才挪药丸；悬停改的指向已经由 onActiveChange 同步过了
    if (suggestIndex !== pillIndex.current) {
      pillIndex.current = suggestIndex;
      suggestPill.highlight(suggestIndex, true);
    }
    const panelRect = panel.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    if (activeRect.top < panelRect.top) {
      panel.scrollTop -= panelRect.top - activeRect.top;
    } else if (activeRect.bottom > panelRect.bottom) {
      panel.scrollTop += activeRect.bottom - panelRect.bottom;
    }
  }, [suggest, suggestIndex, suggestItems.length, slashGroups, suggestPill]);

  return (
    <div className={styles.wrap}>
      {suggest && (
        <div
          ref={suggestPanelRef}
          className={styles.suggestPanel}
          role="listbox"
          aria-busy={suggestLoading}
          {...suggestPill.listProps}
        >
          <span ref={suggestPill.pillRef} className={glideStyles.pill} aria-hidden="true" />
          {suggest.kind === "file" && suggestItems.length > 0 && (
            <p className={styles.suggestTitle}>{t("session.input.filesTitle")}</p>
          )}

          {suggestLoading && (
            <p className={styles.suggestFooter}>
              {t(suggest.kind === "slash" ? "session.input.loadingSlash" : "common.loading")}
            </p>
          )}

          {suggest.kind === "slash" &&
            slashGroups.map((group) => (
              <div key={group.title}>
                <p className={styles.suggestTitle}>{group.title}</p>
                {group.items.map((item) => {
                  const index = suggestItems.indexOf(item);
                  if (index < 0) return null;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={index === suggestIndex}
                      className={styles.suggestRow}
                      data-glide-index={index}
                      onMouseEnter={() => suggestions.select(index)}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={(event) => {
                        if (suggestPill.consumeClick(event.detail)) return;
                        applySuggestItem(item);
                      }}
                    >
                      <span className={styles.suggestName}>{item.label}</span>
                      {item.hint && <span className={styles.suggestPath}>{item.hint}</span>}
                    </button>
                  );
                })}
              </div>
            ))}

          {suggest.kind === "file" &&
            suggestItems.map((item, index) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={index === suggestIndex}
                className={styles.suggestRow}
                data-glide-index={index}
                onMouseEnter={() => suggestions.select(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => {
                  if (suggestPill.consumeClick(event.detail)) return;
                  applySuggestItem(item);
                }}
              >
                {item.kind === "dir" ? (
                  <Folder size={16} weight="regular" className={styles.suggestIcon} />
                ) : (
                  <FileIcon fileName={item.label} className={styles.suggestIcon} />
                )}
                <span className={styles.suggestName}>{item.label}</span>
                {item.hint && <span className={styles.suggestPath}>{item.hint}</span>}
              </button>
            ))}

          {suggestItems.length === 0 && !suggestLoading && (
            <p className={styles.suggestFooter}>
              {suggest.kind === "file"
                ? cwd
                  ? t("session.input.fileSearchHint")
                  : t("session.input.selectWorkspaceFirst")
                : t("session.input.searchSlashHint")}
            </p>
          )}
          {suggest.kind === "slash" && !processAlive && !suggestLoading && (
            <p className={styles.suggestFooter}>{t("session.input.coldSlashHint")}</p>
          )}
          {suggestItems.length > 0 && (
            <p className={styles.suggestFooter}>
              {suggest.kind === "file"
                ? t("session.input.suggestKeysFile")
                : t("session.input.suggestKeysSlash")}
            </p>
          )}
          {suggest.kind === "slash" && running && (
            <p className={styles.suggestFooter}>{t("session.queue.slashHint")}</p>
          )}
        </div>
      )}

      <div
        className={[
          styles.inputBox,
          variant === "session" ? styles.inputSession : "",
          auraActive ? auraStyles.surface : "",
        ].join(" ")}
        data-effect={auraActive ? inputEffect : undefined}
      >
        {/* 排队托盘展开时收起，避免压住托盘右侧动作；关闭伙伴时不订阅运行反馈。 */}
        {!queueOccupied && inputBuddy !== "none" && (
          <InputBuddy
            ref={buddyRef}
            kind={inputBuddy}
            sessionId={activeSessionId}
            running={running}
            switching={switching || modeTransitioning}
            compacting={compacting}
            preparing={sending || pendingAttachments > 0}
            alert={staleConfirm || hasBlockingView || awaitingAnswer}
          />
        )}

        {/* 与设置预览共用渲染器，保留最高思考档的激活条件。 */}
        {thinkingAtTop && inputEffect !== "none" && <InputAura effect={inputEffect} />}

        {variant === "empty" && <TaskInputContextBar onWorkspaceSelected={focusWorkspaceInput} />}

        {staleConfirm && (
          <div className={styles.staleConfirm}>
            <span>{t("session.input.staleConfirm", { count: staleCount })}</span>
            <div className={styles.staleActions}>
              <Button onClick={() => void doSend()}>{t("session.input.staleConfirm.send")}</Button>
              <Button onClick={removeStale}>{t("session.input.staleConfirm.remove")}</Button>
              <Button onClick={() => setStaleConfirm(false)}>{t("common.cancel")}</Button>
            </div>
          </div>
        )}

        <div className={styles.surface}>
          <ComputerSessionTask />
          <SessionContinuousVoice />
          <ImageAttachStrip
            images={imageAttachments}
            onRemove={removeImageAttachment}
            onReorder={reorderImageAttachments}
            hint={imageHint}
          />
          <FileAttachStrip
            files={fileAttachments}
            onRemove={removeFileAttachment}
            onReorder={reorderFileAttachments}
          />
          <Composer
            draftContent={draftContent}
            onDraftChange={setDraftContent}
            elements={chatElements}
            onRemoveElement={browser.removeChatElement}
            fileMentions={fileMentions}
            onSend={() => void doSend()}
            onImages={(blobs, names) => void onImages(blobs, names)}
            onFiles={onAttachFiles}
            onContentChange={setHasContent}
            onTextChange={onComposerTextChange}
            onInteraction={(action) => buddyRef.current?.interact(action)}
            insertTrigger={insertTrigger}
            onEnterIntercept={onEnterIntercept}
            onSuggestKey={onSuggestKey}
            onHistoryKey={onHistoryKey}
            placeholder={placeholder}
            // 编辑锁定与发送解锁分离（docs/design/12 P1-1）：running 期间可编辑草稿，
            // 发送由 canSend / doSend 拦截，只有阻断浮层与会话切换锁编辑
            disabled={hasBlockingView || switching}
            focusSeq={focusSeq + workspaceFocusSeq}
            onReady={onComposerReady}
          />
          <TaskInputToolbar
            draft={record}
            voiceControl={
              <SessionVoiceControls
                key={draftKey}
                onTranscript={(text, voiceId) =>
                  record.enqueue({ kind: voiceId ? "voice" : "text", text, voiceId })
                }
                onUndoTranscript={(voiceId) =>
                  record.enqueue({ kind: "undoVoice", text: "", voiceId })
                }
                onPhaseChange={setVoicePhase}
                disabled={sending || switchingTo !== null}
              />
            }
            running={running}
            canSend={canSend}
            onPlusAction={onPlusAction}
            onAttachImages={onAttachImages}
            onSend={() => void doSend()}
            onQueueSend={() => void doSend()}
            onStop={stop}
          />
        </div>
        {/* 运行态边框流光：只挂在会话态输入卡上，running 时点亮；
            纯装饰层，不参与布局，也不拦截输入/点击。 */}
        {variant === "session" && (
          <div
            className={styles.runBorder}
            data-active={running ? "true" : "false"}
            aria-hidden="true"
          >
            <span className={styles.runBorderGlow}>
              <span className={styles.runBorderSpin} />
            </span>
            <span className={styles.runBorderBeam}>
              <span className={styles.runBorderSpin} />
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
