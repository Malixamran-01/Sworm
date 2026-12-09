import type { TriggerDto, TriggerSchedule, WorkspaceDetailDto } from "@conclave/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { api } from "../../../lib/api";
import { useWorkspaceCan } from "../../../lib/auth";
import { ago } from "../../../lib/format";
import { Button, Card, ChipGroup, ErrorNote, Field, Input, Pill, Select } from "../../../ui";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

function describe(t: TriggerDto): string {
  if (t.kind === "webhook") return "When its address is called";
  const s = t.schedule;
  if (!s) return "";
  if (s.mode === "interval") return s.everyMinutes % 60 === 0 ? `Every ${s.everyMinutes / 60 === 1 ? "hour" : `${s.everyMinutes / 60} hours`}` : `Every ${s.everyMinutes} minutes`;
  const days = s.days?.length ? s.days.map((d) => DAYS[d]).join(", ") : "Every day";
  return `${days} at ${s.at} (${s.timeZone})`;
}

function NewTrigger({ ws, onDone }: { ws: WorkspaceDetailDto; onDone: (hookUrl: string | null) => void }) {
  const qc = useQueryClient();
  const [kind, setKind] = useState<"schedule" | "webhook">("schedule");
  const [name, setName] = useState("");
  const [taskTypeId, setTaskTypeId] = useState(ws.taskTypes[0]?.id ?? "");
  const [mode, setMode] = useState<"daily" | "interval">("daily");
  const [at, setAt] = useState("08:00");
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [every, setEvery] = useState("60");
  const [brief, setBrief] = useState<Record<string, string>>({});
  const taskType = ws.taskTypes.find((t) => t.id === taskTypeId);
  const create = useMutation({
    mutationFn: () => {
      const schedule: TriggerSchedule = mode === "daily" ? { mode, at, timeZone: zone, days } : { mode, everyMinutes: Number(every) };
      return api.createTrigger(ws.id, { name, kind, taskTypeId, brief, ...(kind === "schedule" ? { schedule } : {}) });
    },
    onSuccess: (made) => {
      void qc.invalidateQueries({ queryKey: ["triggers", ws.id] });
      onDone(made.hookPath ? `${window.location.origin}${made.hookPath}` : null);
    },
  });

  return (
    <form
      className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface-2 p-3.5"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate();
      }}
    >
      <ChipGroup
        label="What starts the task"
        value={kind}
        onChange={setKind}
        options={[
          { value: "schedule", label: "A schedule" },
          { value: "webhook", label: "Another system (webhook)" },
        ]}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" htmlFor="trigger-name">
          <Input id="trigger-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === "schedule" ? "Morning brief" : "New support ticket"} required />
        </Field>
        <Field label="Workflow to run" htmlFor="trigger-task">
          <Select
            id="trigger-task"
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
        </Field>
      </div>

      {kind === "schedule" ? (
        <div className="flex flex-col gap-3">
          <ChipGroup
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
              <Field label={`Time (${zone})`} htmlFor="trigger-at">
                <Input id="trigger-at" type="time" value={at} onChange={(e) => setAt(e.target.value)} required className="!w-32" />
              </Field>
              <div role="group" aria-label="Days" className="flex flex-wrap gap-1.5 pb-0.5">
                {DAYS.map((d, i) => (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={days.includes(i)}
                    onClick={() => setDays((cur) => (cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i].sort()))}
                    className={`h-8 rounded-lg px-2.5 text-xs ${days.includes(i) ? "bg-inverse font-semibold text-on-inverse" : "border border-line-strong bg-surface text-ink-2"}`}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <Field label="Every" htmlFor="trigger-every" help="From 5 minutes to a week.">
              <Select id="trigger-every" value={every} onChange={(e) => setEvery(e.target.value)} className="!w-44">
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

      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="mb-1 p-0 text-[13px] font-semibold">The brief each task starts with</legend>
        {taskType?.inputFields.map((f) => (
          <Field key={f.key} label={`${f.label}${f.required ? "" : " (optional)"}`} htmlFor={`trigger-brief-${f.key}`}>
            <Input
              id={`trigger-brief-${f.key}`}
              value={brief[f.key] ?? ""}
              onChange={(e) => setBrief((b) => ({ ...b, [f.key]: e.target.value }))}
              placeholder={kind === "webhook" ? `{{payload.${f.key}}}` : f.key === taskType.inputFields[0]?.key ? "News for {{date}}" : ""}
              required={f.required}
            />
          </Field>
        ))}
        <p className="m-0 text-xs text-muted">
          {kind === "webhook" ? (
            <>
              Use <code className="font-mono">{"{{payload.field}}"}</code> for a field of the JSON the other system sends, or <code className="font-mono">{"{{payload}}"}</code> for all of it.
            </>
          ) : (
            <>
              <code className="font-mono">{"{{date}}"}</code> and <code className="font-mono">{"{{time}}"}</code> are when it runs.
            </>
          )}
        </p>
      </fieldset>

      <ErrorNote error={create.error} />
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={create.isPending || !taskTypeId}>
          {create.isPending ? "Saving…" : "Add trigger"}
        </Button>
        <Button variant="ghost" onClick={() => onDone(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Schedules and webhooks that start this workspace's tasks without a person pressing Run. */
export function TriggersCard({ ws }: { ws: WorkspaceDetailDto }) {
  const qc = useQueryClient();
  const canRun = useWorkspaceCan(ws, "task:run");
  const mayChange = useWorkspaceCan(ws, "workspace:edit");
  // A trigger runs as its maker, so making one takes the right to run tasks too.
  const canEdit = mayChange && canRun;
  const key = ["triggers", ws.id];
  const triggers = useQuery({ queryKey: key, queryFn: () => api.triggers(ws.id) });
  const [adding, setAdding] = useState(false);
  const [hookUrl, setHookUrl] = useState<string | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: key });
  const toggle = useMutation({ mutationFn: (t: TriggerDto) => api.updateTrigger(ws.id, t.id, { enabled: !t.enabled }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (id: string) => api.deleteTrigger(ws.id, id), onSuccess: refresh });
  const fire = useMutation({
    mutationFn: (id: string) => api.fireTrigger(ws.id, id),
    onSuccess: () => {
      refresh();
      void qc.invalidateQueries({ queryKey: ["tasks", ws.id] });
    },
    onError: refresh,
  });

  return (
    <Card as="section" className="flex flex-col gap-3 p-[18px] lg:col-span-2">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="m-0 text-[15px] font-semibold">Triggers</h2>
          <p className="m-0 text-[13px] text-muted">
            Start a task on a schedule, or when another system calls an address. Each task runs as the person who made the trigger, inside this workspace’s budgets and rules.
          </p>
        </div>
        {canEdit && !adding && ws.taskTypes.length ? <Button onClick={() => (setAdding(true), setHookUrl(null))}>Add a trigger</Button> : null}
      </div>

      {hookUrl ? (
        <div className="flex flex-col gap-1.5 rounded-[10px] border border-warn-line bg-warn-row p-3 text-[13px]">
          <strong className="text-warn-ink">Copy this address now. It is shown once.</strong>
          <code className="break-all font-mono text-xs">{hookUrl}</code>
          <span className="text-ink-2">
            Have the other system send a POST with a JSON body to it. Anyone with the address can start this workflow, so treat it like a password.
          </span>
          <button type="button" className="self-start text-xs font-semibold text-accent-ink hover:underline" onClick={() => void navigator.clipboard.writeText(hookUrl)}>
            Copy
          </button>
        </div>
      ) : null}

      <ErrorNote error={triggers.error ?? toggle.error ?? remove.error ?? fire.error} />
      {triggers.data?.length ? (
        <ul className="m-0 flex list-none flex-col p-0">
          {triggers.data.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line-soft py-2.5 text-[13px] first:border-t-0">
              <span className="flex min-w-[200px] flex-1 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-1.5 font-semibold">
                  {t.name}
                  <Pill tone={t.kind === "webhook" ? "accent" : "neutral"}>{t.kind === "webhook" ? "Webhook" : "Schedule"}</Pill>
                  {t.enabled ? null : <Pill>Off</Pill>}
                </span>
                <span className="text-xs text-muted">
                  {describe(t)} · runs {t.taskTypeName}
                  {t.createdByName ? ` as ${t.createdByName}` : ""}
                </span>
                <span className="text-xs text-muted">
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
                  {t.nextFireAt ? ` · next ${new Date(t.nextFireAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}` : ""}
                </span>
                {t.lastError ? <span className="text-xs text-bad">Last time it started nothing: {t.lastError}</span> : null}
              </span>
              <span className="flex shrink-0 gap-3 text-xs font-semibold">
                {canRun ? (
                  <button type="button" className="text-accent-ink hover:underline disabled:opacity-50" disabled={fire.isPending} onClick={() => fire.mutate(t.id)}>
                    Run now
                  </button>
                ) : null}
                {canEdit ? (
                  <>
                    <button type="button" className="text-ink-2 hover:underline disabled:opacity-50" disabled={toggle.isPending} onClick={() => toggle.mutate(t)}>
                      {t.enabled ? "Turn off" : "Turn on"}
                    </button>
                    <button
                      type="button"
                      className="text-bad hover:underline"
                      onClick={() => {
                        if (confirm(`Delete the trigger ${t.name}?`)) remove.mutate(t.id);
                      }}
                    >
                      Delete
                    </button>
                  </>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : triggers.isLoading || adding ? null : (
        <p className="m-0 text-[13px] text-muted">No triggers yet. Tasks here start only when someone presses Run.</p>
      )}

      {adding ? (
        <NewTrigger
          ws={ws}
          onDone={(url) => {
            setAdding(false);
            setHookUrl(url);
          }}
        />
      ) : null}
    </Card>
  );
}
