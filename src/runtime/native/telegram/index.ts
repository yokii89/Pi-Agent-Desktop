import { callNativeService } from "../serviceClient";
import { bindTelegramSession } from "./sessionPort";
/**
 * Telegram bridge extension entrypoint and orchestration layer
 * Zones: telegram, pi agent, orchestration
 * Keeps the runtime wiring in one place while delegating reusable domain logic to /lib modules
 */

import * as Activity from "./lib/activity.js";
import * as AskUserHost from "./lib/ask-user-host.js";
import * as Bindings from "./lib/bindings.js";
import * as Bus from "./lib/bus.js";
import * as BusApi from "./lib/bus-api.js";
import * as BusFollower from "./lib/bus-follower.js";
import * as BusLeader from "./lib/bus-leader.js";
import * as BusTransport from "./lib/bus-transport.js";
import * as CommandTemplates from "./lib/command-templates.js";
import * as Commands from "./lib/commands.js";
import * as Config from "./lib/config.js";
import * as Delivery from "./lib/delivery.js";
import * as DesktopInbox from "./lib/desktop-inbox.js";
import * as DesktopPanel from "./lib/desktop-panel.js";
import * as DesktopPanelSdk from "./lib/desktop-panel-sdk.js";
import * as Inbound from "./lib/inbound.js";
import * as Lifecycle from "./lib/lifecycle.js";
import * as Locks from "./lib/locks.js";
import * as Logs from "./lib/logs.js";
import * as Media from "./lib/media.js";
import * as Menu from "./lib/menu.js";
import * as MenuQueue from "./lib/menu-queue.js";
import * as MenuSettings from "./lib/menu-settings.js";
import * as Model from "./lib/model.js";
import * as Outbound from "./lib/outbound.js";
import * as Ownership from "./lib/ownership.js";
import * as Paths from "./lib/paths.js";
import * as Pi from "./lib/pi.js";
import * as Polling from "./lib/polling.js";
import * as Preview from "./lib/preview.js";
import * as PromptTemplates from "./lib/prompt-templates.js";
import * as Queue from "./lib/queue.js";
import * as Replies from "./lib/replies.js";
import * as Routing from "./lib/routing.js";
import * as Runtime from "./lib/runtime.js";
import * as Sections from "./lib/sections.js";
import * as Setup from "./lib/setup.js";
import * as Spawn from "./lib/spawn.js";
import * as Status from "./lib/status.js";
import * as Sync from "./lib/sync.js";
import * as TelegramApi from "./lib/telegram-api.js";
import * as TextGroups from "./lib/text-groups.js";
import * as ThreadReconciler from "./lib/thread-reconciler.js";
import * as Threads from "./lib/threads.js";
import * as TimeInjection from "./lib/time-injection.js";
import * as Updates from "./lib/updates.js";
import * as Voice from "./lib/voice.js";

type ActivePiModel = NonNullable<Pi.ExtensionContext["model"]>;

// --- Extension Runtime ---

export function register(pi: Pi.ExtensionAPI) {
  // Master switch: `"enabled": false` in telegram.json must keep every
  // command, tool, prompt, and bus process out of the session, so bail
  // before any runtime wiring below runs.
  if (!Config.isTelegramExtensionEnabled()) return;
  const piRuntime = Pi.createExtensionApiRuntimePorts(pi);
  const { getCommands, getThinkingLevel, sendUserMessage, setModel, setThinkingLevel } = piRuntime;
  const bridgeRuntime = Runtime.createTelegramBridgeRuntime();
  const getActiveTelegramThreadProfile = (): string | undefined =>
    configStore.getActiveProfileName();
  const busProcessRuntime = Bus.createTelegramBusProcessRuntime({
    getActiveProfileName: getActiveTelegramThreadProfile,
    pid: process.pid,
    parentPid: process.ppid,
    createdAtMs: Date.now(),
  });
  const {
    instanceId: telegramInstanceId,
    manualFollowerOwnerId: telegramManualFollowerOwnerId,
    getLeaderSocketPath: getTelegramBusSocketPath,
    getFollowerSocketPath: getTelegramBusFollowerSocketPath,
  } = busProcessRuntime;
  const getTelegramManualFollowerProfileKey =
    BusFollower.createTelegramManualFollowerProfileKeyResolver({
      getActiveProfileName: getActiveTelegramThreadProfile,
      manualFollowerOwnerId: telegramManualFollowerOwnerId,
    });
  const telegramBusAuthSecret = Bus.createTelegramBusAuthSecret();
  let telegramActiveBusAuthSecret: string | undefined;
  let telegramBusLifecycleOverridePhase: Status.TelegramBridgeBusLifecyclePhase | undefined;
  const telegramBusFollowerRegistry = Bus.createTelegramBusFollowerRegistry();
  const telegramBusFollowerRegistrationState =
    BusFollower.createTelegramBusFollowerRegistrationState();
  const telegramBusLeaderState = Threads.createTelegramLeaderThreadStateRuntime();
  const telegramThreadCapabilityState = Polling.createTelegramThreadCapabilityStateRuntime();
  const telegramProvisioningActivity = Sync.createTelegramProvisioningActivityRuntime();
  const messageOwnershipRuntime = Ownership.createTelegramBusMessageOwnershipRuntime({
    instanceId: telegramInstanceId,
    getProfileKey() {
      return getActiveTelegramThreadProfile() ?? "default";
    },
    listFollowers: telegramBusFollowerRegistry.list,
  });
  const { abort, lifecycle, queue, setup, typing } = bridgeRuntime;
  const runtimeDiagnostics = Logs.createTelegramRuntimeDiagnosticsRuntime<Pi.ExtensionContext>();
  const runtimeEvents = runtimeDiagnostics.events;
  const recordRuntimeEvent = runtimeDiagnostics.recordRuntimeEvent;
  const configStore = Config.createTelegramConfigStore({ recordRuntimeEvent });
  const isTelegramBusConfigured = (): boolean => true;
  const isTelegramBusRuntimeEnabled = (): boolean =>
    isTelegramBusConfigured() && !telegramThreadCapabilityState.isTopicModeUnavailable();
  Config.bindGlobalTelegramConfigRuntime(configStore);
  const configControls = Config.createTelegramConfigControls(configStore);
  const lockRuntime = Locks.createTelegramLockRuntime<Pi.ExtensionContext>({
    key: Locks.createTelegramLockKeyResolver(configStore),
    instanceId: telegramInstanceId,
    busSecret: telegramBusAuthSecret,
    staleHeartbeatMs: Locks.TELEGRAM_BUS_LEADER_STALE_HEARTBEAT_MS,
  });
  const threadStore = Threads.createTelegramTopicTargetStore({
    path: () => Threads.getTelegramTopicTargetsPath(undefined, configStore.getActiveProfileName()),
    canPersist: lockRuntime.owns,
    commitPersist: lockRuntime.commitIfOwned,
  });
  runtimeDiagnostics.bindStorage({
    getBotToken: configStore.getBotToken,
    getProfileName: configStore.getActiveProfileName,
    canReset: lockRuntime.owns,
    commitReset: lockRuntime.commitIfOwned,
  });
  const lockOwnershipGuard = Locks.createTelegramLockOwnershipGuard(lockRuntime);
  const getCurrentLeaderEpoch = lockRuntime.getOwnedLeaderEpoch;
  const telegramSessionContextStore =
    Lifecycle.createTelegramSessionContextStore<Pi.ExtensionContext>({
      getIdentity(ctx) {
        return ctx.sessionManager ?? ctx.cwd;
      },
    });
  const ownsTelegramDirectDelivery = Locks.createTelegramDirectDeliveryOwnershipChecker({
    lock: lockRuntime,
    contextStore: telegramSessionContextStore,
  });
  const activeTurnRuntime = Queue.createTelegramActiveTurnStore();
  const proactivePushTargetGetter = Config.createTelegramProactivePushTargetGetter({
    getActiveTurnTarget: activeTurnRuntime.getTarget,
    getAssignedTarget() {
      return telegramBusFollowerRegistrationState.getTarget() ?? telegramBusLeaderState.getTarget();
    },
    getAllowedUserId: configStore.getAllowedUserId,
  });
  const proactivePushChatIdGetter =
    Config.createTelegramProactivePushChatIdGetter(proactivePushTargetGetter);
  const buttonActionStore = Outbound.createTelegramButtonActionStore();
  const pendingModelSwitchStore =
    Model.createPendingModelSwitchStore<Model.ScopedTelegramModel<ActivePiModel>>();
  const modelMenuRuntime = Menu.createTelegramModelMenuRuntime<ActivePiModel>();
  const sectionRegistry = Sections.createAndBindTelegramSectionRegistry();

  const timeInjectionRuntime = TimeInjection.createTimeInjectionRuntime({
    getConfig: Config.createTelegramTimeConfigGetter(configStore),
    recordRuntimeEvent,
  });
  Outbound.bindTelegramRuntimeEventRecorder(recordRuntimeEvent);
  const getContextModel = Pi.getExtensionContextModel;
  const isIdle = Pi.isExtensionContextIdle;
  const hasPendingMessages = Pi.hasExtensionContextPendingMessages;
  const compact = Pi.compactExtensionContext;
  const mediaGroupRuntime = Media.createTelegramMediaGroupController<
    TelegramApi.TelegramMessage,
    Pi.ExtensionContext
  >();
  const textGroupRuntime = TextGroups.createTelegramTextGroupController<
    TelegramApi.TelegramMessage,
    Pi.ExtensionContext
  >();
  const rawTelegramQueueStore = Queue.createTelegramQueueStore<Pi.ExtensionContext>();
  const telegramTransportStampRuntime = Queue.createTelegramTransportStampRuntime({
    getProfileName: configStore.getActiveProfileName,
    getBotToken: configStore.getBotToken,
  });
  const telegramQueueStore = Queue.createTelegramTransportStampedQueueStore(
    rawTelegramQueueStore,
    telegramTransportStampRuntime.getStamp,
  );
  const deferredQueueDispatchRuntime =
    Queue.createTelegramDeferredQueueDispatchRuntime<Pi.ExtensionContext>({
      delayMs: 50,
      recordRuntimeEvent,
    });
  const pollingControllerState = Polling.createTelegramPollingControllerState();
  const telegramSyncStateRuntime = Sync.createTelegramSyncStateRuntime();
  const threadReconciliationRuntime = ThreadReconciler.createThreadReconciliationRuntime({
    recordRuntimeEvent,
    scheduleSnapshotPersist: runtimeDiagnostics.scheduleSnapshotPersist,
  });
  const recordThreadReconciliationPlan = threadReconciliationRuntime.recordPlan;
  const persistTelegramConfigWithSync =
    Sync.createTelegramConfigSyncPersister<Config.TelegramConfig>({
      persist: configStore.persist,
      markConfigChange: telegramSyncStateRuntime.markConfigChange,
    });
  const currentInstanceThreadRuntime = Threads.createTelegramCurrentInstanceThreadRuntime({
    instanceId: telegramInstanceId,
    listRecords: threadStore.list,
    getPreferredTarget() {
      return (
        activeTurnRuntime.getTarget() ??
        telegramBusFollowerRegistrationState.getTarget() ??
        telegramBusLeaderState.getTarget()
      );
    },
    getFollower() {
      const target = telegramBusFollowerRegistrationState.getTarget();
      if (!target) return undefined;
      return {
        registered: telegramBusFollowerRegistrationState.isRegistered(),
        target,
        slot: telegramBusFollowerRegistrationState.getSlot(),
        threadName: telegramBusFollowerRegistrationState.getThreadName(),
      };
    },
    getLeader: telegramBusLeaderState.getIdentity,
  });
  const findCurrentThreadRecord = currentInstanceThreadRuntime.findRecord;
  const getCurrentInstanceThreadIdentity = currentInstanceThreadRuntime.getIdentity;
  const threadStatusProjectionRuntime = Threads.createTelegramThreadStatusProjectionRuntime({
    getThreadMode: () => threadStore.getBotState().threadMode,
    isBusPollingStarted: telegramThreadCapabilityState.isBusPollingStarted,
    isFollowerRegistered: telegramBusFollowerRegistrationState.isRegistered,
    listFollowers: telegramBusFollowerRegistry.list,
    listRecords: threadStore.list,
    listReservations: threadStore.listReservations,
    listSyncObservations: threadStore.listSyncObservations,
    getLeaderSocketPath: getTelegramBusSocketPath,
    getFollowerSocketPath: getTelegramBusFollowerSocketPath,
    getTransportKind: BusTransport.getTelegramBusTransportKind,
    getFollowerTarget: telegramBusFollowerRegistrationState.getTarget,
    getFollowerSlot: telegramBusFollowerRegistrationState.getSlot,
    getFollowerThreadName: telegramBusFollowerRegistrationState.getThreadName,
    getCurrentIdentity: currentInstanceThreadRuntime.getRestorationIdentity,
  });
  const statusRuntime = Status.createTelegramBridgeStatusRuntime<
    Pi.ExtensionContext,
    Queue.TelegramQueueItem<Pi.ExtensionContext>
  >({
    getConfig: configStore.get,
    getActiveProfileName: configStore.getActiveProfileName,
    getDiagnosticPaths: Paths.getTelegramDiagnosticsDisplayPaths,
    isPollingActive: Polling.createTelegramPollingActivityReader(pollingControllerState),
    getActiveSourceMessageIds: activeTurnRuntime.getSourceMessageIds,
    hasActiveTurn: activeTurnRuntime.has,
    hasDispatchPending: lifecycle.hasDispatchPending,
    isCompactionInProgress: lifecycle.isCompactionInProgress,
    getActiveToolExecutions: lifecycle.getActiveToolExecutions,
    hasPendingModelSwitch: pendingModelSwitchStore.has,
    getQueuedItems: telegramQueueStore.getQueuedItems,
    formatQueuedStatus: Queue.formatQueuedTelegramItemsStatus,
    getRecentRuntimeEvents: runtimeEvents.getEvents,
    getRuntimeLockState: lockRuntime.getStatusLabel,
    ...threadStatusProjectionRuntime,
    getBusLifecyclePhase() {
      return telegramBusLifecycleOverridePhase;
    },
    getBotThreadMode() {
      return threadStore.getBotState();
    },
    getSyncState: telegramSyncStateRuntime.getState,
    getThreadReconciliationState() {
      return threadReconciliationRuntime.getState();
    },
  });
  runtimeDiagnostics.bindStatus({
    instanceId: telegramInstanceId,
    updateStatus: statusRuntime.updateStatus,
    getStatusState: statusRuntime.getStatusState,
    async persistSnapshot(snapshot) {
      threadStore.setStatusSnapshot(snapshot);
      await threadStore.persist();
    },
  });

  // --- Desktop panel ---
  //
  // Native sidebar inbox observes the existing inbound path, including bus
  // forwards. Token configuration reuses the guarded setup/validation flow;
  // credentials never enter the desktop projection or its event values.
  const desktopInbox = DesktopInbox.createTelegramInboxRuntime({
    getConfig: configStore.get,
    getActiveProfileName: configStore.getActiveProfileName,
  });
  const configureDesktopTelegram = Setup.createTelegramSetupPromptRuntime({
    getConfig: configStore.get,
    isContextActive: telegramSessionContextStore.isCurrent,
    getScopeKey: configStore.getActiveProfileName,
    setConfig: configStore.set,
    setupGuard: setup,
    getMe: TelegramApi.fetchTelegramBotIdentity,
    persistConfig: (config) => persistTelegramConfigWithSync(config),
    startPolling: async (ctx: Pi.ExtensionContext) => {
      const result = await lockedPollingRuntime.start(ctx);
      void topicTitleSync.sync(Pi.getExtensionSessionName(pi));
      return result;
    },
    updateStatus: statusRuntime.updateStatus,
    recordRuntimeEvent,
  });
  const desktopPanelRuntime = DesktopPanel.createTelegramPanelRuntime<Pi.ExtensionContext>({
    source: {
      getStatusState: statusRuntime.getStatusState,
      listThreads: threadStore.list,
      getInbox: desktopInbox.getSnapshot,
      areDraftPreviewsEnabled: configControls.areDraftPreviewsEnabled,
    },
    getSessionContext: telegramSessionContextStore.get,
    actions: {
      setDraftPreviewsEnabled: configControls.setDraftPreviewsEnabled,
      configure: async (ctx) => {
        await configureDesktopTelegram(ctx);
      },
    },
    sdk: DesktopPanelSdk.createTelegramPanelSdk(),
    recordRuntimeEvent,
  });

  const updateStatus = runtimeDiagnostics.updateStatus;
  const getStatusLines = runtimeDiagnostics.getStatusLines;
  const inboundHandlerRuntime = Inbound.createTelegramInboundHandlerRuntime({
    getHandlers: configStore.getInboundHandlers,
    execCommand: CommandTemplates.execCommandTemplate,
    getCwd: Pi.getExtensionContextCwd,
    recordRuntimeEvent,
  });

  // --- Telegram API ---

  const directTelegramApiRuntime = TelegramApi.createDefaultTelegramBridgeApiRuntime({
    getBotToken: configStore.getBotToken,
    recordRuntimeEvent,
  });
  const telegramBusFollowerClients = BusFollower.createTelegramBusFollowerClientRuntime<
    Pi.ExtensionContext,
    Updates.TelegramMessageReactionUpdated,
    Routing.TelegramRoutedCallbackQuery,
    Routing.TelegramRoutedMessage
  >({
    socketPath: getTelegramBusSocketPath,
    instanceId: telegramInstanceId,
    getApiAuthSecret() {
      return telegramActiveBusAuthSecret;
    },
    getForwardingAuthSecret() {
      return telegramBusAuthSecret;
    },
    getRegistrationGeneration: telegramBusFollowerRegistrationState.getGeneration,
    getForwardCommentBatchPosition: textGroupRuntime.getPreparedForwardingPosition,
    recordRuntimeEvent,
    timeoutMs: 30_000,
  });
  const telegramApiRuntime = BusApi.createTelegramBusAwareApiRuntime({
    directRuntime: directTelegramApiRuntime,
    ownsDirect() {
      return lockRuntime.owns();
    },
    getDefaultTarget: proactivePushTargetGetter,
    callFollowerApi: telegramBusFollowerClients.callApi,
  });
  const {
    call: callTelegramApi,
    callMultipart,
    setMyCommands,
    sendTypingAction,
    sendChatAction,
    sendRecordVoiceAction,
    sendMessageDraft,
    sendMessage,
    sendRichMessage,
    sendRichMessageDraft,
    downloadFile: downloadTelegramBridgeFile,
    editMessageText: editTelegramMessageText,
    answerCallbackQuery,
    answerGuestQuery,
    deleteMessage: deleteTelegramMessage,
    prepareTempDir,
  } = telegramApiRuntime;
  const topicTitleSync = Threads.createTelegramTopicTitleSyncRuntime({
    getTarget: () =>
      telegramBusFollowerRegistrationState.getTarget() ?? telegramBusLeaderState.getTarget(),
    getIdentity: getCurrentInstanceThreadIdentity,
    transport: telegramTransportStampRuntime,
    callApi: callTelegramApi,
    recordRuntimeEvent,
  });

  // --- Message Delivery ---

  const sendGuestReply = Replies.createGuestMarkdownReplySender({
    answerGuestQuery,
  });

  const promptDispatchRuntime = Runtime.createTelegramPromptDispatchRuntime({
    lifecycle,
    typing,
    getDefaultChatId: proactivePushChatIdGetter,
    sendTypingAction,
    sendAggregateTypingAction: BusApi.createTelegramAggregateTypingActionSender(telegramApiRuntime),
    updateStatus,
    recordRuntimeEvent,
  });
  const currentModelRuntime = Model.createCurrentModelRuntime({
    getContextModel,
    updateStatus,
  });
  const queueMutationRuntime = Queue.createTelegramQueueMutationController({
    ...telegramQueueStore,
    getNextPriorityReactionOrder: queue.getNextPriorityReactionOrder,
    incrementNextPriorityReactionOrder: queue.incrementNextPriorityReactionOrder,
    updateStatus,
  });

  // --- Reply Runtime & Preview ---

  const replyRuntime = Replies.createTelegramRenderedMessageDeliveryRuntime({
    recordOwnership: messageOwnershipRuntime.recordLocal,
    sendMessage,
    sendRichMessage,
    getAssistantRenderingMode: configControls.getAssistantRenderingMode,
    editMessage: editTelegramMessageText,
  });
  const { replyTransport, editInteractiveMessage, sendInteractiveMessage } = replyRuntime;
  const deliveryTargetPolicyRuntime = Delivery.createTelegramDeliveryTargetPolicyRuntime({
    ownsDirect: lockRuntime.owns,
    isFollowerRegistered: telegramBusFollowerRegistrationState.isRegistered,
    getAllowedChatId: configStore.getAllowedUserId,
    getFollowerTarget: telegramBusFollowerRegistrationState.getTarget,
    getLeaderTarget: telegramBusLeaderState.getTarget,
    listThreadRecords: threadStore.list,
    getActiveTurnTarget: activeTurnRuntime.getTarget,
    getActiveGuestQueryId: activeTurnRuntime.getGuestQueryId,
  });
  const deliveryGenerationSeed = `${telegramInstanceId}:${Date.now()}`;
  const deliveryLifecycleRuntime = Delivery.createTelegramBridgeDeliveryLifecycleHooks({
    generationSeed: deliveryGenerationSeed,
    getTargetPolicyView: deliveryTargetPolicyRuntime.getTargetPolicyView,
    getTransportStamp: telegramTransportStampRuntime.getStamp,
    isTransportStampActive: telegramTransportStampRuntime.isActive,
    getActiveTurnTarget: deliveryTargetPolicyRuntime.getActiveTurnTarget,
    api: telegramApiRuntime,
    recordOwnership: messageOwnershipRuntime.recordLocal,
    recordFailure(operation, error, target) {
      recordRuntimeEvent("delivery", error, {
        operation,
        scope: target?.threadId === undefined ? "aggregate" : "thread",
      });
    },
  });
  const { sendTextReply, sendMarkdownReply } = Outbound.createTelegramOutboundTextReplyRuntime({
    sendTextReply: replyRuntime.sendTextReply,
    sendMarkdownReply: replyRuntime.sendMarkdownReply,
    execCommand: CommandTemplates.execCommandTemplate,
    getHandlers: configStore.getOutboundHandlers,
    recordRuntimeEvent,
  });
  const assistantOutputBindingRuntime = Bindings.createTelegramAssistantOutputBindingRuntime({
    isEnabled: configControls.isProactivePushEnabled,
    authority: {
      getPreferredTarget: proactivePushTargetGetter,
      getFallbackChatId: proactivePushChatIdGetter,
      getTransportStamp: telegramTransportStampRuntime.getStamp,
      isTransportStampActive: telegramTransportStampRuntime.isActive,
      ownsDirect: lockRuntime.owns,
      getDirectEpoch: lockRuntime.getOwnedLeaderEpoch,
      isFollowerRegistered: telegramBusFollowerRegistrationState.isRegistered,
      getFollowerGeneration: telegramBusFollowerRegistrationState.getGeneration,
    },
    sender: {
      recordOwnership: messageOwnershipRuntime.recordLocal,
      sendMessage,
      sendRichMessage,
      editMessage: editTelegramMessageText,
      getAssistantRenderingMode: configControls.getAssistantRenderingMode,
      execCommand: CommandTemplates.execCommandTemplate,
      getHandlers: configStore.getOutboundHandlers,
      recordRuntimeEvent,
    },
    recordRuntimeEvent,
  });
  const assistantOutputRuntime = assistantOutputBindingRuntime.runtime;
  const activityRuntime = Activity.createTelegramActivityBridgeRuntime({
    generation: deliveryGenerationSeed,
    observeEvent: assistantOutputBindingRuntime.observeEvent,
    recordFailure(handlerId, event, error) {
      recordRuntimeEvent("activity", error, {
        handlerId,
        eventType: event.type,
        activityId: event.activityId,
      });
    },
  });
  const dispatchNextQueuedTelegramTurn = Queue.createTelegramQueueDispatchRuntime({
    ...telegramQueueStore,
    isCompactionInProgress: lifecycle.isCompactionInProgress,
    hasActiveTurn: activeTurnRuntime.has,
    hasDispatchPending: lifecycle.hasDispatchPending,
    isIdle,
    hasPendingMessages,
    hasDispatchContext: deferredQueueDispatchRuntime.isBound,
    isQueueItemTransportActive(item) {
      return telegramTransportStampRuntime.isActive(item.transportStamp);
    },
    updateStatus,
    sendTextReply,
    recordRuntimeEvent,
    ...promptDispatchRuntime,
    sendUserMessage,
  }).dispatchNext;
  const queueDispatchWatchdogRuntime = Queue.createTelegramQueueDispatchWatchdogRuntime({
    hasQueuedItems: telegramQueueStore.hasQueuedItems,
    dispatchNextQueuedTelegramTurn,
    recordRuntimeEvent,
  });
  const nativeMarkdownDraftSender = TelegramApi.createTelegramAssistantDraftSender({
    getAssistantRenderingMode: configControls.getAssistantRenderingMode,
    renderMarkdownToHtmlDraft: Replies.renderTelegramMarkdownToHtmlDraft,
    sendMessageDraft,
    sendRichMessageDraft,
  });
  const previewRuntime = Preview.createTelegramAssistantPreviewRuntime({
    getActiveTurn: activeTurnRuntime.get,
    isAssistantMessage: Replies.isAssistantAgentMessage,
    getMessageText: Replies.getAgentMessageText,
    getDefaultReplyToMessageId: activeTurnRuntime.getReplyToMessageId,
    sendDraft: nativeMarkdownDraftSender,
    canSend: configControls.areDraftPreviewsEnabled,
    sendMarkdownReply,
    recordRuntimeEvent,
    ...replyTransport,
  });
  const { finalizeMarkdownPreview } = Outbound.createTelegramOutboundTextPreviewRuntime({
    finalizeMarkdownPreview: previewRuntime.finalizeMarkdown,
    execCommand: CommandTemplates.execCommandTemplate,
    getHandlers: configStore.getOutboundHandlers,
    recordRuntimeEvent,
  });

  // --- Model And Menu Setup ---

  const modelSwitchController = Model.createTelegramModelSwitchControllerRuntime({
    isIdle,
    getPendingModelSwitch: pendingModelSwitchStore.get,
    setPendingModelSwitch: pendingModelSwitchStore.set,
    getActiveTurn: activeTurnRuntime.get,
    getAbortHandler: abort.getHandler,
    hasAbortHandler: abort.hasHandler,
    getActiveToolExecutions: lifecycle.getActiveToolExecutions,
    allocateItemOrder: queue.allocateItemOrder,
    allocateControlOrder: queue.allocateControlOrder,
    appendQueuedItem: queueMutationRuntime.append,
    updateStatus,
  });
  const getQueueItemCount = Queue.createTelegramQueueItemCountGetter(telegramQueueStore);
  const getPromptTemplateCommands = PromptTemplates.createTelegramPromptTemplateCommandGetter({
    getCommands,
    getReservedCommandNames: Commands.getTelegramReservedCommandNames,
  });
  const menuActions = Menu.createTelegramMenuActionRuntimeWithStateBuilder({
    runtime: modelMenuRuntime,
    createSettingsManager: Pi.createSettingsManager,
    getActiveModel: currentModelRuntime.get,
    getThinkingLevel,
    getQueueItemCount,
    buildStatusHtml: Commands.createTelegramAppMenuHtmlBuilder({
      buildStatusHtml: Status.createTelegramStatusHtmlBuilder({
        getActiveModel: currentModelRuntime.get,
        isCompactionInProgress: lifecycle.isCompactionInProgress,
        getBridgeStatusLineState: statusRuntime.getStatusState,
      }),
      getPromptTemplateCommands,
    }),
    storeModelMenuState: modelMenuRuntime.storeState,
    isIdle,
    canOfferInFlightModelSwitch: modelSwitchController.canOfferInFlightSwitch,
    sendTextReply,
    editInteractiveMessage,
    sendInteractiveMessage,
    sectionRegistry,

    // Menu/status UI uses this to reflect whether the active Telegram turn expects voice delivery.
    isVoiceReplyActive: () => {
      const turn = activeTurnRuntime.get();
      return Voice.isVoiceTurn(turn);
    },
  });

  // --- Queue And Settings Menus ---

  const getQueueMenuState = Menu.createTelegramModelMenuStateBuilder({
    runtime: modelMenuRuntime,
    createSettingsManager: Pi.createSettingsManager,
    getActiveModel: currentModelRuntime.get,
  });
  const queueMenuRuntime = MenuQueue.createTelegramQueueMenuRuntime({
    telegramQueueStore,
    queueMutationRuntime,
    sendInteractiveMessage,
    editInteractiveMessage,
    answerCallbackQuery,
    getModelMenuState: getQueueMenuState,
    getStoredModelMenuState: modelMenuRuntime.getState,
    storeModelMenuState: modelMenuRuntime.storeState,
    updateStatusMessage: menuActions.updateStatusMessage,
    updateStatus,
  });
  const settingsMenuRuntime = MenuSettings.createTelegramSettingsMenuRuntime(
    {
      getModelMenuState: getQueueMenuState,
      getStoredModelMenuState: modelMenuRuntime.getState,
      storeModelMenuState: modelMenuRuntime.storeState,
      editInteractiveMessage,
      sendInteractiveMessage,
      answerCallbackQuery,
      ...configControls,
    },
    sectionRegistry,
  );

  // --- Polling ---

  const foreignOwnedUpdateForwarder = telegramBusFollowerClients.foreignOwnedUpdateForwarder;
  const followerTargetController = telegramBusFollowerClients.targetController;
  const restoreFollowerThreadTarget = Bus.createTelegramBusFollowerThreadRestoreHandler({
    followerRegistry: telegramBusFollowerRegistry,
    followerTargetController,
    onRestored() {
      telegramSyncStateRuntime.markSliceFresh("target-bindings", {
        nowMs: Date.now(),
        action: "follower-thread-restore",
      });
    },
  });
  const observedThreadTargetBinding =
    Polling.createTelegramThreadTargetObservationBinding<Pi.ExtensionContext>();
  const topicLifecycleSync = Sync.createTelegramObservedTopicLifecycleSyncHandler({
    topicTargetStore: threadStore,
    isBusEnabled: isTelegramBusRuntimeEnabled,
    callApi: callTelegramApi,
    isTopicProvisioningActive: telegramProvisioningActivity.isActive,
    getCurrentLeaderEpoch,
    getThreadReconciliationMachineState: threadReconciliationRuntime.getState,
    recordThreadReconciliationPlan,
    getSyncState: telegramSyncStateRuntime.getState,
    setSyncState: telegramSyncStateRuntime.setState,
    recordEvent: recordRuntimeEvent,
  });
  const inboundBusProjectionRuntime = Routing.createTelegramInboundBusProjectionRuntime({
    instanceId: telegramInstanceId,
    listFollowers: telegramBusFollowerRegistry.list,
    listThreadRecords: threadStore.list,
    getLeaderTarget: telegramBusLeaderState.getTarget,
    isFollowerRegistered: telegramBusFollowerRegistrationState.isRegistered,
    getFollowerTarget: telegramBusFollowerRegistrationState.getTarget,
    getCurrentIdentity: getCurrentInstanceThreadIdentity,
  });
  const inboundRouteRuntime = Routing.createTelegramInboundRouteRuntime({
    configStore,
    observeUpdate: desktopInbox.observeUpdate,
    callApi: callTelegramApi,
    getCurrentInstanceId() {
      return telegramInstanceId;
    },
    getMessageOwnership: messageOwnershipRuntime.store.get,
    recordMessageOwnership: messageOwnershipRuntime.recordRouted,
    ...inboundBusProjectionRuntime,
    getCurrentLeaderEpoch,
    getThreadReconciliationMachineState: threadReconciliationRuntime.getState,
    recordThreadReconciliationPlan,
    handleTelegramTopicLifecycleUpdate: topicLifecycleSync,
    handleTelegramThreadTargetObserved(_target, ctx) {
      return observedThreadTargetBinding.handle(ctx);
    },
    foreignOwnedUpdateForwarder,
    replaceFollowerThreadTarget: restoreFollowerThreadTarget,
    bridgeRuntime,
    activeTurnRuntime,
    mediaGroupRuntime,
    textGroupRuntime,
    telegramQueueStore,
    queueMutationRuntime,
    modelMenuRuntime,
    currentModelRuntime,
    modelSwitchController,
    menuActions,
    updateSettingsMenuMessage: settingsMenuRuntime.updateSettingsMenuMessage,
    openQueueMenu: queueMenuRuntime.openQueueMenu,
    queueMenuCallbackHandler: queueMenuRuntime.handleCallbackQuery,
    openSettingsMenu: settingsMenuRuntime.openSettingsMenu,
    settingsMenuCallbackHandler: settingsMenuRuntime.handleCallbackQuery,
    sectionRegistry,
    buttonActionStore,
    inboundHandlerRuntime,
    threadStore,
    updateStatus,
    dispatchNextQueuedTelegramTurn,
    requestDeferredDispatchNextQueuedTelegramTurn: deferredQueueDispatchRuntime.request,
    hasDeferredDispatchContext: deferredQueueDispatchRuntime.isBound,
    startTypingLoop: promptDispatchRuntime.startTypingLoop,
    stopTypingLoop: typing.stop,
    answerCallbackQuery,
    editInteractiveMessage,
    sendInteractiveMessage,
    deleteMessage: deleteTelegramMessage,
    answerGuestQuery,
    sendTextReply,
    setMyCommands,
    getCommands,
    downloadFile: downloadTelegramBridgeFile,
    resolveTimeLine: timeInjectionRuntime.resolveLine,
    getThinkingLevel,
    setThinkingLevel,
    persistScopedModelPatterns: Pi.createScopedModelPatternPersister({
      createSettingsManager: Pi.createSettingsManager,
      clearCachedModelMenuInputs: modelMenuRuntime.clearCachedInputs,
    }),
    setModel,
    sendUserMessage,
    isIdle,
    hasPendingMessages,
    compact,
    isThreadedModeAvailable: () => !telegramThreadCapabilityState.isTopicModeUnavailable(),
    spawnRateLimitState: Spawn.createTelegramSpawnRateLimitState(),
    getSpawnCwd: Pi.getExtensionContextCwd,
    recordRuntimeEvent,
  });
  const promoteTelegramBusFollowerToLeader: BusFollower.TelegramBusFollowerPromotionHandler<Pi.ExtensionContext> =
    BusFollower.createTelegramBusFollowerPromotionHandler<Pi.ExtensionContext>({
      topicTargetStore: threadStore,
      instanceId: telegramInstanceId,
      getActiveProfileName: getActiveTelegramThreadProfile,
      async startLeader(ctx, election, onAcquired): Promise<boolean> {
        const result = await lockedPollingRuntime.start(ctx, {
          election,
          onAcquired,
        });
        return result.ok;
      },
      recordRuntimeEvent,
    });
  const forwardedRouteHandlers = BusFollower.createTelegramBusForwardedRouteHandlers<
    Pi.ExtensionContext,
    Updates.TelegramMessageReactionUpdated,
    Routing.TelegramRoutedCallbackQuery,
    Routing.TelegramRoutedMessage
  >({
    handleUpdate: inboundRouteRuntime.handleUpdate,
    handleAuthorizedReactionUpdate: inboundRouteRuntime.handleAuthorizedReactionUpdate,
  });
  const telegramBusFollowerAssembly: BusFollower.TelegramBusFollowerRuntimeAssembly<Pi.ExtensionContext> =
    BusFollower.createTelegramBusFollowerRuntimeAssembly<
      Pi.ExtensionContext,
      Updates.TelegramMessageReactionUpdated,
      Routing.TelegramRoutedCallbackQuery,
      Routing.TelegramRoutedMessage
    >({
      receiver: {
        socketPath: getTelegramBusFollowerSocketPath,
        instanceId: telegramInstanceId,
        getContext: telegramSessionContextStore.get,
        getAuthSecret() {
          return telegramActiveBusAuthSecret;
        },
        ...forwardedRouteHandlers,
        prepareForwardedMessage: textGroupRuntime.prepareForwardedMessage,
        recordRuntimeEvent,
      },
      targetReplacement: {
        topicTargetStore: threadStore,
        registrationState: telegramBusFollowerRegistrationState,
        instanceId: telegramInstanceId,
        getManualFollowerProfileKey: getTelegramManualFollowerProfileKey,
        manualFollowerOwnerId: telegramManualFollowerOwnerId,
        getSyncState: telegramSyncStateRuntime.getState,
        setSyncState: telegramSyncStateRuntime.setState,
        updateStatus,
        recordRuntimeEvent,
      },
      recovery: {
        registrationState: telegramBusFollowerRegistrationState,
        getLeaderState: lockRuntime.getState,
        setLifecyclePhase(phase) {
          telegramBusLifecycleOverridePhase = phase;
        },
        updateStatus,
        promoteToLeader: promoteTelegramBusFollowerToLeader,
        getActiveContext: telegramSessionContextStore.get,
        recordRuntimeEvent,
      },
      registration: {
        instanceId: telegramInstanceId,
        getFollowerBusSocketPath: getTelegramBusFollowerSocketPath,
        getLeaderSocketPath: getTelegramBusSocketPath,
        registrationState: telegramBusFollowerRegistrationState,
        isContextActive: telegramSessionContextStore.isCurrent,
        createRequestId: telegramBusFollowerClients.createRequestId,
        getLeaderAuthSecret(owner) {
          return owner.busSecret;
        },
        setActiveAuthSecret(secret) {
          telegramActiveBusAuthSecret = secret;
        },
        getProfileKey: getTelegramManualFollowerProfileKey,
        recordRuntimeEvent,
      },
    });
  const telegramBusFollowerRegistration = telegramBusFollowerAssembly.registration;
  // The application owns getUpdates and the durable cursor. Only the elected session
  // consumes its events and routes them through the existing per-topic bridge.
  const handleUpdate = Updates.createTelegramUpdateHandle({
    defaultHandle: inboundRouteRuntime.handleUpdate,
  });
  const pollingRuntime = Polling.createTelegramPollingController<Pi.ExtensionContext>({
    state: pollingControllerState,
    hasBotToken: configStore.hasBotToken,
    runPollLoop: (_ctx, signal) =>
      new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      ),
    stopTypingLoop: typing.stop,
    updateStatus,
    recordRuntimeEvent,
  });
  const recoverStaleTelegramTopicApiError = Sync.createTelegramStaleTopicApiErrorRecoveryRuntime({
    topicTargetStore: threadStore,
    getSyncState: telegramSyncStateRuntime.getState,
    setSyncState: telegramSyncStateRuntime.setState,
    recordEvent: recordRuntimeEvent,
  });
  const authorizeFollowerApiCall = Bus.createTelegramFollowerApiCallAuthorizer({
    isMessageOwned: messageOwnershipRuntime.isOwnedByFollower,
  });
  const telegramBusLeaderRuntime =
    BusLeader.createTelegramBusLeaderRuntimeAssembly<Pi.ExtensionContext>({
      runtime: {
        socketPath: getTelegramBusSocketPath,
        commitEndpointPublication(commit) {
          return lockRuntime.commitIfOwned(commit);
        },
        followerRegistry: telegramBusFollowerRegistry,
        authSecret: telegramBusAuthSecret,
        startPolling: pollingRuntime.start,
        stopPolling: pollingRuntime.stop,
        authorizeFollowerApiCall,
        recordFollowerMessageOwnership(record) {
          messageOwnershipRuntime.recordFollower(record);
        },
      },
      getAllowedUserId: configStore.getAllowedUserId,
      instanceId: telegramInstanceId,
      getCwd: Pi.getExtensionContextCwd,
      getTelegramProfile: getActiveTelegramThreadProfile,
      shouldForceFreshUnnamed: telegramThreadCapabilityState.shouldForceFreshLeaderThread,
      topicTargetStore: threadStore,
      callApi(method, body) {
        return directTelegramApiRuntime.call(method, body);
      },
      callMultipart: directTelegramApiRuntime.callMultipart,
      downloadFile: directTelegramApiRuntime.downloadFile,
      recoverStaleTargetError: recoverStaleTelegramTopicApiError,
      getCurrentLeaderEpoch,
      getThreadReconciliationMachineState: threadReconciliationRuntime.getState,
      recordThreadReconciliationPlan,
      getSyncState: telegramSyncStateRuntime.getState,
      setSyncState: telegramSyncStateRuntime.setState,
      setLeaderTarget: telegramBusLeaderState.set,
      onProvisioningStart: telegramProvisioningActivity.start,
      onProvisioningEnd: telegramProvisioningActivity.end,
      recordRuntimeEvent,
    });
  const telegramLeaderHealthRuntime = Sync.createTelegramLeaderHealthRuntime({
    callGetMe() {
      return directTelegramApiRuntime.call("getMe", {});
    },
    getSyncState: telegramSyncStateRuntime.getState,
    setSyncState: telegramSyncStateRuntime.setState,
    recordEvent: recordRuntimeEvent,
  });
  const telegramThreadCapabilityRuntime = Polling.createTelegramThreadCapabilityOrchestration<
    Pi.ExtensionContext,
    Locks.TelegramLockEntry
  >({
    state: telegramThreadCapabilityState,
    getAllowedUserId: configStore.getAllowedUserId,
    callApi: callTelegramApi,
    topicTargetStore: threadStore,
    isBusConfigured: isTelegramBusConfigured,
    isBusRuntimeEnabled: isTelegramBusRuntimeEnabled,
    ownsLock: lockRuntime.owns,
    startClassicPolling: pollingRuntime.start,
    stopClassicPolling: pollingRuntime.stop,
    startBusLeaderPolling: telegramBusLeaderRuntime.startPolling,
    stopBusLeaderPolling: telegramBusLeaderRuntime.stopPolling,
    startLeaderHealth: telegramLeaderHealthRuntime.start,
    stopLeaderHealth: telegramLeaderHealthRuntime.stop,
    registerFollowerWithLeader: telegramBusFollowerRegistration.registerWithLeader,
    stopFollowerRegistration: telegramBusFollowerRegistration.stop,
    isTopicModeUnavailableError: Threads.isTelegramTopicModeUnavailableError,
    updateStatus,
    recordEvent: recordRuntimeEvent,
  });
  const telegramThreadCapabilityMonitor = telegramThreadCapabilityRuntime.monitor;
  observedThreadTargetBinding.set(telegramThreadCapabilityRuntime.observeTarget);
  const threadAwarePollingPorts = telegramThreadCapabilityRuntime.pollingPorts;
  const lockedPollingRuntime = Locks.createTelegramLockedPollingRuntime({
    lock: lockRuntime,
    hasBotToken: configStore.hasBotToken,
    canStartPolling: Pi.canStartPollingInExtensionContext,
    formatStartBlockedMessage: Pi.formatPollingStartBlockedByRunMode,
    shouldAutoConnect: () => Locks.isTelegramAutoConnectEnabled(),
    notifyAutoConnect(ctx, result) {
      const message =
        result.message ??
        (result.ok ? "Telegram bridge connected (auto)." : "Telegram auto-connect failed.");
      ctx.ui.notify(message, result.ok ? "info" : "warning");
    },
    startPolling: async (ctx, options) => {
      await threadAwarePollingPorts.startPolling(ctx, options);
      try {
        await callNativeService({
          service: "telegram",
          action: "attach",
          profile: configStore.getActiveProfileName(),
        });
      } catch (error) {
        await threadAwarePollingPorts.stopPolling();
        throw error;
      }
      void topicTitleSync.sync(Pi.getExtensionSessionName(pi));
    },
    stopPolling: threadAwarePollingPorts.stopPolling,
    registerFollowerWithOwner: async (ctx, owner) => {
      const registered = await threadAwarePollingPorts.registerFollowerWithOwner(ctx, owner);
      if (registered) void topicTitleSync.sync(Pi.getExtensionSessionName(pi));
      return registered;
    },
    stopFollowerRegistration: threadAwarePollingPorts.stopFollowerRegistration,
    updateStatus,
    recordRuntimeEvent,
  });
  const disconnectTelegramAndDeleteCurrentThread = Sync.createTelegramManualThreadDisconnectHandler(
    {
      instanceId: telegramInstanceId,
      getCurrentThreadRecord: findCurrentThreadRecord,
      topicTargetStore: threadStore,
      callApi: callTelegramApi,
      getCurrentLeaderEpoch,
      getLeaderTarget: telegramBusLeaderState.getTarget,
      clearLeaderTarget: telegramBusLeaderState.clear,
      disconnectFollowerThread: telegramBusFollowerRegistration.disconnectFromLeader,
      getSyncState: telegramSyncStateRuntime.getState,
      setSyncState: telegramSyncStateRuntime.setState,
      stopPolling: lockedPollingRuntime.stop,
      recordRuntimeEvent,
    },
  );
  const sessionLifecycleRuntime = Lifecycle.createTelegramBridgeSessionLifecycleAssembly({
    contextStore: telegramSessionContextStore,
    queue: {
      getCurrentModel: getContextModel,
      loadConfig: configStore.load,
      setQueuedItems: telegramQueueStore.setQueuedItems,
      setCurrentModel: currentModelRuntime.set,
      setPendingModelSwitch: pendingModelSwitchStore.set,
      syncCounters: queue.syncCounters,
      syncFlags: lifecycle.syncFlags,
      bindDeferredDispatchContext: deferredQueueDispatchRuntime.bind,
      prepareTempDir,
      updateStatus,
      unbindDeferredDispatchContext: deferredQueueDispatchRuntime.unbind,
      clearModelMenuState: modelMenuRuntime.clear,
      getActiveTurnChatId: activeTurnRuntime.getChatId,
      getActiveTurnTarget: activeTurnRuntime.getTarget,
      clearPreview: previewRuntime.clear,
      clearActiveTurn: activeTurnRuntime.clear,
      clearAbort: abort.clearHandler,
      recordRuntimeEvent,
    },
    follower: {
      registrationState: telegramBusFollowerRegistrationState,
      registrationRuntime: telegramBusFollowerRegistration,
      instanceId: telegramInstanceId,
      suspendPolling: lockedPollingRuntime.suspend,
      isLeader: lockRuntime.owns,
      getLeaderBinding: currentInstanceThreadRuntime.getRestorationIdentity,
      getActiveContext: telegramSessionContextStore.get,
      getActiveProfileName: getActiveTelegramThreadProfile,
      getLeaderState: lockRuntime.getState,
      updateStatus,
      recordRuntimeEvent,
    },
    services: {
      resumeGroupedInput(ctx) {
        mediaGroupRuntime.resume(ctx);
        textGroupRuntime.resume(ctx);
      },
      suspendGroupedInput: TextGroups.createTelegramGroupedInputClearer({
        clearMediaGroups: mediaGroupRuntime.suspend,
        clearTextGroups: textGroupRuntime.suspend,
      }),
      delivery: deliveryLifecycleRuntime,
      polling: lockedPollingRuntime,
      capabilityMonitor: telegramThreadCapabilityMonitor,
      queueWatchdog: queueDispatchWatchdogRuntime,
    },
  });

  const unbind = bindTelegramSession(async (command) => {
    const ctx = telegramSessionContextStore.get();
    if (!ctx) throw new Error("Telegram session is unavailable");
    if (command.action === "stop") {
      if (configStore.getActiveProfileName() === command.profile) await lockedPollingRuntime.stop();
      return;
    }
    if (!pollingRuntime.isActive()) {
      await configStore.load();
      if (!configStore.activateProfile(command.profile))
        throw new Error("Telegram profile missing");
      const result = await lockedPollingRuntime.start(ctx);
      if (!result.ok) throw new Error("Telegram session unavailable");
    }
    if (
      configStore.getActiveProfileName() !== command.profile ||
      !lockRuntime.owns(ctx) ||
      !pollingRuntime.isActive()
    )
      throw new Error("Telegram ownership changed");
    if (command.batch)
      textGroupRuntime.prepareUpdateBatch(command.batch as TelegramApi.TelegramUpdate[]);
    await handleUpdate(command.update as TelegramApi.TelegramUpdate, ctx);
  });
  pi.on("session_shutdown", () => unbind());
  // --- Extension API Bindings ---

  Bindings.registerTelegramCommandsAndTools({
    pi,
    configStore,
    persistConfig: persistTelegramConfigWithSync,
    setup,
    isSessionContextActive: telegramSessionContextStore.isCurrent,
    activeTurnRuntime,
    lockedPollingRuntime,
    stopPolling: async () => {
      if (lockRuntime.owns())
        await callNativeService({
          service: "telegram",
          action: "disconnect",
          profile: configStore.getActiveProfileName(),
        });
      return disconnectTelegramAndDeleteCurrentThread();
    },
    getDisconnectThreadName() {
      const record = findCurrentThreadRecord();
      if (!record?.target.threadId) return undefined;
      return record.threadName ?? "current Telegram thread";
    },
    onTransportChanged: deliveryLifecycleRuntime.onSessionStart,
    getStatusLines,
    buttonActionStore,
    sendMarkdownReply,
    callMultipart,
    getDefaultChatId: proactivePushChatIdGetter,
    getDefaultTarget: proactivePushTargetGetter,
    canSendDirect() {
      return ownsTelegramDirectDelivery() || telegramBusFollowerRegistrationState.isRegistered();
    },
    updateStatus,
    recordRuntimeEvent,
    // 桥起来之后再挂面板（宿主机不支持时静默回落，TUI 行为不变）
    onConnected: async () => {
      void topicTitleSync.sync(Pi.getExtensionSessionName(pi));
      await desktopPanelRuntime.open();
    },
    onDisconnected: () => {
      topicTitleSync.invalidate();
      desktopPanelRuntime.close();
    },
  });

  // --- Ask User Question host (yoki-ask-user-question interop) ---

  // Present structured questionnaires on the active Telegram turn via inline
  // keyboards. Soft-registers against the process-local yoki host registry.
  AskUserHost.bindTelegramAskUserHostRuntime({ answerCallbackQuery });
  AskUserHost.startTelegramAskUserHost();

  // --- Lifecycle Hooks ---

  Bindings.registerTelegramLifecycleRuntimeHooks({
    pi,
    sessionLifecycleRuntime: {
      ...sessionLifecycleRuntime,
      onModelSelect: currentModelRuntime.onModelSelect,
    },
    activityRuntime,
    assistantOutputRuntime,
    desktopPanel: desktopPanelRuntime,
    configStore,
    abort,
    typing,
    lifecycle,
    activeTurnRuntime,
    telegramQueueStore,
    modelSwitchController,
    previewRuntime,
    promptDispatchRuntime,
    deferredQueueDispatchRuntime,
    lockOwnershipGuard,
    buttonActionStore,
    callMultipart,
    sendChatAction,
    sendRecordVoiceAction,
    sendMarkdownReply,
    sendTextReply,
    dispatchNextQueuedTelegramTurn,
    answerGuestQuery,
    deleteMessage: deleteTelegramMessage,
    sendGuestReply,
    finalizeMarkdownPreview,
    proactivePushTargetGetter,
    isProactivePushEnabled: configControls.isProactivePushEnabled,
    getAssistantRenderingMode: configControls.getAssistantRenderingMode,
    recordMessageOwnership: messageOwnershipRuntime.recordLocal,
    canSendAgentActivity(ctx) {
      return (
        lockOwnershipGuard.ownsContext(ctx) || telegramBusFollowerRegistrationState.isRegistered()
      );
    },
    isSessionContextActive(ctx) {
      return telegramSessionContextStore.isCurrent(ctx);
    },
    isTurnTransportActive(turn) {
      return telegramTransportStampRuntime.isActive(turn.transportStamp);
    },
    updateStatus,
    recordRuntimeEvent,
    topicTitleSync,
  });
}
