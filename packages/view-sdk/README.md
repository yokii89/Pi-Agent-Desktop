# @pidesk/view-sdk

Client SDK for the **PiDesk extension View protocol** (`view/v1`).

The local source version is **0.7.0 (unpublished)**. Bash workspace support is
opt-in and requires a Host advertising `view-bash-workspace`; the SDK package
version alone does not establish Host support. This additive capability keeps
`view/v1` and existing nodes compatible. Older Hosts need an existing-node/TUI
fallback. This source change does not publish a package.

**Maintainers:** changes to public APIs, protocols, placements, and extension
lifecycle must follow the SDK development standards (Chinese), including the
design template and delivery checklist.

Pi extensions stay as ordinary Node modules inside the pi process. When PiDesk
spawns pi it injects `PIDESK_VIEW_*` / `PI_VIEW_*` env vars. This SDK connects
to that local pipe/socket and lets the extension present a **serializable**
desktop UI — without changing pi, and without shipping executable front-end code.

Terminal pi (no env) → `connectDesktopView()` returns `null` → fall back to
`ctx.ui.custom()` TUI or a dialog walker.

### Notification sounds & desktop toasts (host service)

When a long-running tool finishes, fails, or needs a human, ask PiDesk to play
a configured system sound. Requires Host capability `notification` (PiDesk
docs/design/18). Optionally pass `toast` to also pop a Windows corner toast
(docs/design/24) — that path needs capability `system-toast`. Older hosts
soft-fail — never throws for unsupported.

```ts
import { connectDesktopView, playNotification, supportsCapability } from "@pidesk/view-sdk";

const desktop = connectDesktopView();
if (desktop) {
  const outcome = await playNotification(desktop, {
    scenario: "needsAttention", // completed | failed | needsAttention | interrupted | custom
    // sound: "2",             // optional override of the scenario default (built-in 1–5)
    reason: "deploy needs confirmation",
    // Optional desktop toast (only shown while the PiDesk window is unfocused):
    toast: supportsCapability(desktop, "system-toast")
      ? { title: "PiDesk · deploy", body: "Needs attention" }
      : undefined,
  });
  if (!outcome.ok && outcome.reason === "unsupported") {
    // terminal pi / old host — ignore or fall back
  }
}
```

Requesting `toast` on a Host without `system-toast` returns
`{ ok: false, reason: "unsupported" }` **without** sending (no silent
sound-only downgrade). Focused-window toast suppression is not a failure.

User preferences (enable/volume/focus policy/per-scenario sound / system toast)
live in PiDesk **Settings → 通知**. Extensions may only pick a scenario or
built-in sound id — never an arbitrary file path.

## Install

```bash
# from a pi extension package
npm install @pidesk/view-sdk
# or file: / git while developing against a local PiDesk checkout
```

## Quick start

```ts
import { connectDesktopView, viewOnDesktop } from "@pidesk/view-sdk";

const desktop = connectDesktopView(); // sync env probe; socket is lazy

if (desktop) {
  const result = await viewOnDesktop(desktop, {
    title: "选择模型",
    root: {
      type: "list",
      id: "model",
      items: [
        { value: "a", label: "A", description: "fast" },
        { value: "b", label: "B", description: "cheap" },
      ],
    },
    actions: [
      { id: "cancel", label: "取消", kind: "submit", variant: "ghost" },
      { id: "ok", label: "确认", kind: "submit", variant: "primary" },
    ],
  });

  if (!result) {
    // user dismissed
  } else {
    console.log(result.action, result.values.model);
  }
}
```

### Realtime UI

```ts
await desktop.open(spec, {
  signal: toolAbortSignal,
  onEvent: (event, session) => {
    if (event.type === "change") {
      state = reduce(state, event);
      // IMPORTANT: include current field values in the tree, or Host may
      // reset the form (see "Host update semantics" below).
      session.update(render(state));
    }
    if (event.type === "action" && event.actionId === "submit") {
      session.close({ action: "submit", values: collect(state) });
    }
  },
});
```

## API

| Export | Purpose |
|--------|---------|
| `connectDesktopView(options?)` | Read env, return `DesktopViewClient` or `null` |
| `acquireProcessViewClient` / `releaseProcessViewClient` | Refcounted process client (one pipe per pi process) |
| `getProcessViewClient` | Alias of acquire (back-compat) |
| `disposeProcessViewClient()` | Force-dispose on process teardown only |
| `client.refreshEnv()` | Re-read rendezvous/env after Host restart |
| `client.setSessionId(id)` | Rebind auth sessionId (forces reconnect) |
| `client.open(spec, { onEvent, signal })` | Open a view; resolve `ViewResult \| null` on close; throws `ViewHostError` on Host refusal |
| `client.openLive(spec, { onEvent, signal })` | Open and resolve with `LiveViewSession` immediately |
| `openHeader(client, options)` | Title-bar strip helper (`placement: "header"`) |
| `headerSpec(options)` | Build a header `ViewSpec` |
| `openWidget(client, options)` | Composer-adjacent widget helper (`placement: "widget"`) |
| `widgetSpec(options)` | Build a widget `ViewSpec` |
| `openPanel(client, options)` | **Right-hand** ContextSidebar dynamic tab (`placement: "panel"`); soft `null` on old hosts |
| `openSettingsView(client, options)` | Settings-page card (`placement: "settings"`); soft `null` on old hosts |
| `openSidebar(client, options)` | **Left-hand** NavSidebar embedded card (`placement: "sidebar"`); soft `null` on old hosts |
| `resolveContributionKey(id)` | Read the Host-injected `PIDESK_VIEW_CONTRIBUTION_KEYS` map; soft `undefined` |
| `readContributionKeysEnv()` / `parseContributionKeyMap(raw)` | Lower-level env read + validated parse |
| `registerAccessMode(client, options)` | One-shot composer mode registration; soft `null` on old hosts |
| `tryRegisterAccessMode(client, options)` | Same as above with explicit failure reason (for supervisors) |
| `defineAccessMode(input)` | Derive a frozen access-mode registration descriptor from its manifest entry; throws on empty `id`/`title` or a non-`onAccessMode` activation |
| `accessModeManifestEntry(mode)` | Project a descriptor back to `pidesk.contributes.accessModes[]` (drift tests) |
| `ACCESS_MODE_ICON_NAMES` | Icons the composer access-mode chip renders (`shield` / `shield-check` / `clipboard`) |
| `ManifestContributionItem` / `ContributionPlacement` / `ContributionActivation` / `ContributionAccent` / `ContributionIconName` / `AccessModeIconName` / `CONTRIBUTION_ICON_NAMES` / `CONTRIBUTION_ICONS` / `CONTRIBUTION_LIMITS` | Public contribution manifest subset; Catalog/runtime internals stay Host-only |
| `superviseAccessMode(options)` | **Resident** access-mode slot with lifecycle + in-process lease |
| `superviseSlot(options)` | Generic registration-slot supervisor (leaseKey, rebind, reprobe) |
| `playNotification(client, options)` | System notification sound host service (`hello.capabilities` includes `notification`); optional `toast` needs `system-toast` |
| `client.notify(payload)` | Lower-level notify envelope; soft `{ ok:false }` on old hosts |
| `session.patch(payload)` | Partial update (`hello.capabilities` includes `view-patch`); soft `false` → fall back to `update()` |
| `supportsPanelLauncher(client)` | `hello.capabilities` includes `panel-launcher` (launcher + closable panel tabs, see below) |
| `supportsOptionPreview(client)` | `hello.capabilities` includes `view-option-preview` (`ViewListOption.preview`, see below) |
| `supportsAgentWorkspace(client)` | `hello.capabilities` includes `view-agent-workspace` (Agent graph and owned event stream) |
| `supportsBashWorkspace(client)` | `hello.capabilities` includes `view-bash-workspace` (Bash job browser and owned output) |
| `ViewBashJob` / `ViewBashWorkspaceValue` / `ViewBashWorkspaceNode` | Serializable Bash job, view state, and owned-output contract |
| `ViewAgentState` / `ViewAgentNode` / `ViewAgentEvent` / `ViewAgentWorkspaceNode` | Serializable Agent workspace contract; exported from the public entry |
| `VIEW_SESSION_OWNER_ENTRY_TYPE` / `ViewSessionOwner` | pi JSONL custom-entry metadata for a child session’s explicit panel/root-session presentation owner; not a View message or authority |
| `ACCESS_MODE_ACTIONS` | `mode:activate` / `mode:deactivate` action ids the Host sends back |
| `viewOnDesktop(client, spec, options?)` | One-shot form shortcut |
| `column` / `row` / `card` | Tiny ViewNode builders |
| `ViewHostError` | Thrown when Host refuses open / fatal protocol |
| Types | `ViewNode`, `ViewSpec`, `ViewEvent`, `ViewPlacement`, `HeaderSide`, `ViewListOption`, `ViewTextTone`, … |

### Placement

```ts
await client.open({
  title: "队列",
  placement: "panel",
  placementHint: { panelId: "my-ext-queue" },
  root,
});
```

- Default placement is `modal`.
- Implemented slots: `modal` | `stream` | `widget` | `panel` | `sidebar` | `header` | `settings` | `access-mode`.
- `placementHint.panelId` keys panel/sidebar/settings slots (per connection, per
  placement namespace). `placementHint.headerSide` picks the header
  left/center/right slot (aligned with the workspace's three columns).
- Set `placementRequired: true` only if the interaction **needs** that slot;
  Host then errors instead of falling back to modal. That covers both ways a
  slot can be unavailable: a name the Host has never heard of, and a known slot
  whose UI the Host has not shipped. An *omitted* `placement` is a normal modal
  request and is never rejected by this flag.
- After Host `opened` ack, `session.placement` is the final slot. Older hosts
  without the ack leave it `null` — treat requested placement as best-effort
  unless you set `placementRequired`.

### Widget (above / below the composer)

Interactive UIs that belong next to the task input (questionnaires, pickers)
should use `openWidget` rather than a modal:

```ts
import { connectDesktopView, openWidget } from "@pidesk/view-sdk";

const desktop = connectDesktopView();
if (desktop) {
  const session = await openWidget(desktop, {
    side: "aboveEditor", // default
    floating: true,      // @-menu style overlay; required for form content
    title: "回答问题",
    root: { type: "list", id: "q0", items },
    actions: [
      { id: "cancel", label: "取消", variant: "ghost" },
      { id: "submit", label: "提交", variant: "primary" },
    ],
    onEvent: (e, s) => {
      if (e.type === "action" && e.actionId === "submit") {
        s.close({ action: "submit", values: e.values ?? {} });
      }
    },
  });
  await session.closed;
}
```

| Mode | `placementHint.floating` | Presentation |
|------|--------------------------|--------------|
| Docked strip | `false` / omit | In-flow block above/below the input, ≤96px |
| Floating overlay | `true` | Absolute overlay like the `@` menu; forms get `min(48vh, 420px)` scroll area |

`openWidget` sets `placementRequired: true` so a host without the widget slot
errors instead of silently opening a modal. One widget per connection — a new
open replaces the previous (`closed` + `reason: "replaced"`). Floating widgets
also block composer send while open (same as modal).

### Header (title bar)

Long-lived compact strip in the title bar — status text, progress, one or two
actions. Prefer `openHeader` over raw `open`:

```ts
import { connectDesktopView, openHeader } from "@pidesk/view-sdk";

const desktop = connectDesktopView();
if (desktop) {
  const session = await openHeader(desktop, {
    side: "right", // "left" (default) | "center" | "right"
    title: "索引",
    root: { type: "text", content: "索引中… 42%", variant: "caption" },
    actions: [{ id: "stop", label: "停止", variant: "ghost", kind: "event" }],
    onEvent: (event, s) => {
      if (event.type === "action" && event.actionId === "stop") {
        s.close({ action: "stop", values: {} });
      }
    },
  });

  // Live update while the tool runs
  session.update({ type: "text", content: "索引完成", variant: "caption" });
  session.close(); // or await session.closed after Host/user dismiss
}
```

Rules (Host-enforced):

| Rule | Detail |
|------|--------|
| Slots | `left` / `center` / `right` — one strip per side per connection |
| Replace | New `open` on the same side closes the previous (`reason: "replaced"`) |
| Compact UI | caption / progress / ≤2 buttons; wide forms → `modal` / `settings` |
| Drag | Slot is `no-drag`; does not steal focus |
| Opened ack | `session.headerSide` is the final side after Host ack |

`headerSpec(options)` builds the `ViewSpec` if you need to pass it to `client.open` yourself.

### Slotted placements (panel / sidebar / settings)

These three are **resident slots** keyed by `placementHint.panelId` within one
connection. All three helpers are soft: they resolve `null` — never throw — when
there is no Host, the Host is too old to advertise the slot, or the connection
fails, so a resident caller can fall back to its TUI path.

| Helper | Lands in | `panelId` |
|--------|----------|-----------|
| `openPanel` | **right-hand** `ContextSidebar` dynamic Tab | **required** |
| `openSettingsView` | settings page, stacked cards | **required** |
| `openSidebar` | **left-hand** `NavSidebar` embedded card | optional |

⚠️ The naming is the opposite of the intuition: **`panel` is the right sidebar**,
`sidebar` is the left navigation card. "Put it in the right-hand sidebar" ⇒
`openPanel`.

```ts
const session = await openPanel(desktop, {
  panelId: "telegram-bridge", // stable semantic id, NOT the viewId
  title: "Telegram",
  root: project(state),
  actions: [{ id: "tg:refresh", label: "刷新", variant: "ghost", kind: "event" }],
  onEvent: (event) => {
    if (event.type === "action") void handleAction(event.actionId);
  },
});
if (!session) return; // no Host / too old → keep the command-line path
session.update({ root: project(nextState) });
```

- **`panelId` must be stable across reconnects.** Omit it and the Host falls back
  to `ext-<viewId>`; a live `viewId` only names one run, so after a reconnect the
  tab becomes a *new*, identity-drifted Tab instead of replacing in place.
- Same connection + same `panelId`: the new `open` **replaces** the previous view
  and the stale one gets `closed(replaced)` — do not reconnect on that reason or
  two owners will fight forever.
- All three set `placementRequired: true`: a Host without the slot errors
  (`code: "placement"`) instead of silently degrading to a modal.
- `panel` does **not** block the composer's send path (only `modal` and floating
  `widget` do), so a resident panel never gates the user's own messages.
- Do not route credentials through `settings`: payloads cross IPC and the renderer.

#### Panel launcher (`panel-launcher`)

Hosts that advertise `panel-launcher` surface **every** `pidesk.contributes.panels`
entry on the right sidebar's start page and “+” menu. A Catalog entry is a
launchable feature, not a resident tab: it only occupies a tab after the user
opens it. Opening a cold entry runs the same `view:open` activation chain as the
extension's own `openPanel()`.

- **Opening is still explicit.** `openPanel()` opens or raises the tab, so an
  extension that wants its dashboard visible on connect should call it once its
  session is ready. Probe `supportsPanelLauncher(client)` only when you need to
  branch; the call itself works on both generations of Hosts (legacy Hosts
  replace the resident Catalog tab).
- **Closing a tab hides, it does not dismiss.** The live View keeps its
  registration and keeps receiving updates/actions. Reopening from “+” shows the
  same view state. Ending the panel is still the extension's `session.close()`
  (or the panel's own Close button, which sends the `dismiss` event).
- **A user close suppresses automatic reopening.** While the user keeps a panel
  tab closed, later `open()` / reconnect attempts do **not** steal the tab back;
  the user reopens it from the launcher or “+” menu. Do not build an extension
  loop that expects `openPanel()` to force a closed tab open.
- **Stable `panelId` matters more here.** It is the tab identity and the key the
  launcher uses to match Catalog metadata with the live registration. Do not
  include a run id or a session id.
- **Metadata comes from the manifest.** `title`, `description` and `icon` in
  `pidesk.contributes.panels[]` are what the start page renders. Supported icon
  names are `shield`, `shield-check`, `clipboard`, `gear`, `gear-six`, `sliders`,
  `puzzle-piece`, `sparkle`, `warning`, `check-circle`, `info`, `folder`, `globe`,
  `git-pull-request`, `terminal-window`, `chat-circle`, `robot`, `database`,
  `code`, `list-checks`, `calendar`, `envelope`, `chart-line`; unknown names fall
  back to `puzzle-piece`. The Host validates this list when scanning the manifest.
- **Capability absence is the old behavior.** An older Host does not send
  `panel-launcher` and keeps Catalog panels as resident tabs. Do not infer the
  new tab semantics from the package version.

```json
{
  "pidesk": {
    "contributes": {
      "panels": [
        {
          "id": "telegram-bridge",
          "title": "Telegram",
          "description": "Bridge 队列与连接状态",
          "icon": "chat-circle",
          "activation": "onSessionView"
        }
      ]
    }
  }
}
```

### Panel chrome: layout, tab status, badges, fixed header, close control

These additive chrome options degrade silently on older Hosts —
no error, no disconnect, just less chrome.

**Panel close button** — `placementHint.panelCloseButton` controls the optional
“End panel” control on ordinary panel views. It defaults to `true`; set it to
`false` when the extension owns its own close/settings controls. This only hides
the Host button; closing a tab still hides the tab, and `session.close()` and
session lifecycle behavior are unchanged. Older Hosts ignore the field and keep
their default button.

**Button icons** — View button nodes accept `icon: "settings" | "arrow-left"`
and optional `iconOnly`. The `label` remains required and is used as the
accessible name/title; it also remains visible on older Hosts that ignore these
fields. `iconOnly` only applies when the Host recognizes the icon. Unknown icons
are discarded and fall back to the label.

**Layout reports** — `view-layout`. After the panel mounts and after debounced
resizes (150 ms), the Host sends the content-box size to the same `onEvent`
stream, so one handler covers events and layout:

```ts
await openPanel(desktop, {
  panelId: "telegram",
  root,
  onEvent: (event, session) => {
    if (event.type === "layout") {
      // width is the usable content width (scrollbar already deducted)
      session.update(renderState(state, event.width));
    }
  },
});
```

Old Hosts never emit `layout`; keep copy that fits the narrowest sidebar. A
`layout` event never enters `values` and does not change the tree by itself.

**Tab status `none`** — `ViewTab.status` already accepted `answered` / `attention`,
and omitting it draws a hollow dot whose protocol meaning is “unanswered”. For
information streams that is a lie, so `status: "none"` draws no dot at all. Old
Hosts fall back to the hollow dot (acceptable visual degradation, no capability).

**Tab / launcher badge** — `panel-tab-badge`:

```ts
session.update({
  placementHint: {
    panelId: "telegram",             // keep the slot id
    panelBadge: { tone: "attention", count: 2, label: "失败" },
  },
});
```

`tone` is `attention | success | muted`, `count` is 1–99 (larger values render as
`99+`), `label` is a short optional detail. The badge appears on the sidebar tab,
the launcher card and the add menu, with its meaning in the accessible name.
`placementHint` is replaced wholesale: send `panelId` **without** `panelBadge` to
clear it. A user-closed tab is never reopened because of a badge.

**Fixed panel header** — `panel-header`:

```ts
session.update({
  placementHint: {
    panelId: "telegram",
    panelHeader: [
      { type: "text", content: "🟢 已连接 · 轮询活跃", variant: "caption" },
      { type: "progress", value: 0.4, label: "同步中" },
    ],
  },
});
```

`panelHeader` renders above the panel's scroll container, so a status row stays
visible while a long queue tab scrolls. Only light nodes are accepted — `text`,
`row`, `column`, `card`, `progress`, `divider`; buttons, inputs, lists, tabs and
tables are dropped instead of becoming diagnostic placeholders. The whole array
is capped (8 top-level items / 32 nodes).

### Table nodes

`table` renders multi-row / multi-column read-only state (queues, follower lists,
thread records) with real column alignment, header, empty state and truncation —
without the `row × N` node blow-up of hand-composed grids.

```ts
{
  type: "table",
  id: "tg-queue",
  columns: [
    { key: "lane", label: "车道", width: 1 },
    { key: "summary", label: "摘要", width: 4, align: "right" },
  ],
  rows: [{ id: "q1", cells: { lane: "控制", summary: "继续当前计划" } }],
  emptyText: "队列为空",
  maxRows: 50,
}
```

- **Presentation only.** No sorting, filtering or paging — recompute on the
  extension side and `update()` the tree. Rows emit no event and never enter
  `values`.
- `width` is a relative weight (rendered as a percentage column width);
  missing/invalid weights split evenly.
- `maxRows` truncates the rendered rows and the Host appends a
  "显示 N / 共 M" footer. The separate protocol ceiling is `maxTableRows` (200).
- **Check the capability first.** An older Host has no `table` renderer and shows
  an `unknown` placeholder, which is not an acceptable fallback for real state:

```ts
const hello = await client.ensureConnected();
const tableCapable = hello?.capabilities?.includes("view-table") === true;
// tableCapable === false → compose the same rows from `row` / `text` instead
```

`tableView(client, …)` already owns that fork. On hosts without `view-table` it
returns a `column`/`row` tree that keeps **all** cells of every row (the leading
cell is `body`, the rest `caption`); `labelKey` only decides which column leads
and no longer drops the other columns. If a genuinely narrow rail only has room
for one cell per row, pass `compact: true` instead of relying on `labelKey`.

### Bash workspace (`bash-workspace`)

A read-only snapshot of extension-owned Bash jobs and one explicitly-owned output
window (PiDesk docs/design/150). SDK 0.7.0 exports `ViewBashJob`,
`ViewBashWorkspaceValue`, `ViewBashWorkspaceNode`, and
`supportsBashWorkspace`. It does not execute commands, expose arbitrary paths,
or authorize stopping a process.

```ts
import {
  connectDesktopView, supportsBashWorkspace,
  type ViewBashWorkspaceNode,
} from "@pidesk/view-sdk";

const desktop = connectDesktopView();
if (desktop) {
  await desktop.ensureConnected();
  if (supportsBashWorkspace(desktop)) {
    const root: ViewBashWorkspaceNode = {
      type: "bash-workspace", id: "bash-jobs", jobs: [],
      value: { query: "", filter: "all", page: 0 },
      counts: { total: 0, running: 0, ended: 0, orphaned: 0 },
      matchedJobs: 0, pageCount: 1,
      output: "", cursor: "", outputStartLine: 1,
      outputTruncated: false, outputMore: false, partial: false,
    };
    await desktop.openLive({ root, placement: "panel" }, {
      onEvent(event, view) {
        if (event.type === "change" && event.nodeId === root.id) {
          // Bash workspace changes carry the complete {selectedId, query, filter, page} value.
          root.value = event.value as ViewBashWorkspaceNode["value"];
          view.update({ root });
        }
        if (event.type === "action" && event.actionId === "stop-job") {
          // Confirm, then verify ownership in the extension/Host before stopping.
        }
      },
    });
  } else {
    // Render existing basic nodes or fall back to a TUI.
  }
}
```

- `jobs` requires stable IDs, a valid `mode` / `status`, command/reason,
  finite timestamps and nonnegative integer output counters. Optional process
  and exit metadata is validated; orphaned jobs never carry an exit code.
- Optional `sourceToolCallId` associates a job with its original call.
  `processIdentity` / `processStartedAt` preserve an OS creation identity, while
  `processState` (`alive`, `gone`, `unknown`) describes a separately checked
  restored process. This never establishes an exit code or reattaches output.
  Publish a stop action for an orphan only after verifying ownership and identity,
  and verify again when the action executes. Legacy snapshots without identity
  remain readable and cannot authorize a restored-process stop.
- Optional `logSessionId` is the stable saved-log owner, including across `/new`;
  `logAvailable` enables the Host saved-log affordance. These are metadata, not
  arbitrary filesystem paths. Host diagnostics and log opening resolve the live
  authenticated View and job, and stay scoped to that session and log directory.
  The Host has no separate built-in process-management page.
- `value` is one complete object on every change. `selectedId` is retained only
  when it identifies a valid job; query/filter/page remain usable when no jobs
  match. Output is shown only when `outputJobId` belongs to a retained job;
  missing/invalid ownership clears both output and cursor rather than guessing.
  `outputStartLine` is a 1-based display line.
- `stopActionId` and `stoppingJobId` are data/action identifiers, not authority.
  The extension/Host owns confirmation and job-ownership checks. The node has no
  command execution or arbitrary file-write API.
- Each raw capped job entry costs one View node, including invalid/duplicate
  entries; strings use the normal per-string UTF-8 limit. Duplicate View control
  IDs follow the normal first-control-wins rule.
- Probe the capability after handshake. If absent (including older Hosts),
  render an existing-node/TUI fallback; the new node may display as `unknown`.
  Existing Views and the `view/v1` envelope remain compatible.

### Agent workspace (`agent-workspace`)

A semantic collaboration graph and the selected Agent’s event waterfall
(PiDesk docs/design/149). SDK 0.6.0 exports `ViewAgentState`, `ViewAgentNode`,
`ViewAgentEvent`, `ViewAgentWorkspaceNode` and `supportsAgentWorkspace`.
The Host owns layout, theme and accessible interaction. Extensions provide
serializable data, including the root Agent; no HTML, CSS, functions, graph
coordinates or filesystem-access fields are accepted.

```ts
import {
  connectDesktopView, supportsAgentWorkspace,
  type ViewAgentWorkspaceNode,
} from "@pidesk/view-sdk";

const desktop = connectDesktopView();
if (desktop) {
  try {
    await desktop.ensureConnected();
    if (supportsAgentWorkspace(desktop)) {
      const root: ViewAgentWorkspaceNode = {
        type: "agent-workspace", id: "agents",
        agents: [
          { id: "main", label: "Main", description: "Coordinate", state: "running", kind: "main" },
          { id: "review", parentId: "main", label: "Review", description: "Check changes", state: "queued" },
        ],
        value: "main", streamAgentId: "main",
        events: [{ id: "started", kind: "notice", content: "Task started" }],
      };
      const session = await desktop.openLive({ root, placement: "panel" }, {
        onEvent(event, view) {
          if (event.type === "change" && event.nodeId === root.id &&
              typeof event.value === "string" && root.agents.some(a => a.id === event.value)) {
            // Supply this Agent’s real event window; asynchronous reads must
            // discard results superseded by a more recent selection.
            root.value = event.value;
            root.streamAgentId = event.value;
            root.events = [];
            view.update({ root });
          }
        },
      });
      // Temporary demo: close when finished. Resident panels use superviseSlot.
      session.close();
      await session.closed;
    } else {
      // Use an existing list/markdown/table projection or a TUI fallback.
    }
  } finally {
    desktop.dispose(); // only for a private client; release shared clients instead
  }
}
```

- **Identity and fields.** `id` is the workspace’s unique form-control ID. Each
  Agent requires a nonempty string `id`, string `label`/`description`, and a valid
  `state`; the text fields may be empty. Optional
  fields are `parentId`, `stateLabel`, `meta` (up to eight strings), and
  `kind: "main" | "agent"`. States are `idle | queued | running | completed |
  stopped | error`. IDs must remain stable across updates.
- **Selection.** The ordinary event is `{ type: "change", nodeId: workspace.id,
  value: agent.id }`; only selection enters `values[workspace.id]`. An explicit
  valid `value` wins. When omitted, a previous selection survives only while
  that Agent is present; otherwise it becomes `""`. There is no automatic first
  selection. Agents and events do not create separate form values.
- **Stream ownership.** Events belong only to `streamAgentId`. A valid stream
  owner may differ from `value` while a selection is being processed; the
  Renderer hides that stream until its owner equals the local selection. A
  missing/invalid owner clears events rather than treating them as the selected
  Agent’s history. `value` and `streamAgentId` must reference retained Agents.
- **Events.** Each requires a nonempty string `id`, string `content` (which may
  be empty), and `kind` from `user | assistant | thinking | tool | notice | error`;
  optional `title`, finite
  `timestamp` (Unix milliseconds), `toolName`, `input` and `state` are data only.
  Event and Agent IDs are deduplicated separately after truncation, keeping
  their first valid entry. Missing/self parents are removed and parent cycles
  are cut deterministically into a forest.
- **Empty/loading/history.** `emptyText` and `notice` describe empty or partial
  state; `loadEarlierActionId` requests an ordinary action with current values.
  The extension handles history windows, errors and retries, and sends the
  next complete snapshot. No new file-read or execution permission is added.
- **Budget.** Workspace = one node; each raw Agent/event entry in the capped
  arrays = one more, including entries later discarded as invalid, duplicate
  or unowned. Each array is independently capped at `maxOptionItems` (1000),
  with the entire View still subject to `maxNodes` (512). Parent edges/events do
  not increase View depth. Strings use the existing UTF-8 `truncateString` rule
  and message bytes still count toward `maxMessageBytes`.
- **Updates/lifecycle.** Update replaces the whole workspace; patch can replace
  it as a subtree, but cannot descend into agents/events. Keep IDs stable,
  coalesce frequent projections, flush change before action, and release the
  View/client with existing lifecycle APIs. Hiding a panel or selecting another
  Agent does not stop execution.
- **Compatibility.** Probe after handshake. No hello/capability means false; an
  old Host renders this unknown node as a diagnostic placeholder, so use a real
  fallback. Existing nodes continue to work. Duplicate control IDs across the
  View (including inactive tabs) now keep the first control and degrade later
  ones; assign unique IDs instead of depending on ambiguous value routing.

The protocol and pure-logic tests cover this contract. Full graph/waterfall
Renderer and extension integration acceptance is tracked by the consuming
implementation; protocol checks alone are not UI acceptance.

#### Child session presentation metadata

`VIEW_SESSION_OWNER_ENTRY_TYPE` is `"pidesk:view-owner"`. Its data type is
`ViewSessionOwner { panelId: string; rootSessionId: string }`. Both are exported
from `@pidesk/view-sdk`. The extension writes this as a **pi JSONL custom-entry**
on newly created child sessions, with an explicit owner panel and root session.
The Host history reader uses the marker to suppress child sessions from the
primary conversation list while retaining their history for the owner panel.
The rule uses metadata, never a hardcoded extension package name.

This is persistence metadata, **not a ViewNode, wire message, helper API or
permission grant**. It does not authorize reading/stopping sessions, owning a
panel or accessing files. Existing trusted connection/session checks remain
independent. Older Hosts may continue to list marked sessions; their history is
not deleted. This SDK change only exports the shared marker/type; Host history
filtering and child-session writes are separate integration work.

### Read-only list (`list.readonly`)

A `list` is a form control: clicking a row writes `values[nodeId]` and paints the
active bar. Status lists (threads, event streams) need the same wrapping/scroll
behaviour without pretending to be answerable. Set `readonly: true`:

```ts
{
  type: "list",
  id: "tg-threads",
  readonly: true,
  items: threads.map((t) => ({ value: t.id, label: t.title, description: t.detail })),
}
```

- No `values` write, no `change` event, no active bar; `multiple` is ignored.
- Rows are `listitem`s inside a `list` — not `option`s, and they are not tab stops.
  Screen readers read label + description; the list still wraps and scrolls
  internally (`max-height: 280px`).
- `id` is still required, but only as render identity.
- **Capability-gated**: older Hosts drop the field in `sanitize`, and the rows go
  back to clickable-but-inert. Probe with `supportsReadonlyList(client)` and only
  send the field when it is true.

### Option preview (`list`)

`ViewListOption.preview` (Markdown, ≤ `VIEW_OPTION_PREVIEW_MAX_CHARS` = 4000
characters) asks the Host to render a side pane next to a `list`:

```ts
const root = column([
  {
    type: "list",
    id: "plan",
    value,
    items: plans.map((plan) => ({
      value: plan.id,
      label: plan.name,
      description: plan.summary,
      preview: plan.markdown,
    })),
  },
]);

if (!supportsOptionPreview(desktop)) {
  // Older Hosts drop the field in sanitizeOptions — keep the sibling-Markdown fallback.
}
```

- **Preview is not a form value.** It never appears in `values`; selection is still
  `list.value`.
- The pane follows the hovered / focused row (the Host owns that state locally, so
  no focus events are involved) and keeps the last row when the pointer leaves the
  list. Fallback order: last active row → current selection → first item with a
  preview → first item.
- In preview mode an item without a `preview` shows its label + description.
- Works on single- and multi-select `list`; `select` options have no `preview`.
- Only the active preview is rendered; a longer string is truncated by the Host,
  never treated as a protocol error.
- Side-by-side above 440px, stacked below (right sidebar vs composer overlay).

### Text tone

`text.tone` (`muted` | `success` | `warning` | `danger`) tints a paragraph with the
Host's semantic color tokens. It is emphasis only — the status word must still be
in `content`, because older Hosts drop the field and color must never be the only
signal. `variant` (body / caption / heading) still controls size and weight.

### Partial update (`patch`)

When the Host advertises `view-patch`, replace only the subtrees that changed
instead of re-sending the whole tree (`docs/design/19` §10.3):

```ts
if (session.patch({
  ops: [{ path: [1], node: queueCard }], // path [] = replace root
})) {
  // accepted — Host merged and pushed a full update to the renderer
} else {
  session.update({ root: fullTree }); // older Host / closed view / empty ops
}
```

- Paths index into `column` / `row` / `card` `children`. A `tabs` node consumes
  one path segment as the tab index, then continues into that tab's `children`.
- The Host sanitizes the **merged** tree; any failure rejects the whole patch
  (no partial apply) and keeps the previous tree.
- The renderer always receives a full-tree `update` push — bandwidth savings
  are on the Client→Host uplink only.

### Access mode (composer mode dropdown)

Register a mode into PiDesk's composer access-mode dropdown (PiDesk
`docs/design/14`). The Host renders one row per registration; the user's click
flows back as `mode:activate` / `mode:deactivate` action events. The extension
stays the source of truth — apply the real behavior (e.g. `setActiveTools`
gates) and report state with `setActive`, which also keeps the chip in sync
when the mode changes from the TUI side (shortcuts, commands, session resume).

#### One declaration for the Catalog and the live row

`package.json` → `pidesk.contributes.accessModes[]` is what the Host scans for the
cold entry; the live registration used to repeat the same metadata. Pass the
manifest entry to `defineAccessMode()` and use the returned descriptor, so there
is only one copy (PiDesk `docs/design/80`):

```ts
import pkg from "./package.json" with { type: "json" };
import { defineAccessMode, superviseAccessMode } from "@pidesk/view-sdk";

const PLAN_MODE = defineAccessMode(pkg.pidesk.contributes.accessModes[0]);
// { id, title, description?, icon?, accent? } — frozen; activation is dropped.

const desktopMode = superviseAccessMode({ registration: PLAN_MODE, /* … */ });
```

If your loader cannot import JSON with attributes (or TypeScript
`resolveJsonModule` is off), pass the same shape as a literal and keep one drift
test:

```ts
expect(pkg.pidesk.contributes.accessModes).toContainEqual(
  accessModeManifestEntry(PLAN_MODE),
);
```

The projection includes `activation: "onAccessMode"`, so keep that field explicit
in the manifest entry (the Host would default it, but the drift test compares the
full shape).

`defineAccessMode()` trims `id` / `title`, throws `TypeError` for an empty
identity or a non-`onAccessMode` activation, and never touches the Host. The id
remains the lookup key for the Host-injected key:
`contributionKey: resolveContributionKey(PLAN_MODE.id)`. The composer chip
renders only `ACCESS_MODE_ICON_NAMES` (`shield`, `shield-check`, `clipboard`);
other valid contribution icons fall back to the default chip icon.
The rest of the public manifest subset — `ManifestContributionItem`,
`ContributionPlacement`, `ContributionActivation`, `ContributionAccent`,
`ContributionIconName`, `CONTRIBUTION_ICON_NAMES`, `CONTRIBUTION_LIMITS` — is
exported from the same entry; Catalog entries, activation transactions and
runtime/worker state remain Host-internal.

**Resident chips must use the supervisor** — do not hand-roll re-registration:

```ts
import {
  acquireProcessViewClient,
  releaseProcessViewClient,
  superviseAccessMode,
} from "@pidesk/view-sdk";

const desktopMode = superviseAccessMode({
  connect: () => acquireProcessViewClient(),
  registration: {
    id: "yoki-plan",
    title: "计划模式",
    description: "只读探索，产出计划后再执行。",
    icon: "clipboard",
    accent: "warning",
  },
  onActivate: () => enterPlan(),
  onDeactivate: () => enterEdit(),
  onRegistered: (handle) => {
    handle.setActive(mode === "plan", mode === "plan" ? detail : undefined);
  },
});

// pi session_start
void desktopMode.ensure();

// pi session_shutdown — stop supervisor, release shared pipe ref
desktopMode.stop();
releaseProcessViewClient();

// in-process session switch (Host closed reason=session)
await desktopMode.rebindSession(newPideskSessionId);
```

One-shot path (forms / probes that do not need lifecycle):

```ts
import { ACCESS_MODE_ACTIONS, connectDesktopView, registerAccessMode } from "@pidesk/view-sdk";

const desktop = connectDesktopView();
if (desktop) {
  const mode = await registerAccessMode(desktop, {
    id: "yoki-plan",
    title: "计划模式",
    onEvent: (event) => {
      if (event.type !== "action") return;
      if (event.actionId === ACCESS_MODE_ACTIONS.activate) enterPlan();
      if (event.actionId === ACCESS_MODE_ACTIONS.deactivate) enterEdit();
    },
  });
  if (mode) mode.setActive(true, "只读：edit/write 已禁用");
  // mode === null: no host / old host / slot refused → keep the /plan command path
}
```

### Registration slots & multi-process lifecycle

Resident placements are first-class: the SDK owns the **process-level**
lifecycle so every extension reuses the same contract (previously hand-written
in each package).

```ts
const supervisor = superviseSlot<Handle>({
  client: getProcessViewClient(), // one pipe per pi process
  register: (client) => tryRegisterAccessMode(client, descriptor), // soft outcomes
  getSession: (handle) => handle.session, // loss signal
  onRegistered: (handle) => syncTruth(handle),
});
await supervisor.ensure();
supervisor.stop();
```

State machine:

```
ensure() → connecting → registered
              ↘ retrying (default 500ms / 2s / 8s) → exhausted → reprobe (30s)
              ↘ unsupported (no host / no slot / lease held)
registered --closed-->
  dispose / empty → connecting (refreshEnv if Host restarted)
  session         → displaced → rebindSession(id)
  replaced        → displaced (in-process lease; no thrash)
stop() → stopped
```

| Event | Status | Retry? |
|-------|--------|--------|
| No `PIDESK_VIEW_*` env / connect returns null | `unsupported` | slow re-probe |
| `hello` present but slot not advertised (old host) | `unsupported` | slow re-probe |
| Lease held by another supervisor in-process | `unsupported` | no |
| Connect/hello timeout, pipe drop, host refuse | `retrying` → … | yes, bounded |
| After last backoff still failing | `exhausted` | `reprobeMs` default 30s |
| Live registration `closed(dispose)` | reconnect | **immediate** + refreshEnv |
| `closed(session)` | `displaced` | `rebindSession(newId)` |
| `closed(replaced)` | `displaced` | only if `retryOnReplaced` |
| `stop()` (session_shutdown) | `stopped` | never |

**Multi-process (multi-pi) model**

| Layer | Owner | Responsibility |
|-------|-------|----------------|
| Pipe + auth + sessionId | This SDK (`acquireProcessViewClient`) | One connection per pi process; rendezvous refresh after Host restart |
| Registration lifetime | This SDK (`superviseSlot`) | Re-register, backoff, lease, rebind, shutdown |
| Per-session isolation / mutual exclusion | PiDesk Host renderer | Never part of the extension |

Do not share a supervisor across processes; each pi session process creates
its own on `session_start` and `release`s on `session_shutdown`.

### Protocol types lockstep

`src/types.ts` is **generated** from PiDesk `src/shared/view.ts`
(`#begin/#end view-sdk-protocol`). Do not hand-edit it.

```bash
# from the pidesk repo root
pnpm sync:view-types    # regenerate packages/view-sdk/src/types.ts
pnpm check:view-types   # fail on drift (also runs in `pnpm test:view`)
```

### Access mode rules

| Rule | Detail |
|------|--------|
| One per connection | A new registration replaces the previous (`reason: "replaced"`), even at the open-views cap |
| Truth lives in the extension | Host only renders `placementHint.mode` and routes activation |
| Never throws | Resolves `null` / `{ok:false}` on no host, old host, refused slot, connection failure, or empty `id`/`title` |
| Session scoped | The registration dies with its pi session |
| Recoverable | `superviseAccessMode` re-registers on `session.closed`; client reconnects automatically |

`icon` accepts Host built-in names — current set: `"shield"`, `"shield-check"`,
`"clipboard"`; unknown names fall back silently.

### Contribution keys (Catalog binding)

When a view is a static Contribution Catalog entry (PiDesk `docs/design/16`), the
Host spawns the extension with its allowed id→key bindings encoded in
`PIDESK_VIEW_CONTRIBUTION_KEYS` (falling back to `PI_VIEW_CONTRIBUTION_KEYS`),
and the registration must carry the matching `contributionKey` so a cold-state
Catalog entry binds to the live view instead of opening a second one:

```ts
import { registerAccessMode, resolveContributionKey } from "@pidesk/view-sdk";

await registerAccessMode(desktop, {
  id: "plan",
  title: "Plan 模式",
  contributionKey: resolveContributionKey("plan"), // undefined outside PiDesk
  onEvent: handle,
});
```

`resolveContributionKey(id, env?)` is soft: no Host, missing env, malformed JSON,
a non-object map, or a missing / empty / non-string value all yield `undefined`
rather than throwing. Pass `env` explicitly in tests. For several lookups, read
the payload once with `readContributionKeysEnv()` + `parseContributionKeyMap()`.

Keys look like `ck:<ctx>:<scope>:<pkg>:<placement>:<id>` and are generated by the
Host — never hand-write them. The id you look up must match
`pidesk.contributes.*[].id` in `package.json`.

### Host update semantics

`update()` is a **full tree replace**. Prefer embedding the user's current
input (`input.value`, `list.value`, `checkbox.checked`) in the next tree so
extension-side state stays aligned with what the user sees. Host form stores
now also preserve live values for ids that still exist when the tree omits
them, so a preview-only update no longer wipes typing.

## Protocol sketch

```
Client                          Host (PiDesk main)
  |-- { token } --------------->|
  |<-------- hello -------------|  placements capability
  |-- open(spec) -------------->|
  |<-------- opened ------------|  final placement (optional on old hosts)
  |<-------- event -------------|  change / action / dismiss
  |<-------- layout ------------|  content box size (view-layout, docs/06 R5)
  |-- update(tree) ------------>|
  |-- close(result) ----------->|  (Host does not reply)
  |<-------- closed ------------|  user / session / replaced / timeout / …
```

Transport: JSONL over named pipe (Windows) / Unix socket / `127.0.0.1` TCP
fallback. One connection multiplexes many views by `id`.

## Limits (Host-enforced)

Tree depth ≤ 32 · nodes ≤ 512 · strings ≤ 64 KiB · options ≤ 1000 ·
open views ≤ 8 · message ≤ 1 MiB · table rows ≤ 200 · table columns ≤ 12 ·
patch ops ≤ 32 · option preview ≤ 4000 chars. Unknown `type` becomes a diagnostic placeholder — never a disconnect.

A `table` row counts as **one** node against `maxNodes` (cells are not nodes), so
a full 200-row table costs ~201 nodes. Each `tabs` entry also costs one.
An `agent-workspace` costs one plus one per capped raw Agent/event entry,
including invalid/duplicate entries; its arrays each use `maxOptionItems`. A
`bash-workspace` costs one plus one per capped raw job entry, including invalid
and duplicate entries. All workspace entries consume `maxNodes`; strings use
the existing UTF-8 limit.

**These numbers are exported, not prose.** `VIEW_LIMITS` is the compile-time
default; `client.limits` returns the Host's live budget from `hello.limits` and
falls back to `VIEW_LIMITS` for older Hosts. Do not re-declare them in an
extension — `measureViewTree(root, client.limits)` mirrors the Host's exact
accounting (including what it truncates), and a Host-side regression test asserts
the two never disagree.

`open()` / `session.update()` fail locally with `ViewHostError(code: "limit")`,
naming the key and the measured value, for frames the Host is **guaranteed** to
reject or disconnect over (`maxDepth`, `maxNodes`, `maxMessageBytes`).
Truncation-class limits are never thrown — the Host clips those and keeps
rendering, which is not the SDK's call to make. `frameBudgetViolations()` returns
both classes if you want to warn in your own UI.

## Choosing a capability-gated shape

```ts
import { supportsPatch, supportsTable, tableView } from "@pidesk/view-sdk";

// `table` renders as an `unknown` placeholder on hosts without `view-table`,
// so the degraded tree is built for you instead of forked per extension.
const root = column([
  text("Telegram bridge"),
  tableView(desktop, { id: "queue", columns, rows }),
]);

if (supportsPatch(desktop)) session.patch({ ops });   // else: full update
```

## Throttling a live panel

```ts
const writer = session.coalesced({
  intervalMs: 250, // ≤4 frames/second
  onError: (error) => console.error("Local view send failed", error),
});
for (const tick of ticks) {
  writer.set(project(tick), patchOpsFor(tick), {
    actions: actionBarFor(tick),   // rides the same frame as the tree
  });
}
await writer.flush();               // attempt delivery at the action boundary
if (writer.lastError !== null) return; // handle the failure before acting
await writer.flushNow();            // right after open(), when nothing is dirty
writer.stop();                      // also stopped automatically when closed
```

`set()` takes the whole tree and an optional patch expressing the same change.
A single pending `set()` may send a patch if the Host supports it. Two or more
unsent sets send the last **complete tree**, because successive patches may
depend on earlier local changes. After delivery, a single set may use patches
again. Provide the full latest tree even when passing patch operations.

The optional third argument carries `actions` / `title` / `placementHint`. Each
field keeps its last non-`undefined` value across pending sets: setting actions
and then changing only the body preserves those unsent actions. Arrays and
`placementHint` replace the entire field; they are not deep merged. Pass
`actions: []` to clear the bar. Fields omitted throughout the pending frame
keep the Host's current value. Meta is cleared after delivery.

`onError` and `lastError` expose **local send failures**. `flush()` resolves
after an attempt; inspect `lastError` before relying on the new state. A
successful send clears the error. Rejectable local budgets and serialization
errors pause automatic retries until new state is supplied with `set()`. Other
send failures retry on the next window using the whole latest tree and pending
meta. `flushNow()` explicitly attempts delivery even when paused or clean.
A clean `flushNow()` sends an update without a root, preserving the Host's
current tree, including any direct `session.update()` or `session.patch()`.
Closing the session or stopping the writer cancels future sends. Host rejection
after a queued write still arrives via `session.onError()` and is not tracked
by the writer. The first `coalesced()` call captures the options for the session.

For a bare scheduler use `createViewFrameScheduler({ send, onError, shouldRetry })`.
It exposes the same `lastError`; its default retry policy remains `true` for
compatibility. Set `shouldRetry` to return `false` for deterministic failures;
the scheduler waits for a new `markDirty()` (or explicit `flushNow()`). Observer
exceptions are isolated, and a throwing retry policy pauses the frame. New
state marked during a failed attempt remains pending. Reconnection stays with
`superviseSlot`.

## Host discovery (env + rendezvous)

`connectDesktopView()` resolves the Host in this order:

1. **rendezvous file** at `PIDESK_VIEW_RENDEZVOUS` / `PI_VIEW_RENDEZVOUS` — written by the
   PiDesk View Host, one file **per PiDesk instance** (`%TMP%/pidesk-view-host-<pid>.json`).
   Reading it lets a client survive a Host restart (new pipe name / port, new token).
2. **baked spawn env** — `PIDESK_VIEW_ENDPOINT` + `PIDESK_VIEW_TOKEN`, injected when the pi
   process was started.

If the endpoint from (1) cannot be reached — connect fails, **or** the Host drops the socket
before `hello` because the token is not its own — the client retries once against (2) and,
when that differs, **latches onto it** for the life of the client (`refreshEnv()` stops
reading the file). Before 0.5.2 a stale/hijacked file was fatal: a second PiDesk instance
(dev build + installed app) overwrote the shared singleton, and every session of the first
instance silently fell back to the TUI/RPC path — which is how `ask_user_question`'s desktop
questionnaire disappeared (`docs/design/122`).

In-memory identity always wins over a re-read env: `sessionId` (possibly changed via
`setSessionId()`) and the connection `role` survive both refresh paths.

## Telling "user cancelled" from "host refused"

```ts
const result = await openPanelResult(desktop, { panelId: "telegram-bridge", root });
if (!result.ok) {
  // code: "no-host" | "handshake-timeout" | "transport" | "aborted" | "invalid"
  //     | "placement" | "limit" | "protocol" | "internal"  (the Host's own codes)
  if (result.retryable) scheduleRetry();
  else fallBackToTui();
}
```

`openPanelResult()` / `openSidebarResult()` / `openSettingsViewResult()` return
success only after the Host confirms registration with `opened`, within three
seconds after dispatch. A Host error preserves its code and payload; a missing
confirmation yields retryable `handshake-timeout`; cancellation yields
`aborted`; a dropped connection yields retryable `transport`. Failed attempts
close their session and release acknowledgement listeners, timers and abort
listeners. Success confirms registration in the Host, not completion of UI mounting.

Compatibility: a Host with no `hello` yields `handshake-timeout`; one whose
`hello.placements` lacks the requested slot yields `placement`. Older Hosts
that advertise the slot and send `opened` work without capability flags. Those
that advertise the slot but never send `opened` time out; an unconfirmed open
is never reported as success. The lower-level `client.openLive()` still returns
immediately after dispatch, so callers needing that timing can use it directly.

`openPanel()` / `openSidebar()` / `openSettingsView()` stay soft (`null`, never
throw) and share the same confirmation timing. `session.onError()` and
`viewOnDesktop(..., { onError })` reach the Host's `error` frames on paths that
used to swallow them, and `update()` / `patch()` returning normally means
**sent**, not accepted.

## Testing an extension against a real protocol

`createTestViewHost()` (repo-internal at `src/testing.ts`, not published — see
`docs/design/20` §6.3) starts a loopback Host that imports the real
`resolvePlacement` / `sanitizeTree` decisions instead of restating them, with a
`legacy` mode for old-Host coverage.

## Security

ViewNode is **data**. Host never `eval`s or injects HTML. Endpoint is
localhost-only; token is per-session and not logged.

Both ends decode UTF-8 across socket chunks and enforce per-line byte limits,
including incomplete lines after authentication. LF and CRLF delimiters are
excluded from the payload budget, even when CR and LF arrive in separate chunks. Client receive limits use the
Host's advertised `maxMessageBytes` when available. Socket write queues are
bounded at four default maximum message sizes (currently 4 MiB, including line
delimiters); a write that would exceed this cap closes the connection and
settles its views. `socket.write(false)` still means the frame was queued. An
unqueueable client `update()` throws `ViewHostError` with `code: "closed"`,
while `patch()` returns `false`. Local invalid-frame budgets use `code: "limit"`.

## Gaps found while integrating yoki-ask-user-question

These are real friction points the first consumer hit. Several are already fixed
in Host / this SDK; the rest are open protocol or Host items.

| Gap | Status | Notes |
|-----|--------|-------|
| No open ack — Client could not learn final placement after fallback | **Fixed** | Host now sends `opened` with `{ placement, panelId }`. Old clients ignore it. |
| Full-tree `update` wiped live form input | **Fixed** | Host store now keeps previous values for ids still present; tree `value`/`checked` still win when the Client echoes them. |
| `connectDesktopView()` documented as sync, but socket connect is async | **SDK design** | Env probe is sync; socket is lazy on first `open()` / `ensureConnected()`. |
| `tabs` ViewNode | **Implemented** | `tabs` + `ViewTab` exist in `src/types.ts`; Host renders via `components/ExtensionView/tabs-node.ts`. (This row previously claimed "compose" — it was stale.) |
| `checkbox` has no `description` | No consumer | Multi-select with explanations uses `list multiple` + `description`; no extension constructs a `checkbox` today. |
| `ViewOption` has no `preview` | **Fixed (0.4.0)** | `ViewListOption.preview` + `view-option-preview` capability. The Host owns hover/focus, so preview no longer depends on a selection `change`. See “Option preview” above. |
| Notes / free-text per option | No consumer | Extra `input` nodes are fine; a first-class annotation would change the `values` shape. |
| Per-connection open-view limit was a **global** counter | **Fixed** | Host now counts open views per connection id. |
| `select` ignored option `description` | **Fixed** | Host renders `label — description` in the native `<option>`. |
| Dependent controls (e.g. thinking levels follow model) need full-tree update | Works | `session.update(buildSpec())` after `change`; keep control `id`s stable. |
| Extension modules can form static import cycles when both use the SDK | Packaging | Put shared constants in a leaf module; lazy-`import()` the desktop path from the TUI module if needed. |
| A second PiDesk instance could hijack the shared rendezvous file → desktop path silently unavailable | **Fixed (0.5.2)** | The Host now writes one rendezvous file per instance and reclaims stale ones by pid; the client falls back to the baked spawn-time endpoint (and latches) when the file's Host is unreachable. See “Host discovery (env + rendezvous)”. |
| SDK not published to npm | **Fixed** | Published to npmjs.org as `@pidesk/view-sdk` 0.2.0 under the public `pidesk` organization (`publishConfig.access: "public"`), so a public `pi install` no longer needs vendoring. Consumers developing against a local PiDesk checkout may still use `file:../../../pidesk/packages/view-sdk`, which requires `dist/` to exist (`pnpm install` runs it via `prepare`). |
| `placementRequired` did not reject an unknown placement | **Fixed** | `resolvePlacement` used to fold any unknown string to `modal` **before** consulting `required`, so the rejection branch was unreachable while all eight slots exist — the flag only caught "known but unimplemented". It now asks "is this a known slot?" first: an explicit non-enum name (a typo, or a slot a newer SDK invented) + `placementRequired: true` is rejected with `code: "placement"`, exactly as `ViewSpec`'s JSDoc and `docs/design/08` §5.3.3 promised. An **omitted** `placement` is still the documented `modal` default and is never rejected. Pre-checking `hello.placements` stays the cheap path (`openPanelResult`'s `code: "placement"`), but it is no longer the only one. Decision recorded in `docs/design/20` §6.2. |
| No JSON Patch / partial update | **Fixed (P2)** | Envelope type `patch` + Host capability `view-patch`. `session.patch({ ops })` replaces subtrees by child-index path (`[]` = whole root); soft `false` on older Hosts → fall back to full `update()`. Renderer still receives a merged full tree. See `docs/design/19` §10.3. |
| No focus / scroll / keyboard events | v2 | Desktop relies on visible controls only (by design for v1). |
| `widget` was docked-only (≤96px in-flow), not `@`-menu overlay | **Fixed** | `placementHint.floating` + `openWidget()` render an absolute overlay above/below the composer; forms get a taller scroll area. |
| `widget` max-height 96px too small for multi-question forms | **Fixed** | Floating variant uses `min(48vh, 420px)`. Docked strip keeps 96px. |
| No first-class “blocking composer while a tool form is open” flag | **Fixed** | Floating widget now blocks send the same way modal does. |
| `open()` treated Host placement rejection as user cancel (`null`) | **Fixed** | `open()` now throws `ViewHostError` (`code: "placement" \| "limit" \| "closed"`); callers fall back to TUI. User dismiss still returns `null`. |
| Invalid control nodes (missing `id`) truncated siblings and reported “depth overflow” | **Fixed** | Host degrades them to `unknown` placeholders; siblings continue. |
| `ViewSpec` in shared contract lacked `timeoutMs` (SDK already had it) | **Fixed** | `src/shared/view.ts` `ViewSpec.timeoutMs` now matches open payload. |
| `ViewClosedReason` union missed Host `limit` | **Fixed** | Added `"limit"` to shared + SDK unions. |
| `openHeader` / `openWidget` always sent `placementRequired` without reading `hello` | **Fixed** | Both helpers fail fast with `ViewHostError` when `hello` is present and the slot is missing. |
| 50ms change debounce could race an immediate action | **Fixed** | Renderer flushes pending `change`s for that view before sending `action`. |
| Host injects `PIDESK_VIEW_CONTRIBUTION_KEYS` but the SDK never reads it | **Fixed** | `resolveContributionKey(id)` reads and validates the map (soft `undefined`); `yoki-plan` dropped its hand-rolled parser. See `docs/design/19` §3.1.1. |
| Placement helpers are asymmetric: `openWidget` / `openHeader` exist, `panel` / `settings` / `sidebar` do not | **Fixed** | `openPanel` / `openSettingsView` / `openSidebar`. The first two require a stable `panelId` — omitting it lets tab identity drift across reconnects. See `docs/design/19` §3.1.2. |
| No `table` node — tabular state must be composed from `row`/`column` | **Fixed** | `table` node + Host rendering, gated behind the `view-table` hello capability. Rows count one node each, capped at `maxTableRows` (200). See `docs/design/19` §3.2.1. |
| `sidebar` (left `SideNav` card) vs `panel` (right `ContextSidebar` tab) is not documented | **Fixed** | Documented under Placement below and in `docs/design/08` §5.3.2 — the naming is counter-intuitive; `panel` is the right-hand slot. |

### Integration checklist for new extensions

1. `connectDesktopView()` — null means terminal / non-PiDesk.
2. Prefer modal unless the interaction truly needs stream/widget/panel.
   Composer-adjacent forms (questionnaires) → `openWidget({ floating: true })`.
3. Realtime UIs: `client.open(spec, { onEvent })`; keep control `id`s stable.
4. Always close explicitly on submit; Host dismiss resolves `null` (cancelled).
5. Catch `ViewHostError` from `open()` — that is Host refusal (placement/limit),
   **not** a user decline. Fall back to TUI / dialog walker.
6. Abort the tool `signal` — SDK maps it to `close` + `reason: "abort"`.

## Relationship to pi

| Path | When |
|------|------|
| `desktop.view` / `client.open` | Running under PiDesk (env present) |
| `ctx.ui.custom()` | Terminal pi TUI |
| `ctx.ui.select/input` walker | RPC hosts without custom UI |

pi core is unchanged. Protocol types are generated from PiDesk
`src/shared/view.ts` (`pnpm sync:view-types`).
