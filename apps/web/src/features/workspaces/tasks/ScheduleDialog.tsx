import type { RunSummaryDto, TriggerSchedule, WorkspaceDto } from "@conclave/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../../../lib/api";
import { Button, ChoiceMenu, CloseButton, ErrorNote, Field, Input, Modal } from "../../../ui";

type Repeat = "weekdays" | "monday" | "daily" | "hourly";
const REPEATS: { value: Repeat; label: string; description?: string }[] = [
  { value: "weekdays", label: "Every weekday", description: "Monday to Friday" },
  { value: "monday", label: "Every Monday" },
  { value: "daily", label: "Every day" },
  { value: "hourly", label: "Every hour", description: "Around the clock" },
];

function scheduleOf(repeat: Repeat, at: string): TriggerSchedule {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (repeat === "hourly") return { mode: "interval", everyMinutes: 60 };
  if (repeat === "weekdays") return { mode: "daily", at, timeZone, days: [1, 2, 3, 4, 5] };
  if (repeat === "monday") return { mode: "daily", at, timeZone, days: [1] };
  return { mode: "daily", at, timeZone };
}

/** Turns one task into a schedule that starts the same workflow with the same brief. */
export function ScheduleDialog({ task, workspace, onClose }: { task: RunSummaryDto | null; workspace: WorkspaceDto; onClose: () => void }) {
  const qc = useQueryClient();
  const [repeat, setRepeat] = useState<Repeat>("weekdays");
  const [at, setAt] = useState("09:00");
  const [name, setName] = useState("");
  useEffect(() => {
    if (task) setName(task.title);
  }, [task]);
  const full = useQuery({ queryKey: ["task", task?.id], queryFn: () => api.task(task!.id), enabled: !!task });
  const save = useMutation({
    mutationFn: () =>
      api.createTrigger(workspace.id, {
        name: name.trim() || task!.title,
        kind: "schedule",
        taskTypeId: task!.taskTypeId,
        schedule: scheduleOf(repeat, at),
        brief: full.data?.brief ?? {},
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["triggers", workspace.id] });
      onClose();
    },
  });

  return (
    <Modal open={!!task} onClose={onClose} label="Repeat on a schedule">
      <div className="flex items-center gap-3 border-b border-line py-4 pr-4 pl-6">
        <h2 className="m-0 flex-1 text-base font-medium">Repeat on a schedule</h2>
        <CloseButton onClick={onClose} />
      </div>
      <form
        className="flex flex-col gap-4 p-6"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <p className="m-0 text-sm leading-[22px] text-ink-2">
          Starts <span className="text-ink">{task?.taskTypeName}</span> with the same brief. Each run uses the workspace budget and stops for approval where the workflow asks.
        </p>
        <Field label="Name" htmlFor="sch-name">
          <Input id="sch-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
        </Field>
        <div className="grid grid-cols-[1fr_136px] gap-3">
          <Field label="Repeat">
            <ChoiceMenu value={repeat} options={REPEATS} onChange={setRepeat} label="Repeat" className="w-full" />
          </Field>
          <Field label="At" htmlFor="sch-at">
            <Input id="sch-at" type="time" value={at} onChange={(e) => setAt(e.target.value)} disabled={repeat === "hourly"} />
          </Field>
        </div>
        <p className="m-0 text-xs text-muted">Times are in your time zone. You can pause or change it under Settings, triggers</p>
        <ErrorNote error={save.error ?? full.error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={!full.data || save.isPending}>
            Create schedule
          </Button>
        </div>
      </form>
    </Modal>
  );
}
