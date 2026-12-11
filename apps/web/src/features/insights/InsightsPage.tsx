import type {
  AuditEntryDto,
  UsageInsightsDto,
  UsageSliceDto,
} from "@conclave/contract";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { api } from "../../lib/api";
import { useCan } from "../../lib/auth";
import { duration, money, plural } from "../../lib/format";
import { initials, moduleLook } from "../../lib/palette";
import { ExecutionMap } from "./ExecutionMap";
import { markFor } from "../../shell/Sidebar";
import {
  Mark,
  markForModule,
  WorkspaceMark,
  type MarkName,
} from "../../ui/marks";
import {
  Loader,
  Button,
  Card,
  cx,
  Empty,
  ErrorNote,
  PageHeader,
  SectionTitle,
  Segmented,
  Tile,
} from "../../ui";
import { useKept } from "../../lib/kept";

type Period = "7" | "30" | "90";
type Tab = "spend" | "map" | "audit";

const SOURCE_LABEL: Record<
  string,
  { label: string; help: string; exact: boolean }
> = {
  metered: {
    label: "Metered",
    help: "counted by Conclave from the provider's token usage",
    exact: true,
  },
  reported: {
    label: "Reported",
    help: "the outside system said what it cost",
    exact: true,
  },
  reconciled: {
    label: "Reconciled",
    help: "corrected against the provider's bill",
    exact: true,
  },
  estimated: {
    label: "Estimated",
    help: "from the prices set on the connection",
    exact: false,
  },
};

function Stat({
  label,
  value,
  sub,
  tone,
  mark,
  children,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "bad" | "good";
  mark: MarkName;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex min-w-[180px] flex-1 flex-col gap-1.5 px-5 py-4">
      <span className="flex items-center gap-2 text-[13px] text-ink-2">
        <Mark name={mark} size={16} className="text-muted" />
        {label}
      </span>
      <span className="font-mono text-[22px] leading-8 text-ink">{value}</span>
      {children}
      {sub ? (
        <span
          className={cx(
            "text-xs",
            tone === "bad"
              ? "text-bad"
              : tone === "good"
                ? "text-good"
                : "text-muted",
          )}
        >
          {sub}
        </span>
      ) : null}
    </div>
  );
}

/** A thin bar split into parts, each in its own colour: shares at a glance. */
function SplitBar({
  parts,
  label,
}: {
  parts: { value: number; className: string }[];
  label: string;
}) {
  const shown = parts.filter((p) => p.value > 0);
  return (
    <span
      className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full bg-line-strong"
      role="img"
      aria-label={label}
    >
      {shown.map((p, i) => (
        <span
          key={i}
          className={cx("h-full", p.className)}
          style={{ flexGrow: p.value }}
        />
      ))}
    </span>
  );
}

const dayLabel = (day: string, long = false) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(
    [],
    long
      ? { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }
      : { month: "short", day: "numeric", timeZone: "UTC" },
  );

/** Spend per day as a line: one series, one colour, no legend. Hovering a day reads it out beside the cursor. */
function DailyChart({
  data,
  days,
}: {
  data: UsageInsightsDto["daily"];
  days: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useKept("insights:as-table", false);
  const max = Math.max(...data.map((d) => d.costUsd), 0);
  const top = max > 0 ? max * 1.15 : 1;
  const W = 720;
  const H = 168;
  const n = Math.max(1, data.length - 1);
  const x = (i: number) => (i / n) * W;
  const y = (v: number) => H - (v / top) * H;
  const line = data
    .map(
      (d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d.costUsd).toFixed(1)}`,
    )
    .join(" ");
  const area = `${line} L${W},${H} L0,${H} Z`;
  const shown = hover === null ? null : data[hover]!;
  const marks = [0, Math.floor((data.length - 1) / 2), data.length - 1];
  const total = data.reduce((t, d) => t + d.costUsd, 0);
  return (
    <section className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="m-0 text-sm font-medium">Spend per day</h2>
        <span className="text-[13px] text-muted">
          last {days} days ·{" "}
          <span className="font-mono text-xs">{money(total)}</span> in all
        </span>
        <span className="flex-1" />
        <button
          type="button"
          className="h-8 rounded-lg px-2 text-[13px] text-accent-ink transition-colors hover:bg-raised hover:text-ink"
          aria-pressed={table}
          onClick={() => setTable((t) => !t)}
        >
          {table ? "Show chart" : "Show as table"}
        </button>
      </div>
      {table ? (
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="py-1.5 font-normal">Day</th>
              <th className="py-1.5 text-right font-normal">Spend</th>
              <th className="py-1.5 text-right font-normal">Calls</th>
            </tr>
          </thead>
          <tbody>
            {[...data].reverse().map((d) => (
              <tr key={d.day} className="border-t border-line-soft">
                <td className="py-1.5 text-ink-2">{dayLabel(d.day, true)}</td>
                <td className="py-1.5 text-right font-mono text-xs">
                  {money(d.costUsd)}
                </td>
                <td className="py-1.5 text-right font-mono text-xs">
                  {d.calls}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div>
          <div
            className="relative h-[168px]"
            role="img"
            aria-label={`Spend per day over ${data.length} days. Highest day ${money(max)}. Use "Show as table" for each value.`}
            onMouseLeave={() => setHover(null)}
            onMouseMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setHover(
                Math.max(
                  0,
                  Math.min(
                    data.length - 1,
                    Math.round(((e.clientX - r.left) / r.width) * n),
                  ),
                ),
              );
            }}
          >
            <svg
              viewBox={`0 0 ${W} ${H}`}
              preserveAspectRatio="none"
              className="absolute inset-0 h-full w-full overflow-visible"
              aria-hidden
            >
              {[0.25, 0.5, 0.75].map((f) => (
                <line
                  key={f}
                  x1={0}
                  x2={W}
                  y1={H * f}
                  y2={H * f}
                  stroke="var(--line-soft)"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              <line
                x1={0}
                x2={W}
                y1={H}
                y2={H}
                stroke="var(--line)"
                vectorEffect="non-scaling-stroke"
              />
              <path d={area} fill="var(--chart)" opacity={0.12} />
              <path
                d={line}
                fill="none"
                stroke="var(--chart)"
                strokeWidth={1.5}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
              {hover !== null ? (
                <line
                  x1={x(hover)}
                  x2={x(hover)}
                  y1={0}
                  y2={H}
                  stroke="var(--line-strong)"
                  vectorEffect="non-scaling-stroke"
                />
              ) : null}
            </svg>
            {shown && hover !== null ? (
              <>
                <span
                  className="pointer-events-none absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface bg-chart"
                  style={{
                    left: `${(hover / n) * 100}%`,
                    top: `${(y(shown.costUsd) / H) * 100}%`,
                  }}
                  aria-hidden
                />
                <span
                  className="pointer-events-none absolute top-0 z-10 flex min-w-[148px] flex-col gap-1 rounded-lg border border-line-strong bg-raised px-3 py-2 text-xs text-ink-2 shadow-[var(--shadow-float)]"
                  style={
                    hover / n > 0.6
                      ? { right: `calc(${100 - (hover / n) * 100}% + 12px)` }
                      : { left: `calc(${(hover / n) * 100}% + 12px)` }
                  }
                  aria-live="polite"
                >
                  <span className="text-ink">{dayLabel(shown.day, true)}</span>
                  <span className="flex justify-between gap-4">
                    Spend{" "}
                    <span className="font-mono text-ink">
                      {money(shown.costUsd)}
                    </span>
                  </span>
                  <span className="flex justify-between gap-4">
                    Calls{" "}
                    <span className="font-mono text-ink">{shown.calls}</span>
                  </span>
                </span>
              </>
            ) : null}
          </div>
          <div className="relative mt-2 h-4 text-xs text-muted" aria-hidden>
            {marks.map((i, k) => (
              <span
                key={i}
                className="absolute whitespace-nowrap"
                style={
                  k === 0
                    ? { left: 0 }
                    : k === 2
                      ? { right: 0 }
                      : { left: "50%", transform: "translateX(-50%)" }
                }
              >
                {dayLabel(data[i]!.day)}
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

/** A ranked list with a proportional bar: magnitude in one hue, the name carries identity. */
function Breakdown({
  title,
  rows,
  empty,
  tile,
  to,
}: {
  title: string;
  rows: UsageSliceDto[];
  empty: string;
  tile: (r: UsageSliceDto) => React.ReactNode;
  to?: (r: UsageSliceDto) => string | null;
}) {
  const max = Math.max(...rows.map((r) => r.costUsd), 0);
  const maxCalls = Math.max(...rows.map((r) => r.calls), 1);
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-5">
      <h2 className="m-0 text-sm font-medium">{title}</h2>
      {rows.length ? (
        <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
          {rows.map((r) => {
            const href = to?.(r);
            // With no spend at all (free or local models), rank by calls instead.
            const share = max > 0 ? r.costUsd / max : r.calls / maxCalls;
            return (
              <li key={r.id} className="flex items-center gap-2.5 text-[13px]">
                {tile(r)}
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex items-baseline gap-2">
                    {href ? (
                      <Link
                        to={href}
                        className="min-w-0 truncate text-ink no-underline transition-colors hover:text-accent-ink"
                      >
                        {r.name}
                      </Link>
                    ) : (
                      <span className="min-w-0 truncate text-ink">
                        {r.name}
                      </span>
                    )}
                    {r.detail ? (
                      <span className="hidden min-w-0 truncate text-xs text-muted sm:inline">
                        {r.detail}
                      </span>
                    ) : null}
                    <span className="flex-1" />
                    <span className="shrink-0 font-mono text-xs text-ink">
                      {money(r.costUsd)}
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span
                      className="h-1 flex-1 overflow-hidden rounded-sm bg-line-soft"
                      aria-hidden
                    >
                      <span
                        className="block h-full rounded-sm bg-chart"
                        style={{ width: `${Math.max(1.5, share * 100)}%` }}
                      />
                    </span>
                    <span className="w-[72px] shrink-0 text-right font-mono text-xs text-muted">
                      {plural(r.calls, "call")}
                    </span>
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="m-0 text-[13px] text-muted">{empty}</p>
      )}
    </section>
  );
}

function Spend({ days }: { days: number }) {
  const usage = useQuery({
    queryKey: ["usage", days],
    queryFn: () => api.usage(days),
  });
  if (usage.isLoading)
    return (
      <p className="flex items-center gap-2 text-muted">
        <Loader size={14} />
        Loading…
      </p>
    );
  if (usage.error || !usage.data)
    return <ErrorNote error={usage.error ?? new Error("Could not load.")} />;
  const u = usage.data;
  if (u.totals.calls === 0 && u.totals.tasks === 0) {
    return (
      <Empty title={`Nothing ran in the last ${days} days`}>
        Run a task, and its spend, calls and failures show here, across every
        workspace you can see.
      </Empty>
    );
  }
  const delta =
    u.previous.costUsd > 0
      ? (u.totals.costUsd - u.previous.costUsd) / u.previous.costUsd
      : null;
  const exact = u.bySource
    .filter((s) => SOURCE_LABEL[s.source]?.exact)
    .reduce((n, s) => n + s.costUsd, 0);
  const exactShare =
    u.totals.costUsd > 0 ? Math.round((exact / u.totals.costUsd) * 100) : null;
  const finished = u.totals.tasksDone + u.totals.tasksFailed;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap divide-x divide-line-soft rounded-xl border border-line bg-surface">
        <Stat
          mark="budget"
          label={`Spent in ${days} days`}
          value={money(u.totals.costUsd)}
          sub={
            delta === null
              ? "Nothing in the period before"
              : `${delta >= 0 ? "Up" : "Down"} ${Math.abs(Math.round(delta * 100))}% on the ${days} days before`
          }
        />
        <Stat
          mark="api"
          label="Calls to systems"
          value={u.totals.calls.toLocaleString()}
          sub={`${(u.totals.inputTokens + u.totals.outputTokens).toLocaleString()} tokens`}
        />
        <Stat
          mark="workflow"
          label="Tasks"
          value={u.totals.tasks.toLocaleString()}
          sub={
            u.totals.tasksFailed
              ? `${u.totals.tasksFailed} of ${finished} finished ones failed`
              : finished
                ? "None failed"
                : "None finished yet"
          }
          {...(u.totals.tasksFailed ? { tone: "bad" as const } : {})}
        >
          <SplitBar
            label={`${u.totals.tasksDone} done, ${u.totals.tasksFailed} failed, ${Math.max(0, u.totals.tasks - finished)} not finished`}
            parts={[
              { value: u.totals.tasksDone, className: "bg-chart" },
              { value: u.totals.tasksFailed, className: "bg-bad" },
              {
                value: Math.max(0, u.totals.tasks - finished),
                className: "bg-line-strong",
              },
            ]}
          />
        </Stat>
        <Stat
          mark="search"
          label="How exact the costs are"
          value={exactShare === null ? "—" : `${exactShare}%`}
          sub={
            exactShare === null
              ? "Nothing was charged"
              : exactShare === 100
                ? "All measured"
                : "Measured; the rest estimated"
          }
        >
          {exactShare !== null ? (
            <SplitBar
              label={`${exactShare}% measured`}
              parts={[
                { value: exactShare, className: "bg-chart" },
                { value: 100 - exactShare, className: "bg-warn-strong" },
              ]}
            />
          ) : null}
        </Stat>
      </div>

      <DailyChart data={u.daily} days={days} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Breakdown
          title="By workspace"
          rows={u.byWorkspace}
          empty="No spend yet."
          to={(r) => `/workspaces/${r.id}`}
          tile={(r) => <WorkspaceMark color={markFor(r.id)} />}
        />
        <Breakdown
          title="By connection"
          rows={u.byConnection}
          empty="No spend yet."
          tile={(r) => {
            const look = moduleLook(r.detail ?? "", r.name);
            return (
              <Tile
                text={look.short}
                palette={look.palette}
                mark={look.mark}
                size={30}
              />
            );
          }}
        />
        <Breakdown
          title="By model or tool"
          rows={u.byModel}
          empty="No spend yet."
          tile={(r) => (
            <Tile
              text={initials(r.name)}
              palette="grey"
              mark={markForModule(r.detail ?? "", r.name)}
              size={30}
            />
          )}
        />

        <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-5">
          <h2 className="m-0 text-sm font-medium">
            Where the cost figures come from
          </h2>
          {u.bySource.length ? (
            <>
              <SplitBar
                label="Cost by where its figure comes from"
                parts={u.bySource.map((s, i) => ({
                  value: s.costUsd || s.calls,
                  className: SOURCE_LABEL[s.source]?.exact
                    ? i % 2
                      ? "bg-accent-ink"
                      : "bg-chart"
                    : "bg-warn-strong",
                }))}
              />
              <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[13px]">
                {u.bySource.map((s, i) => {
                  const info = SOURCE_LABEL[s.source] ?? {
                    label: s.source,
                    help: "",
                    exact: false,
                  };
                  return (
                    <li
                      key={s.source}
                      className="flex items-center gap-2.5"
                      title={info.help}
                    >
                      <span
                        className={cx(
                          "h-2 w-2 shrink-0 rounded-[2px]",
                          info.exact
                            ? i % 2
                              ? "bg-accent-ink"
                              : "bg-chart"
                            : "bg-warn-strong",
                        )}
                        aria-hidden
                      />
                      <span
                        className={cx(
                          "min-w-0 flex-1",
                          info.exact ? "text-ink" : "text-warn-ink",
                        )}
                      >
                        {info.label}
                      </span>
                      <span className="font-mono text-xs text-muted">
                        {plural(s.calls, "call")}
                      </span>
                      <span className="w-20 text-right font-mono text-xs text-ink">
                        {money(s.costUsd)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <p className="m-0 text-[13px] text-muted">No spend yet.</p>
          )}
        </section>
      </div>

      <section className="flex flex-col gap-3" aria-label="Reliability">
        <SectionTitle>Reliability by connection</SectionTitle>
        {u.health.length ? (
          <div
            className="overflow-x-auto rounded-xl border border-line bg-surface"
            tabIndex={0}
            role="region"
            aria-label="Reliability by connection, as a table"
          >
            <table className="w-full min-w-[640px] border-collapse text-[13px]">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="px-4 py-3 font-normal">Connection</th>
                  <th className="px-2 py-3 text-right font-normal">Calls</th>
                  <th className="px-2 py-3 text-right font-normal">Failed</th>
                  <th className="px-2 py-3 text-right font-normal">
                    Failure rate
                  </th>
                  <th className="px-2 py-3 text-right font-normal">Retries</th>
                  <th className="px-4 py-3 text-right font-normal">
                    Average time
                  </th>
                </tr>
              </thead>
              <tbody>
                {u.health.map((h) => {
                  const rate = h.calls ? h.failures / h.calls : 0;
                  return (
                    <tr
                      key={h.connectionId}
                      className="border-t border-line-soft"
                    >
                      <td className="px-4 py-3">
                        <span
                          className="flex items-center gap-2.5"
                          title={h.moduleId}
                        >
                          {(() => {
                            const look = moduleLook(
                              h.moduleId,
                              h.connectionName,
                            );
                            return (
                              <Tile
                                text={look.short}
                                palette={look.palette}
                                mark={look.mark}
                                size={30}
                              />
                            );
                          })()}
                          <span className="text-ink">{h.connectionName}</span>
                        </span>
                      </td>
                      <td className="px-2 py-3 text-right font-mono text-xs">
                        {h.calls}
                      </td>
                      <td className="px-2 py-3 text-right font-mono text-xs">
                        {h.failures}
                      </td>
                      <td className="px-2 py-3 text-right">
                        <span className="inline-flex items-center justify-end gap-2">
                          <span
                            className="h-1 w-12 overflow-hidden rounded-full bg-line-strong"
                            aria-hidden
                          >
                            <span
                              className={cx(
                                "block h-full rounded-full",
                                rate >= 0.2 ? "bg-bad" : "bg-warn-strong",
                              )}
                              style={{
                                width: `${h.failures ? Math.max(6, rate * 100) : 0}%`,
                              }}
                            />
                          </span>
                          {h.failures ? (
                            <span
                              className={cx(
                                "w-8 font-mono text-xs",
                                rate >= 0.2 ? "text-bad" : "text-warn-ink",
                              )}
                            >
                              {Math.max(1, Math.round(rate * 100))}%
                            </span>
                          ) : (
                            <span className="w-8 font-mono text-xs text-muted">
                              0%
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="px-2 py-3 text-right font-mono text-xs">
                        {h.retries}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-muted">
                        {h.avgLatencyMs === null
                          ? "—"
                          : duration(h.avgLatencyMs)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="m-0 text-[13px] text-muted">No calls yet.</p>
        )}
        <p className="m-0 text-xs text-muted">
          Every attempt counts, so a connection that needed retries shows here
          even when its tasks ended well.
        </p>
      </section>
    </div>
  );
}

const AREAS = [
  { value: "", label: "Everything" },
  { value: "task", label: "Tasks" },
  { value: "approval", label: "Approvals" },
  { value: "connection", label: "Connections" },
  { value: "workspace", label: "Workspaces" },
  { value: "member", label: "Members" },
  { value: "token", label: "Tokens" },
  { value: "user", label: "Sign-ins" },
];

/** The mark of each area of the audit trail. */
const AUDIT_MARK: Record<string, MarkName> = {
  task: "workflow",
  approval: "approval",
  connection: "api",
  workspace: "workspace",
  role: "agent",
  task_type: "workflow",
  member: "agent",
  invite: "channel",
  token: "terminal",
  user: "agent",
  device: "device",
  org: "module",
  instance: "module",
};

/** Plain words for what happened. Unknown actions still read sensibly. */
const ACTIONS: Record<string, string> = {
  "task.started": "started the task",
  "task.cancelled": "cancelled the task",
  "approval.approve": "approved",
  "approval.reject": "rejected",
  "approval.changes": "asked for changes to",
  "connection.created": "added the connection",
  "connection.updated": "changed the connection",
  "connection.deleted": "removed a connection",
  "connection.disabled": "turned off the connection",
  "connection.enabled": "turned on the connection",
  "workspace.created": "created the workspace",
  "workspace.exported": "exported the workspace",
  "workspace.role_override": "changed someone's role in",
  "role.assigned": "chose a node for a role in",
  "role.created": "added a role to",
  "role.updated": "changed a role in",
  "role.deleted": "removed a role from",
  "task_type.created": "added a workflow to",
  "task_type.updated": "changed a workflow in",
  "task_type.deleted": "removed a workflow from",
  "member.role_changed": "changed the role of",
  "member.removed": "removed the member",
  "invite.created": "created an invite",
  "invite.revoked": "revoked an invite",
  "invite.accepted": "joined with an invite",
  "token.created": "created an access token",
  "token.revoked": "revoked an access token",
  "user.sign_in": "signed in",
  "user.password_changed": "changed their password",
  "device.paired": "paired a device",
  "device.pairing_claimed": "started pairing a device",
  "device.removed": "removed a device",
  "org.created": "created the organisation",
  "instance.setup": "set up this instance",
};
const SELF = new Set([
  "user.sign_in",
  "user.password_changed",
  "instance.setup",
  "invite.accepted",
]);

function detailText(e: AuditEntryDto): string {
  const d = e.detail;
  const parts: string[] = [];
  if (typeof d.from === "string" && typeof d.to === "string")
    parts.push(`${d.from} → ${d.to}`);
  for (const key of [
    "role",
    "key",
    "taskType",
    "module",
    "template",
    "method",
    "name",
    "email",
  ]) {
    if (key === "role" && typeof d.from === "string") continue;
    if (typeof d[key] === "string" && d[key])
      parts.push(
        `${key === "taskType" ? "workflow" : key}: ${d[key] as string}`,
      );
  }
  if (Array.isArray(d.scopes)) parts.push(`scopes: ${d.scopes.join(", ")}`);
  return parts.join(" · ");
}

function Audit() {
  const [area, setArea] = useKept("insights:audit-area", "");
  const audit = useInfiniteQuery({
    queryKey: ["audit", area],
    queryFn: ({ pageParam }) =>
      api.audit({
        ...(area ? { area } : {}),
        ...(pageParam ? { before: pageParam } : {}),
      }),
    initialPageParam: "",
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const entries = audit.data?.pages.flatMap((p) => p.entries) ?? [];
  return (
    <div className="flex flex-col gap-4">
      <Segmented
        label="Filter the audit trail"
        value={area}
        onChange={setArea}
        options={AREAS}
      />
      <ErrorNote error={audit.error} />
      {audit.isLoading ? (
        <p className="flex items-center gap-2 text-muted">
          <Loader size={14} />
          Loading…
        </p>
      ) : null}
      {entries.length ? (
        <Card className="overflow-hidden">
          <ol className="m-0 list-none p-0">
            {entries.map((e) => {
              const extra = detailText(e);
              return (
                <li
                  key={e.id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-t border-line-soft px-4 py-2.5 text-[13px] first:border-t-0"
                  title={e.action}
                >
                  <Mark
                    name={AUDIT_MARK[e.action.split(".")[0] ?? ""] ?? "module"}
                    size={16}
                    className="shrink-0 text-muted"
                  />
                  <span className="min-w-0 flex-1 basis-[280px]">
                    <strong>{e.actor?.name ?? "Someone"}</strong>{" "}
                    {ACTIONS[e.action] ?? e.action.replace(/[._]/g, " ")}
                    {e.targetName && !SELF.has(e.action) ? (
                      <strong> {e.targetName}</strong>
                    ) : null}
                    {extra ? (
                      <span className="text-muted"> · {extra}</span>
                    ) : null}
                  </span>
                  <time
                    dateTime={e.at}
                    className="w-[150px] shrink-0 text-right font-mono text-xs text-muted"
                  >
                    {new Date(e.at).toLocaleString([], {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </time>
                </li>
              );
            })}
          </ol>
        </Card>
      ) : audit.isLoading ? null : (
        <Empty title="Nothing recorded here yet">
          Sign-ins, task starts, approvals and every change to connections,
          workspaces and members are kept here.
        </Empty>
      )}
      {audit.hasNextPage ? (
        <Button
          className="self-center"
          disabled={audit.isFetchingNextPage}
          onClick={() => void audit.fetchNextPage()}
        >
          {audit.isFetchingNextPage ? "Loading…" : "Show older"}
        </Button>
      ) : null}
    </div>
  );
}

/** Spend, reliability and the audit trail across every workspace: the control plane's view of itself. */
export function InsightsPage() {
  const canAudit = useCan("org:manage");
  const [tab, setTab] = useKept<Tab>("insights:tab", "spend");
  const [period, setPeriod] = useKept<Period>("insights:period", "30");
  return (
    <main className="mx-auto flex w-full max-w-[1180px] flex-col gap-5 px-4 py-6 md:px-8 md:py-8">
      <PageHeader
        title="Insights"
        subtitle="What every connected system did and cost, across all your workspaces."
        actions={
          tab !== "audit" ? (
            <Segmented
              label="Period"
              value={period}
              onChange={setPeriod}
              options={[
                { value: "7", label: "7 days" },
                { value: "30", label: "30 days" },
                { value: "90", label: "90 days" },
              ]}
            />
          ) : null
        }
      />
      {
        <div
          role="tablist"
          aria-label="Insights sections"
          className="no-scrollbar flex gap-6 overflow-x-auto overflow-y-hidden border-b border-line whitespace-nowrap"
        >
          {(
            [
              ["spend", "Spend and reliability"],
              ["map", "Map"],
              ...(canAudit ? ([["audit", "Audit trail"]] as const) : []),
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              onClick={() => setTab(value)}
              className={cx(
                "-mb-px border-b-2 px-0.5 py-2.5 text-sm",
                tab === value
                  ? "border-chart text-ink"
                  : "border-transparent text-ink-2 hover:text-ink",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      }
      {tab === "spend" ? (
        <Spend days={Number(period)} />
      ) : tab === "map" ? (
        <ExecutionMap days={Number(period)} />
      ) : (
        <Audit />
      )}
    </main>
  );
}
