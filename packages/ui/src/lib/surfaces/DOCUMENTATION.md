# Context Surfaces

## Purpose

`packages/ui/src/lib/surfaces` owns the declarative registry of context panel
surfaces — the desktop workspaces switched by the rail of icons on the right
edge, or along the bottom edge when the user docks it there
(`components/layout/ContextPanelRail.tsx`), and rendered in the regions of
the workspace layout by `components/layout/ContextPanel.tsx` (one per
layout leaf) and `components/layout/ContextSurfacePanes.tsx`.

## Model

Full-screen extension pages are separate from this rail registry. `contributes.page` appears in one sidebar-header menu and uses `useUIStore.openGuestPageId`, the same mutually exclusive main-page lifecycle as Archive and Scheduled tasks. It mounts `PluginPane` with `surface="page"`, closes on runtime switch/uninstall/disable, and is not persisted. `openContextSurface` and the guest's `openSurface` cannot open a full-screen page. Work Status sections (`contributes.statusSection`) are not rail surfaces either: they mount `PluginPane` with `surface="status"` inside the chat's Work Status panel and never open a tab. The entry-point restrictions below describe context-rail surfaces only.

- A surface maps 1:1 to a `ContextPanelMode` tab mode in `useUIStore`.
  Built-in modes stay a closed list. Installed guests add `plugin:${id}`
  surfaces through `extras` on `sortContextSurfaces` /
  `getVisibleContextRailSurfaces`. Do not copy guest types out of
  `@openchamber/sdk`.
- The rail's icons scroll when the window is too short for them (too narrow,
  for a rail at the bottom), without a
  scrollbar, with the scroll fades drawn as bands in the rail's background
  colour (`ScrollShadow` with `surface`), never a mask, which would keep a
  GPU texture the height of the rail. Its configure button stays after the
  scroller, always in reach.
- `availability: 'always'` surfaces are always present on the rail.
  `availability: 'has-content'` surfaces (chat) are hidden from the
  rail until a tab of their mode exists, and stay visible for as long as one
  does — they must not disappear while in use.
- A zone has one size whatever surface it shows and whatever project or
  worktree is open, so neither switching surfaces on the rail nor switching
  folders moves its edge: 640 px wide for a side zone until the user resizes
  it (`CONTEXT_ZONE_DEFAULT_WIDTH`), the bottom zone 320 px tall. A resize is
  remembered in px per zone in `useUIStore.contextZoneSizes` and restored on
  reload. Sizes used to be kept per folder, so a new worktree opened at the
  default and the user resized it again for every task; state from those
  builds takes the sizes of the folder touched last, and from builds before
  that (a size per surface, `widthByMode`, `heightByMode`) each zone takes
  the size of the surface it showed.
  The width does not follow the chat area: a sidebar toggle or a window resize
  leaves it alone, and it only narrows when it would leave the chat less than
  its minimum column. `ContextPanel` keeps the chat area's width as state only
  while it decides something (expanded, or that ceiling binds), and applies a
  change that arrives during a side-column animation once it ends. Older
  builds also stored `widthFractionByMode`; hydration ignores it.
  The file surface with an editor takes its zone's width. Without an
  editor, the panel uses `contextEditorTreeWidth`, the same pixel width as the
  docked file tree. Resizing the tree-only panel updates that shared tree width
  without changing the zone's width. Old `file-tree` width entries are
  discarded on hydration. Tree-only mode temporarily suspends panel expansion;
  reopening the editor restores its previous expanded state. The tree docks
  to the side `fileTreeSide` names (right by default, Settings › General ›
  Navigation) and stays aligned there at its saved width during the panel's
  collapse transition. The header's two layout icons keep their places and
  toggle whichever column stands on their side.
- A zone's resize follows the pointer exactly, whatever the zone shows. Once
  per frame the drag writes the size of the zone's slot and card, with their
  size transition off, and stores the size on release. It writes neither the
  size variable (a custom property inherits, and on the slot it restyled
  every element of the surface on every frame) nor a cursor on the document
  (an inherited `cursor` restyled the whole document as the drag began and
  ended): a layer over the window carries the cursor and keeps an embedded
  page from taking the pointer's moves. The drag holds the layout animation
  (`holdLayoutAnimation` in `lib/layoutAnimation.ts`), so the work that
  follows a width (markdown tables, scroll shadows, the active-turn spy)
  waits for the release, and the chat skips laying out its off-screen
  messages meanwhile (`components/chat/lib/scroll/DOCUMENTATION.md`). The
  session sidebar's drag holds it too.
- Rail order is user-reorderable and persisted globally in
  `useUIStore.contextRailOrder`; `sortContextSurfaces` applies it on top of the
  registry's default order and appends any missing surfaces.
  `ContextRailSurfacesDialog` edits this same order with drag handles beside
  the visibility checkboxes (`SettingsSortableVisibilityList`, which the phone's
  workspace tab settings also use; those tabs keep their own per-device order
  and hidden set, `lib/mobileWorkspaceTabs.ts`, and an extension that opted
  its panel into the phone is one of them under the same `plugin:<id>` id),
  including hidden panels. Mouse, touch and keyboard
  drops update the rail immediately; visibility changes and "Show all" preserve
  the order. Dialog reorders retain saved ids of unavailable extensions at the
  end of the preference. Escape cancels a drag before closing the dialog.
- `getVisibleContextRailSurfaces` is the single visibility filter shared by the
  rail and the global surface-switch shortcut (`switch_context_surface` in
  `lib/shortcuts`): it drops surfaces the user hid
  (`useUIStore.contextRailHiddenSurfaces`, edited from the rail's trailing
  configure button — `ContextRailSurfacesDialog`),
  drops the walkthrough on VS Code and below `WALKTHROUGH_MIN_WIDTH`, hides the Tracker
  unless a source-control account is connected (signed in from Settings →
  Integrations) or an item is open in it, and hides `has-content` surfaces
  until a tab of their mode exists. Both consumers use it so the digit shown
  on a rail badge always maps to the same surface the shortcut opens.

## Workspace regions

Surfaces open in regions of a recursive layout tree
(`lib/workspace/layoutTree.ts`): `chat` (exactly one — the chat is a region
like any other), `leaf` (a region frame holding tab ids from the shared
strip), and `split` (`row` or `column`, fractions summing to 1). Splits nest
without limit; a leaf splits again from its header, and closing a leaf
collapses its divider, leaving its tabs in the strip.

- The tree is per directory, in `contextPanelByDirectory[..].layout`; the
  renderer (`components/layout/WorkspaceLayout.tsx`) reads it and nothing
  else. `lib/workspace/zones.ts` still mostly lives behind the persist
  boundary: `contextSurfaceZones` and the per-zone mirror hydrate from state
  saved before the tree, which is built from them by placement
  (`treeFromZonedPanel`) on rehydration — and the placement record now also
  carries the rail's dock that a live reader (`railDockOf`) switches.
- Opening a surface (`openSurfaceInTree`'s rule) reveals it where its mode
  already shows, else in the first filled leaf, else in the first empty one,
  else it splits the chat 70/30 as the old right panel did. Clicking the
  rail icon of a surface a region shows closes that region
  (`closeLeaf`), tabs alive; everything is idempotent. A background open
  (`reveal: false`) places nothing: the tab joins the strip only.
- The rail docks to the right edge or along the bottom edge of the workspace
  (Settings › General › Panel rail position, `setContextRailDock`). A bottom
  rail is a row under the workspace, from the session sidebar to the window's
  edge, with its tooltips above it. The dock rides the placement record's
  `*` entry (`railDockOf`, `withRailDock`) and decides only where the rail
  sits: switching it never moves a region, in any project, and a reload
  still builds each tree from the surfaces' placements, never from the dock.
  Other windows follow the dock along with the placements through the
  storage event (`zoneSync.ts`).
- Keep-alive surfaces mount once in `ContextSurfacePanes` and are portalled
  into the body of the leaf holding their tab (`MovablePane` keyed by leaf
  id through `components/layout/regionHosts.ts`), so a move between regions
  keeps the editor's unsaved text and undo, the terminal session and the
  walkthrough's place. A tab with no leaf keeps its pane mounted off-document
  and intact until an open places it again. An Electron webview reloads
  whenever its element moves, so a browser tab reloads when its tab moves
  regions; nothing else moves it.
- The debug surface is the one surface a running program can ask for: a run
  that starts outside the panel (a chat request through the debugger API)
  splits a column under the region of the most recently touched placed tab —
  typically the run's file — and opens the debug tab into the new region
  (`lib/debugger/useDebuggerSurfaceReveal.ts`, mounted in
  `ContextSurfacePanes`). With nothing to sit beside, it opens by the rule
  above like the rail's click.
- Region sizes come from the enclosing split's fractions; dragging a divider
  rebalances the pair (`balanceLayoutSplit`). Pixels floors keep a region
  on screen while a drag passes through.
- The inline work-status card keeps the row's end edge whenever no region
  shows tabs there (`edgeRegionShowsTabs`); a narrow chat still folds the
  card by row width, as before.
- In a narrow window the chat keeps 320 px: a side zone that opens without
  room folds the session sidebar, then closes the other side zone, and both
  come back when it closes (`ZoneFitArbiter`, `lib/workspace/zoneFit.ts`).
- Expanding a zone never covers the chat. The zone stays in the layout and
  leaves the chat a column: the one the user resized it to while expanded
  (`useUIStore.contextZoneExpandedChatSizes`, px per zone), else as wide as
  the session sidebar; at least 320 px either way (200 px of height beside
  the bottom zone; a row under 640 px wide leaves less, since a zone keeps
  320 px). The expanded zone keeps its resize handle; a drag there sets what
  the chat keeps and leaves the docked size alone, so the docked and the
  expanded zone each keep the size the user gave them. The chat's size is
  stored, not the zone's, so a wider window goes to the zone. `Mod+Shift+F`
  (`toggle_context_panel_expanded`, also the desktop View menu; a no-op in
  VS Code, which renders no context panel) expands the
  zone holding focus, else the first one on screen, else opens the right one
  expanded, and collapses an expanded one (`lib/workspace/toggleExpandedZone.ts`).
  The session sidebar folds while a zone is expanded, so the chat column
  takes the sidebar's place. Collapsing gives the sidebar back unless the user toggled it
  in between (`ZoneFitArbiter`). The zone takes the row as it will be once
  the sidebar has folded, so it grows in one move with it.
- Another window's move is adopted through the `storage` event
  (`zoneSync.ts`); each window keeps its own open zones.
- A surface moves between zones whole; its tabs never split across zones.
  Showing a reference page beside a form by dragging one `pages` tab to
  another zone was weighed and rejected as not worth building.

### Why the rail's edge is an entry of the placement and not a setting of its own

Every reader of a surface's zone already takes the placement (`zoneOfMode`
and the helpers built on it, some thirty call sites, the panel window's
storage and the sync between windows). A separate setting would have to
travel beside the placement through all of them, and a reader that forgot it
would put surfaces on the right under a bottom rail. As the `*` entry the
default is saved, hydrated, synced to other windows and kept out of the panel
window (whose placement names every surface) by the code that already does
that for the placement.

### Why an expanded zone stays in the layout and not over the chat

It used to float over the chat with a spacer holding its docked size, so the
chat kept its width underneath and was hidden. People expand a zone to read
a diff or a page next to the agent's work and still want to write to it.
The float existed because collapsing straight back into the layout squeezed
the chat to nothing and the transcript measured its rows at that width; with
the chat column never below its minimum that cannot happen.

### Why the drag is not deferred

The zone used to apply its size at most every 100 ms and let its 240 ms size
transition carry each step, so a reflow of the chat and the surface would not
run on every pointer move. The edge trailed the pointer by 60 to 90 px, and
the transition re-laid out the chat and the surface on every frame anyway.
Following the pointer each frame costs about a fifth of the main thread with
a 120-turn session and an open editor, once the work that reacts to widths
waits for the release.

## Adding a surface

1. Built-in: add a `ContextPanelMode` value in `packages/ui/src/lib/surfaces/modes.ts`
   (the sanitizer uses `isContextPanelMode`). Register a descriptor here.
   Render the mode in `ContextPanel.tsx`. Add label/hint i18n keys.
2. Guest panel: ship a package with `openchamber.contributes.panel`. The host
  lists it from `GET /api/guests` and renders `PluginPane`. Settings →
  Extensions installs a folder path on that OpenChamber instance. A runtime
  switch clears the catalog so a previous instance cannot leave a rail slot
  from the last host. The rail paints `panel.icon` as a Remixicon glyph.
  `contributes.attach: true` or `"panel"` puts a row on
   the desktop/web chat + menu that opens `plugin:${id}`. `"dialog"` opens a
   host window around the same iframe so the guest can pick an item and call
   `attach`. New Worktree also opens that window for dialog guests. The guest
   still owns the list and HTTP. VS Code and mobile omit the row. Do not add
   a built-in mode for that guest.

## Tracker

The `pr` surface is the Tracker. Its strip lists instances like files and
chats do. The first tab is always the checked-out branch's: its pull or merge
request, or the form that creates one (`views/PullRequestView.tsx`). It sorts
first, has no close button, and `closeContextPanelTabs` and the per-surface
tab budget never remove it. Every other tab is one issue, pull or merge
request or tracker item (`views/TrackerItemView.tsx`), opened by
`useUIStore.openTrackerItem` with the item's link as `targetPath`, a dedupe key
naming the item whatever page of it the link opens (`${provider}:${IDENTIFIER}`
for a tracker item, `linear:ENG-12` as before), and the project it is read
through as `targetDirectory` (none when that is the panel's own project).
`components/sourceBoard/openTrackerItem.ts` decides that project from the
session the link belongs to, so opening an item never moves the app to
another project. A tracker item link is one a served tracker's descriptor
claims (`lib/trackers/matchTrackerUrl.ts`); a tracker the connected server
does not serve opens its links in the browser.
A project that is a folder of repositories, with no repository at its root,
reads the item through the repository under it whose remote is the link's,
origin first, then any other remote such as a fork's upstream
(`useLinkRepository` in `sourceBoard/boardRepository.ts`). The Git selection is
not touched, and a link no repository there points into answers as one the
project cannot read.

The item tab reads and acts on the item the way the board's preview does,
with no new-session or worktree actions; attaching it to the session on screen
stays. A link its project cannot read, the host not knowing it or no account
reading it, opens in the browser and its tab closes, but only for the click
that just opened the tab and before it ever showed the item
(`wasTrackerItemRequested`). A tab restored on launch, or one that showed its
item before, says it cannot read it with a button to the browser, and a
failed read shows Retry. A tracker answers a missing item and a failed read
the same way, so a tracker item's tab, for every tracker, falls back only on
that first read.

An item tab's icon is its item's state glyph, the one the preview's state pill
draws (`repositoryStateLook`, `trackerStateGlyph`), and a tab in the background
colours it, so a PR merged or an issue closed meanwhile reads from the strip.
The active tab keeps the strip's text colour beside the coloured pill. Each
item tab follows its link's item while the panel is open (`useTrackedItems`,
`lib/trackedItems`); until the server first answers, the tab shows its kind
icon.

### Why each tab follows its item and not the open view handing its state over

Only the active tab's view is mounted, so a state it handed over would freeze
the moment another tab opened, and a PR merged in the background would keep
reading open. The server's followed items are pushed as they change, read on a
cadence per state (a merged PR is never read again), shared with the sidebar's
link badges and kept across launches, so a tab costs one followed item and not
a read of its own.

Changes and the walkthrough opened from another project's PR keep that
project's folder as their tab's `targetDirectory`, so they read the PR through
that project's binding beside the chat on screen. Changes then shows that PR
only: no scope switch, no last-turn or review actions, no opening files in the
editor, since none of those belong to the session on screen. Opening either
surface from the rail, or Changes from anywhere that names no folder, returns
it to the panel's own project. Such a tab is saved as the panel's own: the PR
it was asked to show is held in memory only (`usePullRequestSelectionStore`),
so after a restart it would show whatever that project has checked out.

The rail icon is the project's host: its provider's sprite icon, else the mark
the descriptor serves as an icon URL (`providerIconSrc`), or `ticket-2` for a
project with no host. While the host is still unknown the rail shows the first
registered provider, as it did before hosts were read. Closing a Tracker whose
account disconnected waits until any provider's default instance has answered
an auth check.

## Workflows

The `workflows` surface shows the workflow runs of the project, every
session's (`components/chat/workflows/WorkflowsPanel.tsx`), one run at a time.
Workflows belong to the project as project actions do (`lib/workflows/project.ts`):
its runs are those of sessions in the project's folder and in its worktrees, and
its saved workflows are the project folder's, also when the session is in a
worktree. The run picker, the views (agents, log, result, script) and the run's
one action share the panel header, which gives up labels as it narrows
(`useToolbarFit`).
The picker lists the session on screen's runs first, then the other sessions'
with their session named, then the project's saved workflows. A run of another
session keeps all of this and adds Open session. Running a saved workflow asks
first, then starts it in the session on screen, or in a new session when none
is open (a draft), which opens; the run is that session's as if its agent had
started it, and its report comes back there. With no runs the panel lists the
saved workflows to run. The agents view lists each phase's agents with model,
time, tokens and cost above a summary line, and a row opens to the agent's
answer; a JSON answer or result is laid out as fields, with a list of records
as one block each (`WorkflowAnswerBlock`), and the JSON itself one toggle away.
Which run it shows is per session (per directory with no session open) and
memory only (`lib/workflows/panel.ts`): the session's newest, else the
project's. The picker deletes a finished run after a confirmation; the removal
reaches every client as an event, and a read on its way never brings it back.

Its rail icon shows while the project (worktrees included) has a run or a saved workflow or a
Workflows tab is open (`useWorkflowsSurfaceShown`, and `isWorkflowsSurfaceShown`
for the shortcut). While workflows are not shown (`selectWorkflowsShown`: VS
Code, or the workflow tool off) it is absent from the rail and from the rail's
surfaces dialog, and turning the tool off closes open Workflows tabs, as
memory's tab goes with its tool.

## Shared pages

The `pages` surface holds the pages the agents shared that still wait for
someone's answer (`components/chat/sharePages/WaitingAnswersList.tsx`) and the
pages other people shared with the user by link or account
(`components/chat/sharePages/received/`). It is on the rail while either list
has anything (`receivedPagesShown`, computed by `sharePages/sharedPagesShown.ts`
from `waitingAnswersStore.ts` and `receivedPagesStore.ts`), or a tab of it is
open. Opened with no tab, it shows the list tab (no `targetPath`): the
waiting pages first under their own caption, each with Open chat and its
recipients' rows, then every received page, newest
first, with its title, the sender's name or the link's host,
and where it stands: not opened (sent without its PIN), waiting for your
answer, answer sent, read only, expired, withdrawn, locked after wrong PINs,
already answered elsewhere, or a link that no longer works
(`received/status.ts`); a row opens the page's tab. A page tab keeps its
`receivedId` as `targetPath` and its title as the label (a tab opened before
the PIN takes the title once the page opens), so persisted tabs reopen from
the server's store. Each page tab is a keep-alive pane in
`ContextSurfacePanes`, mounted the first time it shows, so a form's unsent
choices survive switching away; the list tab is rendered by the zone and
remounts. Received pages belong to the server, not a project: a link names
no folder, so every project lists them all. The rail and phone workspace tab
show a count of account pages still waiting for this person's answer.

On the phone the list is a tab of the workspace drawer (`pages` in
`lib/mobileWorkspaceTabs.ts`, never stored in the user's order), shown while
either list has anything; Open chat closes the drawer, always right after Status (first when Status is
hidden) so the strip, which scrolls past five tabs, never hides it; a row opens the page full screen with Back to the
drawer, as a card's Open does from the chat.

## Panel header

The panel has one header row. A single-instance surface with its own toolbar
(terminal, diff, walkthrough, git's branch and sync controls, the notes
search, the context surface's session title) renders that toolbar through
`ContextPanelHeaderToolbar` (`components/layout/contextPanelHeaderSlot.tsx`)
instead of stacking a second row under the header: the toolbar replaces the
mode label and sits beside the fullscreen and close buttons. ContextPanel
provides the header element only to the surface on screen, so inactive tabs
and hosts outside the panel (the mobile workspace drawer) get no slot and
render the toolbar inline as before. A surface nested inside another one that
owns the header (the plan opened from the notes panel) is given a null slot. The label comes
back whenever no toolbar is mounted, so empty and loading states stay named.
Git moves only its first row: identity, pull request and upstream state stay
in the body below.

No new header buttons: the rail, `openContextSurface`, the composer +
menu (`contributes.attach`), and New Worktree's guest icons are the entry
points for opening surfaces or the attach window directly; deep links from
chat/palette go through the `openContext*` actions in `useUIStore`.

## Invariants

- Opening a surface must never require a control outside the rail, the
  command palette, an in-content link, a composer + menu row from
  `contributes.attach`, or New Worktree's guest icons for dialog attach.
- Multi-instance and session-holding surfaces (file/editor, diff, browser,
  terminal) are keep-alive panes in `ContextSurfacePanes.tsx`. Switching these
  surfaces must not reset their state (open tabs, xterm session, scroll
  positions). Chat tab records stay open, but only the active chat tab's
  pinned chat column is mounted while the panel is open. A selected chat
  restores its state from the session stores. A closed panel mounts no chat.
  Surfaces rendered by the zone (git, the Tracker, notes, context) remount on
  every switch, the Tracker on every switch between its tabs too. These
  surfaces must restore their state from stores or snapshots.
- Portalled menus and dialogs handle their own Escape key. The panel's capture
  handler ignores their events so dismissing an overlay does not close the panel.
  Escape closes the region it was pressed in: the frame and each keep-alive pane
  run the same handler (`zoneEscape.ts`), since a pane's React events do not
  pass through its frame.
- Escape never closes a zone. It belongs to what has focus inside (a menu, a
  field, the editor, the terminal), and a stray press while dismissing one of
  those used to take the whole panel with it.
- Runtime scope: desktop/web `MainLayout` only. VS Code and the dedicated
  mobile shell have their own layouts and do not consume this registry.
  The `board` surface is the fork's own board (`components/sourceBoard`):
  two tabs — the Bitbucket Data Center pulls and the Jira issues — each
  mounting the context rail's own panel in place, mounted as a keep-alive
  region pane (the board mode's main region, and any split beside the
  chat).
  The `mcp-console` surface is the fork's own MCP console
  (`components/mcp/McpConsolePane.tsx`): one keep-alive pane, always
  openable from the rail, whose frames — servers, one server's tools, the
  all-tools catalog, one tool's run — live in `useMcpConsoleStore`. The
  palette's console and catalog commands and the Settings → MCP cards open
  this surface (`openContextSurface`) and deep-link its frames through the
  same store; the pane stays keep-alive so a switch keeps the run form's
  answer.

## Workspace modes

The rail stays available in every mode; workspace modes
(`lib/workspace/modePresets.ts`) are named layout presets over the same
region tree, not separate registries. The `board` surface exists for them: it
is `'always'`-openable like git or notes, keep-alive in
`ContextSurfacePanes.tsx` (mount `SourceBoardPane`, refresh gated on the
region showing it), and shares its tab list with the full-page board — the
page (`isSourceBoardOpen`) and the pane are two hosts of one surface, never
both on screen: switching a mode closes the full pages. While the board mode
is active, `pr`, `diff` and `walkthrough` tabs open into the preset's
`leaf-mode-board-detail` region instead of stacking on the board's own leaf;
the general placement rules apply in every other mode.

  Trackers have no rail surface: their items list on the issues and PRs board
  (`components/sourceBoard`). A Linear tab persisted by an older version is
  dropped on load, like any unknown mode.

- User ordering keeps surfaces together in groups at each group's first position, preserving saved pre-group orders. Missing known surfaces append in default order, and unknown IDs drop.
- Walkthrough visibility requires room for a stop list beside code and OpenChamber's Git routes. VS Code exposes no browser surface because its host lacks Chromium annotation, agent control and remote-preview capabilities.
