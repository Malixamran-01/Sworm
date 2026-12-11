import type { InboxItemDto } from "@conclave/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { api } from "../../lib/api";
import { useCan } from "../../lib/auth";
import { ago } from "../../lib/format";
import { markFor } from "../../shell/Sidebar";
import { Button, cx, Empty, PageHeader, Select } from "../../ui";
import {
  ApproveIcon,
  BudgetIcon,
  InboxIcon,
  ProblemIcon,
  QuestionIcon,
  ResultIcon,
} from "../../ui/icons";
import { ApprovalPanel, useDecide } from "./ApprovalActions";
import { plainText } from "../../ui/Prose";
import { QuestionPanel } from "./QuestionPanel";
import { useKept } from "../../lib/kept";

type Filter = "all" | "needs" | "done" | "problems";

const isNeeds = (i: InboxItemDto) =>
  (i.kind === "approval" || i.kind === "question") && !i.resolved;
const isProblem = (i: InboxItemDto) =>
  i.kind === "problem" || i.kind === "budget";

/** Each kind of item has one mark, in the colour of what it asks: waiting, done or wrong. */
const KIND: Record<string, { icon: ReactNode; tone: string; word: string }> = {
  approval: {
    icon: <ApproveIcon size={20} />,
    tone: "text-warn-ink",
    word: "Approval",
  },
  question: {
    icon: <QuestionIcon size={20} />,
    tone: "text-warn-ink",
    word: "Question",
  },
  result: { icon: <ResultIcon size={20} />, tone: "text-good", word: "Done" },
  problem: {
    icon: <ProblemIcon size={20} />,
    tone: "text-bad",
    word: "Problem",
  },
  budget: {
    icon: <BudgetIcon size={20} />,
    tone: "text-warn-ink",
    word: "Budget",
  },
};

/** "Approve the brief: Heat pumps" → the task, and what it wants. */
function split(item: InboxItemDto) {
  const at = item.title.indexOf(": ");
  if (at < 0) return { ask: null, task: item.title };
  return { ask: item.title.slice(0, at), task: item.title.slice(at + 2) };
}

/** Pictures, video and sound a waiting task has made, small, so they can be judged from here. */
function MadeSoFar({ runId }: { runId: string }) {
  const task = useQuery({ queryKey: ["task", runId], queryFn: () => api.task(runId), staleTime: 30_000 });
  const latest = new Map<string, NonNullable<typeof task.data>["steps"][number]>();
  for (const s of task.data?.steps ?? []) if (s.status !== "superseded") latest.set(s.key, s);
  const files = [...latest.values()].reverse().flatMap((s) => s.files ?? []);
  if (!files.length) return null;
  return (
    <ul className="m-0 ml-[68px] flex list-none flex-wrap gap-2 p-0" aria-label="Made so far">
      {files.slice(0, 6).map((f) => (
        <li key={f.id}>
          <a href={f.url} target="_blank" rel="noreferrer" title={`Open ${f.name}`} className="block overflow-hidden rounded-lg border border-line bg-sunken">
            {f.kind === "image" ? (
              <img src={f.url} alt={f.name} loading="lazy" className="block size-24 object-cover" />
            ) : (
              <span className="grid size-24 place-items-center px-2 text-center text-xs text-muted">{f.kind === "video" ? "Video" : f.kind === "audio" ? "Sound" : "File"}</span>
            )}
          </a>
        </li>
      ))}
    </ul>
  );
}

function Row({ item, first }: { item: InboxItemDto; first: boolean }) {
  const qc = useQueryClient();
  const [changing, setChanging] = useState(false);
  const canDecide = useCan("approval:decide");
  const decide = useDecide(item.approvalId ?? "", item.runId);
  const read = useMutation({
    mutationFn: () => api.markRead(item.id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["inbox"] }),
  });
  const taskLink =
    item.runId && item.workspaceId
      ? `/workspaces/${item.workspaceId}/tasks/${item.runId}`
      : null;
  const unread = !item.readAt && !item.resolved;
  const kind = KIND[item.kind] ?? KIND.result!;
  const { ask, task } = split(item);
  const metaTone =
    item.kind === "problem"
      ? "text-bad"
      : item.kind === "budget"
        ? "text-warn-ink"
        : "text-muted";
  const openLink = (label: string, to: string | null) =>
    to ? (
      <Link
        to={to}
        onClick={() => unread && read.mutate()}
        className="flex h-[34px] items-center rounded-lg border border-line-strong px-3 text-[13px] font-semibold text-ink no-underline hover:bg-sunken"
      >
        {label}
      </Link>
    ) : null;

  return (
    <div
      role="listitem"
      className={cx(
        "flex flex-col gap-3 px-[18px] py-3.5",
        !first && "border-t border-line-soft",
        item.resolved && "opacity-60",
      )}
    >
      <div className="flex flex-wrap items-center gap-3.5">
        <span
          className={cx(
            "h-2 w-2 shrink-0 rounded-full",
            unread ? "bg-accent" : "bg-transparent",
          )}
          aria-hidden
        />
        {unread ? <span className="sr-only">Unread: </span> : null}
        <span
          className={cx(
            "grid w-6 shrink-0 place-items-center",
            kind.tone,
            item.resolved && "opacity-70",
          )}
          title={kind.word}
        >
          {kind.icon}
          <span className="sr-only">{kind.word}: </span>
        </span>
        <span className="flex min-w-[240px] flex-1 flex-col gap-1">
          <span className="text-sm font-medium text-ink">{task}</span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
            {item.workspaceId ? (
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2 w-2 rounded-[2px]"
                  style={{ background: markFor(item.workspaceId) }}
                  aria-hidden
                />
                {item.workspaceName}
              </span>
            ) : null}
            {ask ? (
              <span
                className={metaTone === "text-muted" ? "text-ink-2" : metaTone}
              >
                {ask}
              </span>
            ) : null}
            <span
              className="font-mono"
              title={new Date(item.createdAt).toLocaleString()}
            >
              {ago(item.createdAt)}
            </span>
          </span>
        </span>
        {item.kind === "question" && !item.resolved ? (
          openLink("Open", taskLink)
        ) : isNeeds(item) && item.approvalId && canDecide ? (
          <>
            {openLink("Open", taskLink)}
            <Button
              size="sm"
              className="!h-[34px]"
              onClick={() => setChanging((c) => !c)}
              aria-expanded={changing}
            >
              Changes
            </Button>
            <Button
              variant="success"
              size="sm"
              className="!h-[34px]"
              disabled={decide.isPending}
              onClick={() => decide.mutate({ decision: "approve" })}
            >
              Approve
            </Button>
          </>
        ) : item.kind === "budget" ? (
          openLink(
            "Adjust",
            item.workspaceId ? `/workspaces/${item.workspaceId}/team` : null,
          )
        ) : (
          openLink("Open", taskLink)
        )}
      </div>
      {isNeeds(item) && item.body ? (
        <p className="m-0 ml-[68px] line-clamp-2 border-l-2 border-line-strong pl-3 text-[13px] leading-5 text-ink-2">
          {plainText(item.body)}
        </p>
      ) : null}
      {item.kind === "approval" && !item.resolved && item.runId ? <MadeSoFar runId={item.runId} /> : null}
      {item.kind === "question" && !item.resolved && item.approvalId ? (
        <div className="ml-[68px]">
          <QuestionPanel
            approvalId={item.approvalId}
            runId={item.runId}
            canAnswer={canDecide}
            layout="row"
          />
        </div>
      ) : null}
      {changing && item.approvalId ? (
        <div className="ml-[68px]">
          <ApprovalPanel
            approvalId={item.approvalId}
            runId={item.runId}
            layout="row"
          />
        </div>
      ) : null}
    </div>
  );
}

export function InboxPage() {
  const qc = useQueryClient();
  const inbox = useQuery({ queryKey: ["inbox"], queryFn: api.inbox });
  const workspaces = useQuery({
    queryKey: ["workspaces"],
    queryFn: api.workspaces,
  });
  const [filter, setFilter] = useKept<Filter>("inbox:filter", "all");
  const [ws, setWs] = useKept("inbox:workspace", "");
  const all = (inbox.data ?? []).filter((i) => !ws || i.workspaceId === ws);
  const counts = {
    all: all.length,
    needs: all.filter(isNeeds).length,
    done: all.filter((i) => i.kind === "result").length,
    problems: all.filter(isProblem).length,
  };
  const items = all.filter(
    (i) =>
      filter === "all" ||
      (filter === "needs"
        ? isNeeds(i)
        : filter === "done"
          ? i.kind === "result"
          : isProblem(i)),
  );
  const unread = all.filter(
    (i) =>
      !i.readAt &&
      !i.resolved &&
      i.kind !== "approval" &&
      i.kind !== "question",
  );
  const markAll = useMutation({
    mutationFn: () => Promise.all(unread.map((i) => api.markRead(i.id))),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["inbox"] }),
  });

  const tabs: { key: Filter; label: string; icon: ReactNode }[] = [
    { key: "all", label: "All", icon: <InboxIcon size={16} /> },
    { key: "needs", label: "Needs you", icon: <ApproveIcon /> },
    { key: "done", label: "Done", icon: <ResultIcon /> },
    { key: "problems", label: "Problems", icon: <ProblemIcon /> },
  ];

  return (
    <main className="mx-auto flex w-full max-w-[1040px] flex-col gap-4 px-4 py-5 md:px-9 md:py-7">
      <PageHeader
        title="Inbox"
        actions={
          <>
            <label htmlFor="inbox-ws" className="sr-only">
              Workspace
            </label>
            <Select
              id="inbox-ws"
              value={ws}
              onChange={(e) => setWs(e.target.value)}
            >
              <option value="">All workspaces</option>
              {workspaces.data?.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </Select>
            <Button
              disabled={unread.length === 0 || markAll.isPending}
              onClick={() => markAll.mutate()}
            >
              Mark all read
            </Button>
          </>
        }
      />
      <nav aria-label="Filter" className="flex gap-6 border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            aria-current={filter === t.key ? "page" : undefined}
            onClick={() => setFilter(t.key)}
            className={cx(
              "group -mb-px flex items-center gap-2 border-b-2 px-0.5 py-2.5 text-sm transition-colors",
              filter === t.key
                ? "border-chart text-ink"
                : "border-transparent text-ink-2 hover:text-ink",
            )}
          >
            <span
              className={
                filter === t.key
                  ? "text-accent-ink"
                  : "text-muted group-hover:text-ink-2"
              }
            >
              {t.icon}
            </span>
            {t.label}
            <span className="font-mono text-xs text-muted">
              {counts[t.key]}
            </span>
          </button>
        ))}
      </nav>
      {items.length > 0 ? (
        <div
          role="list"
          className="overflow-hidden rounded-[14px] border border-line bg-surface"
        >
          {items.map((i, n) => (
            <Row key={i.id} item={i} first={n === 0} />
          ))}
        </div>
      ) : (
        <Empty title="Nothing here">
          Approvals, results and problems show up here as soon as they happen.
        </Empty>
      )}
    </main>
  );
}
