# Conclave UI redesign: findings and direction

The design mocks for this live on the design canvas "Conclave UI redesign: research and mocks".
This note records what is wrong with the current screens, what good tools in this space do, and the rules
the new design follows.

## 1. What is wrong today (from the current screens)

### Layout and scrolling
- **Three scroll regions on one screen.** The workspace page scrolls, the task list scrolls inside it, and the
  right task pane scrolls on its own. The workflow editor adds a fourth: the inspector scrolls while the page
  also scrolls, so the inspector's first field ("custom") shows with no label above it. People don't know
  which area the wheel will move.
- **A permanent empty column.** On Tasks, a quarter of the width is a "Pick a task" placeholder whose text sits
  at the bottom of the screen. Connections keeps the whole "Add a connection" catalog open beside the list.
  Both take room from the work.
- **The composer dominates.** The "new task" card is the biggest thing on the Tasks tab, even though most
  visits are to check on work, not to start it.

### Navigation and hierarchy
- **Six workspace tabs at equal weight** (Tasks, Team, Workflows, Library, Activity, Settings). Team and
  Settings are rare admin pages but look as important as Tasks.
- **Every workspace says "Review"** in the sidebar. A pill on every row reads as noise and hides the
  count of what is actually waiting.
- **Truncated names everywhere**: "Market resear…", "Customer sup…", "Fast model (mo…", "Company hand…".
- **Mixed money periods.** The sidebar shows "$0.03 / $215" (this month); Insights shows "$0.05" (30 days).
  Same screen, two different totals, no label to explain why.
- **Header noise.** Initials avatars cut off ("MI", "MI", "?"), "3 roles" / "1 roles" (grammar and meaning).

### Controls
- **Native selects** for permissions ("In every workspace: Allowed") look like form fields, not choices.
- **Destructive actions always visible.** "Delete" sits in red on every connection card, next to "Test".
- **Plain-text buttons** (Undo, Redo, Full screen) look like labels; there is no hover or pressed feedback.
- **Big dashed "Add a …" cards** repeat per category and take as much room as real connections.
- **Nothing collapses.** Long forms (workflow inspector, settings) are one long column with no sections to fold.
- **A focus ring stays on after a click** (Insights in the sidebar), which looks like a second selection.

## 2. What good tools in this space do

Patterns from mature work-management, ops and automation products (Linear, Height, Vercel, Retool,
Zapier, n8n, Temporal UI, GitHub Actions):

1. **One scroll area per screen.** The shell (sidebar and top bar) is fixed; only the main area scrolls.
   Detail views open as a **drawer over the list** (Linear, Height), not as a permanent column.
2. **Lead with "what needs me".** An inbox or review queue is the first stop; counts sit in the navigation.
   Starting work comes from one obvious button and a command bar (Ctrl+K), not a large form on every page.
3. **Progressive disclosure.** Inspectors are **accordions** with a few sections open by default (n8n,
   Retool). Advanced options sit behind "More".
4. **Lists over cards for things you manage.** Connections, keys and members read better as grouped rows
   with a status dot, usage and an overflow menu (Vercel, GitHub). Catalogs open in a **modal with search
   and categories**, only when adding.
5. **Destructive actions live in a menu** and ask to confirm with the name of the thing.
6. **Menus, not selects.** Choices show as a button that opens a menu with an icon, a one-line description and
   a check on the current value; long lists get a search box.
7. **Calm feedback.** 120–180 ms transitions, a 1 px lift or background tint on hover, a pressed state, and
   focus rings only for keyboard focus (`:focus-visible`).
8. **One money vocabulary.** Every total carries its period ("this month") and budgets show as a meter.

## 3. Design rules for the new UI

| Rule | In practice |
|---|---|
| One scroll region | App shell fixed; main area scrolls; drawers and modals scroll inside themselves only. |
| Work first, admin second | Workspace tabs: **Tasks, Workflows, Library, Activity**. Team and Settings move behind a gear. |
| Detail on demand | Task opens in a right **drawer** (480 px) over the list; Esc closes it; the list keeps its place. |
| Start work from one place | "New task" button + Ctrl+K. The composer is a **one-line bar** that expands when clicked. |
| Counts, not labels | Sidebar shows a number badge for waiting reviews; nothing when there's nothing. |
| Fold long things | Inspector and settings are accordions; sections remember open or closed. |
| Rows for managed things | Connections: grouped, collapsible rows; actions in a "⋯" menu; catalog in a modal. |
| Menus with meaning | Every choice is a menu with icon, description and check. |
| Safe by default | Delete only in menus, with typed confirmation for connections and workspaces. |
| Money says its period | "This month" everywhere in navigation; Insights states its range in each total. |

## 4. Visual system (revision 2: jet black and navy, unslopped)

The full rules live in `CLAUDE.md` under "Design rule: unslop every screen". In short:

- **Direction:** a control room on a night shift: watchful, exact, unhurried. The colour goes into two
  moments, the task's step timeline and the spend chart; everything else stays quiet.
- **Surfaces:** sidebar `#070708`, page `#0B0B0C`, cards `#111113`, raised `#18181B`, hairlines at 8%.
- **Text:** `#EDEDED`, `#A1A1A6`, `#85858B`.
- **Navy:** buttons `#1D3A8A`, selection `#0F1B3D`, links `#9DB4F0`, charts `#3A62C8`.
- **No pills.** Status is a line icon plus words; counts are muted mono numbers; tags are plain text.
- **Signature:** the step rail, one short segment per workflow step, on every task row.
- **Type:** Geist for the interface and Geist Mono for figures, at weights 400 and 500, in sentence case.
- **Motion:** one curve, short colour changes, a 2% press, and no lifting cards.

### What changed from revision 1, from the user's side
- Tasks are grouped by **who they wait on** (Waiting on you, Running, Stopped, Finished) instead of
  status filters, so the first thing on the page is what needs you.
- Every stopped task names who stopped it and why, and offers **Edit and rerun**.
- The drawer says what approving does ("saves it to the Library and lets Ana know") before you click.
- Access is described in words ("Every workspace, ask first") with an explanation in the menu.
- Delete says what breaks (three workflows stop at that step) and asks you to type the name.
- The workflow editor keeps its **original free-placed nodes with ports**; only the settings panel folds.

## 5. Screens in the mock

1. **Workspace › Tasks**: compact header, collapsed composer, filter segments with counts, task rows, task
   drawer with steps, cost and the approval action.
2. **Connections**: grouped collapsible rows, "⋯" menu, permission menu, and the add-connection modal.
3. **Workflow editor**: full-height canvas, floating toolbar, accordion inspector.
4. **Insights**: one range control, KPI strip with periods, spend chart, breakdowns.
5. **Components**: buttons, menus, hover states, accordion, badges and the drawer, side by side.

## 6. Build order after sign-off

1. Tokens and primitives: `Button`, `IconButton`, `Menu`, `Select` (menu-based), `Accordion`, `Drawer`,
   `Modal`, `Badge`, `Meter` (one folder, `apps/web/src/ui/`).
2. App shell: fixed sidebar and top bar, single scroll region, sidebar counts.
3. Tasks tab: collapsed composer, drawer detail.
4. Connections: rows + modal catalog.
5. Workflow editor inspector accordions.
6. Insights and the remaining pages; then update the axe checks in `e2e/a11y.spec.ts`.

## 7. Small details: right-click menus and hover cards

Right-click menus are shortcuts for people who use Conclave every day. Hover cards answer "how far
along is it, and what is it costing" without a click, the way a usage tooltip shows "40% of the limit,
resets at 3:30 PM". Two rules keep them honest:

- **Never the only way.** Everything in a right-click menu is also in the row's "⋯" menu or the detail
  view, and the same menu opens from the keyboard (Shift+F10 or the Menu key).
- **Hover cards only add detail.** They open after the pointer rests for 1 s, close on click, right-click or when the pointer leaves, open on keyboard
  focus too, and never hold the only copy of a number or a button.

### Right-click menus

| Where | What it offers |
|---|---|
| Workspace in the sidebar | Open, New task here, Pause new tasks, Rename, Settings and team, Copy link, Delete workspace… |
| Task row | Quick view, Open trace, Approve / Ask for changes (when it waits on you), Run again with the same brief, Repeat on a schedule…, Copy link, Delete task… |
| Connection row | Test now, Change key or settings, Set a monthly limit, See its calls, Turn off, Delete connection… |
| Workflow step (node) | Edit, Run from here, Duplicate, Disconnect, Delete step |
| Library item | Open, Copy text, Start a task from this, Download, Delete… |
| Inbox item | Approve, Ask for changes, Reject…, Open task, Snooze until tomorrow |
| Trigger (workspace Settings) | Show events, Try it without starting a task, Run now, Edit, Turn off / Turn on, Delete trigger… |
| Channel (workspace Settings) | Show messages, Send a test message, Edit, Turn off / Turn on, Delete channel… |
| Team member | Change role, Resend invite, Remove from workspace… |

### Hover cards and tooltips

| Where | What it shows |
|---|---|
| Spend in the sidebar | Organisation budget this month: a bar per workspace, the reset date |
| Workspace in the sidebar | Budget used this month, waiting for review, running now, last task |
| Budget in a workspace header | Spend by connection this month and what happens at the limit |
| Step rail on a task row | Each step's name, who did it, how long it took, and where it is now |
| Cost on a task row | Cost per step, and estimated vs actual |
| Spend on a connection | Bar against its monthly limit, calls this month, the reset date |
| Access setting on a connection | Which workspaces can call it and which need approval |
| Ports on a workflow step | What each port means: next, only if, on failure, loop back |
| A day on the spend chart | That day's spend, calls and tasks |
| Avatars and names | Role in this workspace, last active |
| Times ("10:59", "Fri") | The full date and time |
