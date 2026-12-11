import type {
  TriggerCondition,
  TriggerDto,
  TriggerEventDto,
  TriggerOutcome,
  TriggerSchedule,
  TriggerSourceDto,
  TriggerTestDto,
  WorkspaceDetailDto,
} from "@conclave/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useState, type ReactElement } from "react";
import { api } from "../../../lib/api";
import { useWorkspaceCan } from "../../../lib/auth";
import { ago, clock } from "../../../lib/format";
import { useForgetKept, useKept } from "../../../lib/kept";
import {
  Button,
  Card,
  CloseButton,
  cx,
  Drawer,
  ErrorNote,
  Field,
  Input,
  MoreButton,
  Segmented,
  Select,
  useContextMenu,
  type MenuItem,
} from "../../../ui";
import {
  BoltIcon,
  ChatIcon,
  CheckIcon,
  ClockIcon,
  CloseIcon,
  CopyIcon,
  WarnIcon,
  WebhookIcon,
} from "../../../ui/icons";

type Kind = TriggerDto["kind"];

/** Reasons a loop guard gives, as opposed to something being broken. */
const GUARDED = /^(Held|Skipped a run|Sent by a task|Repeats what a task|Stopped a chain)/;

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

const KIND_ICON: Record<Kind, () => ReactElement> = {
  schedule: () => <ClockIcon />,
  webhook: () => <WebhookIcon />,
  event: () => <BoltIcon />,
};
const KIND_WORD: Record<Kind, string> = {
  schedule: "Schedule",
  webhook: "Webhook",
  event: "Event",
};

const OPS: { value: TriggerCondition["op"]; label: string }[] = [
  { value: "is", label: "is" },
  { value: "is_not", label: "is not" },
  { value: "contains", label: "contains" },
  { value: "not_contains", label: "does not contain" },
  { value: "starts_with", label: "starts with" },
  { value: "exists", label: "is there" },
  { value: "not_exists", label: "is not there" },
];

const OUTCOME: Record<TriggerOutcome, string> = {
  started: "Started a task",
  filtered: "Filtered out",
  skipped: "Skipped",
  held: "Held",
  failed: "Did not start",
};

function OutcomeMark({ outcome }: { outcome: TriggerOutcome }) {
  if (outcome === "started")
    return (
      <span className="text-good">
        <CheckIcon />
      </span>
    );
  if (outcome === "held")
    return (
      <span className="text-warn-ink">
        <ClockIcon />
      </span>
    );
  if (outcome === "failed")
    return (
      <span className="text-bad">
        <WarnIcon />
      </span>
    );
  return (
    <span className="text-muted">
      <CloseIcon />
    </span>
  );
}

function describe(t: TriggerDto): string {
  if (t.kind === "webhook") return "When its address is called";
  if (t.kind === "event") {
    const kinds = t.eventTypes.includes("*") ? "any event" : t.eventTypes.join(", ");
    return `When ${t.connectionName ?? "a connection"} sends ${kinds}${t.filter?.conditions.length ? `, if ${t.filter.conditions.length} condition${t.filter.conditions.length === 1 ? "" : "s"} hold` : ""}`;
  }
  const s = t.schedule;
  if (!s) return "";
  if (s.mode === "interval")
    return s.everyMinutes % 60 === 0
      ? `Every ${s.everyMinutes / 60 === 1 ? "hour" : `${s.everyMinutes / 60} hours`}`
      : `Every ${s.everyMinutes} minutes`;
  const days = s.days?.length ? s.days.map((d) => DAYS[d]).join(", ") : "Every day";
  return `${days} at ${s.at} (${s.timeZone})`;
}

/** Dotted paths in a sample event, for filter and brief suggestions. Lists are one field: a filter passes when one item does. */
function pathsOf(value: unknown, prefix = "", depth = 0, out: string[] = []): string[] {
  if (out.length >= 60) return out;
  if (value && typeof value === "object" && !Array.isArray(value) && depth < 5) {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) pathsOf(v, prefix ? `${prefix}.${k}` : k, depth + 1, out);
  } else if (prefix && value !== null && value !== undefined) out.push(prefix);
  return out;
}

const chip = (on: boolean) =>
  cx(
    "h-8 rounded-lg border px-3 text-[13px] transition-colors",
    on
      ? "border-accent-line bg-selected text-ink"
      : "border-line bg-raised text-ink-2 hover:border-line-strong hover:text-ink",
  );

// ------------------------------------------------------------- source

function SourceNote({ source }: { source: TriggerSourceDto }) {
  const [copied, setCopied] = useState(false);
  const register = useMutation({ mutationFn: () => api.registerTriggerSource(source.connectionId) });
  if (source.receiveMode === "poll")
    return <p className="m-0 text-xs text-muted">Checked every minute, so no public address is needed. A new trigger starts with the next new event, not with what is already there.</p>;
  return (
    <div className="flex flex-col gap-1.5 text-xs">
      {source.hookUrl ? (
        <>
          <span className="text-muted">
            {source.canRegister
              ? `${source.moduleName} sends its events to this address. Conclave can add it there for you`
              : `Give ${source.moduleName} this address for its webhook, with the connection's secret`}
          </span>
          <span className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-md border border-line bg-raised px-2 py-1 font-mono text-[12px] text-ink-2">{source.hookUrl}</code>
            <button
              type="button"
              aria-label="Copy the address"
              className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-raised hover:text-ink"
              onClick={() => {
                void navigator.clipboard.writeText(source.hookUrl!);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              <CopyIcon />
            </button>
            {copied ? <span className="text-muted">Copied</span> : null}
          </span>
        </>
      ) : (
        <span className="text-muted">{source.moduleName} sends events to this connection's address. Someone who manages connections can see it.</span>
      )}
      {source.hookUnreachable ? (
        <span className="flex items-start gap-1.5 text-warn-ink">
          <WarnIcon />
          <span>This server's address is local, so {source.moduleName} cannot reach it. Set CONCLAVE_PUBLIC_URL to a public HTTPS address.</span>
        </span>
      ) : null}
      {source.canRegister ? (
        <span className="flex flex-wrap items-center gap-3">
          <Button type="button" onClick={() => register.mutate()} disabled={register.isPending}>
            Add the webhook to {source.moduleName}
          </Button>
          {register.data ? <span className="text-ink-2">{register.data.message}</span> : null}
        </span>
      ) : null}
      <ErrorNote error={register.error} />
    </div>
  );
}

// --------------------------------------------------------------- form

function TriggerForm({
  ws,
  sources,
  editing,
  onDone,
  fixedTaskTypeId,
  compact = false,
}: {
  ws: WorkspaceDetailDto;
  sources: TriggerSourceDto[];
  editing: TriggerDto | null;
  onDone: (hookUrl: string | null) => void;
  /** Made from a workflow's own page: the workflow is set and cannot be changed here. */
  fixedTaskTypeId?: string;
  /** One column, for narrow panels like the workflow editor's. */
  compact?: boolean;
}) {
  const qc = useQueryClient();
  const forget = useForgetKept();
  const ids = useId();
  const k = editing ? `trigger:${ws.id}:edit:${editing.id}:` : fixedTaskTypeId ? `trigger:${ws.id}:wf:${fixedTaskTypeId}:` : `trigger:${ws.id}:`;
  const [kind, setKind] = useKept<Kind>(`${k}kind`, editing?.kind ?? (sources.length ? "event" : "schedule"));
  const [name, setName] = useKept(`${k}name`, editing?.name ?? "");
  const [taskTypeId, setTaskTypeId] = useKept(`${k}workflow`, editing?.taskTypeId ?? fixedTaskTypeId ?? ws.taskTypes[0]?.id ?? "");
  const s = editing?.schedule;
  const [mode, setMode] = useKept<"daily" | "interval">(`${k}mode`, s?.mode ?? "daily");
  const [at, setAt] = useKept(`${k}at`, s?.mode === "daily" ? s.at : "08:00");
  const [days, setDays] = useKept<number[]>(`${k}days`, s?.mode === "daily" ? (s.days ?? [0, 1, 2, 3, 4, 5, 6]) : [1, 2, 3, 4, 5]);
  const [every, setEvery] = useKept(`${k}every`, s?.mode === "interval" ? String(s.everyMinutes) : "60");
  const [brief, setBrief] = useKept<Record<string, string>>(`${k}brief`, editing?.brief ?? {});
  const [connectionId, setConnectionId] = useKept(`${k}source`, editing?.connectionId ?? sources[0]?.connectionId ?? "");
  const [types, setTypes] = useKept<string[]>(`${k}types`, editing?.eventTypes ?? []);
  const [otherTypes, setOtherTypes] = useKept(`${k}other`, "");
  const [match, setMatch] = useKept<"all" | "any">(`${k}match`, editing?.filter?.match ?? "all");
  const [conditions, setConditions] = useKept<TriggerCondition[]>(`${k}conditions`, editing?.filter?.conditions ?? []);
  const [onePerSubject, setOnePerSubject] = useKept(`${k}one`, editing?.options.onePerSubject ?? false);
  const [allowBots, setAllowBots] = useKept(`${k}bots`, editing?.options.allowBots ?? false);
  const [maxPerHour, setMaxPerHour] = useKept(`${k}max`, String(editing?.options.maxPerHour ?? 60));
  const [holdRepeats, setHoldRepeats] = useKept(`${k}repeats`, editing?.options.holdRepeats !== false);

  const taskType = ws.taskTypes.find((t) => t.id === taskTypeId);
  const source = sources.find((x) => x.connectionId === connectionId);
  const extra = otherTypes.split(",").map((x) => x.trim()).filter(Boolean);
  const chosen = [...new Set([...types, ...extra])];
  const samples = (source?.eventTypes ?? []).filter((t) => !chosen.length || chosen.some((c) => c === "*" || c === t.type || (c.endsWith(".*") && t.type.startsWith(c.slice(0, -1)))));
  const paths = [...new Set(samples.flatMap((t) => pathsOf(t.sample)))].filter((p) => p !== "id");
  const root = kind === "webhook" ? "payload" : "event";
  const suggestions = kind === "webhook" ? [] : paths.map((p) => `{{event.${p}}}`);

  const save = useMutation<{ hookPath: string | null }>({
    mutationFn: () => {
      const schedule: TriggerSchedule = mode === "daily" ? { mode, at, timeZone: zone, days } : { mode, everyMinutes: Number(every) };
      const filter = kind === "schedule" ? undefined : conditions.length ? { match, conditions } : null;
      const options = { onePerSubject, allowBots, maxPerHour: Number(maxPerHour) || 60, holdRepeats };
      if (editing) {
        return api
          .updateTrigger(ws.id, editing.id, {
            name,
            brief,
            ...(kind === "schedule" ? { schedule } : { filter, options }),
            ...(kind === "event" ? { eventTypes: chosen } : {}),
          })
          .then(() => ({ hookPath: null }));
      }
      return api.createTrigger(ws.id, {
        name,
        kind,
        taskTypeId,
        brief,
        ...(kind === "schedule" ? { schedule } : { filter, options }),
        ...(kind === "event" ? { connectionId, eventTypes: chosen } : {}),
      });
    },
    onSuccess: (made) => {
      forget(k);
      void qc.invalidateQueries({ queryKey: ["triggers", ws.id] });
      onDone(made.hookPath ? `${window.location.origin}${made.hookPath}` : null);
    },
  });

  return (
    <form
      className="flex flex-col gap-4 rounded-xl border border-line bg-raised/40 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {editing ? null : compact ? (
        <Field label="What starts the task" htmlFor={`${ids}-kind`}>
          <Select id={`${ids}-kind`} value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            <option value="event">Something happens in another app</option>
            <option value="schedule">A schedule</option>
            <option value="webhook">Its own address</option>
          </Select>
        </Field>
      ) : (
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] text-ink-2">What starts the task</span>
          <Segmented
            label="What starts the task"
            value={kind}
            onChange={setKind}
            options={[
              { value: "event", label: "Something happens in another app" },
              { value: "schedule", label: "A schedule" },
              { value: "webhook", label: "Its own address" },
            ]}
          />
        </div>
      )}

      <div className={cx("grid gap-4", !compact && "sm:grid-cols-2")}>
        <Field label="Name" htmlFor={`${ids}-name`}>
          <Input
            id={`${ids}-name`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={kind === "schedule" ? "Morning brief" : kind === "event" ? "Triage new bugs" : "New support ticket"}
            required
          />
        </Field>
        <Field label="Workflow to run" htmlFor={`${ids}-task`}>
          {editing || fixedTaskTypeId ? (
            <Input id={`${ids}-task`} value={editing?.taskTypeName ?? ws.taskTypes.find((t) => t.id === fixedTaskTypeId)?.name ?? ""} disabled />
          ) : (
            <Select
              id={`${ids}-task`}
              value={taskTypeId}
              onChange={(e) => {
                setTaskTypeId(e.target.value);
                setBrief({});
              }}
            >
              {ws.taskTypes.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      {kind === "event" ? (
        sources.length || editing ? (
          <div className="flex flex-col gap-4">
            <Field label="App" htmlFor={`${ids}-source`}>
              {editing ? (
                <Input id={`${ids}-source`} value={editing.connectionName ?? ""} disabled />
              ) : (
                <Select
                  id={`${ids}-source`}
                  value={connectionId}
                  onChange={(e) => {
                    setConnectionId(e.target.value);
                    setTypes([]);
                    setConditions([]);
                  }}
                >
                  {sources.map((x) => (
                    <option key={x.connectionId} value={x.connectionId}>
                      {`${x.connectionName} · ${x.moduleName}`}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {source ? <SourceNote source={source} /> : null}

            <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
              <legend className="mb-1.5 p-0 text-[13px] text-ink-2">When this happens</legend>
              <div role="group" aria-label="Kinds of event" className="flex flex-wrap gap-2">
                {(source?.eventTypes ?? []).map((t) => {
                  const on = types.includes(t.type);
                  return (
                    <button
                      key={t.type}
                      type="button"
                      aria-pressed={on}
                      title={t.description}
                      onClick={() => setTypes((cur) => (on ? cur.filter((x) => x !== t.type) : [...cur, t.type]))}
                      className={chip(on)}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
              <Input
                aria-label="Other kinds of event"
                value={otherTypes}
                onChange={(e) => setOtherTypes(e.target.value)}
                placeholder="Other kinds, separated by commas: issues.*, release.created, or * for every event"
                className="font-mono"
              />
            </fieldset>
          </div>
        ) : (
          <p className="m-0 text-[13px] text-muted">
            No app sends events yet. Connect GitHub, a feed or a signed webhook in{" "}
            <Link to="/connections">Connections</Link>, then come back.
          </p>
        )
      ) : null}

      {kind === "schedule" ? (
        <div className="flex flex-col gap-3">
          <Segmented
            label="How often"
            value={mode}
            onChange={setMode}
            options={[
              { value: "daily", label: "At a time of day" },
              { value: "interval", label: "Every so often" },
            ]}
          />
          {mode === "daily" ? (
            <div className="flex flex-wrap items-end gap-3">
              <Field label={`Time (${zone})`} htmlFor={`${ids}-at`}>
                <Input id={`${ids}-at`} type="time" value={at} onChange={(e) => setAt(e.target.value)} required className="!w-32" />
              </Field>
              <div role="group" aria-label="Days" className="flex flex-wrap gap-2 pb-0.5">
                {DAYS.map((d, i) => (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={days.includes(i)}
                    onClick={() => setDays((cur) => (cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i].sort()))}
                    className={chip(days.includes(i))}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <Field label="Every" htmlFor={`${ids}-every`} help="From 5 minutes to a week. If the last task is still at work when the next time comes, that time is skipped">
              <Select id={`${ids}-every`} value={every} onChange={(e) => setEvery(e.target.value)} className="!w-44">
                {[
                  ["15", "15 minutes"],
                  ["30", "30 minutes"],
                  ["60", "hour"],
                  ["180", "3 hours"],
                  ["360", "6 hours"],
                  ["720", "12 hours"],
                  ["1440", "day"],
                  ["10080", "week"],
                ].map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </div>
      ) : null}

      {kind !== "schedule" ? (
        <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
          <legend className="mb-1.5 p-0 text-[13px] text-ink-2">Only if</legend>
          {conditions.length > 1 ? (
            <Segmented
              label="How conditions combine"
              value={match}
              onChange={setMatch}
              options={[
                { value: "all", label: "Every condition holds" },
                { value: "any", label: "Any one holds" },
              ]}
            />
          ) : null}
          <datalist id={`${ids}-paths`}>
            {(kind === "webhook" ? [] : paths).map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          {conditions.map((c, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <Input
                aria-label="Field"
                list={`${ids}-paths`}
                value={c.path}
                onChange={(e) => setConditions((cur) => cur.map((x, j) => (j === i ? { ...x, path: e.target.value } : x)))}
                placeholder={kind === "webhook" ? "data.status" : "data.labels"}
                className="min-w-[180px] flex-1 font-mono"
                required
              />
              <div className="w-44">
                <Select
                  aria-label="Condition"
                  value={c.op}
                  onChange={(e) => setConditions((cur) => cur.map((x, j) => (j === i ? { ...x, op: e.target.value as TriggerCondition["op"] } : x)))}
                >
                  {OPS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              </div>
              {c.op === "exists" || c.op === "not_exists" ? null : (
                <Input
                  aria-label="Value"
                  value={c.value ?? ""}
                  onChange={(e) => setConditions((cur) => cur.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
                  placeholder="bug"
                  className="min-w-[120px] flex-1"
                />
              )}
              <button
                type="button"
                aria-label="Remove this condition"
                className="flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-raised hover:text-ink"
                onClick={() => setConditions((cur) => cur.filter((_x, j) => j !== i))}
              >
                <CloseIcon />
              </button>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="ghost" onClick={() => setConditions((cur) => [...cur, { path: "", op: "is", value: "" }])}>
              Add a condition
            </Button>
            <span className="text-xs text-muted">
              {conditions.length
                ? "Text is compared without case. A list passes when one item does."
                : kind === "webhook"
                  ? "Without conditions, every call starts a task. Fields read the JSON body: data.status reads its status."
                  : "Without conditions, every event of the kinds above starts a task."}
            </span>
          </div>
        </fieldset>
      ) : null}

      {kind !== "schedule" ? (
        <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
          <legend className="mb-1.5 p-0 text-[13px] text-ink-2">When events come fast</legend>
          {kind === "event" ? (
            <>
              <label className="flex items-start gap-2 text-[13px] text-ink">
                <input type="checkbox" className="mt-0.5 h-4 w-4" checked={onePerSubject} onChange={(e) => setOnePerSubject(e.target.checked)} />
                <span className="flex flex-col gap-0.5">
                  <span>One task at a time for each thing</span>
                  <span className="text-xs text-muted">While a task for an issue (say) is still running, more events about it start nothing.</span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-[13px] text-ink">
                <input type="checkbox" className="mt-0.5 h-4 w-4" checked={allowBots} onChange={(e) => setAllowBots(e.target.checked)} />
                <span className="flex flex-col gap-0.5">
                  <span>Bots can start tasks</span>
                  <span className="text-xs text-muted">Off by default: bots answering bots is how loops start. Conclave's own actions never start tasks.</span>
                </span>
              </label>
            </>
          ) : null}
          <label className="flex items-start gap-2 text-[13px] text-ink">
            <input type="checkbox" className="mt-0.5 h-4 w-4" checked={holdRepeats} onChange={(e) => setHoldRepeats(e.target.checked)} />
            <span className="flex flex-col gap-0.5">
              <span>Hold near-identical repeats</span>
              <span className="text-xs text-muted">
                When two {kind === "event" ? "events" : "calls"} almost the same as this one (ids, times and numbers aside) started tasks in the last hour, the next is held. A task that answers itself looks like this.
              </span>
            </span>
          </label>
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink">
            <span>At most</span>
            <Input
              aria-label="Tasks per hour at most"
              type="number"
              min={1}
              max={600}
              value={maxPerHour}
              onChange={(e) => setMaxPerHour(e.target.value)}
              className="!w-20 font-mono tabular-nums"
            />
            <span>tasks an hour. Events past it are held, not lost, and can be started from the log</span>
          </div>
        </fieldset>
      ) : null}

      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="mb-1.5 p-0 text-[13px] text-ink-2">The brief each task starts with</legend>
        <datalist id={`${ids}-fill`}>
          {suggestions.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
        {taskType?.inputFields.map((f) => (
          <Field key={f.key} label={`${f.label}${f.required ? "" : " (optional)"}`} htmlFor={`${ids}-brief-${f.key}`}>
            <Input
              id={`${ids}-brief-${f.key}`}
              list={suggestions.length ? `${ids}-fill` : undefined}
              value={brief[f.key] ?? ""}
              onChange={(e) => setBrief((b) => ({ ...b, [f.key]: e.target.value }))}
              placeholder={
                kind === "webhook"
                  ? `{{payload.${f.key}}}`
                  : kind === "event"
                    ? f.key === taskType.inputFields[0]?.key
                      ? "{{event.summary}}"
                      : ""
                    : f.key === taskType.inputFields[0]?.key
                      ? "News for {{date}}"
                      : ""
              }
              required={f.required}
            />
          </Field>
        ))}
        <p className="m-0 text-xs text-muted">
          {kind === "schedule" ? (
            <>
              <code className="font-mono">{"{{date}}"}</code> and <code className="font-mono">{"{{time}}"}</code> are when it runs.
            </>
          ) : kind === "webhook" ? (
            <>
              Use <code className="font-mono">{"{{payload.field}}"}</code> for a field of the JSON the other system sends, or{" "}
              <code className="font-mono">{"{{payload}}"}</code> for all of it.
            </>
          ) : (
            <>
              Use <code className="font-mono">{"{{event.summary}}"}</code>, <code className="font-mono">{"{{event.link}}"}</code>,{" "}
              <code className="font-mono">{"{{event.actor.name}}"}</code> or a field of the event, like{" "}
              <code className="font-mono">{`{{${root}.${paths.find((p) => p.startsWith("data.")) ?? "data.title"}}}`}</code>. Each field suggests what the
              event holds.
            </>
          )}
        </p>
      </fieldset>

      {kind !== "schedule" ? (
        <p className="m-0 text-xs text-muted">
          Loop guards always on: Conclave’s own actions never start tasks; a task that calls this trigger’s address{kind === "event" ? " or sets off another trigger" : ""} cannot start it again, and a chain of triggers stops at 3; a workspace holds new starts after 30 in 10 minutes, or when an hour’s spend passes a quarter of its monthly budget. Held events wait in the log.
        </p>
      ) : null}
      <ErrorNote error={save.error} />
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={save.isPending || !taskTypeId || (kind === "event" && !editing && (!connectionId || !chosen.length))}>
          {save.isPending ? "Saving…" : editing ? "Save changes" : "Add trigger"}
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            forget(k);
            onDone(null);
          }}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- log

function TestResult({ ws, result }: { ws: WorkspaceDetailDto; result: TriggerTestDto }) {
  void ws;
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-line bg-raised px-3 py-2.5 text-[13px]">
      <span className="flex items-start gap-2">
        <OutcomeMark outcome={result.outcome} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-ink">
            {result.outcome === "started" ? "It would start a task" : `It would not start a task: ${OUTCOME[result.outcome].toLowerCase()}`}
          </span>
          <span className="text-xs text-muted">
            Tried on {result.usedSample ? "the sample" : "the latest real event"}: {result.event.summary ?? result.event.type}
          </span>
          {result.reason ? <span className={cx("text-xs", result.outcome === "failed" ? "text-bad" : "text-ink-2")}>{result.reason}</span> : null}
        </span>
      </span>
      {Object.keys(result.brief).length ? (
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 pl-6 text-xs">
          {Object.entries(result.brief).map(([key, value]) => (
            <div key={key} className="contents">
              <dt className="font-mono text-muted">{key}</dt>
              <dd className="m-0 line-clamp-2 break-words text-ink-2">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

function EventsDrawer({ ws, trigger, onClose }: { ws: WorkspaceDetailDto; trigger: TriggerDto | null; onClose: () => void }) {
  const qc = useQueryClient();
  const canRun = useWorkspaceCan(ws, "task:run");
  const events = useQuery({
    queryKey: ["trigger-events", trigger?.id],
    queryFn: () => api.triggerEvents(ws.id, trigger!.id),
    enabled: !!trigger,
    refetchInterval: 10_000,
  });
  const test = useMutation({ mutationFn: () => api.testTrigger(ws.id, trigger!.id) });
  const replay = useMutation({
    mutationFn: (e: TriggerEventDto) => api.replayTriggerEvent(ws.id, trigger!.id, e.id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["trigger-events", trigger?.id] });
      void qc.invalidateQueries({ queryKey: ["triggers", ws.id] });
    },
  });
  return (
    <Drawer open={!!trigger} onClose={onClose} label={`Events for ${trigger?.name ?? ""}`}>
      <div className="flex items-center gap-3 border-b border-line px-5 py-4">
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="m-0 text-[15px] font-medium">{trigger?.name}</h2>
          <span className="text-xs text-muted">The last 50 events and what each one did</span>
        </div>
        <Button onClick={() => test.mutate()} disabled={test.isPending}>
          Try it
        </Button>
        <CloseButton onClick={onClose} />
      </div>
      <div className="flex-1 overflow-y-auto px-5 py-3">
        <ErrorNote error={events.error ?? test.error ?? replay.error} />
        {test.data ? (
          <div className="mb-3">
            <TestResult ws={ws} result={test.data} />
          </div>
        ) : null}
        {events.data?.length ? (
          <ul className="m-0 flex list-none flex-col p-0">
            {events.data.map((e) => (
              <li key={e.id} className="flex gap-3 border-t border-line py-3 text-[13px] first:border-t-0">
                <span className="mt-0.5" title={OUTCOME[e.outcome]}>
                  <OutcomeMark outcome={e.outcome} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="break-words text-ink">
                    {e.link ? (
                      <a href={e.link} target="_blank" rel="noreferrer" className="text-ink hover:underline">
                        {e.summary ?? e.type}
                      </a>
                    ) : (
                      (e.summary ?? e.type)
                    )}
                  </span>
                  <span className={cx("text-xs", e.outcome === "failed" ? "text-bad" : e.outcome === "held" ? "text-warn-ink" : "text-muted")}>
                    {OUTCOME[e.outcome]}
                    {e.reason ? `: ${e.reason}` : ""}
                  </span>
                  <span className="flex flex-wrap items-center gap-x-3 text-xs text-muted">
                    <span className="font-mono">{e.type}</span>
                    {e.actorName ? <span>by {e.actorName}</span> : null}
                    {e.duplicates ? (
                      <span>
                        sent <span className="font-mono tabular-nums">{e.duplicates}</span> more time{e.duplicates === 1 ? "" : "s"}, ignored
                      </span>
                    ) : null}
                    {e.runId ? <Link to={`/workspaces/${ws.id}/tasks/${e.runId}`}>open the task</Link> : null}
                    {e.cause ? (
                      <Link to={`/workspaces/${e.cause.workspaceId}/tasks/${e.cause.runId}`} title={e.cause.echoOf ? `It repeats what that task wrote to ${e.cause.echoOf}` : "That task called this trigger's address"}>
                        {e.cause.echoOf ? "from a task's own post" : "sent by a task"}
                      </Link>
                    ) : null}
                    {canRun ? (
                      <button
                        type="button"
                        className="text-muted transition-colors hover:text-ink"
                        disabled={replay.isPending}
                        onClick={() => {
                          const again = e.outcome === "started";
                          if (
                            window.confirm(
                              again
                                ? `This event already started a task. Start another one from it? It runs as you and spends this workspace's budget.`
                                : `Start a task from this event? It runs as you, skips the trigger's conditions and limits, and spends this workspace's budget.`,
                            )
                          )
                            replay.mutate(e);
                        }}
                      >
                        {e.outcome === "started" ? "Start again…" : "Start a task…"}
                      </button>
                    ) : null}
                  </span>
                </span>
                <span className="shrink-0 font-mono text-xs tabular-nums text-muted" title={clock(e.receivedAt)}>
                  {ago(e.receivedAt)}
                </span>
              </li>
            ))}
          </ul>
        ) : events.isLoading ? null : (
          <p className="m-0 py-6 text-[13px] text-muted">No events yet. Try it on the sample to see what it would do.</p>
        )}
      </div>
    </Drawer>
  );
}

// ---------------------------------------------------------------- list

/** The one-time address of a new webhook trigger. */
function HookNote({ url }: { url: string }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-warn-line bg-warn-row p-3 text-[13px]">
      <span className="text-warn-ink">Copy this address now. It is shown once</span>
      <code className="break-all font-mono text-xs">{url}</code>
      <span className="text-ink-2">
        Have the other system POST JSON to it. Send a webhook-id or Idempotency-Key header, and its retries never start a second task. Anyone with the
        address can start this workflow, so treat it like a password.
      </span>
      <button type="button" className="self-start text-xs text-accent-ink transition-colors hover:underline" onClick={() => void navigator.clipboard.writeText(url)}>
        Copy
      </button>
    </div>
  );
}

/**
 * Trigger rows with their "⋯" and right-click menus, test results and event
 * log. Used by the Settings card (every trigger) and by a workflow's Brief
 * step (its own triggers), so both act the same.
 */
function TriggerList({ ws, list, onEdit, showWorkflow = true }: { ws: WorkspaceDetailDto; list: TriggerDto[]; onEdit: (t: TriggerDto) => void; showWorkflow?: boolean }) {
  const qc = useQueryClient();
  const canRun = useWorkspaceCan(ws, "task:run");
  const canEdit = useWorkspaceCan(ws, "workspace:edit") && canRun;
  const [viewing, setViewing] = useState<TriggerDto | null>(null);
  const [tried, setTried] = useState<Record<string, TriggerTestDto>>({});
  const refresh = () => void qc.invalidateQueries({ queryKey: ["triggers", ws.id] });
  const toggle = useMutation({
    mutationFn: (t: TriggerDto) => api.updateTrigger(ws.id, t.id, { enabled: !t.enabled }),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteTrigger(ws.id, id),
    onSuccess: refresh,
  });
  const fire = useMutation({
    mutationFn: (id: string) => api.fireTrigger(ws.id, id),
    onSuccess: () => {
      refresh();
      void qc.invalidateQueries({ queryKey: ["tasks", ws.id] });
    },
    onError: refresh,
  });
  const test = useMutation({
    mutationFn: (t: TriggerDto) => api.testTrigger(ws.id, t.id),
    onSuccess: (r, t) => setTried((cur) => ({ ...cur, [t.id]: r })),
  });

  const itemsFor = (t: TriggerDto): MenuItem[] => [
    ...(t.kind !== "schedule" ? [{ label: "Show events", onSelect: () => setViewing(t) }] : []),
    ...(t.kind !== "schedule" ? [{ label: "Try it without starting a task", onSelect: () => test.mutate(t) }] : []),
    ...(canRun ? [{ label: t.kind === "event" ? "Run now with the latest event" : "Run now", onSelect: () => fire.mutate(t.id) }] : []),
    ...(canEdit
      ? [
          { label: "Edit", onSelect: () => onEdit(t) },
          { label: t.enabled ? "Turn off" : "Turn on", onSelect: () => toggle.mutate(t) },
          {
            label: "Delete trigger…",
            danger: true,
            divider: true,
            onSelect: () => {
              if (
                window.confirm(
                  `Delete the trigger ${t.name}? It stops starting tasks${t.kind === "webhook" ? ", its address stops working," : ""} and its event log goes too. Tasks it already started stay.`,
                )
              )
                remove.mutate(t.id);
            },
          },
        ]
      : []),
  ];
  const ctx = useContextMenu((t: TriggerDto) => ({ title: t.name, items: itemsFor(t) }));

  return (
    <>
      <ErrorNote error={toggle.error ?? remove.error ?? fire.error ?? test.error} />
      <ul className="m-0 flex list-none flex-col p-0">
        {list.map((t) => {
          const r = tried[t.id];
          const Icon = KIND_ICON[t.kind];
          return (
            <li
              key={t.id}
              tabIndex={0}
              aria-label={t.name}
              {...ctx.bind(t)}
              className="flex flex-col gap-1.5 rounded-lg border-t border-line px-1 py-3 outline-none first:border-t-0 focus-visible:ring-2 focus-visible:ring-accent-line"
            >
              <div className="flex items-start gap-3">
                <span className="mt-0.5 text-muted">
                  <Icon />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
                    <span className={t.enabled ? "text-ink" : "text-muted"}>{t.name}</span>
                    <span className="text-muted">{KIND_WORD[t.kind]}</span>
                  </span>
                  <span className="text-xs text-muted">
                    {describe(t)}
                    {showWorkflow ? ` · runs ${t.taskTypeName}` : ""}
                    {t.createdByName ? ` as ${t.createdByName}` : ""}
                  </span>
                </span>
                {t.kind !== "schedule" && showWorkflow ? (
                  <button type="button" className="hidden shrink-0 text-xs text-muted transition-colors hover:text-ink sm:block" onClick={() => setViewing(t)}>
                    Show events
                  </button>
                ) : null}
                <MoreButton label={`Actions for ${t.name}`} title={t.name} items={itemsFor(t)} />
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-7 text-xs">
                {!t.enabled ? (
                  <span className="text-muted">Off: starts nothing</span>
                ) : t.lastError && GUARDED.test(t.lastError) ? (
                  // A loop guard held or cut something: waiting on a person, not broken.
                  <span className="flex items-start gap-1.5 text-warn-ink">
                    <ClockIcon />
                    <span>
                      {t.lastError}
                      {t.kind !== "schedule" ? (
                        <>
                          {" · "}
                          <button type="button" className="text-warn-ink underline-offset-2 hover:underline" onClick={() => setViewing(t)}>
                            show events
                          </button>
                        </>
                      ) : null}
                    </span>
                  </span>
                ) : t.lastError ? (
                  <span className="flex items-start gap-1.5 text-bad">
                    <WarnIcon />
                    <span>Last time it started nothing: {t.lastError}</span>
                  </span>
                ) : (
                  <span className="text-muted">
                    {t.lastFiredAt ? (
                      <>
                        Last started {ago(t.lastFiredAt)}
                        {t.lastRunId ? (
                          <>
                            {" · "}
                            <Link to={`/workspaces/${ws.id}/tasks/${t.lastRunId}`}>open the task</Link>
                          </>
                        ) : null}
                      </>
                    ) : (
                      "Has not started a task yet"
                    )}
                    {t.kind === "event" && t.lastEventAt ? ` · last event ${ago(t.lastEventAt)}` : ""}
                    {t.nextFireAt ? ` · next ${new Date(t.nextFireAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}` : ""}
                  </span>
                )}
              </div>
              {r ? (
                <div className="pl-7">
                  <TestResult ws={ws} result={r} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {ctx.menu}
      <EventsDrawer ws={ws} trigger={viewing} onClose={() => setViewing(null)} />
    </>
  );
}

// ---------------------------------------------------------------- card

/** What starts this workspace's tasks without a person pressing Run: schedules, webhooks and events in other apps. */
export function TriggersCard({ ws }: { ws: WorkspaceDetailDto }) {
  const canRun = useWorkspaceCan(ws, "task:run");
  const mayChange = useWorkspaceCan(ws, "workspace:edit");
  // A trigger runs as its maker, so making one takes the right to run tasks too.
  const canEdit = mayChange && canRun;
  // Events arrive on their own, so the list looks again now and then for what they started.
  const triggers = useQuery({ queryKey: ["triggers", ws.id], queryFn: () => api.triggers(ws.id), refetchInterval: 15_000 });
  const sources = useQuery({ queryKey: ["trigger-sources"], queryFn: () => api.triggerSources(), enabled: canEdit });
  const [adding, setAdding] = useKept(`trigger:${ws.id}:open`, false);
  const [editing, setEditing] = useState<TriggerDto | null>(null);
  const [hookUrl, setHookUrl] = useState<string | null>(null);
  const list = triggers.data ?? [];

  return (
    <Card as="section" className="flex flex-col gap-4 p-5 lg:col-span-2">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="m-0 text-[15px] font-medium">Triggers</h2>
          <p className="m-0 text-[13px] text-muted">
            Start a task when something happens in another app, on a schedule, or when another system calls an address. Each task runs as the person who
            made the trigger, inside this workspace’s budgets and rules. A workflow’s own triggers also show on its Brief step in the editor.
          </p>
        </div>
        {canEdit && !adding && !editing && ws.taskTypes.length ? <Button onClick={() => (setAdding(true), setHookUrl(null))}>Add a trigger</Button> : null}
      </div>

      {hookUrl ? <HookNote url={hookUrl} /> : null}
      <ErrorNote error={triggers.error} />
      {list.length ? (
        <TriggerList ws={ws} list={list} onEdit={(t) => (setAdding(false), setEditing(t))} />
      ) : triggers.isLoading || adding ? null : (
        <p className="m-0 text-[13px] text-muted">No triggers yet. Tasks here start only when someone presses Run.</p>
      )}

      {adding || editing ? (
        <TriggerForm
          key={editing?.id ?? "new"}
          ws={ws}
          sources={sources.data ?? []}
          editing={editing}
          onDone={(url) => {
            setAdding(false);
            setEditing(null);
            setHookUrl(url);
          }}
        />
      ) : null}
    </Card>
  );
}

// ------------------------------------------------- one workflow's triggers

/**
 * What starts one workflow, shown on its Brief step in the editor: its
 * triggers, and the chat channels whose messages start it. A trigger added
 * here is an ordinary workspace trigger, so it is listed in Settings too.
 */
export function WorkflowTriggers({ ws, taskTypeId, unsavedFields }: { ws: WorkspaceDetailDto; taskTypeId: string | null; unsavedFields: boolean }) {
  const canRun = useWorkspaceCan(ws, "task:run");
  const canEdit = useWorkspaceCan(ws, "workspace:edit") && canRun;
  const triggers = useQuery({ queryKey: ["triggers", ws.id], queryFn: () => api.triggers(ws.id), refetchInterval: 15_000, enabled: !!taskTypeId });
  const channels = useQuery({ queryKey: ["channels", ws.id], queryFn: () => api.channels(ws.id), enabled: !!taskTypeId });
  const sources = useQuery({ queryKey: ["trigger-sources"], queryFn: () => api.triggerSources(), enabled: canEdit && !!taskTypeId });
  const [adding, setAdding] = useKept(`trigger:${ws.id}:wf:${taskTypeId ?? "new"}:open`, false);
  const [editing, setEditing] = useState<TriggerDto | null>(null);
  const [hookUrl, setHookUrl] = useState<string | null>(null);
  const mine = (triggers.data ?? []).filter((t) => t.taskTypeId === taskTypeId);
  const chats = (channels.data ?? []).filter((c) => c.taskTypeId === taskTypeId);

  return (
    <section className="flex flex-col gap-2 border-t border-line pt-4" aria-label="Started by">
      <div className="flex items-center gap-2">
        <h3 className="m-0 flex-1 text-[13px] font-medium">Started by</h3>
        {taskTypeId && canEdit && !adding && !editing ? (
          <Button size="sm" onClick={() => (setAdding(true), setHookUrl(null))}>
            Add a trigger
          </Button>
        ) : null}
      </div>
      {!taskTypeId ? (
        <p className="m-0 text-xs text-muted">Save the workflow first, then add what starts it here.</p>
      ) : (
        <>
          <p className="m-0 text-xs text-muted">
            People pressing Run, and anything below. Each fills the brief fields above. Triggers added here are listed with the others in the workspace’s
            Settings.
          </p>
          {hookUrl ? <HookNote url={hookUrl} /> : null}
          <ErrorNote error={triggers.error ?? channels.error} />
          {mine.length ? <TriggerList ws={ws} list={mine} showWorkflow={false} onEdit={(t) => (setAdding(false), setEditing(t))} /> : null}
          {chats.length ? (
            <ul className="m-0 flex list-none flex-col p-0">
              {chats.map((c) => (
                <li key={c.id} className="flex items-start gap-3 border-t border-line px-1 py-3 text-[13px] first:border-t-0">
                  <span className="mt-0.5 text-muted">
                    <ChatIcon />
                  </span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex flex-wrap items-baseline gap-x-2">
                      <span className={c.enabled ? "text-ink" : "text-muted"}>{c.name}</span>
                      <span className="text-muted">Channel</span>
                    </span>
                    <span className="text-xs text-muted">
                      A message in {c.connectionName} starts it, {c.whoCanStart === "anyone" ? `from anyone, as ${c.createdByName ?? "its maker"}` : "from linked people"}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {!mine.length && !chats.length && !triggers.isLoading && !adding ? <p className="m-0 text-xs text-muted">Nothing else yet. Only people pressing Run start it.</p> : null}
          {adding || editing ? (
            <>
              {unsavedFields ? <p className="m-0 text-xs text-warn-ink">The brief fields have unsaved changes. The trigger fills the saved ones; save first to use the new fields.</p> : null}
              <TriggerForm
                key={editing?.id ?? "new"}
                ws={ws}
                sources={sources.data ?? []}
                editing={editing}
                fixedTaskTypeId={taskTypeId}
                compact
                onDone={(url) => {
                  setAdding(false);
                  setEditing(null);
                  setHookUrl(url);
                }}
              />
            </>
          ) : null}
        </>
      )}
    </section>
  );
}
