# Chamberlain — the OpenChamber fork

This fork carries one coherent block of work on top of upstream
OpenChamber: **Team Mode as a first-class surface** — everything a team
is stays observable from the app, from the roster's identity to the
whole team's activity, and the user can staff and direct a running team
without going through the lead for what is their own decision. Around
that core, the fork answers three more needs the panel surfaced: a task
card that reports on its pull request, a decision in the chat that lands
on the board as a task, **Missions** — goal prompts filed into a paced
queue of sessions and teams of their own, and **Contacts** — saved
assistant personas each keeping one continuing chat.

Fork base: upstream `733fa61` (2026-10-07, upstream version `2.2.0`) at
the start; since `2.4.0-fork1` the app itself ships as **Chamberlain**,
its own name, appId and icon beside stock OpenChamber. The fork keeps
upstream's version and adds a prerelease marker, `forkN`, bumping on
each fork patch: currently `2.10.0-fork2` on upstream `2.10.0`.

Owning docs that move with the code:

- `packages/web/server/lib/team/DOCUMENTATION.md` — the server contract:
  state, events, tool surface, every route the app itself uses.
- `packages/web/server/lib/missions/DOCUMENTATION.md` — the missions
  contract: statuses, the queue's pacing, every route.
- `packages/web/server/lib/assistants/DOCUMENTATION.md` — the contacts
  contract: persona shape, the one-chat rule, every route.
- `packages/ui/src/sync/DOCUMENTATION.md` — the sync side of the panel.

## The features, in the order they landed

### Team Mode core — `faa3ab9`, `480cdfa`

The work-status panel of a team session grows a kanban board: tasks
grouped by status or by teammate, read-only, state owned by the team's
agents. Teammate sessions nest under the lead in the sidebar tree. The
"New Team" action composes a roster — agent, model, brief, skills and
MCP allowances, exactly one lead — and the server spawns the sessions,
gates each member's tools with session permissions, and briefs everyone.
Team presets CRUD in settings (`team-presets.json`), built-ins read-only
but editable as copies.

### Board as a panel tab — `31841df`

The board moves out of the modal into a context-panel surface: a `team`
tab pinned to its session, rendered by one shared `TeamBoardView` (the
mobile and VS Code dialog wrap the same body).

### Sub-teams and live roster editing — `644f61d`

The roster editor reaches a *running* team: members are added through
the same spawn path the lead's tool uses and stopped with the same
approval handshake — the app cannot walk around the tool gating. Sub-team
leads take domain members' reports and pass one summary to the Team
Lead; the session tree nests the way the reporting chain does.

### Task details and portable presets — `4fe541e`, `30bd143`, `9e58674`

A card click opens the whole task — brief, owner, blockers, and, on a
completed task, the owner's final answer attached in the same call that
marked it done — resolving ids against the live board. Presets export and import as JSON (one or an
array per file, per-instance fields stripped, failures reported without
overwriting anything). A live team exports as a recipe in one click, both
from the lead's `team.export_preset` action and from the editor. Tool
lists in the editor state what an empty selection means and offer
select-all / clear-all.

### Identity colors — `a3a8b96`

Every member slot carries a stable hue from the theme's `syntax.*`
tokens, pinned per slot in localStorage: the roster chips, member
columns, domain leads, card owner lines and details dialogs all answer
"whose is this" at a glance, and rosters never recolor on membership
changes. Larger rosters wrap the palette instead of failing.

### The Chats face — `18d177f`

The team tab grows parallel read-only chat columns, one per member, in
roster order: identity hue and live status in each column header, unread
team mail beside the name, click-to-open full chat. The Board | Chats |
Activity choice is remembered per team. The panel injects the chat column
renderer to keep the module cycle (`ChatContainer` → work-status panel →
this view) open the other way; mobile and VS Code keep board and
activity.

### Ask the lead to staff — `5c96ebd`

The roster editor says, when the user does not know who to add: a link
opens the lead's chat with a prefilled draft ("Add a teammate suited
for: ...") — the user finishes and sends; the click itself sends nothing.

### The Activity face — `c79d405`

The mailbox and the task board merged into one newest-first feed:
message rows in identity colors, task rows with their latest state,
paging into retained history on an opaque `"<at>:<id>"` cursor, pages
merged by event id. The route pages through exactly what the team
retains; the mailbox cap is untouched.

### Quick-add a task — `eb13415`

An "Add task" action on the board face: the user files a task directly —
subject, optional brief, optional teammate as owner. Assignment rides
the lead's own semantics (mailbox entry + wake with details); the task
carries the `'user'` pseudo-id the panel renders as "You".

### A task card answers for its pull request — `43fcc51`

Both task tools take a `prUrl`, and the board keeps it: a PR chip on the
task card says where the work stands — draft or open, mergeable if
GitHub resolves it, CI green/failing/pending — straight from lazily
loaded GitHub state with a 60-second cache. The card is a button, so the
chip carries no link; the PR row in the task details is the link, and
the same row edits the URL inline.

### A selection can put a task on the team board — `8ca397c`

The chat's selection menu grows a **Team task** action in chats that
belong to a team: the first line of the selection becomes the task
subject, the rest rides as the brief, filed through the same quick-add
endpoint the panel uses. Which team a session belongs to is answered
once by the team section and published to a small membership store the
per-message menu reads — chats outside any team never see the action.

### `/compactnew` continues a long chat in a fresh one — `eb2fa71`

Compaction and the fresh start were two commands the user had to know
to combine — and `/fork` copied the pages the summary was meant to
replace. `/compactnew` does the pair in order: the session is compacted,
then forked from that final state, so the fresh chat starts from the
summary and the old one stays in the list as the archive.

### Missions: goals filed into a paced queue — `7695098`

A **Goals** page in the sidebar. A mission is a goal prompt plus a
mode — a fresh session that receives it, or a lead-led team whose
first task it is. The executor paces the file: the lane count and the
watch window are the user's settings on the page (default two lanes,
60 minutes), the rest queued in creation order, each turn observed and
marked completed when it goes idle after busy; the watch ends after the
window no matter what, so no session wedges the queue. State survives
restarts, config included; the list hears every state move as an event
frame and refetches.

### Contacts: saved personas with one continuing chat — `2e95232c9`

An **Assistants as contacts** page beside Goals. A contact is a person:
name, description, the prompt that defines it, optionally a model and an
agent. One contact means one chat — the same thread continues while it
exists; when it was deleted, opening the contact starts a fresh session
seeded with the persona as its first message, so the model answers as the
saved role from the very first reply. CRUD over five routes under
`/api/openchamber/assistants`, the store beside the team and mission
files, every write an `openchamber:assistant-*` frame the open pages
refetch on.

### Bitbucket Data Center, read whole: pull requests in the panel — `0596c7fb8`, `d81078bbf`

A read-only Bitbucket Data Center integration: PAT in settings, then a
pull request opens as a view — meta, branches, checks, reviewers, open
comments with their file-and-line anchors, and per-file diffs with the
hunk framing the anchor, all loaded through the app's server so the
token never reaches the browser. Selecting diff rows (a line or a dragged
span) pins the excerpt to the next chat message the same way inline code
comments do; the asking surface stays the chat the user already has.

### Jira and pull analysis: read the task, judge the diff — `ea76bae29`, `a43100bcd`

The two readers on top of the viewers. A pull's **Analyze** opens a
dedicated session whose first message embeds the whole pull — comments,
diffs inside per-file and total budgets — and every open comment grows a
footnote (its gist, whether it is justified, what to do about it), every
file a verdict chip, and the pull an overall verdict, all parsed back
out of the session's JSON digest. A Jira task grows two faces of its
own: **ask** pins the issue, a comment or its links to the next chat
message, and **Compose spec** drafts a development spec in a session —
essence, plan grounded in the repository, acceptance criteria, open
questions, bounds — rendered back as a card on the issue. The Jira view
itself stays read-only and heals the instance's machinery: sprints parse
back to their names, the Development bean answers its dev-summary
counts, rank keys and raw Java serialization never become rows.

### The answer splits in two; the methodology becomes the user's — `ab566712b`, `6993a1ace`

The analysis and spec answers settle into a two-part contract: a full
readable text for the person first, a compact fenced JSON digest last.
The chat folds that digest into one collapsed «machine digest» line —
panels still read the raw text off the store, so footnotes, verdict
chips and the spec card keep working. The judging instructions themselves
— the methodology both sessions open with — move into Magic Prompts
settings, a new Integrations group: default templates, user overrides,
reset to default. The app always appends the material and the answer
contract on its own, so no edited text can edit the panel out of
working; the analysis keeps one slot, `{{task_instruction}}`, filled
from the pull title's task key.

### A session folder picks the agent its new chats start on — `6d3ca3a7d`

A review folder always opens with the reviewer, a support folder with
the support agent: the folder's settings name the agent once, and every
chat created inside starts on it.

### Python debugging, in the editor itself — `063db634c`, `66df516de`

A `.py` file's gutter takes a click for a breakpoint; top-level defs
grow a run arrow that runs the script, or the test under pytest with
its node id, the configured breakpoints riding along. The debug panel
reads one server-owned debugpy DAP session: stack and frames, step
over, into and out, continue and stop, a variables tree, an evaluate
field, live output, and pytest per-test status folded into the run's
exit log. A variable can be attached to the chat message with its
dotted path, type and stop location. The interpreter is a setting;
empty lets each project's own `.venv` win. A file tab's context menu
copies the full path it stands for.

### Three arrangements of the workspace — chat, debug, overview — `3a802e206`

The header names the whole window's arrangement: chat holds the main
area, debug seats the editor above the debug panel, overview hands the
main area to issues and pull requests with chat as a side column. Every
directory saves a layout tree per mode — switching never drops a tab —
and entering a mode rebuilds the named regions it is answerable for, so
a closed files area comes back on the next entry. A debug run or a
tracker item started in chat offers its mode once as a card; every mode
takes a shortcut. Contract in `packages/ui/src/lib/workspace/DOCUMENTATION.md`.

### The team's board: two tabs over the fork's own panels — `3a802e206`

The board is one surface with two tabs — the pulls this fork reviews in
Bitbucket Data Center and the issues it tracks in Jira — hosting the
same panels the rail shows, so both entrances draw one source of truth
and a row opens its own read where it is listed. The issues tab lands on
the account's own open work: `/api/openchamber/jira/issues/my` reads the
token's unfinished issues, newest first, from a query the server owns.

### A pull's changes read with a pinned file tree — `3a802e206`

In a host wide enough the changes tab pins a folder tree to the left —
single-child folder chains fold, rows carry counts and state badges —
and the picked file opens whole to its right, the diff scrolling while
the tree stays put. Picking another file moves the reading pane, not the
tree; a narrow host keeps the inline tree as before.

### Regions hold chats and files, and drag — `b9f9e9dd0`

A region of the docked layout hosts the session's own chat or a file
opened into it. Every file tab keeps its own editor pane pinned to the
tab's path, so two files read side by side in two regions, and a pane no
region shows stays mounted and hidden — an unsaved draft survives the
switch. A region drags by its header, a tab drags out of its strip, a
session drags in from the sidebar: over a region's middle the dragged
thing becomes a tab there, over a border quarter the region splits and
it lands beside what was already there. A session that can land nowhere
never drags; a folder drop no longer reads row edit state. The desktop
window shows the splash at once on `ready` and the main bundle adopts it;
the mini-chat window fills its own width.

### The panel in its own window rides the fork's regions — `bb741aef7a`

Upstream v2.8.1's own-window context panel, ported onto the fork's
region layout instead of the zone layout it was built on: detaching
carries the whole per-directory panel state into the window, both
windows carry the fork's rail with the open and return buttons, and the
window lays out with the fork's region splits and drop overlays.

### The pull reading reports its own findings — `b9f9e9dd0`

The analysis answers in two sections — the open comments' explanations
and the new findings no comment covers — every item in one five-field
format: the path, the remark, the code, the justification, the fix. The
findings ride the machine digest, render as their own panel block, and a
repeat reading gets them in its upfront digest so they are re-judged, not
forgotten.

## Distribution

`3fa5412` first packaged this fork under its own name; since `2.4.0-fork1`
that name is "Chamberlain": own `productName`, `appId` and a brass-seal
icon (a key on teal wax), so it installs beside stock OpenChamber instead
of over it. `oc-dev package --flavor beta` produces the DMG; the icon is
rendered at build time and asset paths are restored afterwards.

## Conventions this work follows

- Every user-facing string in all 13 locales, translated — no English
  placeholders in non-English dictionaries.
- Agent writes go through the team tools with their permission gating;
  app routes only do what the user themselves does (create a team, edit
  a roster, file a task).
- Theme tokens only — status colors for status, `syntax.*` for identity
  markers; no hardcoded palette.
- Focused tests per contract (route/service vitest in `team/`, isolated
  UI tests per component), `tsc` clean, `oxlint` clean on touched files.
