import { forgetKept } from "../lib/kept";
import { topics, type WorkspaceDto } from "@conclave/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { replaceSession, useCan, useMe } from "../lib/auth";
import { money } from "../lib/format";
import { useConnected, useTopics } from "../lib/realtime";
import { setTheme, useTheme } from "../lib/theme";
import {
  cx,
  HoverCard,
  Meter,
  MenuButton,
  useContextMenu,
  type MenuItem,
} from "../ui";
import {
  CloseIcon,
  GearIcon,
  HomeIcon,
  InboxIcon,
  PlugIcon,
  SearchIcon,
  SpendIcon,
} from "../ui/icons";
import {
  DeleteWorkspaceDialog,
  RenameWorkspaceDialog,
} from "../features/workspaces/WorkspaceDialogs";

const navItem =
  "flex h-8 items-center gap-2.5 rounded-lg px-3 text-sm text-ink-2 no-underline transition-colors hover:bg-surface-2 hover:text-ink focus-visible:outline-offset-0";
const navActive =
  "!bg-selected !text-ink shadow-[inset_0_0_0_1px_var(--accent-line)]";

function NavLink({
  to,
  children,
  end,
  exact,
  icon,
  ...rest
}: {
  to: string;
  children: ReactNode;
  end?: ReactNode;
  exact?: boolean;
  icon?: ReactNode;
} & Record<string, unknown>) {
  return (
    <Link
      to={to}
      activeOptions={{ exact: exact ?? false }}
      className={cx(navItem, "group")}
      activeProps={{ className: navActive, "aria-current": "page" }}
      {...rest}
    >
      {icon ? (
        <span className="grid w-4 shrink-0 place-items-center text-muted transition-colors group-hover:text-ink-2 group-aria-[current=page]:text-accent-ink">
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {end}
    </Link>
  );
}

const MARKS = [
  "var(--series-1)",
  "var(--series-3)",
  "var(--series-2)",
  "var(--series-4)",
  "var(--series-5)",
  "var(--series-6)",
];
/** A small square in a quiet hue, stable per workspace, so people can tell them apart at a glance. */
export function markFor(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return MARKS[h % MARKS.length]!;
}

const COLLAPSE_KEY = "conclave.nav.workspaces.closed";

function WorkspaceCard({ ws }: { ws: WorkspaceDto }) {
  return (
    <div className="flex flex-col gap-3">
      <span className="font-medium text-ink">{ws.name}</span>
      <div className="flex flex-col gap-2">
        <div className="flex justify-between gap-3">
          <span className="whitespace-nowrap">This month</span>
          <span className="font-mono whitespace-nowrap text-muted">
            <span className="text-ink">{money(ws.monthSpendUsd)}</span> of{" "}
            {money(ws.budgetMonthUsd)}
          </span>
        </div>
        <Meter used={ws.monthSpendUsd} of={ws.budgetMonthUsd} />
        <span className="text-xs text-muted">Resets on the 1st</span>
      </div>
      <div className="flex flex-col gap-1 border-t border-line-soft pt-3">
        <span className={ws.waitingTasks ? "text-warn-ink" : undefined}>
          {ws.waitingTasks
            ? `${ws.waitingTasks} waiting for review`
            : "Nothing waiting for review"}
        </span>
        <span>
          {ws.runningTasks
            ? `${ws.runningTasks} running now`
            : "Nothing running"}
        </span>
      </div>
    </div>
  );
}

function SpendCard({ workspaces }: { workspaces: WorkspaceDto[] }) {
  const spent = workspaces.reduce((n, w) => n + w.monthSpendUsd, 0);
  const budget = workspaces.reduce((n, w) => n + w.budgetMonthUsd, 0);
  const top = [...workspaces]
    .sort((a, b) => b.monthSpendUsd - a.monthSpendUsd)
    .slice(0, 5);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between">
        <span className="font-medium text-ink">Spend this month</span>
        <span className="text-xs text-muted">Resets on the 1st</span>
      </div>
      {top.map((w) => (
        <div key={w.id} className="flex flex-col gap-1.5">
          <div className="flex justify-between gap-3">
            <span className="truncate text-ink">{w.name}</span>
            <span className="shrink-0 font-mono text-muted">
              <span className="text-ink">{money(w.monthSpendUsd)}</span> of{" "}
              {money(w.budgetMonthUsd)}
            </span>
          </div>
          <Meter used={w.monthSpendUsd} of={w.budgetMonthUsd} />
        </div>
      ))}
      <span className="text-xs text-muted">
        All workspaces: <span className="font-mono">{money(spent)}</span> of{" "}
        <span className="font-mono">{money(budget)}</span>
      </span>
    </div>
  );
}

/** A ring that fills with the month's spend against all budgets, like a usage gauge. */
function SpendRing({ spent, budget }: { spent: number; budget: number }) {
  const pct = budget > 0 ? Math.min(1, spent / budget) : 0;
  const c = 2 * Math.PI * 14;
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 36 36"
      aria-hidden
      className="shrink-0"
    >
      <circle
        cx="18"
        cy="18"
        r="14"
        fill="none"
        stroke="var(--line-strong)"
        strokeWidth="4"
      />
      <circle
        cx="18"
        cy="18"
        r="14"
        fill="none"
        stroke={pct >= 0.8 ? "var(--warn-strong)" : "var(--chart)"}
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray={`${Math.max(pct * c, 2)} ${c}`}
        transform="rotate(-90 18 18)"
      />
    </svg>
  );
}

/** Fixed on wide screens; a drawer below 768px, opened from the top bar. */
export function Sidebar({
  onOpenPalette,
  open = false,
  onClose,
}: {
  onOpenPalette: () => void;
  open?: boolean;
  onClose?: () => void;
}) {
  const navigate = useNavigate();
  const me = useMe();
  const qc = useQueryClient();
  const canCreate = useCan("workspace:edit");
  const signOut = useMutation({
    mutationFn: api.signOut,
    onSuccess: () => {
      forgetKept(me.user.id);
      replaceSession(qc, null);
    },
  });
  const workspaces = useQuery({
    queryKey: ["workspaces"],
    queryFn: api.workspaces,
  });
  const inbox = useQuery({ queryKey: ["inbox"], queryFn: api.inbox });
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const connected = useConnected();
  const theme = useTheme();
  const [closed, setClosed] = useState(
    () => localStorage.getItem(COLLAPSE_KEY) === "1",
  );
  const [renaming, setRenaming] = useState<WorkspaceDto | null>(null);
  const [deleting, setDeleting] = useState<WorkspaceDto | null>(null);

  // Listen to every workspace so Home, the sidebar and lists stay live.
  useTopics([
    topics.inbox(me.user.id),
    ...(workspaces.data?.map((w) => topics.workspaceRuns(w.id)) ?? []),
  ]);

  const needsYou =
    inbox.data?.filter(
      (i) =>
        !i.resolved &&
        (i.kind === "approval" ||
          (!i.readAt && (i.kind === "problem" || i.kind === "budget"))),
    ).length ?? 0;
  const list = workspaces.data ?? [];
  const spent = list.reduce((n, w) => n + w.monthSpendUsd, 0);
  const budget = list.reduce((n, w) => n + w.budgetMonthUsd, 0);
  const currentWs = /^\/workspaces\/([0-9a-f-]{36})/.exec(pathname)?.[1];

  const newTask = (target = currentWs ?? list[0]?.id) => {
    void navigate({
      to: target ? `/workspaces/${target}` : "/workspaces/new",
      ...(target ? { hash: "new-task" } : {}),
    });
    setTimeout(() => document.getElementById("brief-main")?.focus(), 80);
  };

  const wsMenu = (w: WorkspaceDto): { title: string; items: MenuItem[] } => ({
    title: w.name,
    items: [
      { label: "Open", to: `/workspaces/${w.id}`, hint: "Enter" },
      { label: "New task here", onSelect: () => newTask(w.id), hint: "N" },
      { label: "Workflows", to: `/workspaces/${w.id}/workflows` },
      {
        label: "Team and access",
        to: `/workspaces/${w.id}/team`,
        divider: true,
      },
      {
        label: "Settings, rules and triggers",
        to: `/workspaces/${w.id}/settings`,
      },
      {
        label: "Copy link",
        onSelect: () =>
          void navigator.clipboard.writeText(
            `${location.origin}/workspaces/${w.id}`,
          ),
      },
      ...(canCreate
        ? [
            { label: "Rename", onSelect: () => setRenaming(w), divider: true },
            {
              label: "Delete workspace…",
              onSelect: () => setDeleting(w),
              danger: true,
            },
          ]
        : []),
    ],
  });
  const ctx = useContextMenu(wsMenu);

  const toggle = () => {
    setClosed((c) => {
      localStorage.setItem(COLLAPSE_KEY, c ? "0" : "1");
      return !c;
    });
  };

  return (
    <aside
      id="main-nav"
      aria-label="Main navigation"
      className={cx(
        "flex h-screen w-[248px] shrink-0 flex-col overflow-y-auto border-r border-line bg-sunken px-3 py-4",
        "fixed inset-y-0 left-0 z-40 transition-transform md:sticky md:top-0 md:translate-x-0",
        open
          ? "translate-x-0 shadow-xl"
          : "invisible -translate-x-full md:visible",
      )}
    >
      <div className="mb-4 flex h-8 items-center gap-2 px-2">
        <Link
          to="/"
          className="flex min-w-0 flex-1 items-center gap-2 text-ink no-underline hover:text-ink"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="var(--accent-ink)"
            strokeWidth={1.5}
            aria-hidden
          >
            <circle cx="12" cy="12" r="9" />
            <circle cx="12" cy="12" r="3" />
            <path d="M12 3v6M12 15v6M3 12h6M15 12h6" />
          </svg>
          <span className="text-base font-semibold">Conclave</span>
          <span className="ml-auto truncate text-xs text-muted">
            {me.org.name}
          </span>
        </Link>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-2 hover:bg-raised md:hidden"
          >
            <CloseIcon size={14} />
          </button>
        )}
      </div>

      <button
        type="button"
        onClick={onOpenPalette}
        className="flex h-9 items-center gap-2 rounded-lg border border-line bg-surface pr-2 pl-3 text-[13px] text-muted transition-colors hover:border-line-strong"
      >
        <SearchIcon />
        <span className="min-w-0 flex-1 truncate text-left">Search</span>
        <kbd className="shrink-0 rounded border border-b-2 border-line-strong px-1 font-mono text-[11px] text-ink-2">
          {navigator.platform.startsWith("Mac") ? "⌘ K" : "Ctrl K"}
        </kbd>
      </button>

      <button
        type="button"
        onClick={() => newTask()}
        className="press mt-2 mb-6 flex h-9 items-center justify-center gap-2 rounded-lg bg-accent text-sm font-medium text-on-accent shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] transition-[background-color,transform] hover:bg-accent-fill-hover"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinecap="round"
          aria-hidden
        >
          <path d="M12 5v14M5 12h14" />
        </svg>
        New task
      </button>

      <div className="flex flex-col gap-0.5">
        <NavLink to="/" exact icon={<HomeIcon size={16} />}>
          Home
        </NavLink>
        <NavLink
          to="/inbox"
          icon={<InboxIcon size={16} />}
          end={
            needsYou > 0 ? (
              <span className="font-mono text-xs text-warn-ink">
                {needsYou}
              </span>
            ) : null
          }
        >
          Waiting on you
        </NavLink>
      </div>

      <div className="mt-6 mb-2 flex items-center gap-1 pr-1">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!closed}
          aria-controls="nav-workspaces"
          className="flex h-7 flex-1 items-center gap-2 rounded-lg px-3 text-[13px] text-muted transition-colors hover:text-ink"
        >
          <span className="flex-1 text-left">Workspaces</span>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            aria-hidden
            className={cx("transition-transform", closed && "-rotate-90")}
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
        {canCreate ? (
          <Link
            to="/workspaces/new"
            aria-label="Create a workspace"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-muted no-underline transition-colors hover:bg-raised hover:text-ink"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinecap="round"
              aria-hidden
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
          </Link>
        ) : null}
      </div>
      {!closed ? (
        <div id="nav-workspaces" className="flex flex-col gap-0.5">
          {list.map((w) => (
            <HoverCard
              key={w.id}
              side="right"
              width={264}
              card={<WorkspaceCard ws={w} />}
              className="block"
            >
              <NavLink
                to={`/workspaces/${w.id}`}
                {...ctx.bind(w)}
                icon={
                  <span
                    className="h-2 w-2 rounded-[2px]"
                    style={{ background: markFor(w.id) }}
                    aria-hidden
                  />
                }
                end={
                  w.waitingTasks > 0 ? (
                    <span className="font-mono text-xs text-warn-ink">
                      {w.waitingTasks}
                    </span>
                  ) : null
                }
              >
                {w.name}
              </NavLink>
            </HoverCard>
          ))}
          {list.length === 0 && !workspaces.isLoading ? (
            <p className="m-0 px-3 text-[13px] text-muted">No workspaces yet</p>
          ) : null}
        </div>
      ) : null}
      {ctx.menu}

      <div className="min-h-6 flex-1" />

      <div className="flex flex-col gap-0.5">
        <NavLink to="/connections" icon={<PlugIcon size={16} />}>
          Connections
        </NavLink>
        <HoverCard
          side="right"
          width={320}
          card={<SpendCard workspaces={list} />}
          className="block"
        >
          <NavLink
            to="/insights"
            icon={<SpendIcon size={16} />}
            end={<SpendRing spent={spent} budget={budget} />}
          >
            Spend and activity
          </NavLink>
        </HoverCard>
        <NavLink to="/settings" icon={<GearIcon size={16} />}>
          Settings
        </NavLink>
      </div>

      <div className="mt-4 flex items-center gap-3 border-t border-line px-2 pt-3">
        <span
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-raised font-mono text-xs text-ink-2"
          aria-hidden
        >
          {me.user.name
            .split(/\s+/)
            .map((p) => p[0])
            .join("")
            .slice(0, 2)
            .toUpperCase()}
        </span>
        <span className="flex min-w-0 flex-1 flex-col leading-4">
          <span className="truncate text-[13px] text-ink">{me.user.name}</span>
          <span
            className="flex items-center gap-1.5 text-xs text-muted"
            title={connected ? "Live updates connected" : "Reconnecting"}
          >
            <span
              className={cx(
                "h-1.5 w-1.5 shrink-0 rounded-full",
                connected ? "bg-good" : "bg-warn-strong",
              )}
              aria-hidden
            />
            <span className="truncate capitalize">{me.role}</span>
          </span>
        </span>
        <MenuButton
          label="Account and theme"
          width={232}
          title={me.user.email}
          items={[
            { label: "Your settings", to: "/settings" },
            {
              label: "Dark theme",
              checked: theme === "dark",
              onSelect: () => setTheme("dark"),
              divider: true,
            },
            {
              label: "Light theme",
              checked: theme === "light",
              onSelect: () => setTheme("light"),
            },
            {
              label: "Match the system",
              checked: theme === "system",
              onSelect: () => setTheme("system"),
            },
            {
              label: "Sign out",
              onSelect: () => signOut.mutate(),
              divider: true,
            },
          ]}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-ink"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            aria-hidden
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </MenuButton>
      </div>
      <RenameWorkspaceDialog ws={renaming} onClose={() => setRenaming(null)} />
      <DeleteWorkspaceDialog ws={deleting} onClose={() => setDeleting(null)} />
    </aside>
  );
}
