import { topics, type RunDetailDto, type StepDto } from "@conclave/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { api } from "../../../lib/api";
import { clock, money, stepLabel } from "../../../lib/format";
import { useDelta, useTopics } from "../../../lib/realtime";
import { useWorkspaceCan } from "../../../lib/auth";
import { useWorkspace } from "../WorkspaceLayout";
import {
  Loader,
  Button,
  cx,
  ErrorNote,
  Meter,
  PlainErrorText,
  railOf,
  StatusPill,
  StepRail,
} from "../../../ui";
import { ChevronIcon } from "../../../ui/icons";
import { ApprovalPanel } from "../../inbox/ApprovalActions";
import { Prose } from "../../../ui/Prose";
import { Files } from "../../../ui/Files";
import { QuestionPanel } from "../../inbox/QuestionPanel";

function StepMarker({ step }: { step: StepDto }) {
  const label =
    step.status === "waiting"
      ? step.kind === "approval"
        ? "Waiting on you"
        : "Waiting"
      : undefined;
  return <StatusPill status={step.status} iconOnly label={label} />;
}

function StepRow({ run, step }: { run: RunDetailDto; step: StepDto }) {
  const live = useDelta(run.id, step.key);
  const [open, setOpen] = useState(step.status === "running");
  const text = step.status === "running" ? live : step.output;
  // Agents and outside workflows report progress while they wait (SRS 4.11).
  const outside = step.kind === "agent" || step.kind === "automation";
  const working = outside && step.status === "waiting";
  const role = step.nodeLabel?.split(" · ")[0];
  const node = step.nodeLabel?.split(" · ").slice(1).join(" · ");
  const highlight = step.status === "waiting" || step.status === "running";

  return (
    <li
      className={cx(
        "-mx-2 rounded-lg px-2 transition-colors",
        highlight && "bg-raised",
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        disabled={!text && !step.error && !working}
        className="flex min-h-9 w-full items-center gap-3 py-2 text-left disabled:cursor-default"
      >
        <StepMarker step={step} />
        <span className="min-w-0 flex-1 text-[13px]">
          <span className="text-ink">
            {step.kind === "approval" ? "Review" : stepLabel(step.key)}
          </span>
          <span className="text-muted">
            {step.kind === "approval"
              ? " · you"
              : role
                ? ` · ${role}${node ? ` (${node})` : ""}`
                : ""}
            {working
              ? step.question
                ? " · asking you"
                : " · working outside"
              : ""}
            {step.round > 1 ? ` · round ${step.round}` : ""}
            {step.attempt > 1 && step.round <= 1
              ? ` · attempt ${step.attempt}`
              : ""}
          </span>
        </span>
        <span className="font-mono text-xs text-muted">
          {step.status === "not_taken"
            ? "not taken"
            : step.status === "skipped"
              ? "skipped"
              : step.kind !== "approval" && step.status === "succeeded"
                ? money(step.costUsd)
                : step.kind === "approval"
                  ? ""
                  : "—"}
        </span>
        {text || step.error || working ? (
          <ChevronIcon open={open} />
        ) : (
          <span className="w-3.5" />
        )}
      </button>
      {step.children?.length ? (
        // Sub-tasks a workspace step started (WF-008); each opens in its own workspace.
        <ul
          className="m-0 mb-2 ml-7 flex list-none flex-col gap-1 p-0"
          aria-label={`Sub-tasks of ${stepLabel(step.key)}`}
        >
          {step.children.map((c) => (
            <li key={c.id} className="flex items-center gap-2 text-[13px]">
              <Link
                to={`/workspaces/${c.workspaceId}/tasks/${c.id}`}
                className="min-w-0 flex-1 truncate"
              >
                {c.title}
              </Link>
              <span className="text-xs text-muted">{c.workspaceName}</span>
              <StatusPill status={c.status} iconOnly />
            </li>
          ))}
        </ul>
      ) : null}
      {outside && step.progress?.length && (open || working) ? (
        <ol
          className="m-0 mb-2 ml-7 flex list-none flex-col gap-0.5 border-l-2 border-line-soft p-0 pl-3 text-[13px] text-ink-2"
          aria-label={`Progress of ${stepLabel(step.key)}`}
        >
          {(open ? step.progress : step.progress.slice(-3)).map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ol>
      ) : null}
      {open && outside && step.externalId ? (
        <p className="m-0 mb-2 ml-7 text-xs text-muted">
          Outside id: <code>{step.externalId}</code>
        </p>
      ) : null}
      {open && step.error ? (
        <div className="mb-2 ml-7">
          <PlainErrorText raw={step.error} compact />
        </div>
      ) : null}
      {open && text ? (
        <div className="mb-2 ml-7 rounded-lg border border-line-soft bg-surface p-3">
          <Files files={step.files} compact className="mb-3" />
          <Prose text={text} />
          {(step.kind === "role" ||
            (outside && step.inputTokens + step.outputTokens > 0)) &&
          step.status === "succeeded" ? (
            <p className="m-0 mt-2 border-t border-line-soft pt-2 text-xs text-muted">
              {step.inputTokens.toLocaleString()} in ·{" "}
              {step.outputTokens.toLocaleString()} out · {money(step.costUsd)}{" "}
              {step.costSource}
              {step.latencyMs
                ? ` · ${(step.latencyMs / 1000).toFixed(1)} s`
                : ""}
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** The selected-task panel from the Tasks mockup: header, the approval box, steps, and the task limit. */
export function TaskPanel({ taskId }: { taskId: string }) {
  const qc = useQueryClient();
  const { ws } = useWorkspace();
  const canDecide = useWorkspaceCan(ws.data, "approval:decide");
  const canRun = useWorkspaceCan(ws.data, "task:run");
  const task = useQuery({
    queryKey: ["task", taskId],
    queryFn: () => api.task(taskId),
  });
  const inbox = useQuery({ queryKey: ["inbox"], queryFn: api.inbox });
  useTopics([topics.run(taskId)]);
  const navigate = useNavigate();
  const cancel = useMutation({
    mutationFn: () => api.cancelTask(taskId),
    onSuccess: (run) => qc.setQueryData(["task", run.id], run),
  });
  const again = useMutation({
    mutationFn: (r: RunDetailDto) =>
      api.startTask(r.workspaceId, r.taskTypeId, r.brief),
    onSuccess: (r) => {
      qc.setQueryData(["task", r.id], r);
      void qc.invalidateQueries({ queryKey: ["tasks", r.workspaceId] });
      void navigate({ to: `/workspaces/${r.workspaceId}/tasks/${r.id}` });
    },
  });

  if (task.isLoading)
    return (
      <p className="flex items-center gap-2 text-muted">
        <Loader size={14} />
        Loading…
      </p>
    );
  if (task.error || !task.data)
    return <ErrorNote error={task.error ?? new Error("Task not found.")} />;
  const run = task.data;
  const approvalId =
    inbox.data?.find(
      (i) => i.runId === run.id && i.kind === "approval" && !i.resolved,
    )?.approvalId ?? null;
  const waitingStep = run.steps.find(
    (s) => s.status === "waiting" && s.kind === "approval",
  );
  const asking = run.steps.filter((s) => s.status === "waiting" && s.question);
  const active = ["queued", "running", "waiting"].includes(run.status);
  // Show the live attempt of each step; revised ones collapse behind it.
  const latest = new Map<string, StepDto>();
  for (const s of run.steps)
    if (s.status !== "superseded") latest.set(s.key, s);
  const revised = run.steps.filter((s) => s.status === "superseded").length;

  return (
    <div className="flex h-full flex-col gap-4">
      <div className="flex items-start gap-2.5">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-xs text-muted">
            {run.taskTypeName} · started {clock(run.createdAt)}
            {run.startedBy
              ? run.startedBy.kind === "channel" ? ` from the channel “${run.startedBy.name}”` : ` by the ${run.startedBy.kind === "webhook" ? "webhook" : run.startedBy.kind === "event" ? "trigger" : "schedule"} “${run.startedBy.name}”`
              : ""}
            {run.parent ? (
              <>
                {" "}
                by a step of{" "}
                <Link
                  to={`/workspaces/${run.parent.workspaceId}/tasks/${run.parent.id}`}
                  className="text-accent-ink"
                >
                  {run.parent.title}
                </Link>
              </>
            ) : null}
          </span>
          <h2 className="m-0 text-lg leading-7 font-medium">{run.title}</h2>
        </div>
        <StatusPill status={run.status} />
      </div>
      <StepRail
        segs={railOf({
          status: run.status,
          stepsDone: [...latest.values()].filter(
            (x) =>
              x.status === "succeeded" ||
              x.status === "skipped" ||
              x.status === "not_taken",
          ).length,
          stepsTotal: Math.max(1, latest.size),
        })}
        max={24}
      />

      {run.error && run.status === "failed" ? (
        <ErrorNote error={new Error(run.error)} />
      ) : null}
      {(run.status === "failed" || run.status === "cancelled") && canRun ? (
        <div className="flex items-center gap-3">
          <span className="flex-1 text-[13px] text-ink-2">
            Steps that finished keep their results in the trace. A new run
            starts from the first step
          </span>
          <Button
            variant="primary"
            size="sm"
            disabled={again.isPending}
            onClick={() => again.mutate(run)}
          >
            {again.isPending ? "Starting…" : "Run again"}
          </Button>
        </div>
      ) : null}
      <ErrorNote error={again.error} />

      {waitingStep && approvalId ? (
        <div className="flex flex-col gap-3 rounded-xl border border-line bg-raised p-4">
          <span className="flex items-center gap-2 text-[13px] text-warn-ink">
            Ready for your review
          </span>
          {/* What there is to review: the files the steps made so far, newest first. */}
          <Files files={[...latest.values()].reverse().flatMap((s) => s.files ?? [])} />
          {waitingStep.output ? (
            <Prose
              text={waitingStep.output}
              className="rounded-lg border border-line-soft bg-surface p-3"
            />
          ) : null}
          <ApprovalPanel
            approvalId={approvalId}
            runId={run.id}
            canDecide={canDecide}
          />
        </div>
      ) : null}

      {run.steps
        .filter((s) => s.permission)
        .map((s) => (
          <div
            key={s.id}
            className="flex flex-col gap-3 rounded-xl border border-line bg-raised p-4"
          >
            <span className="flex items-center gap-2 text-[13px] text-warn-ink">
              {stepLabel(s.key)} needs your permission
            </span>
            {s.output ? (
              <Prose
                text={s.output}
                className="rounded-lg border border-line-soft bg-surface p-3"
              />
            ) : null}
            <ApprovalPanel
              approvalId={s.permission!.approvalId}
              runId={run.id}
              canDecide={canDecide}
              mode="permission"
            />
          </div>
        ))}

      {asking.map((s) => (
        <div
          key={s.id}
          className="flex flex-col gap-3 rounded-xl border border-line bg-raised p-4"
        >
          <span className="flex items-center gap-2 text-[13px] text-warn-ink">
            {s.nodeLabel?.split(" · ")[0] ?? stepLabel(s.key)} asks
          </span>
          <div className="output-text rounded-lg border border-line-soft bg-surface p-3">
            {s.question!.prompt}
          </div>
          <QuestionPanel
            approvalId={s.question!.approvalId}
            runId={run.id}
            canAnswer={canDecide}
          />
        </div>
      ))}

      {run.status === "succeeded" && run.output ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h3 className="m-0 text-sm font-medium">Result</h3>
            <button
              type="button"
              className="text-[13px] text-accent-ink transition-colors hover:text-ink"
              onClick={() =>
                void navigator.clipboard.writeText(run.output ?? "")
              }
            >
              Copy
            </button>
          </div>
          <Files files={run.files} />
          <Prose
            text={run.output}
            className="rounded-lg border border-line bg-surface p-3"
          />
        </div>
      ) : null}

      <div className="mt-1 flex items-center justify-between">
        <h3 className="m-0 text-sm font-medium">Steps</h3>
        {/* The whole tree, sub-tasks and outside systems included, on one timeline. */}
        <Link
          to={`/workspaces/${run.workspaceId}/tasks/${run.id}/trace`}
          className="text-[13px] text-accent-ink no-underline transition-colors hover:text-ink"
        >
          Open trace
        </Link>
      </div>
      <ol className="m-0 flex list-none flex-col gap-0.5 p-0">
        {[...latest.values()].map((s) => (
          <StepRow key={s.id} run={run} step={s} />
        ))}
        {run.steps.length === 0 ? (
          <li className="py-2 text-[13px] text-muted">Starting…</li>
        ) : null}
      </ol>
      {revised > 0 ? (
        <p className="m-0 text-xs text-muted">
          {revised} earlier version{revised === 1 ? "" : "s"} replaced, by a
          loop round or your feedback.
        </p>
      ) : null}

      {Object.keys(run.brief).length ? (
        <details className="group rounded-lg border border-line-soft">
          <summary className="flex h-9 cursor-pointer list-none items-center gap-2 px-3 text-[13px] text-ink-2 transition-colors hover:text-ink">
            <span className="flex transition-transform group-open:rotate-90">
              <ChevronIcon />
            </span>
            <span className="flex-1">Brief</span>
            <span className="font-mono text-xs text-muted">
              {Object.keys(run.brief).length}
            </span>
          </summary>
          <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 px-3 pb-3 text-[13px]">
            {Object.entries(run.brief).map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted capitalize">{k}</dt>
                <dd className="m-0 whitespace-pre-wrap text-ink-2">{v}</dd>
              </div>
            ))}
          </dl>
        </details>
      ) : null}

      <div className="mt-auto flex flex-col gap-2 border-t border-line-soft pt-4 text-[13px] text-ink-2">
        <div className="flex items-baseline justify-between">
          <span>Cost of this task</span>
          <span className="font-mono text-xs">
            <span className="text-ink">{money(run.costUsd)}</span> of{" "}
            {money(run.budgetUsd)} limit
          </span>
        </div>
        <Meter used={run.costUsd} of={run.budgetUsd} />
        {active && canRun ? (
          <div className="flex justify-end pt-1">
            <Button
              variant="danger"
              size="sm"
              disabled={cancel.isPending}
              onClick={() => cancel.mutate()}
            >
              Cancel task
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
