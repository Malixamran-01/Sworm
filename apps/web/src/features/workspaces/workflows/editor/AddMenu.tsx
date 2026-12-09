import type { ConnectionDto, StepKind, ToolInfo } from "@conclave/contract";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { api } from "../../../../lib/api";
import { moduleLook } from "../../../../lib/palette";
import { Button, cx, ErrorNote, Logo, Tile } from "../../../../ui";
import { KIND_LOOK } from "./graph";

const GROUPS: { name: string; kinds: StepKind[] }[] = [
  { name: "Work", kinds: ["role", "tool", "lookup", "agent", "automation", "workspace", "text"] },
  { name: "Logic", kinds: ["branch", "classify", "merge", "stop"] },
  { name: "People", kinds: ["approval"] },
];

interface Place {
  left: number;
  width: number;
  maxHeight: number;
  top?: number;
  bottom?: number;
}

/**
 * Where the popover goes: under the button, or above it when there is more
 * room there, never past a window edge, and never taller than the room left.
 */
function placeFor(button: HTMLElement): Place {
  const r = button.getBoundingClientRect();
  const gap = 6;
  const edge = 12;
  const width = Math.min(480, window.innerWidth - edge * 2);
  const left = Math.min(Math.max(r.right - width, edge), window.innerWidth - width - edge);
  const below = window.innerHeight - r.bottom - gap - edge;
  const above = r.top - gap - edge;
  if (below < 300 && above > below) return { left, width, bottom: window.innerHeight - r.top + gap, maxHeight: above };
  return { left, width, top: r.bottom + gap, maxHeight: below };
}

/**
 * The Add menu (WF-007): every kind of step, grouped, with a search box. It
 * fits the window and scrolls inside itself; arrow keys move between items.
 */
/** A tool's name as words: "create_issue" reads "Create issue". */
export const toolLabel = (name: string) => {
  const words = name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\-.]+/g, " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** One connected app's tools, to pick the one a new step calls. */
function AppTools({ app, query, onPick, onBack }: { app: ConnectionDto; query: string; onPick: (t: ToolInfo) => void; onBack: () => void }) {
  const tools = useQuery({ queryKey: ["tools", app.id], queryFn: () => api.tools(app.id) });
  const q = query.trim().toLowerCase();
  const shown = (tools.data ?? []).filter((t) => !q || `${t.name} ${t.description ?? ""}`.toLowerCase().includes(q));
  return (
    <div className="flex flex-col gap-1">
      <button type="button" data-add-item onClick={onBack} className="flex h-8 items-center gap-1 self-start rounded-lg px-1.5 text-[13px] text-ink-2 hover:bg-sunken hover:text-ink">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="m15 18-6-6 6-6" />
        </svg>
        All steps
      </button>
      <h3 className="m-0 px-1.5 pt-1 pb-1 text-xs font-normal text-muted">
        Tools in {app.name}
        {tools.data ? <span className="ml-1.5 font-mono">{tools.data.length}</span> : null}
      </h3>
      {tools.isLoading ? <p className="m-0 px-2 py-2 text-[13px] text-muted">Asking {app.name} what it can do…</p> : null}
      <ErrorNote error={tools.error} />
      {tools.data && !shown.length ? <p className="m-0 px-2 py-2 text-[13px] text-muted">No tool matches “{query}”</p> : null}
      {shown.map((t) => (
        <button
          key={t.name}
          type="button"
          data-add-item
          onClick={() => onPick(t)}
          className="flex flex-col rounded-[10px] px-2 py-1.5 text-left hover:bg-sunken focus-visible:bg-sunken"
        >
          <span className="flex items-center gap-2 text-[13px] font-medium">
            {toolLabel(t.name)}
            {t.sensitive ? <span className="text-xs font-normal text-warn-ink">Asks first</span> : null}
          </span>
          {t.description ? <span className="line-clamp-2 text-xs leading-snug text-muted">{t.description}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function AddMenu({
  onAdd,
  onNote,
  after,
  apps = [],
  onAddApp,
  onBrowseApps,
  openApp,
  onOpenedApp,
}: {
  onAdd: (k: StepKind) => void;
  onNote: () => void;
  after: string | null;
  /** Connected apps with tools: MCP servers and REST APIs. */
  apps?: ConnectionDto[];
  onAddApp?: (app: ConnectionDto, tool: ToolInfo) => void;
  /** Opens the catalogue, to connect another app. */
  onBrowseApps?: () => void;
  /** An app just connected: open straight to its tools. */
  openApp?: ConnectionDto | null;
  onOpenedApp?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [app, setApp] = useState<ConnectionDto | null>(null);
  useEffect(() => {
    if (!openApp) return;
    setApp(openApp);
    setOpen(true);
    onOpenedApp?.();
  }, [openApp, onOpenedApp]);
  const [query, setQuery] = useState("");
  const [place, setPlace] = useState<Place | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);

  const close = (refocus = true) => {
    setOpen(false);
    setPlace(null);
    setQuery("");
    setApp(null);
    if (refocus) trigger.current?.focus();
  };

  // Place it when it opens, and again when the window changes size or scrolls.
  useLayoutEffect(() => {
    if (!open || !trigger.current) return;
    const update = () => trigger.current && setPlace(placeFor(trigger.current));
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open]);

  // Focus the search box once the panel is drawn.
  const placed = !!place;
  useEffect(() => {
    if (open && placed) search.current?.focus();
  }, [open, placed]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => !wrap.current?.contains(e.target as Node) && close(false);
    window.addEventListener("pointerdown", outside);
    return () => window.removeEventListener("pointerdown", outside);
  });

  const q = query.trim().toLowerCase();
  const groups = GROUPS.map((g) => ({
    ...g,
    kinds: g.kinds.filter((k) => !q || `${KIND_LOOK[k].label} ${KIND_LOOK[k].help} ${g.name}`.toLowerCase().includes(q)),
  })).filter((g) => g.kinds.length);
  const shownApps = apps.filter((a) => !q || `${a.name} apps tools`.toLowerCase().includes(q));
  const first = groups[0]?.kinds[0];
  const pick = (k: StepKind) => {
    onAdd(k);
    close();
  };

  // Arrow keys move through the items; Escape closes and goes back to the button.
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = [...(panel.current?.querySelectorAll<HTMLButtonElement>("[data-add-item]") ?? [])];
    if (!items.length) return;
    e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === "ArrowDown" ? (at + 1) % items.length : at <= 0 ? items.length - 1 : at - 1;
    items[next]!.focus();
  };

  return (
    <div ref={wrap}>
      <Button ref={trigger} size="sm" variant="primary" aria-expanded={open} aria-controls="add-step-menu" onClick={() => (open ? close(false) : setOpen(true))}>
        + Add
      </Button>
      {open && place ? (
        <div
          ref={panel}
          id="add-step-menu"
          role="dialog"
          aria-label="Add a step"
          onKeyDown={onKeyDown}
          className="fixed z-50 flex flex-col overflow-hidden rounded-[14px] border border-line bg-surface shadow-xl"
          style={{ left: place.left, width: place.width, maxHeight: place.maxHeight, ...(place.top !== undefined ? { top: place.top } : { bottom: place.bottom }) }}
        >
          <div className="flex flex-col gap-1 border-b border-line p-2.5">
            <input
              ref={search}
              type="search"
              aria-label={app ? `Search ${app.name} tools` : "Search steps and apps"}
              placeholder={app ? `Search ${app.name} tools` : "Search steps and apps"}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && first && !app) {
                  e.preventDefault();
                  pick(first);
                }
              }}
              className="h-9 w-full rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-muted"
            />
            <p className="m-0 px-0.5 text-xs text-muted">{after ? `Adds after ${after}, connected.` : "Select a step first to add after it, connected."}</p>
          </div>

          {/* The list scrolls on its own, so the menu never runs past the window. */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
            {app ? (
              <AppTools
                app={app}
                query={query}
                onBack={() => {
                  setApp(null);
                  setQuery("");
                  search.current?.focus();
                }}
                onPick={(t) => {
                  onAddApp?.(app, t);
                  close();
                }}
              />
            ) : null}
            {!app && groups.length === 0 && shownApps.length === 0 ? <p className="m-0 p-3 text-center text-[13px] text-muted">No step or app matches “{query}”</p> : null}
            {!app && onAddApp ? (
              <section aria-label="Apps" className="mb-1.5">
                <h3 className="m-0 px-1.5 pt-1 pb-1 text-xs font-normal text-muted">Apps</h3>
                <div className="grid grid-cols-1 gap-0.5 sm:grid-cols-2">
                  {shownApps.map((a) => {
                    const look = moduleLook(a.pluginId ? `plugin:${a.pluginId}` : a.moduleId, a.name);
                    return (
                      <button
                        key={a.id}
                        type="button"
                        data-add-item
                        onClick={() => {
                          setApp(a);
                          setQuery("");
                          search.current?.focus();
                        }}
                        className="flex items-center gap-3 rounded-[10px] px-2 py-2 text-left hover:bg-sunken focus-visible:bg-sunken"
                      >
                        <span className="grid w-6 shrink-0 place-items-center">
                          <Logo src={a.logo} text={look.short} palette={look.palette} mark={look.mark} size={30} />
                        </span>
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate text-[13px] font-medium">{a.name}</span>
                          <span className="text-xs text-muted">Pick one of its tools</span>
                        </span>
                      </button>
                    );
                  })}
                  {onBrowseApps && !q ? (
                    <button
                      type="button"
                      data-add-item
                      onClick={() => {
                        onBrowseApps();
                        close(false);
                      }}
                      className="flex items-center gap-3 rounded-[10px] px-2 py-2 text-left hover:bg-sunken focus-visible:bg-sunken"
                    >
                      <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-md border border-dashed border-line-strong text-muted" aria-hidden>
                        +
                      </span>
                      <span className="flex min-w-0 flex-col">
                        <span className="text-[13px] font-medium">Connect an app</span>
                        <span className="text-xs text-muted">Gmail, Slack, Jira and hundreds more</span>
                      </span>
                    </button>
                  ) : null}
                </div>
              </section>
            ) : null}
            {!app && groups.map((g) => (
              <section key={g.name} aria-label={g.name} className="mb-1.5 last:mb-0">
                <h3 className="m-0 px-1.5 pt-1 pb-1 text-xs font-normal text-muted">{g.name}</h3>
                <div className="grid grid-cols-1 gap-0.5 sm:grid-cols-2">
                  {g.kinds.map((k) => (
                    <button
                      key={k}
                      type="button"
                      data-add-item
                      onClick={() => pick(k)}
                      className={cx(
                        "flex items-center gap-3 rounded-[10px] px-2 py-2 text-left hover:bg-sunken focus-visible:bg-sunken",
                        k === first && q && "bg-sunken",
                      )}
                    >
                      <span className="grid w-6 shrink-0 place-items-center">
                        <Tile text={KIND_LOOK[k].short} palette={KIND_LOOK[k].palette} mark={KIND_LOOK[k].mark} size={30} />
                      </span>
                      <span className="flex min-w-0 flex-col">
                        <span className="text-[13px] font-medium">{KIND_LOOK[k].label}</span>
                        <span className="line-clamp-2 text-xs leading-snug text-muted">{KIND_LOOK[k].help}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>

          <div className="border-t border-line p-1.5">
            <button
              type="button"
              data-add-item
              onClick={() => {
                onNote();
                close();
              }}
              className="flex w-full items-center gap-2.5 rounded-[10px] px-2 py-1.5 text-left text-[13px] font-medium hover:bg-sunken focus-visible:bg-sunken"
            >
              <Tile text="✎" palette="amber" mark="text" size={22} />
              Sticky note
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
