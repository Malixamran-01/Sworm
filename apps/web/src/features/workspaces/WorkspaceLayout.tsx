import { useQuery } from "@tanstack/react-query";
import {
  Link,
  Outlet,
  useParams,
  useRouterState,
} from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { api } from "../../lib/api";
import { useWorkspaceCan } from "../../lib/auth";
import { money } from "../../lib/format";
import { Loader, ErrorNote, HoverCard, Meter, MenuButton } from "../../ui";
import {
  ActivityIcon,
  GearIcon,
  LibraryIcon,
  TasksIcon,
  TeamIcon,
  WorkflowIcon,
} from "../../ui/icons";
import {
  DeleteWorkspaceDialog,
  RenameWorkspaceDialog,
} from "./WorkspaceDialogs";

export function useWorkspace() {
  const { workspaceId } = useParams({ strict: false }) as {
    workspaceId: string;
  };
  const ws = useQuery({
    queryKey: ["workspace", workspaceId],
    queryFn: () => api.workspace(workspaceId),
  });
  return { workspaceId, ws };
}

export function WorkspaceLayout() {
  const { workspaceId, ws } = useWorkspace();
  const tasks = useQuery({
    queryKey: ["tasks", workspaceId],
    queryFn: () => api.tasks(workspaceId),
  });
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const canEdit = useWorkspaceCan(ws.data, "workspace:edit");
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  if (ws.isLoading)
    return (
      <p className="px-8 py-6 flex items-center gap-2 text-muted">
        <Loader size={14} />
        Loading…
      </p>
    );
  if (ws.error || !ws.data) {
    return (
      <div className="px-8 py-6">
        <ErrorNote error={ws.error ?? new Error("Workspace not found.")} />
      </div>
    );
  }
  const w = ws.data;
  const done = tasks.data?.filter((t) => t.status === "succeeded").length ?? 0;
  const base = `/workspaces/${w.id}`;
  // Work first: Team and Settings live behind the settings button, and show as a tab only while open.
  const tabs = [
    { to: "", label: "Tasks", count: tasks.data?.length, icon: <TasksIcon /> },
    {
      to: "workflows",
      label: "Workflows",
      count: w.taskTypes.length,
      icon: <WorkflowIcon />,
    },
    { to: "library", label: "Library", count: done, icon: <LibraryIcon /> },
    { to: "activity", label: "Activity", icon: <ActivityIcon /> },
    ...(pathname.startsWith(`${base}/team`)
      ? [{ to: "team", label: "Team", icon: <TeamIcon /> }]
      : []),
    ...(pathname.startsWith(`${base}/settings`)
      ? [{ to: "settings", label: "Settings", icon: <GearIcon size={16} /> }]
      : []),
  ] as { to: string; label: string; count?: number; icon: ReactNode }[];
  const pct = w.budgetMonthUsd > 0 ? w.monthSpendUsd / w.budgetMonthUsd : 0;
  // In the workflow editor the canvas needs the room: the header shrinks to one row and the page stops scrolling.
  const editing = new RegExp(`^${base}/workflows/[^/]+/?$`).test(pathname);

  return (
    <div
      className={
        editing
          ? "flex min-h-screen flex-col lg:h-screen lg:min-h-0 lg:overflow-hidden"
          : "flex min-h-screen flex-col"
      }
    >
      <header
        className={
          editing
            ? "flex items-center gap-6 border-b border-line px-4 md:px-8"
            : "flex flex-col gap-4 border-b border-line px-4 pt-6 md:px-8"
        }
      >
        {editing ? (
          <span className="shrink-0 py-3 text-[15px] font-medium">
            {w.name}
          </span>
        ) : null}
        <div
          className={editing ? "hidden" : "flex flex-wrap items-start gap-4"}
        >
          <div className="flex min-w-[240px] flex-1 flex-col gap-1">
            <h1 className="m-0 text-2xl leading-8 font-medium">{w.name}</h1>
            {w.description ? (
              <p className="m-0 line-clamp-1 text-sm text-ink-2">
                {w.description}
              </p>
            ) : null}
          </div>
          <HoverCard
            align="end"
            width={300}
            focusable
            card={
              <div className="flex flex-col gap-3">
                <div className="flex items-baseline justify-between">
                  <span className="font-medium text-ink">
                    Budget this month
                  </span>
                  <span className="text-xs text-muted">Resets on the 1st</span>
                </div>
                <Meter used={w.monthSpendUsd} of={w.budgetMonthUsd} />
                <div className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5">
                  <span>Spent</span>
                  <span className="font-mono text-ink">
                    {money(w.monthSpendUsd)}
                  </span>
                  <span>Left</span>
                  <span className="font-mono text-ink">
                    {money(Math.max(0, w.budgetMonthUsd - w.monthSpendUsd))}
                  </span>
                  <span>Limit per task</span>
                  <span className="font-mono text-ink">
                    {money(w.budgetTaskUsd)}
                  </span>
                </div>
                <span className="text-xs leading-[18px] text-muted">
                  Owners hear about it at 80%. At the limit, new tasks wait
                  until an owner allows them
                </span>
              </div>
            }
          >
            <span className="flex w-[168px] cursor-default flex-col gap-1">
              <span className="text-xs text-muted">Spent this month</span>
              <span className="font-mono text-[13px] text-ink-2">
                <span className={pct >= 0.8 ? "text-warn-ink" : "text-ink"}>
                  {money(w.monthSpendUsd)}
                </span>{" "}
                of {money(w.budgetMonthUsd)}
              </span>
              <span
                className="mt-0.5 h-1 w-full overflow-hidden rounded-full bg-line-strong"
                aria-hidden
              >
                <span
                  className={`block h-full rounded-full ${pct >= 1 ? "bg-bad" : pct >= 0.8 ? "bg-warn-strong" : "bg-chart"}`}
                  style={{
                    width: `${Math.min(100, Math.max(pct > 0 ? 2 : 0, pct * 100))}%`,
                  }}
                />
              </span>
            </span>
          </HoverCard>
          <MenuButton
            label="Workspace settings, team and actions"
            title={w.name}
            width={248}
            items={[
              { label: "Team and access", to: `${base}/team` },
              { label: "Settings, rules and triggers", to: `${base}/settings` },
              {
                label: "Copy link",
                onSelect: () =>
                  void navigator.clipboard.writeText(
                    `${location.origin}${base}`,
                  ),
                divider: true,
              },
              ...(canEdit
                ? [
                    { label: "Rename", onSelect: () => setRenaming(true) },
                    {
                      label: "Delete workspace…",
                      onSelect: () => setDeleting(true),
                      danger: true,
                      divider: true,
                    },
                  ]
                : []),
            ]}
            className="press flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-raised text-ink-2 transition-[background-color,border-color,transform] hover:border-line-strong hover:text-ink"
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
              <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12" />
              <circle cx="16" cy="6" r="2" />
              <circle cx="10" cy="12" r="2" />
              <circle cx="18" cy="18" r="2" />
            </svg>
          </MenuButton>
        </div>
        {/* One row that scrolls sideways on narrow screens, instead of wrapping onto a second line. */}
        <nav
          aria-label="Workspace sections"
          className={
            editing
              ? "no-scrollbar flex min-w-0 flex-1 gap-6 overflow-x-auto whitespace-nowrap"
              : "no-scrollbar -mx-4 flex gap-6 overflow-x-auto px-4 whitespace-nowrap md:mx-0 md:px-0"
          }
        >
          {tabs.map((t) => {
            const on =
              t.to === ""
                ? pathname === base ||
                  pathname === `${base}/` ||
                  pathname.startsWith(`${base}/tasks`)
                : pathname.startsWith(`${base}/${t.to}`);
            return (
              <Link
                key={t.label}
                to={`${base}${t.to ? `/${t.to}` : ""}`}
                aria-current={on ? "page" : undefined}
                className={`group -mb-px flex items-center gap-2 border-b-2 text-sm no-underline transition-colors hover:text-ink ${editing ? "pt-3 pb-2.5" : "pt-2 pb-3"} ${on ? "border-chart text-ink" : "border-transparent text-ink-2"}`}
              >
                <span
                  className={
                    on
                      ? "text-accent-ink"
                      : "text-muted transition-colors group-hover:text-ink-2"
                  }
                >
                  {t.icon}
                </span>
                {t.label}
                {t.count !== undefined ? (
                  <span className="ml-1.5 font-mono text-xs text-muted">
                    {t.count}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>
      </header>
      {editing ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Outlet />
        </div>
      ) : (
        <Outlet />
      )}
      <RenameWorkspaceDialog
        ws={renaming ? w : null}
        onClose={() => setRenaming(false)}
      />
      <DeleteWorkspaceDialog
        ws={deleting ? w : null}
        onClose={() => setDeleting(false)}
      />
    </div>
  );
}
