import type { WorkspaceDetailDto } from "@conclave/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { api, cleanBrief } from "../../../lib/api";
import { useWorkspaceCan } from "../../../lib/auth";
import { money } from "../../../lib/format";
import { Button, ChoiceMenu, cx, ErrorNote } from "../../../ui";
import { PlusIcon } from "../../../ui/icons";
import { useKept } from "../../../lib/kept";

/**
 * The composer. Folded, it is one line that says what it does; opened, it is the brief, the estimate and Run.
 * It opens on click, on N, and when a link lands on #new-task.
 */
export function NewTaskCard({ ws }: { ws: WorkspaceDetailDto }) {
  const navigate = useNavigate();
  const canRun = useWorkspaceCan(ws, "task:run");
  const qc = useQueryClient();
  // The workflow chosen, what was typed and whether the composer was open stay put while you look elsewhere.
  const [typeId, setTypeId] = useKept(
    `task:workflow:${ws.id}`,
    ws.taskTypes[0]?.id ?? "",
  );
  const taskType = ws.taskTypes.find((t) => t.id === typeId) ?? ws.taskTypes[0];
  const [brief, setBrief, clearBrief] = useKept<Record<string, string>>(
    `task:brief:${ws.id}`,
    {},
  );
  const [showNotes, setShowNotes] = useKept(`task:notes-open:${ws.id}`, false);
  const [open, setOpen] = useKept(`task:composer-open:${ws.id}`, false);
  useEffect(() => {
    if (location.hash === "#new-task") setOpen(true);
  }, [setOpen]);
  const mainRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (open) mainRef.current?.focus();
  }, [open]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key.toLowerCase() !== "n" || e.metaKey || e.ctrlKey || e.altKey)
        return;
      if (
        t &&
        (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
      )
        return;
      e.preventDefault();
      setOpen(true);
    };
    const onHash = () => location.hash === "#new-task" && setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("hashchange", onHash);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("hashchange", onHash);
    };
  }, []);
  // The draft keeps what was typed for every workflow, so switching back loses nothing, but only the
  // chosen workflow's own fields are sent: another workflow's fields would be refused as unknown.
  const fieldKeys = (taskType?.inputFields ?? []).map((f) => f.key).join("\n");
  const own = (b: Record<string, string>) => {
    const keys = new Set(fieldKeys.split("\n"));
    return Object.fromEntries(Object.entries(b).filter(([k]) => keys.has(k)));
  };
  const [debounced, setDebounced] = useState(brief);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(brief), 400);
    return () => clearTimeout(t);
  }, [brief]);

  const estimate = useQuery({
    queryKey: ["estimate", ws.id, taskType?.id, cleanBrief(own(debounced))],
    queryFn: () =>
      api.estimate(ws.id, taskType!.id, cleanBrief(own(debounced))),
    enabled: !!taskType,
  });
  const start = useMutation({
    mutationFn: () =>
      api.startTask(ws.id, taskType!.id, cleanBrief(own(brief))),
    onSuccess: (run) => {
      qc.setQueryData(["task", run.id], run);
      void qc.invalidateQueries({ queryKey: ["tasks", ws.id] });
      clearBrief();
      setShowNotes(false);
      setOpen(false);
      void navigate({ to: `/workspaces/${ws.id}/tasks/${run.id}` });
    },
  });

  if (!taskType) return null;
  const [main, ...rest] = taskType.inputFields;
  const shortFields = rest.filter((f) => f.type === "text");
  const longFields = rest.filter((f) => f.type === "longtext");
  // Only roles that required steps call must have a node; optional steps are skipped without one.
  const requiredRoles = new Set(
    taskType.steps.flatMap((s) =>
      "role" in s && !s.optional && !s.disabled ? [s.role] : [],
    ),
  );
  const unfilled = ws.roles.filter(
    (r) => requiredRoles.has(r.key) && (!r.connectionId || !r.model),
  );
  const asksYou = taskType.steps.some((s) => s.kind === "approval");
  const set = (key: string, value: string) =>
    setBrief((b) => ({ ...b, [key]: value }));
  const ready =
    canRun && main && (brief[main.key] ?? "").trim() && unfilled.length === 0;

  const dirty = Object.values(own(brief)).some((v) => v.trim());
  if (!open) {
    return (
      <section id="new-task" aria-label="New task">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="press flex h-12 w-full items-center gap-3 rounded-xl border border-line bg-surface px-4 text-left text-sm text-muted transition-[background-color,border-color,transform] hover:border-line-strong hover:bg-surface-2 hover:text-ink-2"
        >
          <span className="text-accent-ink">
            <PlusIcon />
          </span>
          <span className="flex-1">
            {canRun
              ? `Start a task in ${ws.name}`
              : "Your role here can read tasks but not run them"}
          </span>
          <kbd className="rounded border border-line px-1.5 text-[11px] text-muted">
            N
          </kbd>
        </button>
      </section>
    );
  }

  return (
    <section
      id="new-task"
      aria-label="New task"
      className="float-in flex flex-col gap-3 rounded-xl border border-line-strong bg-surface p-4"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !dirty) setOpen(false);
      }}
    >
      <div className="flex items-center gap-2">
        <span className="text-[13px] text-muted">Workflow</span>
        <ChoiceMenu
          label="Workflow"
          value={taskType.id}
          onChange={setTypeId}
          options={ws.taskTypes.map((t) => ({
            value: t.id,
            label: t.name,
            description: `${t.steps.length} steps`,
          }))}
        />
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="h-8 rounded-lg px-2 text-[13px] text-muted transition-colors hover:bg-raised hover:text-ink"
        >
          {dirty ? "Fold, keep draft" : "Close"}
        </button>
      </div>
      {main ? (
        <>
          <label htmlFor="brief-main" className="sr-only">
            {main.label}
          </label>
          <textarea
            id="brief-main"
            ref={mainRef}
            rows={3}
            value={brief[main.key] ?? ""}
            onChange={(e) => set(main.key, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && ready)
                start.mutate();
            }}
            placeholder={main.placeholder ?? main.label}
            className="resize-none rounded-lg border border-line bg-raised px-3 py-2.5 text-[15px] leading-6 text-ink transition-colors outline-none placeholder:text-muted hover:border-line-strong focus:border-accent-ink"
          />
        </>
      ) : null}
      {showNotes
        ? longFields.map((f) => (
            <textarea
              key={f.key}
              aria-label={f.label}
              rows={2}
              value={brief[f.key] ?? ""}
              onChange={(e) => set(f.key, e.target.value)}
              placeholder={f.placeholder ?? f.label}
              className="resize-y rounded-lg border border-line bg-raised px-3 py-2 text-[13px] text-ink transition-colors outline-none placeholder:text-muted hover:border-line-strong focus:border-accent-ink"
            />
          ))
        : null}
      <div className="flex flex-wrap items-center gap-2">
        {shortFields.map((f) => (
          <input
            key={f.key}
            aria-label={f.label}
            value={brief[f.key] ?? ""}
            onChange={(e) => set(f.key, e.target.value)}
            placeholder={`${f.label}${f.placeholder ? `: ${f.placeholder}` : ""}`}
            className="h-8 w-[220px] rounded-lg border border-line bg-raised px-3 text-[13px] text-ink transition-colors outline-none placeholder:text-muted hover:border-line-strong focus:border-accent-ink"
          />
        ))}
        {longFields.length > 0 ? (
          <button
            type="button"
            onClick={() => setShowNotes((s) => !s)}
            aria-expanded={showNotes}
            className={cx(
              "h-8 rounded-lg border border-line px-3 text-[13px] text-ink-2 transition-colors hover:border-line-strong hover:text-ink",
              showNotes ? "bg-raised-2" : "bg-raised",
            )}
          >
            {showNotes ? "Hide " : "Add "}
            {longFields.map((f) => f.label.toLowerCase()).join(", ")}
          </button>
        ) : null}
        <span className="flex-1" />
        <span className="font-mono text-xs text-muted" aria-live="polite">
          {estimate.data
            ? `≈ ${money(estimate.data.medianUsd)}–${money(estimate.data.p90Usd)}`
            : "Estimating…"}
          {estimate.data?.confidence === "none" ? " (rough)" : ""}
          {estimate.data?.medianSeconds
            ? ` · ${Math.max(1, Math.round(estimate.data.medianSeconds / 60))} min`
            : ""}
          {asksYou ? " · asks you before delivering" : ""}
        </span>
        <Button
          variant="primary"
          disabled={!ready || start.isPending}
          onClick={() => start.mutate()}
        >
          {start.isPending ? "Starting…" : "Start task"}
        </Button>
      </div>
      {!canRun ? (
        <p className="m-0 text-[13px] text-muted">
          Your role here can read tasks but not run them
        </p>
      ) : null}
      {unfilled.length > 0 ? (
        <p className="m-0 text-[13px] text-warn-ink">
          {unfilled.map((r) => r.name).join(", ")}{" "}
          {unfilled.length === 1 ? "has" : "have"} no model yet.{" "}
          <Link to={`/workspaces/${ws.id}/team`}>Choose one in Team</Link>.
        </p>
      ) : null}
      <ErrorNote error={start.error} />
    </section>
  );
}
