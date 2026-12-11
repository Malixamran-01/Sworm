import type {
  InboxItemDto,
  RunSummaryDto,
  WorkspaceDto,
} from "@conclave/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { api, cleanBrief } from "../../lib/api";
import { greeting, money, stepLabel } from "../../lib/format";
import { markFor } from "../../shell/Sidebar";
import {
  Button,
  Card,
  cx,
  ErrorNote,
  SectionTitle,
  Select,
  StatusGlyph,
} from "../../ui";
import { PlusIcon } from "../../ui/icons";
import { Mark, WorkspaceMark, type MarkName } from "../../ui/marks";
import { plainText } from "../../ui/Prose";
import { railLabel, railOf, StepRail } from "../../ui/rail";
import { useDecide } from "../inbox/ApprovalActions";
import { useKept } from "../../lib/kept";

function Onboarding({
  hasConnection,
  hasWorkspace,
}: {
  hasConnection: boolean;
  hasWorkspace: boolean;
}) {
  const steps = [
    {
      done: hasConnection,
      title: "Connect a model",
      body: "An Anthropic key, any OpenAI-compatible server, or the free mock model.",
      to: "/connections",
      cta: "Add a connection",
    },
    {
      done: hasWorkspace,
      title: "Create a workspace",
      body: "Start from the Research Brief template: a researcher, an editor, and you approving.",
      to: "/workspaces/new",
      cta: "Create a workspace",
    },
    {
      done: false,
      title: "Run a task and approve it",
      body: "Write a brief, check the estimate, run it, then approve the draft.",
      to: "",
      cta: "",
    },
  ];
  return (
    <Card as="section" className="flex flex-col gap-4 rounded-2xl p-5">
      <SectionTitle>Get to your first result</SectionTitle>
      <ol className="m-0 flex list-none flex-col gap-3 p-0">
        {steps.map((s, i) => (
          <li key={s.title} className="flex items-center gap-3">
            <span
              className={cx(
                "flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full text-xs font-medium",
                s.done ? "bg-good-soft text-good" : "bg-line-soft text-muted",
              )}
              aria-hidden
            >
              {s.done ? "✓" : i + 1}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span
                className={cx(
                  "text-sm font-semibold",
                  s.done && "text-muted line-through",
                )}
              >
                {s.title}
              </span>
              <span className="text-[13px] text-muted">{s.body}</span>
            </span>
            {!s.done && s.to ? (
              <Link to={s.to} className="text-[13px] font-semibold">
                {s.cta}
              </Link>
            ) : null}
          </li>
        ))}
      </ol>
    </Card>
  );
}

function StartTask({ workspaces }: { workspaces: WorkspaceDto[] }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [keptWs, setWsId] = useKept("home:workspace", workspaces[0]!.id);
  // A workspace that was deleted since falls back to the first one.
  const wsId = workspaces.some((w) => w.id === keptWs)
    ? keptWs
    : workspaces[0]!.id;
  const ws = useQuery({
    queryKey: ["workspace", wsId],
    queryFn: () => api.workspace(wsId),
  });
  const [ttId, setTtId] = useKept<string | null>(`home:workflow:${wsId}`, null);
  const taskType =
    ws.data?.taskTypes.find((t) => t.id === ttId) ?? ws.data?.taskTypes[0];
  const field = taskType?.inputFields[0];
  const [text, setText, clearText] = useKept(`home:brief:${wsId}`, "");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(text), 400);
    return () => clearTimeout(t);
  }, [text]);
  const brief = field ? cleanBrief({ [field.key]: debounced }) : {};
  const estimate = useQuery({
    queryKey: ["estimate", wsId, taskType?.id, brief],
    queryFn: () => api.estimate(wsId, taskType!.id, brief),
    enabled: !!taskType,
  });
  const start = useMutation({
    mutationFn: () =>
      api.startTask(wsId, taskType!.id, cleanBrief({ [field!.key]: text })),
    onSuccess: (run) => {
      qc.setQueryData(["task", run.id], run);
      clearText();
      void navigate({ to: `/workspaces/${wsId}/tasks/${run.id}` });
    },
  });

  return (
    <Card
      as="section"
      aria-label="Start a task"
      className="flex flex-col gap-3 rounded-2xl p-[18px]"
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <label htmlFor="home-ws" className="text-[13px] text-muted">
          In
        </label>
        <Select
          id="home-ws"
          value={wsId}
          onChange={(e) => {
            setWsId(e.target.value);
            setTtId(null);
          }}
          className="text-sm"
        >
          {workspaces.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </Select>
        <label htmlFor="home-tt" className="text-[13px] text-muted">
          make a
        </label>
        <Select
          id="home-tt"
          value={taskType?.id ?? ""}
          onChange={(e) => setTtId(e.target.value)}
          className="text-sm"
        >
          {ws.data?.taskTypes.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name.toLowerCase()}
            </option>
          ))}
        </Select>
      </div>
      <label htmlFor="home-brief" className="sr-only">
        {field?.label ?? "Brief"}
      </label>
      <textarea
        id="home-brief"
        rows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={
          field?.placeholder
            ? `${field.placeholder}`
            : "Describe what you want…"
        }
        className="resize-none border-0 bg-transparent px-0.5 py-1 text-base leading-normal text-ink outline-none placeholder:text-muted"
      />
      <ErrorNote error={start.error} />
      <div className="flex flex-wrap items-center gap-2.5">
        {taskType && taskType.inputFields.length > 1 ? (
          <Link to={`/workspaces/${wsId}`} className="text-[13px] text-muted">
            More fields in the workspace
          </Link>
        ) : null}
        <span className="flex-1" />
        <span className="text-[13px] text-muted">
          {estimate.data
            ? `Estimated ${money(estimate.data.medianUsd)}–${money(estimate.data.p90Usd)}`
            : "Estimating…"}
          {estimate.data?.medianSeconds
            ? ` · about ${Math.max(1, Math.round(estimate.data.medianSeconds / 60))} min`
            : ""}
        </span>
        <Button
          variant="primary"
          size="lg"
          disabled={!text.trim() || !taskType || start.isPending}
          onClick={() => start.mutate()}
        >
          {start.isPending ? "Starting…" : "Start task"}
        </Button>
      </div>
    </Card>
  );
}

const NEEDS_MARK: Record<
  string,
  { mark: MarkName; tone: string; word: string }
> = {
  approval: { mark: "approval", tone: "text-warn-ink", word: "Approval" },
  question: { mark: "channel", tone: "text-warn-ink", word: "Question" },
  problem: { mark: "stop", tone: "text-bad", word: "Problem" },
  budget: { mark: "budget", tone: "text-warn-ink", word: "Budget" },
};

/** "Approve the brief: Heat pumps" → what it wants, and the task. */
function splitTitle(title: string) {
  const at = title.indexOf(": ");
  return at < 0
    ? { ask: null, task: title }
    : { ask: title.slice(0, at), task: title.slice(at + 2) };
}

function NeedsYouRow({ item }: { item: InboxItemDto }) {
  const decide = useDecide(item.approvalId ?? "", item.runId);
  const look = NEEDS_MARK[item.kind] ?? NEEDS_MARK.problem!;
  const { ask, task } = splitTitle(item.title);
  const to =
    item.runId && item.workspaceId
      ? `/workspaces/${item.workspaceId}/tasks/${item.runId}`
      : "/inbox";
  const preview = item.body
    ? plainText(item.body).replace(/\s+/g, " ").trim()
    : "";
  return (
    <li className="flex flex-wrap items-center gap-3.5 border-t border-line-soft px-4 py-3 first:border-t-0">
      <span
        className={cx("grid w-5 shrink-0 place-items-center", look.tone)}
        title={look.word}
      >
        <Mark name={look.mark} size={18} />
        <span className="sr-only">{look.word}: </span>
      </span>
      <div className="flex min-w-[220px] flex-1 flex-col gap-1">
        <span className="text-sm font-medium text-ink">{task}</span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted">
          {item.workspaceId ? (
            <span className="inline-flex items-center gap-1.5">
              <WorkspaceMark color={markFor(item.workspaceId)} size={8} />
              {item.workspaceName}
            </span>
          ) : null}
          {ask ? <span className={look.tone}>{ask}</span> : null}
          {preview ? (
            <span className="line-clamp-1 min-w-0 flex-1 basis-[240px]">
              {preview}
            </span>
          ) : null}
        </span>
      </div>
      <Link
        to={to}
        className="flex h-8 items-center rounded-lg border border-line-strong px-3 text-[13px] text-ink no-underline hover:bg-raised"
      >
        Open
      </Link>
      {item.kind === "approval" && item.approvalId ? (
        <Button
          variant="primary"
          size="sm"
          className="!h-8"
          disabled={decide.isPending}
          onClick={() => decide.mutate({ decision: "approve" })}
        >
          Approve
        </Button>
      ) : null}
    </li>
  );
}

function RunningRow({ run }: { run: RunSummaryDto }) {
  const segs = railOf(run);
  return (
    <li className="border-t border-line-soft first:border-t-0">
      <Link
        to={`/workspaces/${run.workspaceId}/tasks/${run.id}`}
        className="flex flex-wrap items-center gap-3.5 px-4 py-3 text-ink no-underline transition-colors hover:bg-raised/40"
      >
        <span className="grid w-5 shrink-0 place-items-center text-accent-ink">
          <StatusGlyph glyph="run" size={16} />
        </span>
        <span className="flex min-w-[200px] flex-1 flex-col gap-1">
          <span className="text-sm font-medium">{run.title}</span>
          <span className="flex items-center gap-2 text-xs text-muted">
            <WorkspaceMark color={markFor(run.workspaceId)} size={8} />
            {run.workspaceName}
            {run.currentStep ? (
              <span className="text-ink-2">{stepLabel(run.currentStep)}</span>
            ) : run.status === "queued" ? (
              <span>Starting</span>
            ) : null}
          </span>
        </span>
        <span className="flex items-center gap-2.5" title={railLabel(segs)}>
          <StepRail segs={segs} />
          <span className="font-mono text-xs text-muted">
            {run.stepsDone}/{run.stepsTotal}
          </span>
        </span>
        <span className="w-16 text-right font-mono text-xs text-ink-2">
          {money(run.costUsd)}
        </span>
      </Link>
    </li>
  );
}

/** One figure that matters, with its mark and what it counts. */
function Figure({
  mark,
  tone,
  value,
  label,
  children,
}: {
  mark: ReactNode;
  tone: string;
  value: ReactNode;
  label: string;
  children?: ReactNode;
}) {
  return (
    <Card className="flex min-w-[180px] flex-1 flex-col gap-2 p-4">
      <span className="flex items-center gap-2 text-[13px] text-muted">
        <span className={tone}>{mark}</span>
        {label}
      </span>
      <span className="font-mono text-2xl text-ink tabular-nums">{value}</span>
      {children}
    </Card>
  );
}

export function HomePage() {
  const connections = useQuery({
    queryKey: ["connections"],
    queryFn: api.connections,
  });
  const workspaces = useQuery({
    queryKey: ["workspaces"],
    queryFn: api.workspaces,
  });
  const inbox = useQuery({ queryKey: ["inbox"], queryFn: api.inbox });
  const active = useQuery({ queryKey: ["active"], queryFn: api.activeTasks });

  const wsList = workspaces.data ?? [];
  const needsYou = (inbox.data ?? []).filter(
    (i) =>
      !i.resolved &&
      (i.kind === "approval" ||
        (!i.readAt && (i.kind === "problem" || i.kind === "budget"))),
  );
  const running = (active.data ?? []).filter(
    (r) => r.status === "queued" || r.status === "running",
  );
  const spent = wsList.reduce((n, w) => n + w.monthSpendUsd, 0);
  const budget = wsList.reduce((n, w) => n + w.budgetMonthUsd, 0);
  const hasConnection = (connections.data?.length ?? 0) > 0;
  const loaded = connections.isSuccess && workspaces.isSuccess;

  return (
    <main className="flex flex-col gap-6 px-4 py-5 md:px-10 md:py-8">
      <header className="flex flex-col gap-1.5">
        <h1 className="m-0 text-[28px] font-medium tracking-[-0.02em]">
          {greeting()}
        </h1>
      </header>

      <div className="flex flex-wrap gap-3" aria-label="At a glance">
        <Figure
          mark={<Mark name="approval" />}
          tone="text-warn-ink"
          value={needsYou.length}
          label="Needs you now"
        />
        <Figure
          mark={<Mark name="workflow" />}
          tone="text-accent-ink"
          value={running.length}
          label="Running now"
        />
        <Figure
          mark={<Mark name="budget" />}
          tone="text-muted"
          value={money(spent)}
          label="Spent this month"
        >
          <span className="flex flex-col gap-1.5">
            <span
              className="h-1 w-full overflow-hidden rounded-full bg-line-strong"
              aria-hidden
            >
              <span
                className={cx(
                  "block h-full rounded-full",
                  budget && spent / budget >= 0.8
                    ? "bg-warn-strong"
                    : "bg-chart",
                )}
                style={{
                  width: `${budget ? Math.min(100, Math.max(spent > 0 ? 2 : 0, (spent / budget) * 100)) : 0}%`,
                }}
              />
            </span>
            <span className="font-mono text-xs text-muted">
              of {money(budget)}
            </span>
          </span>
        </Figure>
      </div>

      {loaded && (!hasConnection || wsList.length === 0) ? (
        <Onboarding
          hasConnection={hasConnection}
          hasWorkspace={wsList.length > 0}
        />
      ) : null}
      {wsList.length > 0 ? <StartTask workspaces={wsList} /> : null}

      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_460px] flex-col gap-3">
          <SectionTitle count={needsYou.length}>Needs you</SectionTitle>
          {needsYou.length ? (
            <Card as="section" className="overflow-hidden p-0">
              <ul className="m-0 list-none p-0">
                {needsYou.map((i) => (
                  <NeedsYouRow key={i.id} item={i} />
                ))}
              </ul>
            </Card>
          ) : null}
          {needsYou.length === 0 ? (
            <p className="m-0 text-[13px] text-muted">
              Nothing waiting for you.
            </p>
          ) : null}

          <SectionTitle count={running.length} className="mt-3">
            Running now
          </SectionTitle>
          {running.length ? (
            <Card as="section" className="overflow-hidden p-0">
              <ul className="m-0 list-none p-0">
                {running.map((r) => (
                  <RunningRow key={r.id} run={r} />
                ))}
              </ul>
            </Card>
          ) : null}
          {running.length === 0 ? (
            <p className="m-0 text-[13px] text-muted">No tasks running.</p>
          ) : null}
        </div>

        <div className="flex max-w-[380px] flex-[1_1_300px] flex-col gap-3">
          <SectionTitle>Workspaces</SectionTitle>
          {wsList.length ? (
            <Card as="section" className="overflow-hidden p-0">
              <ul className="m-0 list-none p-0">
                {wsList.map((w) => {
                  const pct =
                    w.budgetMonthUsd > 0
                      ? Math.min(1, w.monthSpendUsd / w.budgetMonthUsd)
                      : 0;
                  return (
                    <li
                      key={w.id}
                      className="border-t border-line-soft first:border-t-0"
                    >
                      <Link
                        to={`/workspaces/${w.id}`}
                        className="flex items-center gap-3 px-4 py-3 text-ink no-underline transition-colors hover:bg-raised/40"
                      >
                        <WorkspaceMark color={markFor(w.id)} />
                        <span className="min-w-0 flex-1 truncate text-sm">
                          {w.name}
                        </span>
                        {w.waitingTasks ? (
                          <span
                            className="inline-flex items-center gap-1 font-mono text-xs text-warn-ink"
                            title={`${w.waitingTasks} waiting on you`}
                          >
                            <StatusGlyph glyph="wait" size={12} />
                            {w.waitingTasks}
                          </span>
                        ) : null}
                        {w.runningTasks ? (
                          <span
                            className="inline-flex items-center gap-1 font-mono text-xs text-accent-ink"
                            title={`${w.runningTasks} running`}
                          >
                            <StatusGlyph glyph="run" size={12} />
                            {w.runningTasks}
                          </span>
                        ) : null}
                        <span
                          className="flex w-16 flex-col items-end gap-1"
                          title={`${money(w.monthSpendUsd)} of ${money(w.budgetMonthUsd)} this month`}
                        >
                          <span className="font-mono text-xs text-ink-2">
                            {money(w.monthSpendUsd)}
                          </span>
                          <span
                            className="h-0.5 w-full overflow-hidden rounded-full bg-line-strong"
                            aria-hidden
                          >
                            <span
                              className="block h-full rounded-full bg-chart"
                              style={{
                                width: `${Math.max(pct > 0 ? 4 : 0, pct * 100)}%`,
                              }}
                            />
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </Card>
          ) : null}
          <Link
            to="/workspaces/new"
            className="flex min-h-[64px] items-center justify-center rounded-[14px] border border-dashed border-line-dashed text-[13px] font-semibold text-ink-2 no-underline hover:border-accent hover:text-accent-ink"
          >
            <span className="inline-flex items-center gap-2">
              <PlusIcon size={14} />
              Create a workspace
            </span>
          </Link>
          {wsList.length > 0 ? (
            <Card as="section" className="flex flex-col gap-2.5 p-4">
              <div className="flex items-baseline justify-between">
                <span className="text-sm font-medium">
                  Spend by workspace this month
                </span>
                <span className="font-mono text-xs text-muted">
                  {money(spent)}
                </span>
              </div>
              <div
                className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-line-soft"
                aria-hidden
              >
                {wsList
                  .filter((w) => w.monthSpendUsd > 0)
                  .map((w) => (
                    <span
                      key={w.id}
                      className="h-full"
                      style={{
                        flexGrow: w.monthSpendUsd,
                        background: markFor(w.id),
                      }}
                    />
                  ))}
              </div>
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                {[...wsList]
                  .sort((a, b) => b.monthSpendUsd - a.monthSpendUsd)
                  .map((w) => (
                    <li key={w.id} className="flex items-center gap-2 text-xs">
                      <WorkspaceMark color={markFor(w.id)} size={8} />
                      <span className="flex-1 truncate text-ink-2">
                        {w.name}
                      </span>
                      <span className="font-mono text-muted">
                        {money(w.monthSpendUsd)}
                      </span>
                    </li>
                  ))}
              </ul>
            </Card>
          ) : null}
        </div>
      </div>
    </main>
  );
}
