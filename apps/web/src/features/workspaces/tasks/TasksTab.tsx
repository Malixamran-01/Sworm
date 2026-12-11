import type { RunStatus, RunSummaryDto } from "@conclave/contract";
import { plainError } from "../../../lib/errors";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useState } from "react";
import { api } from "../../../lib/api";
import { useWorkspaceCan } from "../../../lib/auth";
import { ago, clock, money, stepLabel } from "../../../lib/format";
import {
  CloseButton,
  cx,
  Drawer,
  Empty,
  HoverCard,
  Meter,
  MoreButton,
  railOf,
  StatusPill,
  StepRail,
  useContextMenu,
  type MenuItem,
} from "../../../ui";
import { useWorkspace } from "../WorkspaceLayout";
import { NewTaskCard } from "./NewTaskCard";
import { ScheduleDialog } from "./ScheduleDialog";
import { TaskPanel } from "./TaskPanel";
import { useKept } from "../../../lib/kept";

type Group = {
  key: string;
  title: string;
  note?: string;
  match: (s: RunStatus) => boolean;
};
const GROUPS: Group[] = [
  {
    key: "waiting",
    title: "Waiting on you",
    note: "Oldest first",
    match: (s) => s === "waiting",
  },
  {
    key: "running",
    title: "Running",
    match: (s) => s === "running" || s === "queued",
  },
  {
    key: "stopped",
    title: "Stopped",
    match: (s) => s === "failed" || s === "cancelled",
  },
  {
    key: "done",
    title: "Finished",
    note: "Saved to the Library",
    match: (s) => s === "succeeded",
  },
];
const CLOSED_KEY = "conclave.tasks.closedGroups";

function subline(t: RunSummaryDto): { text: string; bad?: boolean } {
  if (t.status === "failed")
    return {
      text: t.error ? plainError(t.error).summary : "Stopped",
      bad: true,
    };
  if (t.status === "cancelled")
    return { text: `${t.taskTypeName} · cancelled` };
  if (t.status === "succeeded")
    return { text: `${t.taskTypeName} · finished ${ago(t.finishedAt)}` };
  const at = Math.min(t.stepsDone + 1, t.stepsTotal);
  const now = t.currentStep ? stepLabel(t.currentStep) : null;
  if (t.status === "waiting")
    return { text: `${now ?? "Review"} · since ${clock(t.createdAt)}` };
  return { text: `${now ? `${now} · ` : ""}step ${at} of ${t.stepsTotal}` };
}

const fullDate = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString(undefined, {
        dateStyle: "full",
        timeStyle: "short",
      })
    : "";

function RailCard({ t }: { t: RunSummaryDto }) {
  const where =
    t.status === "succeeded"
      ? "All steps finished"
      : t.status === "failed"
        ? `Stopped at step ${Math.min(t.stepsDone + 1, t.stepsTotal)}`
        : t.status === "cancelled"
          ? "Cancelled"
          : `${t.status === "waiting" ? "Waiting at" : "On"} step ${Math.min(t.stepsDone + 1, t.stepsTotal)}${t.currentStep ? `: ${stepLabel(t.currentStep)}` : ""}`;
  return (
    <div className="flex flex-col gap-3">
      <StepRail segs={railOf(t)} max={16} />
      <span className="text-ink">{where}</span>
      <span>
        {t.stepsDone} of {t.stepsTotal} steps done · started {ago(t.createdAt)}
      </span>
    </div>
  );
}

function CostCard({ t }: { t: RunSummaryDto }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-between">
        <span className="text-ink">Cost so far</span>
        <span className="font-mono text-ink">{money(t.costUsd)}</span>
      </div>
      <Meter used={t.costUsd} of={t.budgetUsd} />
      <span>
        Limit for this task{" "}
        <span className="font-mono">{money(t.budgetUsd)}</span>. It stops and
        asks before going over
      </span>
    </div>
  );
}

export function TasksTab() {
  const { workspaceId, ws } = useWorkspace();
  const { taskId } = useParams({ strict: false }) as { taskId?: string };
  const navigate = useNavigate();
  const qc = useQueryClient();
  const canRun = useWorkspaceCan(ws.data, "task:run");
  const tasks = useQuery({
    queryKey: ["tasks", workspaceId],
    queryFn: () => api.tasks(workspaceId),
  });
  const [search, setSearch] = useKept(`tasks:search:${workspaceId}`, "");
  const [closed, setClosed] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem(CLOSED_KEY) ?? "{}") as Record<
        string,
        boolean
      >;
    } catch {
      return {};
    }
  });
  const [scheduling, setScheduling] = useState<RunSummaryDto | null>(null);
  const cancel = useMutation({
    mutationFn: (id: string) => api.cancelTask(id),
    onSuccess: () =>
      void qc.invalidateQueries({ queryKey: ["tasks", workspaceId] }),
  });
  const again = useMutation({
    mutationFn: async (t: RunSummaryDto) => {
      const full = await api.task(t.id);
      return api.startTask(workspaceId, t.taskTypeId, full.brief);
    },
    onSuccess: (run) => {
      void qc.invalidateQueries({ queryKey: ["tasks", workspaceId] });
      void navigate({ to: `/workspaces/${workspaceId}/tasks/${run.id}` });
    },
  });

  const open = (id: string) =>
    void navigate({ to: `/workspaces/${workspaceId}/tasks/${id}` });
  const menuFor = (t: RunSummaryDto): { title: string; items: MenuItem[] } => {
    const active =
      t.status === "running" || t.status === "queued" || t.status === "waiting";
    return {
      title: t.title,
      items: [
        { label: "Quick view", onSelect: () => open(t.id), hint: "Enter" },
        {
          label: "Open the full trace",
          to: `/workspaces/${workspaceId}/tasks/${t.id}/trace`,
        },
        ...(canRun
          ? [
              {
                label: "Run again with the same brief",
                onSelect: () => again.mutate(t),
                divider: true,
              },
              {
                label: "Repeat on a schedule…",
                onSelect: () => setScheduling(t),
              },
            ]
          : []),
        {
          label: "Copy link",
          onSelect: () =>
            void navigator.clipboard.writeText(
              `${location.origin}/workspaces/${workspaceId}/tasks/${t.id}`,
            ),
          divider: true,
        },
        ...(active && canRun
          ? [
              {
                label: "Cancel task",
                onSelect: () => cancel.mutate(t.id),
                danger: true,
              },
            ]
          : []),
      ],
    };
  };
  const ctx = useContextMenu(menuFor);

  if (!ws.data) return null;
  const q = search.trim().toLowerCase();
  const all = (tasks.data ?? []).filter(
    (t) => !q || t.title.toLowerCase().includes(q),
  );
  const toggle = (key: string) =>
    setClosed((c) => {
      const next = { ...c, [key]: !c[key] };
      localStorage.setItem(CLOSED_KEY, JSON.stringify(next));
      return next;
    });

  return (
    <main className="flex w-full max-w-[1040px] flex-col gap-8 px-4 py-6 md:px-8">
      <NewTaskCard ws={ws.data} />

      {(tasks.data?.length ?? 0) > 0 ? (
        <div className="-mb-4 flex items-center justify-end">
          <label htmlFor="task-search" className="sr-only">
            Search tasks
          </label>
          <input
            id="task-search"
            type="search"
            placeholder="Search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-8 w-[220px] rounded-lg border border-line bg-surface px-3 text-[13px] text-ink transition-colors placeholder:text-muted hover:border-line-strong focus:border-accent-ink focus:outline-none"
          />
        </div>
      ) : null}

      {GROUPS.map((g) => {
        const rows = all.filter((t) => g.match(t.status));
        if (!rows.length) return null;
        if (g.key === "waiting")
          rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        const isClosed = !!closed[g.key];
        return (
          <section
            key={g.key}
            aria-labelledby={`grp-${g.key}`}
            className="flex flex-col gap-2"
          >
            <button
              type="button"
              onClick={() => toggle(g.key)}
              aria-expanded={!isClosed}
              className="flex items-baseline gap-2 rounded-md px-1 text-left text-ink transition-colors hover:text-ink"
            >
              <h2 id={`grp-${g.key}`} className="m-0 text-sm font-medium">
                {g.title}
              </h2>
              <span className="font-mono text-xs text-muted">
                {rows.length}
              </span>
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.5}
                aria-hidden
                className={cx(
                  "self-center text-muted transition-transform",
                  isClosed && "-rotate-90",
                )}
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
              <span className="flex-1" />
              {g.note && !isClosed ? (
                <span className="text-[13px] text-muted">{g.note}</span>
              ) : null}
            </button>
            {!isClosed ? (
              <ul className="m-0 list-none overflow-hidden rounded-xl border border-line bg-surface p-0">
                {rows.map((t, i) => {
                  const sub = subline(t);
                  const selected = t.id === taskId;
                  const m = menuFor(t);
                  return (
                    <li
                      key={t.id}
                      {...ctx.bind(t)}
                      className={cx(
                        "grid min-h-[60px] grid-cols-[16px_minmax(0,1fr)_auto_72px_96px] items-center gap-4 px-4 transition-colors hover:bg-surface-2 max-md:grid-cols-[16px_minmax(0,1fr)_auto]",
                        i > 0 && "border-t border-line-soft",
                        selected && "!bg-selected",
                      )}
                    >
                      <StatusPill status={t.status} iconOnly />
                      <Link
                        to={`/workspaces/${workspaceId}/tasks/${t.id}`}
                        aria-current={selected ? "true" : undefined}
                        className="flex min-w-0 flex-col gap-0.5 py-3 text-ink no-underline hover:text-ink"
                      >
                        <span className="truncate">{t.title}</span>
                        <span
                          className={cx(
                            "truncate text-[13px]",
                            sub.bad ? "text-bad" : "text-muted",
                          )}
                        >
                          {sub.text}
                        </span>
                      </Link>
                      <HoverCard
                        card={<RailCard t={t} />}
                        width={280}
                        focusable
                        className="max-md:hidden"
                      >
                        <span className="block py-2">
                          <StepRail segs={railOf(t)} />
                        </span>
                      </HoverCard>
                      <HoverCard
                        card={<CostCard t={t} />}
                        width={260}
                        align="end"
                        focusable
                        className="text-right max-md:hidden"
                      >
                        <span className="font-mono text-xs text-ink-2">
                          {money(t.costUsd)}
                        </span>
                      </HoverCard>
                      <span className="flex items-center justify-end gap-1">
                        {t.status === "waiting" ? (
                          <Link
                            to={`/workspaces/${workspaceId}/tasks/${t.id}`}
                            className="press flex h-8 items-center rounded-lg border border-line bg-raised px-3 max-md:hidden text-[13px] text-ink no-underline transition-[background-color,border-color,transform] hover:border-line-strong hover:bg-raised-2 hover:text-ink"
                          >
                            Review
                          </Link>
                        ) : (
                          <span
                            className="font-mono text-xs text-muted max-md:hidden"
                            title={fullDate(t.createdAt)}
                          >
                            {clock(t.createdAt)}
                          </span>
                        )}
                        <MoreButton
                          items={m.items}
                          title={m.title}
                          label={`More for ${t.title}`}
                        />
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </section>
        );
      })}

      {all.length === 0 ? (
        <Empty title={tasks.data?.length ? "No tasks match" : "No tasks yet"}>
          {tasks.data?.length
            ? "Try other words."
            : "Start one above. It shows here while it runs."}
        </Empty>
      ) : null}
      {ctx.menu}

      <Drawer
        open={!!taskId}
        onClose={() => void navigate({ to: `/workspaces/${workspaceId}` })}
        label="Task details"
        width={520}
      >
        {taskId ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex justify-end px-4 pt-4">
              <CloseButton
                onClick={() =>
                  void navigate({ to: `/workspaces/${workspaceId}` })
                }
                label="Close task details"
              />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-6">
              <TaskPanel key={taskId} taskId={taskId} />
            </div>
          </div>
        ) : null}
      </Drawer>
      <ScheduleDialog
        task={scheduling}
        workspace={ws.data}
        onClose={() => setScheduling(null)}
      />
    </main>
  );
}
