import { Camera } from "@phosphor-icons/react";
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStickToBottom } from "../../hooks/useStickToBottom";
import { useT } from "../../hooks/useT";
import { composerDraftKey } from "../../stores/composerDrafts";
import { useComposerStore } from "../../stores/composerStore";
import {
  type ExtensionViewEntry,
  filterViewsForSession,
  useExtensionViewStore,
} from "../../stores/extensionViewStore";
import { useSessionEntries, useSessionMeta } from "../../stores/sessionStore";
import { completeSessionToolReveal, useSessionToolReveal } from "../../stores/sessionToolReveal";
import {
  type AssistantBlock,
  findRetrySurfaceId,
  latestTurnEditsSummaryId,
  type RunStatus,
  type SessionEntry,
  type SnapshotEntry,
} from "../../stores/sessionTranscript";
import { useUiStore } from "../../stores/uiStore";
import { prefersReducedMotion } from "../../utils/animation";
import { NAV_MOTION } from "../../utils/motionTokens";
import { panelGeometry, writePanelGeometry } from "../../utils/panelGeometry";
import { ComputerGuideRequest } from "../ComputerUse/ComputerGuideRequest";
import { StreamMount } from "../ExtensionView/StreamMount";
import { AgentRunHeader } from "./AgentRunHeader";
import { AssistantFooter } from "./AssistantFooter";
import { AssistantMessage } from "./AssistantMessage";
import { hasAssistantReplyText } from "./assistantReplyText";
import { CustomNotice } from "./CustomNotice";
import { FileEditsSummary } from "./FileEditsSummary";
import { findFirstTokenWaitingRunId } from "./firstTokenWaiting";
import { LinkToolbar } from "./LinkToolbar";
import { QuestionRail } from "./QuestionRail";
import { ScrollToBottomButton } from "./ScrollToBottomButton";
import { SelectionToolbar } from "./SelectionToolbar";
import styles from "./SessionView.module.css";
import { StreamErrorCard } from "./StreamErrorCard";
import { UserMessage } from "./UserMessage";

/** 稳定空数组：EntryRow memo 比较 afterStreams 引用时避免每次新建。 */
const EMPTY_STREAMS: ExtensionViewEntry[] = [];

/** 未读条数超过该值时按钮只显示条数，不再估算行数。 */
const UNREAD_LINE_PX = 24;

/**
 * 渲染单元：非 assistant 条目原样；连续 assistant 消息合并为一个单元。
 * pi 的 agent 循环每轮模型响应（thinking + toolcall）都是独立消息，逐条渲染会让
 * 活动组折叠粒度细碎到「每轮一组」——折叠边界必须提升到「正文段落」（docs 会话
 * 折叠设计），而正文段落天然允许跨消息：text 块在 groupFlow 里打断段落。
 */
interface AssistantRenderUnit {
  type: "assistant";
  /** 首条消息 id：流式期间稳定，作 React key 与 data-entry-id。 */
  id: string;
  /** 参与合并的消息 id：扩展视图 afterStreams 锚点并集按它收集。 */
  entryIds: string[];
  blocks: AssistantBlock[];
  /** 最后一条消息的结束时间：回复页脚的时间。 */
  at: number | null;
  /** 所属 run 已收口（不是 running）：输出结束才显示回复页脚。 */
  settled: boolean;
}

type RenderUnit = { type: "entry"; entry: SessionEntry } | AssistantRenderUnit;

function coalesceAssistantRuns(entries: SessionEntry[]): RenderUnit[] {
  const units: RenderUnit[] = [];
  let pending: AssistantRenderUnit | null = null;
  // 合并单元归属最近一条 run 头：run 还在跑时页脚不出现，否则每个工具间歇都会闪一次
  let runStatus: RunStatus | null = null;
  const flush = (): void => {
    if (pending) {
      units.push(pending);
      pending = null;
    }
  };
  for (const entry of entries) {
    if (entry.kind === "run") runStatus = entry.status;
    if (entry.kind === "assistant") {
      if (pending) {
        pending.entryIds.push(entry.id);
        pending.blocks.push(...entry.blocks);
        pending.at = entry.at ?? pending.at;
      } else {
        pending = {
          type: "assistant",
          id: entry.id,
          entryIds: [entry.id],
          blocks: [...entry.blocks],
          at: entry.at ?? null,
          settled: runStatus !== "running",
        };
      }
      continue;
    }
    // 任何非 assistant 条目（run 头 / 通知 / 快照 / 汇总卡…）都是流上的独立条目，打断合并
    flush();
    units.push({ type: "entry", entry });
  }
  flush();
  return units;
}

/**
 * 自研会话视图（docs/design/03 §3.3 + docs/design/13）：
 * 用户气泡 + AI 文档流 + run 边界。滚动跟随走 useStickToBottom 状态机
 * （用户上滚/拖选 → free，滚回底部 → follow）；划选即出工具条（docs/design/81）。
 */
export function SessionView() {
  const t = useT();
  const entries = useSessionEntries();
  const { switchingTo, transcriptReady, processAlive, activeSessionId, phase, startPending, stop } =
    useSessionMeta();
  const { streams, hasBlockingViewFor } = useExtensionViewStore();
  const { quoteComposer } = useComposerStore();
  const { showToast, settingsOpen } = useUiStore();
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // Returning from a historical window mounts a new scroll surface after the dock animation.
  useLayoutEffect(() => {
    writePanelGeometry(null, { monitor: panelGeometry().monitor });
  }, []);
  const { mode, unreadPx, jumpToLatest, jumpToOffset, reset } = useStickToBottom(
    scrollRef,
    contentRef,
  );
  const reveal = useSessionToolReveal();
  useEffect(() => {
    const scroll = scrollRef.current;
    if (!reveal || reveal.sessionId !== activeSessionId || !scroll) return;
    // Leave follow mode before expanding nested groups, or their height changes pull us to the end.
    jumpToOffset(scroll.scrollTop, "auto");
    const timer = setTimeout(
      () => {
        const target = Array.from(scroll.querySelectorAll<HTMLElement>("[data-tool-call-id]")).find(
          (element) => element.dataset.toolCallId === reveal.toolCallId,
        );
        if (target) {
          const offset =
            scroll.scrollTop +
            target.getBoundingClientRect().top -
            scroll.getBoundingClientRect().top -
            scroll.clientHeight / 3;
          jumpToOffset(offset, prefersReducedMotion() ? "auto" : "smooth");
          target.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
        }
        completeSessionToolReveal(reveal.revision);
      },
      prefersReducedMotion() ? 0 : NAV_MOTION.collapseEnter * 3000,
    );
    return () => clearTimeout(timer);
  }, [reveal, activeSessionId, jumpToOffset]);
  const showSkeleton = switchingTo !== null && !transcriptReady;
  // 切换中：磁盘历史已上屏、进程尚未就绪 → 细提示，可滚动只读
  const showRestoreHint = switchingTo !== null && transcriptReady && !processAlive;
  // 引用落点在输入栏：仅输入栏整体锁定（切换中 / 阻断浮层）时置灰；
  // running 期间输入栏可编辑草稿，引用照常可用（docs/design/12 P1-1）
  const hasBlockingView = hasBlockingViewFor(activeSessionId);
  const quoteDisabled = switchingTo !== null || hasBlockingView;
  const quoteDisabledHint =
    switchingTo !== null
      ? t("session.restoringShort")
      : hasBlockingView
        ? t("session.blockedByOverlay")
        : "";

  // 会话切换后不带上一会话的滚动状态（free / 未读数）
  // biome-ignore lint/correctness/useExhaustiveDependencies: activeSessionId 是重置信号；reset 引用稳定
  useEffect(() => {
    reset();
  }, [activeSessionId, reset]);

  // 未读条目计数：free 期间新增的 entries 数（配合 unreadPx 生成跳底提示）
  const [unreadEntries, setUnreadEntries] = useState(0);
  const entriesCountRef = useRef(entries.length);
  useEffect(() => {
    if (mode === "follow") {
      entriesCountRef.current = entries.length;
      setUnreadEntries(0);
      return;
    }
    const delta = entries.length - entriesCountRef.current;
    if (delta > 0) setUnreadEntries((count) => count + delta);
    else if (delta < 0) entriesCountRef.current = entries.length;
  }, [entries.length, mode]);

  // Ctrl+End 跳到最新（docs/design/10 §3.5 G3）；输入框 / 终端内保留原生行为
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!event.ctrlKey || event.altKey || event.metaKey || event.key !== "End") return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          (target.isContentEditable && !target.closest(`.${styles.scroll}`)))
      ) {
        return;
      }
      event.preventDefault();
      jumpToLatest();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [jumpToLatest]);

  // Esc 停止（docs/design/13 P1-7）：焦点分层——建议面板 / 划选工具条 / 弹窗各自消费 Esc
  // （stopPropagation），这里只接未被消费的 Esc；焦点在输入类元素（重命名、终端）时不抢。
  const running = phase === "running";
  useEffect(() => {
    if (!running) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.defaultPrevented) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA")
      ) {
        return;
      }
      if (settingsOpen || hasBlockingView || !processAlive) return;
      event.preventDefault();
      stop();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [running, stop, settingsOpen, hasBlockingView, processAlive]);

  // 读屏播报（docs/design/10 §3.11 G1）：视觉隐藏 live region，只在状态边界更新，
  // 不随流式 delta 刷屏；失败时错误卡的 role="alert" 已有播报。
  const [announcement, setAnnouncement] = useState("");
  const prevRunningRef = useRef(running);
  useEffect(() => {
    const was = prevRunningRef.current;
    prevRunningRef.current = running;
    if (!was && running) setAnnouncement(t("session.a11y.assistantReplying"));
    else if (was && !running) setAnnouncement(t("session.a11y.replyEnded"));
  }, [running, t]);

  const handleCopySelection = useCallback(
    (text: string) => {
      // 渲染进程直写剪贴板（SessionHeader 同范式），成功失败双路反馈
      void navigator.clipboard
        .writeText(text)
        .then(() => showToast(t("common.copied")))
        .catch(() => showToast(t("session.copyFailed")));
    },
    [showToast, t],
  );

  const handleQuoteSelection = useCallback(
    (text: string) => {
      quoteComposer(text, composerDraftKey(activeSessionId, null));
    },
    [quoteComposer, activeSessionId],
  );

  // stream 卡片：afterEntryId 命中则插在该条目后，未命中/缺省 → 追加流末尾（§5.3.2）
  // 多会话：按 active 过滤；id 错位时 filterViewsForSession 会兜底，避免 stream 整页消失
  const streamsAfter = new Map<string, ExtensionViewEntry[]>();
  const trailingStreams: ExtensionViewEntry[] = [];
  const entryIdSet = new Set(entries.map((e) => e.id));
  const visibleStreams = filterViewsForSession(streams, activeSessionId);
  for (const stream of visibleStreams) {
    const after = stream.placementHint?.afterEntryId;
    if (after && entryIdSet.has(after)) {
      const list = streamsAfter.get(after) ?? [];
      list.push(stream);
      streamsAfter.set(after, list);
    } else {
      trailingStreams.push(stream);
    }
  }

  // 动作只属于当前用户轮，不能把后一轮的审阅范围挂到上一轮卡片上。
  const latestEditsId = latestTurnEditsSummaryId(entries);

  // 最后一条用户消息 id（用户气泡「重新发送」仅对它开放，与 run 头重试同源）
  let lastUserId: string | null = null;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry.kind === "user") {
      lastUserId = entry.text.trim() ? entry.id : null;
      break;
    }
  }

  // 终态失败只保留一个「重试」落点：中间 attempt 的 run 头不再各带按钮
  const retrySurfaceId = findRetrySurfaceId(entries);

  // 等待提示收进 run 头；空助手消息仍保留等待，实际活动出现才原位切换。
  const waitingRunId = showSkeleton ? null : findFirstTokenWaitingRunId(entries);

  const unreadLabel =
    unreadEntries > 0
      ? t("session.unread.entries", { count: unreadEntries })
      : unreadPx > 0
        ? t("session.unread.lines", {
            count: Math.max(1, Math.round(unreadPx / UNREAD_LINE_PX)),
          })
        : undefined;

  const renderUnits = coalesceAssistantRuns(entries);

  return (
    <div className={styles.view}>
      {showRestoreHint && (
        <div className={styles.restoreHint} data-stream-surface="">
          {t("session.restoring")}
        </div>
      )}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: 会话流是只读阅读面，右键只用来抑制浏览器默认菜单，不伪装成交互 role */}
      <div
        className={`${styles.scroll} ${mode === "free" ? styles.scrollFree : ""}`}
        ref={scrollRef}
        data-panel-geo="monitor-scroll"
        onContextMenu={(event) => event.preventDefault()}
      >
        {/* 壁纸模式下会话流色块半透明的作用域锚点：tokens.css 只在这棵子树里重写底色令牌，
            输入栏 / 问题导航栏 / 悬浮弹层按 data-stream-surface 之外保持实底（docs/design/120） */}
        <div
          className={styles.inner}
          data-stream-surface=""
          data-selectable-text=""
          ref={contentRef}
        >
          {showSkeleton ? (
            <div className={styles.skeleton} aria-hidden>
              <div className={styles.skeletonTitle} />
              <div className={styles.skeletonLine} />
              <div className={`${styles.skeletonLine} ${styles.skeletonLineShort}`} />
              <div className={`${styles.skeletonLine} ${styles.skeletonLineMid}`} />
            </div>
          ) : (
            <>
              {renderUnits.map((unit, index) => {
                if (unit.type === "assistant") {
                  // 本轮以编辑汇总卡收尾：页脚顺延到卡片下方（卡片是回复的一部分）
                  const next = renderUnits[index + 1];
                  const footerDeferred =
                    next?.type === "entry" && next.entry.kind === "editsSummary";
                  return (
                    <EntryRow
                      key={unit.id}
                      entry={{
                        kind: "assistant",
                        id: unit.id,
                        blocks: unit.blocks,
                        at: unit.at,
                      }}
                      isLatestEdits={false}
                      isLastUser={false}
                      coldStart={false}
                      showRetry={unit.entryIds.some((id) => id === retrySurfaceId)}
                      assistantSettled={unit.settled}
                      assistantFooterDeferred={footerDeferred}
                      afterStreams={unit.entryIds.flatMap((id) => streamsAfter.get(id) ?? [])}
                    />
                  );
                }
                const entry = unit.entry;
                const entryIsLastUser = entry.kind === "user" && entry.id === lastUserId;
                // 顺延的页脚挂在编辑汇总卡下方：只认紧跟卡片的助手单元，避免重复
                const prev = index > 0 ? renderUnits[index - 1] : null;
                const footerOwner =
                  entry.kind === "editsSummary" &&
                  prev?.type === "assistant" &&
                  prev.settled &&
                  hasAssistantReplyText(prev.blocks)
                    ? prev
                    : null;
                return (
                  <Fragment key={entry.id}>
                    <EntryRow
                      entry={entry}
                      isLatestEdits={entry.kind === "editsSummary" && entry.id === latestEditsId}
                      isLastUser={entryIsLastUser}
                      coldStart={startPending && entryIsLastUser}
                      showRetry={entry.id === retrySurfaceId}
                      waitingForFirstToken={entry.id === waitingRunId}
                      assistantSettled={false}
                      assistantFooterDeferred={false}
                      afterStreams={streamsAfter.get(entry.id) ?? EMPTY_STREAMS}
                    />
                    {footerOwner && (
                      <div className={styles.footerRow} data-kind="assistantFooter">
                        <AssistantFooter blocks={footerOwner.blocks} at={footerOwner.at} />
                      </div>
                    )}
                  </Fragment>
                );
              })}
              {trailingStreams.map((stream) => (
                <StreamMount key={stream.id} entry={stream} />
              ))}
              <ComputerGuideRequest sessionId={activeSessionId} />
            </>
          )}
        </div>
      </div>
      {!showSkeleton && (
        <QuestionRail entries={entries} scrollRef={scrollRef} jumpToOffset={jumpToOffset} />
      )}
      <div aria-live="polite" className={styles.srOnly}>
        {announcement}
      </div>
      {mode === "free" && !showSkeleton && (
        <ScrollToBottomButton onClick={jumpToLatest} label={unreadLabel} />
      )}
      {/* 常驻挂载：自身按 selectionchange 命令式显隐，不参与会话流的渲染 */}
      <SelectionToolbar
        containerRef={scrollRef}
        quoteDisabled={quoteDisabled}
        quoteDisabledHint={quoteDisabledHint}
        onCopy={handleCopySelection}
        onQuote={handleQuoteSelection}
      />
      <LinkToolbar containerRef={scrollRef} />
    </div>
  );
}

/**
 * 条目行：历史稳定条目在 entries 数组整体替换时凭引用相等跳过重渲染。
 * run 头的重试能力仍由自身 useSessionMeta 订阅更新。
 */
const EntryRow = memo(function EntryRow({
  entry,
  isLatestEdits,
  isLastUser,
  coldStart,
  showRetry,
  waitingForFirstToken = false,
  assistantSettled,
  assistantFooterDeferred,
  afterStreams,
}: {
  entry: SessionEntry;
  isLatestEdits: boolean;
  isLastUser: boolean;
  /** 最后一条用户气泡上的冷启动进度条（PiColdStartBar 挂载判定的一半，另一半在桶上）。 */
  coldStart: boolean;
  /** 当前轮唯一「重试」落点（findRetrySurfaceId）；中间失败 attempt 为 false。 */
  showRetry: boolean;
  /** 首字等待只传给当前真实 run，空助手条目不会提前撤掉提示。 */
  waitingForFirstToken?: boolean;
  /** 合并后的助手单元所属 run 已收口：输出结束才显示回复页脚。 */
  assistantSettled: boolean;
  /** 页脚顺延到本轮编辑汇总卡下方（由 SessionView 单独渲染）。 */
  assistantFooterDeferred: boolean;
  afterStreams: ExtensionViewEntry[];
}) {
  return (
    <div className={styles.entry} data-kind={entry.kind} data-entry-id={entry.id}>
      {entry.kind === "user" ? (
        <UserMessage
          text={entry.text}
          items={entry.items}
          images={entry.images}
          canResend={isLastUser}
          coldStart={coldStart}
        />
      ) : entry.kind === "run" ? (
        <AgentRunHeader
          entry={entry}
          showRetry={showRetry}
          waitingForFirstToken={waitingForFirstToken}
        />
      ) : entry.kind === "custom" ? (
        <CustomNotice entry={entry} />
      ) : entry.kind === "notice" ? (
        <p className={styles.notice}>{entry.text}</p>
      ) : entry.kind === "error" ? (
        <StreamErrorCard entry={entry} showRetry={showRetry} />
      ) : entry.kind === "snapshot" ? (
        <SnapshotCard entry={entry} />
      ) : entry.kind === "editsSummary" ? (
        <FileEditsSummary entry={entry} isLatest={isLatestEdits} />
      ) : (
        <AssistantMessage
          blocks={entry.blocks}
          at={entry.at ?? null}
          settled={assistantSettled}
          footerDeferred={assistantFooterDeferred}
        />
      )}
      {afterStreams.map((stream) => (
        <StreamMount key={stream.id} entry={stream} />
      ))}
    </div>
  );
});

/** "刷新并截图"验证快照（docs/design/05 P1-3）：以卡片进入会话文档流，供肉眼确认。 */
function SnapshotCard({ entry }: { entry: SnapshotEntry }) {
  const t = useT();
  return (
    <figure className={styles.snapshot}>
      <figcaption className={styles.snapshotCaption}>
        <Camera size={14} weight="regular" />
        <span>{t("session.snapshot.title")}</span>
        <span className={styles.snapshotUrl} title={entry.url}>
          {entry.url}
        </span>
        <span className={styles.snapshotTime}>{new Date(entry.at).toLocaleTimeString()}</span>
      </figcaption>
      <img className={styles.snapshotImage} src={entry.image} alt={t("session.snapshot.alt")} />
    </figure>
  );
}
