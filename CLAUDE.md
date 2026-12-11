# Conclave: working notes for Claude

## Design rule: unslop every screen

The project enables the **unslop** plugin (`unslop@heydamir`, set in `.claude/settings.json`).
Any UI work — a new screen, a redesign, a mock, or a component in `apps/web` — follows its skill:
audit against its signs, set the direction, then make nine passes in this order: spacing, colour, icons,
copy, type, layout, details, visuals, motion. Finish with its checklist. If the skill isn't loaded, its
rules are summarised below and apply anyway.

The skill is a working tool, not part of the product. Never put its name, its author's credit or any
"unslop" text into the app's code, UI, copy or shipped assets; the credit lives only in this note.
The project owner may change the skill; where their version differs from the summary below, theirs wins.

### Conclave's direction
- **Product:** a control room where a small team starts AI tasks, approves what comes back, and watches
  what every model, agent and tool costs.
- **Character:** watchful, exact, unhurried.
- **World:** an operations desk on a night shift: a ledger and a switchboard.
- **Moments:** the step timeline of a task, and the spend chart. They carry the colour; everything else
  stays quiet.
- **Signature:** the **step rail**, a row of short segments (one per workflow step) showing done, waiting,
  running or failed. Rows, drawers and traces use it instead of status pills.

### Theme: jet black and navy
| Role | Value |
|---|---|
| Deepest surface (sidebar) | `#070708` |
| Page | `#0B0B0C` |
| Card | `#111113` |
| Raised (inputs, active row, menus) | `#18181B` |
| Hairline | `rgba(237,237,237,.08)` (`.14` for inputs) |
| Primary / secondary / muted text | `#EDEDED` / `#A1A1A6` / `#85858B` |
| Navy, primary buttons | `#1D3A8A`, hover `#24479F`, white text |
| Navy, selection surface | `#0F1B3D` with hairline `#22345F` |
| Navy as text or links | `#9DB4F0` |
| Navy in charts | `#3A62C8` (the one series that matters); other series in neutral steps |
| Positive / waiting / negative | `#4CC38A` / `#D9A441` / `#E5484D`, used for small marks and text only |

### Rules that apply to every change
- **No pills.** Status is a small line icon plus plain text, or the step rail. Counts and meta are mono,
  muted numbers. Tags are quiet text. Shortcuts are keycaps.
- **Radius by size:** 4–6 keycaps and tags, 8 controls and rows, 12 cards, 16 drawers and windows. Inner
  radius = outer minus padding.
- **Type:** Geist for the interface, Geist Mono for figures, costs, counts and IDs. Weights 400 and 500,
  600 rarely. Sentence case everywhere: no uppercase tracked labels. Tabular figures, one money format.
- **Spacing:** a 4 px grid. Nav rows 32–36 tall, list rows one height, card padding 16–24, page edges 24–32.
- **Colour:** one navy accent, used for the primary action, the selection and the one figure that matters.
  No gradients, glows, coloured shadows or neon borders. On black, depth comes from surface steps and
  hairlines.
- **Icons:** lucide, 16 px, stroke 1.5, in the text colour of their role.
- **Copy:** says what happens, in the user's words. No exclamation marks, no trailing periods on labels
  and buttons, no hype. Every number states its period ("this month", "last 30 days").
- **Motion:** one curve, `cubic-bezier(0.22, 1, 0.36, 1)`; 120–180 ms for hover and press, 160–220 ms for
  menus, 300 ms for drawers. Animate colour, background, border, opacity and transform only. No lifting
  cards, no looping motion, with one exception: the **loader** (`Loader` in `apps/web/src/ui`, the
  `.loader` class), four dots in the text colour that trade corners every 0.5 s. It is the only sign that
  something is running or loading: no spinners, pulsing dots or other looping marks. Respect
  `prefers-reduced-motion` (the loader stands still).
- **Right-click menus are shortcuts, never the only way.** Every item also lives in the "⋯" menu or the
  detail view, and the menu opens from the keyboard (Shift+F10, Menu key). Delete goes last, in red, with
  an ellipsis and a confirm. Where each menu goes: `docs/design/ui-redesign.md`, section 7.
- **Hover cards add detail, never hide it.** They open after the pointer rests for 1 s (at once on keyboard focus), close on click or right-click, show progress,
  budgets, costs and full dates, and never hold the only copy of a number or a button.
- **Scrollbars are ours, never the browser's default.** A 10 px lane with no track, arrows or corner; the
  thumb is a 4 px rounded grey bar centred in it (`--scroll-thumb`, a step brighter on hover and drag), so rounded
  windows and cards keep their shape. Defined once in `apps/web/src/styles.css`; never override it per
  component. Rows of tabs that scroll sideways use `.no-scrollbar`.
- **Open menus hold the page still.** While a dropdown, "⋯" or right-click menu is open, only the menu
  scrolls; if the page moves anyway, the menu closes. Menus never float away from their button.
- **One scroll area per screen;** details open in a drawer, catalogues in a window, long forms fold.
- **Think from the end user:** each screen answers "what needs me, what is it costing, what do I do
  next". Say who a task is waiting on, offer the next action where a thing failed, and state the
  consequence before anything destructive.

unslop is by Damir Sokolovsky (@heydamir), CC BY 4.0.
