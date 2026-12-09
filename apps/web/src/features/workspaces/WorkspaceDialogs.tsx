import type { WorkspaceDto } from "@conclave/contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { Button, CloseButton, ErrorNote, Field, Input, Modal } from "../../ui";

function Head({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <div className="flex items-center gap-3 border-b border-line py-4 pr-4 pl-6">
      <h2 className="m-0 flex-1 text-base font-medium">{title}</h2>
      <CloseButton onClick={onClose} />
    </div>
  );
}

export function RenameWorkspaceDialog({ ws, onClose }: { ws: WorkspaceDto | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  useEffect(() => {
    setName(ws?.name ?? "");
    setDescription(ws?.description ?? "");
  }, [ws]);
  const save = useMutation({
    mutationFn: () => api.renameWorkspace(ws!.id, { name, description }),
    onSuccess: (d) => {
      qc.setQueryData(["workspace", d.id], d);
      void qc.invalidateQueries({ queryKey: ["workspaces"] });
      onClose();
    },
  });
  return (
    <Modal open={!!ws} onClose={onClose} label="Rename workspace">
      <Head title="Rename workspace" onClose={onClose} />
      <form
        className="flex flex-col gap-4 p-6"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label="Name" htmlFor="ws-name">
          <Input id="ws-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus />
        </Field>
        <Field label="What it does, in one line" htmlFor="ws-desc">
          <Input id="ws-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={400} />
        </Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={!name.trim() || save.isPending}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Says what happens before it happens, and asks for the name so a slip of the mouse can't do it. */
export function DeleteWorkspaceDialog({ ws, onClose }: { ws: WorkspaceDto | null; onClose: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [typed, setTyped] = useState("");
  useEffect(() => setTyped(""), [ws]);
  const del = useMutation({
    mutationFn: () => api.deleteWorkspace(ws!.id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["workspaces"] });
      if (ws && pathname.startsWith(`/workspaces/${ws.id}`)) void navigate({ to: "/" });
      onClose();
    },
  });
  const active = ws ? ws.waitingTasks + ws.runningTasks : 0;
  return (
    <Modal open={!!ws} onClose={onClose} label={`Delete ${ws?.name ?? "workspace"}`}>
      <Head title={`Delete ${ws?.name ?? ""}?`} onClose={onClose} />
      <div className="flex flex-col gap-4 p-6 text-sm text-ink-2">
        <p className="m-0 leading-[22px]">
          Nobody can start tasks here any more, its schedules and webhooks stop, and it leaves everyone’s sidebar. Past tasks, results and the audit trail are kept for
          your records.
        </p>
        {active > 0 ? (
          <p className="m-0 text-warn-ink">
            {active} task{active === 1 ? " is" : "s are"} still running or waiting. Let {active === 1 ? "it" : "them"} finish or cancel {active === 1 ? "it" : "them"} first.
          </p>
        ) : null}
        <Field label={`Type ${ws?.name ?? ""} to confirm`} htmlFor="ws-confirm">
          <Input id="ws-confirm" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </Field>
        <ErrorNote error={del.error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Keep it
          </Button>
          <Button
            variant="danger"
            className="!border-bad-line"
            disabled={typed.trim() !== ws?.name || active > 0 || del.isPending}
            onClick={() => del.mutate()}
          >
            Delete workspace
          </Button>
        </div>
      </div>
    </Modal>
  );
}
