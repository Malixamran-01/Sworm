import type { ExecutionMapDto, SpanSystem } from "@conclave/contract";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { api } from "../../lib/api";
import { money, plural } from "../../lib/format";
import { Loader, Card, Empty, ErrorNote, SectionTitle } from "../../ui";

/** The same colour per kind of system as the trace, in the same fixed order. */
const SYSTEM: Partial<Record<SpanSystem, { label: string; color: string }>> = {
  model: { label: "Models", color: "var(--series-1)" },
  tool: { label: "Tools", color: "var(--series-2)" },
  agent: { label: "Agents", color: "var(--series-3)" },
  workflow: { label: "Workflow engines", color: "var(--series-4)" },
  knowledge: { label: "Knowledge", color: "var(--series-6)" },
};
const colorOf = (s: SpanSystem) => SYSTEM[s]?.color ?? "var(--series-none)";

const W = 900;
const ROW = 58;
const TOP = 34;
const LEFT = 250;
const RIGHT = W - 250;

/**
 * What really ran, drawn: workspaces on the left, the connections they called
 * on the right. A line is as thick as the number of calls. Dashed arcs are
 * work one workspace handed to another.
 */
function Graph({ map }: { map: ExecutionMapDto }) {
  const [focus, setFocus] = useState<string | null>(null);
  const wsY = new Map(map.workspaces.map((w, i) => [w.id, TOP + i * ROW + 18]));
  const connY = new Map(
    map.connections.map((c, i) => [c.id, TOP + i * ROW + 18]),
  );
  const height =
    TOP + Math.max(map.workspaces.length, map.connections.length, 1) * ROW + 6;
  const most = Math.max(...map.calls.map((c) => c.calls), 1);
  const systemOf = new Map(map.connections.map((c) => [c.id, c.system]));
  const lit = (ids: string[]) => focus === null || ids.includes(focus);
  const cut = (s: string, n: number) =>
    s.length > n ? `${s.slice(0, n - 1)}…` : s;
  const summary = `${plural(map.workspaces.length, "workspace")} made ${map.calls.reduce((n, c) => n + c.calls, 0)} calls to ${plural(map.connections.length, "connection")}. The table below has every number.`;

  return (
    <svg
      viewBox={`0 0 ${W} ${height}`}
      role="img"
      aria-label={summary}
      className="h-auto w-full"
      onMouseLeave={() => setFocus(null)}
    >
      <text x={LEFT} y={14} textAnchor="end" fontSize="12" fill="var(--muted)">
        Workspaces
      </text>
      <text x={RIGHT} y={14} fontSize="12" fill="var(--muted)">
        Connections they called
      </text>

      {/* Work handed from one workspace to another: arcs that bulge to the left. */}
      {map.handoffs
        .filter(
          (h) =>
            h.fromWorkspaceId !== h.toWorkspaceId &&
            wsY.has(h.fromWorkspaceId) &&
            wsY.has(h.toWorkspaceId),
        )
        .map((h) => {
          const y1 = wsY.get(h.fromWorkspaceId)!;
          const y2 = wsY.get(h.toWorkspaceId)!;
          const bulge = 26 + Math.min(60, Math.abs(y2 - y1) / 3);
          return (
            <g
              key={`${h.fromWorkspaceId}-${h.toWorkspaceId}`}
              opacity={lit([h.fromWorkspaceId, h.toWorkspaceId]) ? 1 : 0.15}
            >
              <path
                d={`M 22 ${y1} C ${22 - bulge} ${y1}, ${22 - bulge} ${y2}, 22 ${y2}`}
                transform={`translate(${bulge - 6} 0)`}
                fill="none"
                stroke="var(--line-dashed)"
                strokeWidth="1.5"
                strokeDasharray="4 3"
              />
              <circle cx={16 + bulge} cy={y2} r="3" fill="var(--line-dashed)" />
            </g>
          );
        })}

      {map.calls.map((c) => {
        const y1 = wsY.get(c.workspaceId);
        const y2 = connY.get(c.connectionId);
        if (y1 === undefined || y2 === undefined) return null;
        const mid = (LEFT + RIGHT) / 2;
        return (
          <path
            key={`${c.workspaceId}-${c.connectionId}`}
            d={`M ${LEFT + 12} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${RIGHT - 12} ${y2}`}
            fill="none"
            stroke={
              c.failures
                ? "var(--bad)"
                : colorOf(systemOf.get(c.connectionId) ?? "logic")
            }
            strokeWidth={1.5 + (c.calls / most) * 9}
            strokeLinecap="round"
            opacity={lit([c.workspaceId, c.connectionId]) ? 0.6 : 0.08}
          >
            <title>{`${plural(c.calls, "call")}${c.failures ? `, ${c.failures} failed` : ""}, ${money(c.costUsd)}`}</title>
          </path>
        );
      })}

      {map.workspaces.map((w) => {
        const y = wsY.get(w.id)!;
        return (
          <g
            key={w.id}
            onMouseEnter={() => setFocus(w.id)}
            opacity={
              lit([
                w.id,
                ...map.calls
                  .filter((c) => c.workspaceId === w.id)
                  .map((c) => c.connectionId),
              ])
                ? 1
                : 0.35
            }
          >
            <rect
              x={LEFT - 190}
              y={y - 18}
              width="202"
              height="36"
              rx="9"
              fill="var(--surface)"
              stroke="var(--line-strong)"
            />
            <text
              x={LEFT - 180}
              y={y - 2}
              fontSize="13"
              fontWeight="600"
              fill="var(--ink)"
            >
              {cut(w.name, 24)}
            </text>
            <text x={LEFT - 180} y={y + 12} fontSize="11" fill="var(--muted)">
              {plural(w.tasks, "task")} · {money(w.costUsd)}
            </text>
          </g>
        );
      })}

      {map.connections.map((c) => {
        const y = connY.get(c.id)!;
        return (
          <g
            key={c.id}
            onMouseEnter={() => setFocus(c.id)}
            opacity={
              lit([
                c.id,
                ...map.calls
                  .filter((x) => x.connectionId === c.id)
                  .map((x) => x.workspaceId),
              ])
                ? 1
                : 0.35
            }
          >
            <rect
              x={RIGHT - 12}
              y={y - 18}
              width="202"
              height="36"
              rx="9"
              fill="var(--surface)"
              stroke="var(--line-strong)"
            />
            <rect
              x={RIGHT - 12}
              y={y - 18}
              width="6"
              height="36"
              rx="3"
              fill={colorOf(c.system)}
            />
            <text
              x={RIGHT + 4}
              y={y - 2}
              fontSize="13"
              fontWeight="600"
              fill="var(--ink)"
            >
              {cut(c.name, 23)}
            </text>
            <text x={RIGHT + 4} y={y + 12} fontSize="11" fill="var(--muted)">
              {plural(c.calls, "call")} · {money(c.costUsd)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function ExecutionMap({ days }: { days: number }) {
  const query = useQuery({
    queryKey: ["map", days],
    queryFn: () => api.executionMap(days),
  });
  if (query.isLoading)
    return (
      <p className="flex items-center gap-2 text-muted">
        <Loader size={14} />
        Loading…
      </p>
    );
  if (query.error || !query.data)
    return <ErrorNote error={query.error ?? new Error("Could not load.")} />;
  const map = query.data;
  if (!map.calls.length && !map.handoffs.length) {
    return (
      <Empty title={`Nothing ran in the last ${days} days`}>
        Run a task, and this shows which workspaces called which connections,
        and how much.
      </Empty>
    );
  }
  const ws = new Map(map.workspaces.map((w) => [w.id, w.name]));
  const conn = new Map(map.connections.map((c) => [c.id, c]));
  const systems = [...new Set(map.connections.map((c) => c.system))].filter(
    (s) => SYSTEM[s],
  );

  return (
    <div className="flex flex-col gap-4">
      <Card as="section" className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <SectionTitle>What called what</SectionTitle>
          <span className="flex-1" />
          <ul
            className="m-0 flex list-none flex-wrap gap-x-3 gap-y-1 p-0 text-xs text-ink-2"
            aria-label="Kinds of connection"
          >
            {systems.map((s) => (
              <li key={s} className="flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-sm"
                  style={{ background: SYSTEM[s]!.color }}
                  aria-hidden
                />
                {SYSTEM[s]!.label}
              </li>
            ))}
            {map.calls.some((c) => c.failures) ? (
              <li className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-bad" aria-hidden />
                Had failures
              </li>
            ) : null}
            {map.handoffs.some((h) => h.fromWorkspaceId !== h.toWorkspaceId) ? (
              <li className="flex items-center gap-1.5">
                <span
                  className="w-4 border-t-2 border-dashed border-line-dashed"
                  aria-hidden
                />
                Handed work on
              </li>
            ) : null}
          </ul>
        </div>
        {/* The drawing needs room; narrow screens get the table, which says the same. */}
        <div className="hidden sm:block">
          <Graph map={map} />
        </div>
        <p className="m-0 text-xs text-muted">
          Built from the steps that ran, not from how workspaces are set up. A
          thicker line is more calls. Point at a box to see only its lines.
        </p>
      </Card>

      <section className="flex flex-col gap-3" aria-label="Calls, as a table">
        <SectionTitle>Every line, as numbers</SectionTitle>
        <div
          className="overflow-x-auto rounded-[14px] border border-line bg-surface"
          tabIndex={0}
          role="region"
          aria-label="Calls between workspaces and connections"
        >
          <table className="w-full min-w-[620px] border-collapse text-[13px]">
            <thead>
              <tr className="bg-surface-2 text-left text-xs text-muted">
                <th className="px-4 py-3 font-semibold">Workspace</th>
                <th className="px-2 py-3 font-semibold">Called</th>
                <th className="px-2 py-3 text-right font-semibold">Calls</th>
                <th className="px-2 py-3 text-right font-semibold">Failed</th>
                <th className="px-4 py-3 text-right font-semibold">Cost</th>
              </tr>
            </thead>
            <tbody>
              {[...map.calls]
                .sort((a, b) => b.calls - a.calls)
                .map((c) => (
                  <tr
                    key={`${c.workspaceId}-${c.connectionId}`}
                    className="border-t border-line-soft"
                  >
                    <td className="px-4 py-2.5">
                      <Link
                        to={`/workspaces/${c.workspaceId}`}
                        className="font-semibold text-ink no-underline hover:underline"
                      >
                        {ws.get(c.workspaceId) ?? "A workspace"}
                      </Link>
                    </td>
                    <td className="px-2 py-2.5">
                      <span
                        className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm align-middle"
                        style={{
                          background: colorOf(
                            conn.get(c.connectionId)?.system ?? "logic",
                          ),
                        }}
                        aria-hidden
                      />
                      {conn.get(c.connectionId)?.name ?? "A connection"}
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums">
                      {c.calls}
                    </td>
                    <td
                      className={`px-2 py-2.5 text-right tabular-nums ${c.failures ? "font-semibold text-bad" : "text-muted"}`}
                    >
                      {c.failures}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {money(c.costUsd)}
                    </td>
                  </tr>
                ))}
              {map.handoffs.map((h) => (
                <tr
                  key={`h-${h.fromWorkspaceId}-${h.toWorkspaceId}`}
                  className="border-t border-line-soft"
                >
                  <td className="px-4 py-2.5 font-semibold">
                    {ws.get(h.fromWorkspaceId) ?? "A workspace"}
                  </td>
                  <td className="px-2 py-2.5 text-ink-2">
                    handed work to{" "}
                    {h.fromWorkspaceId === h.toWorkspaceId
                      ? "itself"
                      : (ws.get(h.toWorkspaceId) ?? "another workspace")}
                  </td>
                  <td className="px-2 py-2.5 text-right tabular-nums">
                    {plural(h.tasks, "sub-task")}
                  </td>
                  <td className="px-2 py-2.5" />
                  <td className="px-4 py-2.5" />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
