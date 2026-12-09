import type { RunSummaryDto } from "@conclave/contract";

export type Seg = "done" | "wait" | "run" | "fail" | "todo";

const COLOR: Record<Seg, string> = {
  done: "bg-chart",
  wait: "bg-warn-strong",
  run: "bg-accent-ink",
  fail: "bg-bad",
  todo: "bg-line-strong",
};

/** Segments for a task from its summary: steps done, then where it stands now, then the rest. */
export function railOf(t: Pick<RunSummaryDto, "status" | "stepsDone" | "stepsTotal">): Seg[] {
  const total = Math.max(1, t.stepsTotal);
  const done = Math.min(t.stepsDone, total);
  if (t.status === "succeeded") return Array<Seg>(total).fill("done");
  const now: Seg | null = t.status === "waiting" ? "wait" : t.status === "failed" ? "fail" : t.status === "running" || t.status === "queued" ? "run" : null;
  return Array.from({ length: total }, (_, i) => (i < done ? "done" : i === done && now ? now : "todo"));
}

export const railLabel = (segs: Seg[]) => `${segs.filter((s) => s === "done").length} of ${segs.length} steps done`;

/**
 * The step rail: one short segment per workflow step. Conclave's signature detail, used on task
 * rows and in hover cards in place of status pills.
 */
export function StepRail({ segs, max = 8 }: { segs: Seg[]; max?: number }) {
  const shown = segs.length > max ? segs.slice(segs.length - max) : segs;
  return (
    <span className="flex items-center gap-0.5" role="img" aria-label={railLabel(segs)}>
      {shown.map((s, i) => (
        <span key={i} className={`h-1 w-3.5 rounded-sm ${COLOR[s]}`} />
      ))}
    </span>
  );
}

export const segColor = (s: Seg) => COLOR[s];
