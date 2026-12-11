import type {
  ConfigFieldDto,
  ConnectionDto,
  ConnectionTestDto,
  ModuleDto,
  PluginDto,
  PolicyEffect,
} from "@conclave/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { api } from "../../lib/api";
import { useCan, useMe } from "../../lib/auth";
import { money } from "../../lib/format";
import { moduleLook, PORT_GROUPS } from "../../lib/palette";
import { Mark, WorkspaceMark, type MarkName } from "../../ui/marks";
import { InstallModule } from "./InstallModule";
import { PluginCard, PluginCatalog, signInWithOAuth } from "./PluginCatalog";
import { plainError } from "../../lib/errors";
import { LocalModelsWindow, OllamaPanel } from "./LocalModels";
import {
  Button,
  ChoiceMenu,
  CloseButton,
  cx,
  ErrorNote,
  Field,
  HoverCard,
  Input,
  Logo,
  type MenuItem,
  Meter,
  Modal,
  MoreButton,
  PageHeader,
  StatusPill,
  Tile,
  useContextMenu,
} from "../../ui";
import { markFor } from "../../shell/Sidebar";
import { useKept, useKeptFields } from "../../lib/kept";

const DISABLED = "Disabled by the kill switch.";
const ADD_LABEL: Record<string, string> = {
  model: "a language model",
  agent: "an agent",
  workflow: "a workflow engine",
  tool: "a tool",
  module: "a module",
};
/** Docks run any module, so they group as modules; other modules by their first port. */
const DOCKS = new Set(["remote", "sidecar", "bridge"]);
const portOf = (m: ModuleDto | undefined) =>
  m && DOCKS.has(m.docks[0] ?? "")
    ? "module"
    : (m?.ports[0]?.split("@")[0] ?? "tool");
/** A connection groups by what it provides: a dock's by the ports its module said it has. */
const groupOf = (c: ConnectionDto, m: ModuleDto | undefined) =>
  c.docked ? (c.ports[0]?.split("@")[0] ?? "module") : portOf(m);

/** The mark of each group of connections. */
const GROUP_MARK: Record<string, MarkName> = {
  model: "model",
  agent: "agent",
  workflow: "workflow",
  tool: "tool",
  knowledge: "knowledge",
  trigger: "trigger",
  channel: "channel",
  device: "device",
  storage: "storage",
  media: "media",
  module: "module",
};

const ACCESS: { value: PolicyEffect; label: string; description: string }[] = [
  { value: "allow", label: "Allowed", description: "Any workspace may use it" },
  {
    value: "ask",
    label: "Ask a person first",
    description: "Each call waits for an approval",
  },
  {
    value: "deny",
    label: "Never used",
    description: "Blocked in every workspace",
  },
];

function UsedByCard({ c }: { c: ConnectionDto }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-ink">Used by</span>
      {c.usedBy.length ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {c.usedBy.map((u) => (
            <li key={u.workspaceId} className="flex items-center gap-2">
              <span
                className="h-2 w-2 shrink-0 rounded-[2px]"
                style={{ background: markFor(u.workspaceId) }}
                aria-hidden
              />
              {u.workspaceName}
            </li>
          ))}
        </ul>
      ) : (
        <span>
          No workspace has a role on it yet. Pick it under a workspace’s Team
        </span>
      )}
    </div>
  );
}

function SpendCard({ c }: { c: ConnectionDto }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-between">
        <span className="text-ink">Spent this month</span>
        <span className="font-mono text-ink">{money(c.monthSpendUsd)}</span>
      </div>
      {c.spendLimitUsd !== null ? (
        <>
          <Meter used={c.monthSpendUsd} of={c.spendLimitUsd} />
          <span>
            Limit <span className="font-mono">{money(c.spendLimitUsd)}</span> a
            month. New calls stop when it is reached
          </span>
        </>
      ) : (
        <span>
          No monthly limit on this connection. Workspace budgets still apply
        </span>
      )}
      {c.lastCheckedAt ? (
        <span className="text-xs text-muted">
          Last tested{" "}
          {new Date(c.lastCheckedAt).toLocaleString(undefined, {
            dateStyle: "medium",
            timeStyle: "short",
          })}
        </span>
      ) : null}
    </div>
  );
}

function ConnectionRow({
  c,
  mod,
  first,
}: {
  c: ConnectionDto;
  mod: ModuleDto | undefined;
  first: boolean;
}) {
  const qc = useQueryClient();
  const refresh = () =>
    void qc.invalidateQueries({ queryKey: ["connections"] });
  const off = c.statusDetail === DISABLED;
  const canManage = useCan("connection:manage");
  const test = useMutation({
    mutationFn: () => api.testConnection(c.id),
    onSettled: refresh,
  });
  const toggle = useMutation({
    mutationFn: () => api.setConnectionDisabled(c.id, !off),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: () => api.deleteConnection(c.id),
    onSettled: refresh,
  });
  const signIn = useMutation({
    mutationFn: () => signInWithOAuth(c.id),
    onSettled: refresh,
  });
  const [deleting, setDeleting] = useState(false);
  const isLocal = c.moduleId === "conclave/local-models";
  const isOllama = c.moduleId === "conclave/ollama";
  const [modelsOpen, setModelsOpen] = useState(false);
  const [ollamaOpen, setOllamaOpen] = useState(false);
  const [permsOpen, setPermsOpen] = useState(false);
  const choiceFields = (mod?.configFields ?? []).filter(
    (f) => f.type === "choices",
  );
  const startOllama = useMutation({
    mutationFn: async () => {
      await api.startOllama(String(c.config.host ?? "") || undefined);
      return api.testConnection(c.id);
    },
    onSettled: refresh,
  });
  // Local models and Ollama: their models, and Ollama's start button, from the menu too.
  const own: MenuItem[] = [
    ...(choiceFields.length && canManage
      ? [
          {
            label: "Tool permissions…",
            onSelect: () => setPermsOpen(true),
            description: "What this agent may use without asking",
          },
        ]
      : []),
    ...(isLocal
      ? [
          {
            label: "Models and settings…",
            onSelect: () => setModelsOpen(true),
            description:
              "Pick models, set context and sampling, see what is loaded",
          },
        ]
      : []),
    ...(isOllama && canManage
      ? [
          {
            label: "Choose models…",
            onSelect: () => setOllamaOpen(true),
            description: "Which of Ollama's models this connection offers",
          },
          ...(c.status !== "working" || startOllama.isPending
            ? [
                {
                  label: startOllama.isPending
                    ? "Starting Ollama…"
                    : "Start Ollama",
                  onSelect: () => startOllama.mutate(),
                  disabled: startOllama.isPending || off,
                  description: "Runs Ollama on this computer",
                },
              ]
            : []),
        ]
      : []),
  ];
  const look = moduleLook(c.moduleId, mod?.name ?? c.name);
  // The organisation's rule for this connection holds in every workspace (SRS 4.12).
  const canGovern = useCan("org:manage");
  const orgRules = useQuery({
    queryKey: ["org-policies"],
    queryFn: api.orgPolicies,
  });
  const orgEffect: PolicyEffect =
    orgRules.data?.find((r) => r.connectionId === c.id && r.tool === null)
      ?.effect ?? "allow";
  const govern = useMutation({
    mutationFn: (effect: PolicyEffect) =>
      api.setOrgPolicy({
        connectionId: c.id,
        effect: effect === "allow" ? "default" : effect,
      }),
    onSuccess: (rules) => qc.setQueryData(["org-policies"], rules),
  });
  const access: MenuItem[] = canGovern
    ? ACCESS.map((a, i) => ({
        label: a.label,
        description: a.description,
        checked: orgEffect === a.value,
        onSelect: () => govern.mutate(a.value),
        divider: i === 0,
      }))
    : [];
  const items: MenuItem[] = canManage
    ? [
        ...own,
        ...(c.oauth
          ? [
              {
                label: signIn.isPending
                  ? "Waiting for sign-in…"
                  : c.oauth.signedIn
                    ? "Sign in again"
                    : "Sign in",
                onSelect: () => signIn.mutate(),
                disabled: signIn.isPending,
                description: "Opens the service in a window",
              },
            ]
          : []),
        {
          label: test.isPending ? "Testing…" : "Test now",
          onSelect: () => test.mutate(),
          disabled: off || test.isPending,
          description: "Checks the key and what it can reach",
        },
        {
          label: off ? "Turn on" : "Turn off",
          onSelect: () => toggle.mutate(),
          description: off
            ? undefined
            : "Calls stop in every workspace until it is back on",
        },
        ...access,
        {
          label: "Copy id",
          onSelect: () => void navigator.clipboard.writeText(c.id),
          divider: true,
        },
        {
          label: "Delete connection…",
          onSelect: () => setDeleting(true),
          danger: true,
          divider: true,
        },
      ]
    : [
        ...own,
        ...access,
        {
          label: "Copy id",
          onSelect: () => void navigator.clipboard.writeText(c.id),
          divider: access.length > 0,
        },
      ];
  const ctx = useContextMenu(() => ({ title: c.name, items }));
  const me = useMe();
  const where = c.docked
    ? `${c.docked.name} ${c.docked.version} · ${c.dock} dock`
    : DOCKS.has(c.dock)
      ? `${c.dock} dock · test it to see what its module provides`
      : (mod?.name ?? c.moduleId);
  const problem =
    c.oauth && !c.oauth.signedIn && !off
      ? "Not signed in yet. Choose Sign in from the menu"
      : signIn.data && !signIn.data.ok
        ? signIn.data.message
        : startOllama.error
          ? startOllama.error.message
          : c.statusDetail && !off && c.status !== "working"
            ? c.statusDetail
            : null;

  return (
    <li
      {...ctx.bind(null)}
      tabIndex={0}
      aria-label={c.name}
      className={cx(
        "grid min-h-[60px] grid-cols-[20px_minmax(160px,1fr)_auto_auto_auto_32px] items-center gap-4 px-4 transition-colors outline-none hover:bg-surface-2 focus-visible:bg-surface-2 max-md:grid-cols-[20px_minmax(0,1fr)_auto_32px]",
        !first && "border-t border-line-soft",
      )}
    >
      <Logo
        src={c.logo}
        text={look.short}
        palette={look.palette}
        mark={look.mark}
        size={32}
      />
      <span className="flex min-w-0 flex-col gap-0.5 py-3">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="truncate text-ink">{c.name}</span>
          {c.personal ? (
            <span
              className="shrink-0 text-xs text-muted"
              title={`Runs on ${c.personal.userId === me.user.id ? "your" : `${c.personal.name}'s`} own plan. Only tasks ${c.personal.userId === me.user.id ? "you start" : "they start"} use it`}
            >
              {c.personal.userId === me.user.id
                ? "Your plan"
                : `${c.personal.name}'s plan`}
            </span>
          ) : null}
        </span>
        <span className="truncate text-[13px]" title={problem ?? undefined}>
          {problem ? (
            <>
              <span className="text-bad">{plainError(problem).summary}</span>
              {plainError(problem).hint ? (
                <span className="text-muted">
                  {" "}
                  · {plainError(problem).hint}
                </span>
              ) : null}
            </>
          ) : (
            <span className="text-muted">{where}</span>
          )}
        </span>
      </span>
      <HoverCard
        card={<UsedByCard c={c} />}
        width={240}
        focusable
        className="max-lg:hidden"
      >
        <span
          className="flex cursor-default items-center gap-2"
          aria-label={
            c.usedBy.length
              ? `Used by ${c.usedBy.length} workspace${c.usedBy.length === 1 ? "" : "s"}`
              : "Not used yet"
          }
        >
          {c.usedBy.length ? (
            <>
              <span className="flex items-center gap-1" aria-hidden>
                {c.usedBy.slice(0, 5).map((u) => (
                  <WorkspaceMark
                    key={u.workspaceId}
                    color={markFor(u.workspaceId)}
                    size={8}
                  />
                ))}
              </span>
              <span className="font-mono text-xs text-muted">
                {c.usedBy.length}
              </span>
            </>
          ) : (
            <span className="text-[13px] text-muted">Not used yet</span>
          )}
        </span>
      </HoverCard>
      <HoverCard
        card={<SpendCard c={c} />}
        width={260}
        align="end"
        focusable
        className="w-[88px] text-right max-md:hidden"
      >
        <span className="font-mono text-xs text-ink-2">
          {money(c.monthSpendUsd)}
        </span>
      </HoverCard>
      <span className="flex items-center gap-3">
        {canGovern || orgEffect !== "allow" ? (
          <span className="max-xl:hidden">
            <ChoiceMenu
              label={`Rule for ${c.name} in every workspace`}
              value={orgEffect}
              options={ACCESS}
              onChange={(v) => govern.mutate(v)}
              disabled={!canGovern || govern.isPending}
              className={cx(
                "w-[164px]",
                orgEffect === "deny"
                  ? "!text-bad"
                  : orgEffect === "ask"
                    ? "!text-warn-ink"
                    : "",
              )}
            />
          </span>
        ) : null}
        <span className="w-[112px] max-md:w-auto">
          <StatusPill status={off ? "off" : c.status} />
        </span>
      </span>
      <MoreButton items={items} title={c.name} label={`More for ${c.name}`} />
      {ctx.menu}
      {isLocal ? (
        <Modal
          open={modelsOpen}
          onClose={() => setModelsOpen(false)}
          label={`Models on ${c.name}`}
          width={920}
        >
          <LocalModelsWindow conn={c} onClose={() => setModelsOpen(false)} />
        </Modal>
      ) : null}
      {isOllama ? (
        <Modal
          open={ollamaOpen}
          onClose={() => setOllamaOpen(false)}
          label={`Models on ${c.name}`}
          width={560}
        >
          <OllamaModels conn={c} onClose={() => setOllamaOpen(false)} />
        </Modal>
      ) : null}
      {permsOpen && mod ? (
        <Modal
          open={permsOpen}
          onClose={() => setPermsOpen(false)}
          label={`Tool permissions on ${c.name}`}
          width={520}
        >
          <ToolPermissions
            conn={c}
            fields={choiceFields}
            onClose={() => setPermsOpen(false)}
          />
        </Modal>
      ) : null}
      <Modal
        open={deleting}
        onClose={() => setDeleting(false)}
        label={`Delete ${c.name}`}
      >
        <div className="flex items-center gap-3 border-b border-line py-4 pr-4 pl-6">
          <h2 className="m-0 flex-1 text-base font-medium">Delete {c.name}?</h2>
          <CloseButton onClick={() => setDeleting(false)} />
        </div>
        <div className="flex flex-col gap-4 p-6 text-sm leading-[22px] text-ink-2">
          <p className="m-0">
            Its key is erased.{" "}
            {c.usedBy.length
              ? `Roles in ${c.usedBy.map((u) => u.workspaceName).join(", ")} lose their node, and tasks there stop at those steps until someone picks another.`
              : "No workspace uses it, so nothing else changes."}
          </p>
          <ErrorNote error={remove.error ?? govern.error} />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDeleting(false)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              className="!border-bad-line"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(undefined, {
                  onSuccess: () => setDeleting(false),
                })
              }
            >
              Delete connection
            </Button>
          </div>
        </div>
      </Modal>
    </li>
  );
}

/** Which of Ollama's models a connection offers, and Ollama's state. */
function OllamaModels({
  conn,
  onClose,
}: {
  conn: ConnectionDto;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [models, setModels] = useState(String(conn.config.models ?? ""));
  const save = useMutation({
    mutationFn: async () => {
      await api.updateConnection(conn.id, { values: { models } });
      return api.testConnection(conn.id);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["connections"] });
      void qc.invalidateQueries({ queryKey: ["model-list", conn.id] });
      onClose();
    },
  });
  return (
    <div className="flex max-h-[min(720px,calc(90vh-32px))] flex-col">
      <div className="flex items-center gap-3 border-b border-line py-4 pr-4 pl-6">
        <h2 className="m-0 flex-1 truncate text-base font-medium">
          Models on {conn.name}
        </h2>
        <CloseButton onClick={onClose} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5">
        <OllamaPanel
          host={String(conn.config.host ?? "")}
          models={models}
          onModels={setModels}
        />
        <ErrorNote error={save.error} />
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-line px-6 py-4">
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          disabled={
            save.isPending || models === String(conn.config.models ?? "")
          }
          onClick={() => save.mutate()}
        >
          {save.isPending ? "Saving" : "Save models"}
        </Button>
      </div>
    </div>
  );
}

/** A choices field: one checkbox per option; the value is the ticked options, comma-separated. */
function ChoicesField({
  field,
  value,
  onChange,
  disabled,
}: {
  field: ConfigFieldDto;
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
}) {
  const picked = new Set(
    value
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean),
  );
  const options = field.options ?? [];
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0">
      <legend className="mb-1.5 p-0 text-[13px] text-ink-2">
        {field.label}
      </legend>
      <div className="flex flex-col rounded-lg border border-line">
        {options.map((o, i) => (
          <label
            key={o.value}
            className={cx(
              "flex min-h-10 cursor-pointer items-start gap-3 px-3 py-2.5 text-[13px] text-ink transition-colors hover:bg-raised",
              i > 0 && "border-t border-line-soft",
              disabled && "cursor-default opacity-60",
            )}
          >
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
              checked={picked.has(o.value)}
              disabled={disabled}
              onChange={(e) => {
                const next = new Set(picked);
                if (e.target.checked) next.add(o.value);
                else next.delete(o.value);
                onChange(
                  options
                    .map((x) => x.value)
                    .filter((v) => next.has(v))
                    .join(","),
                );
              }}
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex items-baseline justify-between gap-3">
                <span>{o.label}</span>
                <span className="font-mono text-xs text-muted">{o.value}</span>
              </span>
              {o.help ? (
                <span className="text-xs text-muted">{o.help}</span>
              ) : null}
            </span>
          </label>
        ))}
      </div>
      {field.help ? (
        <p className="m-0 text-xs text-muted">{field.help}</p>
      ) : null}
    </fieldset>
  );
}

/** Tick what an agent connection may use; saved on the connection, so every workspace using it gets the same. */
function ToolPermissions({
  conn,
  fields,
  onClose,
}: {
  conn: ConnectionDto;
  fields: ConfigFieldDto[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const initial = Object.fromEntries(
    fields.map((f) => [f.key, String(conn.config[f.key] ?? "")]),
  );
  const [values, setValues] = useState<Record<string, string>>(initial);
  const changed = fields.some((f) => values[f.key] !== initial[f.key]);
  const save = useMutation({
    // Saving resets the status, so test at once: the row never shows a connection as untested for a settings change.
    mutationFn: async () => {
      await api.updateConnection(conn.id, { values });
      return api.testConnection(conn.id);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["connections"] });
      onClose();
    },
  });
  return (
    <div className="flex max-h-[min(720px,calc(90vh-32px))] flex-col">
      <div className="flex items-center gap-3 border-b border-line py-4 pr-4 pl-6">
        <h2 className="m-0 flex-1 truncate text-base font-medium">
          Tool permissions on {conn.name}
        </h2>
        <CloseButton onClick={onClose} />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-6 py-5">
        <p className="m-0 text-[13px] text-ink-2">
          Applies to every workspace that uses this connection, from its next
          run. Anything not ticked is refused when the agent asks for it.
        </p>
        {fields.map((f) => (
          <ChoicesField
            key={f.key}
            field={f}
            value={values[f.key] ?? ""}
            onChange={(next) => setValues((v) => ({ ...v, [f.key]: next }))}
          />
        ))}
        <ErrorNote error={save.error} />
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-line px-6 py-4">
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          disabled={save.isPending || !changed}
          onClick={() => save.mutate()}
        >
          {save.isPending ? "Saving" : "Save permissions"}
        </Button>
      </div>
    </div>
  );
}

/** What a module may do, from its manifest, shown before anything is saved (MOD-010). */
function ModulePermissions({ mod }: { mod: ModuleDto }) {
  const fieldLabel = (key: string) =>
    mod.configFields.find((f) => f.key === key)?.label ?? key;
  const reach = mod.permissions.egress.map((e) => {
    const m = /^\{config\.([A-Za-z0-9_]+)(\[\])?\}$/.exec(e);
    return m
      ? `the ${m[2] ? "hosts" : "host"} you enter in \u201c${fieldLabel(m[1]!)}\u201d`
      : e;
  });
  const docked = ["remote", "sidecar", "bridge"].includes(mod.docks[0] ?? "");
  return (
    <div className="flex flex-col gap-1 rounded-lg border border-line-soft bg-raised px-3 py-2 text-xs text-ink-2">
      <span className="flex flex-wrap items-center gap-2 text-ink">
        What this module may do
        {mod.source === "installed" ? (
          <span className="text-warn-ink">Added by your admin</span>
        ) : null}
      </span>
      <span>
        <span className="text-muted">Reach: </span>
        {reach.length
          ? reach.join(", ")
          : docked
            ? "what the module behind it declares, shown after the first test"
            : "nothing outside this server"}
      </span>
      <span>
        <span className="text-muted">Secrets it reads: </span>
        {mod.permissions.secrets.length
          ? mod.permissions.secrets.map(fieldLabel).join(", ")
          : "none"}
        {mod.permissions.secrets.length ? ", of this connection only" : ""}
      </span>
    </div>
  );
}

function AddConnection({
  modules,
  focusRef,
  onClose,
  onBack,
}: {
  modules: ModuleDto[];
  focusRef: React.RefObject<HTMLInputElement | null>;
  onClose: () => void;
  onBack: () => void;
}) {
  const qc = useQueryClient();
  const [search, setSearch] = useKept("connections:manual:search", "");
  const [group, setGroup] = useKept<string | null>(
    "connections:manual:group",
    null,
  );
  const groups = [...new Set(modules.map(portOf))];
  const visible = modules.filter(
    (m) =>
      (!group || portOf(m) === group) &&
      `${m.name} ${m.description} ${m.id}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const [moduleId, setModuleId] = useKept<string>(
    "connections:manual:module",
    "",
  );
  const mod = modules.find((m) => m.id === moduleId);
  const [name, setName] = useKept("connections:manual:name", "");
  // Keys and tokens are never kept: they stay in memory while the form is open.
  const [values, setValues] = useKeptFields(
    `connections:manual:values:${moduleId}`,
    (mod?.configFields ?? [])
      .filter((f) => f.type === "secret")
      .map((f) => f.key),
  );
  const [limit, setLimit] = useKept("connections:manual:limit", "");
  const [result, setResult] = useState<ConnectionTestDto | null>(null);

  const save = useMutation({
    mutationFn: async () => {
      const conn = await api.createConnection({
        moduleId,
        name: name.trim() || mod!.name,
        values,
        ...(limit
          ? { spendLimitUsd: Number(limit.replace(/[^0-9.]/g, "")) }
          : {}),
      });
      return api.testConnection(conn.id);
    },
    onSuccess: (test) => {
      setResult(test);
      void qc.invalidateQueries({ queryKey: ["connections"] });
      if (test.ok) {
        setModuleId("");
        setName("");
        setValues({});
        setLimit("");
      }
    },
  });

  return (
    <div className="flex max-h-[min(720px,calc(90vh-32px))] flex-col">
      <div className="flex items-center gap-3 border-b border-line py-4 pr-4 pl-6">
        <h2 className="m-0 flex-1 text-base font-medium">
          Set up a module by hand
        </h2>
        <CloseButton onClick={onClose} />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-5">
        <button
          type="button"
          onClick={onBack}
          className="-ml-1.5 flex h-8 shrink-0 items-center gap-1 self-start rounded-lg px-1.5 text-[13px] text-ink-2 transition-colors hover:bg-raised hover:text-ink"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="m15 18-6-6 6-6" />
          </svg>
          All apps
        </button>
        {!mod ? (
          <>
            <label htmlFor="conn-search" className="sr-only">
              Search modules
            </label>
            <Input
              ref={focusRef}
              id="conn-search"
              type="search"
              placeholder="Search modules"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              autoFocus
              className="shrink-0"
            />
            <div
              role="group"
              aria-label="Kind"
              className="flex shrink-0 flex-wrap gap-1"
            >
              {[null, ...groups].map((g) => (
                <button
                  key={g ?? "all"}
                  type="button"
                  aria-pressed={group === g}
                  onClick={() => setGroup(g)}
                  className={cx(
                    "h-8 rounded-lg px-3 text-[13px] transition-colors",
                    group === g
                      ? "bg-selected text-ink shadow-[inset_0_0_0_1px_var(--accent-line)]"
                      : "text-ink-2 hover:bg-raised hover:text-ink",
                  )}
                >
                  {g ? (PORT_GROUPS[g] ?? g) : "All"}
                </button>
              ))}
            </div>
          </>
        ) : null}
        <form
          className="flex flex-1 flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          {!mod ? (
            <ul
              aria-label="Services"
              className="m-0 flex list-none flex-col p-0"
            >
              {visible.map((m) => {
                const look = moduleLook(m.id, m.name);
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setModuleId(m.id);
                        setValues({});
                        setResult(null);
                        setName(m.name);
                      }}
                      className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-raised focus-visible:bg-raised"
                    >
                      <Tile
                        text={look.short}
                        palette={look.palette}
                        mark={look.mark}
                        size={32}
                      />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="text-sm text-ink">{m.name}</span>
                        <span className="truncate text-[13px] text-muted">
                          {m.description}
                        </span>
                      </span>
                      <span className="text-xs text-muted">
                        {PORT_GROUPS[portOf(m)] ?? portOf(m)}
                      </span>
                    </button>
                  </li>
                );
              })}
              {visible.length === 0 ? (
                <li className="px-2 py-3 text-[13px] text-muted">
                  No module matches. Install one from a file under Your own
                  modules
                </li>
              ) : null}
            </ul>
          ) : (
            <div className="flex items-center gap-3 rounded-lg border border-line bg-raised px-3 py-2">
              <Tile
                text={moduleLook(mod.id, mod.name).short}
                palette={moduleLook(mod.id, mod.name).palette}
                size={32}
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm text-ink">{mod.name}</span>
                <span className="truncate text-xs text-muted">
                  {mod.ports.join(", ")} · {mod.docks[0]} dock
                </span>
              </span>
              <button
                type="button"
                onClick={() => setModuleId("")}
                className="h-8 rounded-lg px-2 text-[13px] text-accent-ink transition-colors hover:bg-raised-2 hover:text-ink"
              >
                Change
              </button>
            </div>
          )}
          {mod ? (
            <>
              <p className="m-0 -mt-2 text-xs text-muted">{mod.description}</p>
              <ModulePermissions mod={mod} />
              <Field label="Name" htmlFor="conn-name">
                <Input
                  id="conn-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </Field>
              {mod.configFields.map((f) =>
                f.type === "choices" ? (
                  <ChoicesField
                    key={f.key}
                    field={f}
                    value={values[f.key] ?? ""}
                    onChange={(next) =>
                      setValues((v) => ({ ...v, [f.key]: next }))
                    }
                  />
                ) : (
                  <Field
                    key={f.key}
                    label={`${f.label}${f.required ? "" : " (optional)"}`}
                    help={f.help}
                    htmlFor={`conn-${f.key}`}
                  >
                    <Input
                      id={`conn-${f.key}`}
                      type={
                        f.type === "secret"
                          ? "password"
                          : f.type === "number"
                            ? "number"
                            : f.type === "url"
                              ? "url"
                              : "text"
                      }
                      autoComplete="off"
                      step={f.type === "number" ? "any" : undefined}
                      placeholder={
                        f.placeholder ??
                        (f.default !== undefined
                          ? String(f.default)
                          : f.type === "secret"
                            ? "Paste key"
                            : "")
                      }
                      required={f.required}
                      value={values[f.key] ?? ""}
                      onChange={(e) =>
                        setValues((v) => ({ ...v, [f.key]: e.target.value }))
                      }
                      className={
                        f.type === "secret" ? "font-mono text-[13px]" : ""
                      }
                    />
                  </Field>
                ),
              )}
              <Field
                label="Monthly limit (optional)"
                htmlFor="conn-limit"
                help="New calls stop when this connection reaches it."
              >
                <Input
                  id="conn-limit"
                  inputMode="decimal"
                  placeholder="$10"
                  value={limit}
                  onChange={(e) => setLimit(e.target.value)}
                />
              </Field>
              <p className="m-0 text-xs text-muted">
                Keys are encrypted at rest and never shown again, or shared when
                you publish.
              </p>
            </>
          ) : null}
          <ErrorNote error={save.error} />
          {result && !result.ok ? (
            <ErrorNote
              error={new Error(`Saved, but the test failed: ${result.detail}`)}
            />
          ) : null}
          {result?.ok ? (
            <p className="m-0 text-[13px] text-good">
              Connected. {result.detail}
            </p>
          ) : null}
          {mod ? (
            <div className="sticky bottom-0 -mx-6 mt-auto flex gap-2 border-t border-line bg-surface px-6 py-4">
              <Button
                type="submit"
                variant="primary"
                disabled={!mod || save.isPending}
                className="flex-1"
              >
                {save.isPending ? "Connecting…" : "Save and test"}
              </Button>
            </div>
          ) : null}
        </form>
      </div>
    </div>
  );
}

const CLOSED_KEY = "conclave.connections.closedGroups";

type Health = "working" | "attention" | "down" | "off" | "untested";
const HEALTH: Record<Health, { label: string; bar: string }> = {
  working: { label: "Working", bar: "bg-chart" },
  attention: { label: "Needs a look", bar: "bg-warn-strong" },
  down: { label: "Can't reach", bar: "bg-bad" },
  off: { label: "Turned off", bar: "bg-line-strong" },
  untested: { label: "Not tested", bar: "bg-muted" },
};
const healthOf = (c: ConnectionDto): Health =>
  c.statusDetail === DISABLED
    ? "off"
    : c.status === "working"
      ? "working"
      : c.status === "unreachable"
        ? "down"
        : c.status === "signed_out" || c.status === "rate_limited"
          ? "attention"
          : "untested";

/** Connections at a glance: how many work, where the month's money went, and what kinds there are. */
function Overview({
  all,
  groups,
  onJump,
}: {
  all: ConnectionDto[];
  groups: [string, ConnectionDto[]][];
  onJump: (g: string) => void;
}) {
  const counts = {
    working: 0,
    attention: 0,
    down: 0,
    off: 0,
    untested: 0,
  } as Record<Health, number>;
  for (const c of all) counts[healthOf(c)]++;
  const order: Health[] = ["working", "attention", "down", "untested", "off"];
  const spend = all.reduce((n, c) => n + c.monthSpendUsd, 0);
  const spenders = [...all]
    .filter((c) => c.monthSpendUsd > 0)
    .sort((a, b) => b.monthSpendUsd - a.monthSpendUsd);
  const top = spenders.slice(0, 4);
  const rest = spenders.slice(4).reduce((n, c) => n + c.monthSpendUsd, 0);
  // The biggest spender carries the navy; the rest step down in grey.
  const SHADES = ["bg-chart", "bg-ink-2", "bg-muted", "bg-line-strong"];
  return (
    <section aria-label="At a glance" className="grid gap-3 md:grid-cols-3">
      <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
        <span className="flex items-baseline gap-2">
          <span className="font-mono text-2xl text-ink">{all.length}</span>
          <span className="text-[13px] text-muted">connected</span>
        </span>
        <span
          className="flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-line-soft"
          role="img"
          aria-label={order
            .map((h) => `${counts[h]} ${HEALTH[h].label.toLowerCase()}`)
            .join(", ")}
        >
          {order
            .filter((h) => counts[h] > 0)
            .map((h) => (
              <span
                key={h}
                className={cx("h-full", HEALTH[h].bar)}
                style={{ flexGrow: counts[h] }}
              />
            ))}
        </span>
        <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-xs">
          {order
            .filter((h) => counts[h] > 0)
            .map((h) => (
              <li key={h} className="flex items-center gap-1.5">
                <span
                  className={cx("h-2 w-2 rounded-[2px]", HEALTH[h].bar)}
                  aria-hidden
                />
                <span className="text-ink-2">{HEALTH[h].label}</span>
                <span className="font-mono text-muted">{counts[h]}</span>
              </li>
            ))}
        </ul>
      </div>
      <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
        <span className="flex items-baseline gap-2">
          <span className="font-mono text-2xl text-ink">{money(spend)}</span>
          <span className="text-[13px] text-muted">spent this month</span>
        </span>
        <span
          className="flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-line-soft"
          aria-hidden
        >
          {top.map((c, i) => (
            <span
              key={c.id}
              className={cx("h-full", SHADES[i])}
              style={{ flexGrow: c.monthSpendUsd }}
            />
          ))}
          {rest > 0 ? (
            <span
              className="h-full bg-line-strong"
              style={{ flexGrow: rest }}
            />
          ) : null}
        </span>
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs">
          {top.length ? (
            top.map((c, i) => (
              <li key={c.id} className="flex items-center gap-1.5">
                <span
                  className={cx("h-2 w-2 shrink-0 rounded-[2px]", SHADES[i])}
                  aria-hidden
                />
                <span className="min-w-0 flex-1 truncate text-ink-2">
                  {c.name}
                </span>
                <span className="font-mono text-muted">
                  {money(c.monthSpendUsd)}
                </span>
              </li>
            ))
          ) : (
            <li className="text-muted">Nothing charged yet this month</li>
          )}
        </ul>
      </div>
      <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-4">
        <span className="text-[13px] text-muted">By kind</span>
        <ul className="m-0 grid list-none grid-cols-1 gap-0.5 p-0">
          {groups.map(([g, list]) => (
            <li key={g}>
              <button
                type="button"
                onClick={() => onJump(g)}
                className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left text-xs text-ink-2 transition-colors hover:bg-raised hover:text-ink"
              >
                <Mark
                  name={GROUP_MARK[g] ?? "module"}
                  size={16}
                  className="shrink-0 text-muted"
                />
                <span className="min-w-0 flex-1 truncate">
                  {(PORT_GROUPS[g] ?? g).replace(/ \(.*\)$/, "")}
                </span>
                <span className="font-mono text-muted">{list.length}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** What needs someone, in plain words, with the next step beside it. */
function NeedsAttention({ list }: { list: ConnectionDto[] }) {
  const qc = useQueryClient();
  const test = useMutation({
    mutationFn: (id: string) => api.testConnection(id),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["connections"] }),
  });
  if (!list.length) return null;
  return (
    <section aria-labelledby="needs-attention" className="flex flex-col gap-2">
      <h2
        id="needs-attention"
        className="m-0 flex items-center gap-2 px-1 text-sm font-medium"
      >
        <span className="text-warn-ink">
          <Mark name="pulse" size={16} />
        </span>
        Needs attention
        <span className="font-mono text-xs text-muted">{list.length}</span>
      </h2>
      <ul className="m-0 list-none overflow-hidden rounded-xl border border-warn-line bg-surface p-0">
        {list.map((c) => {
          const p = plainError(c.statusDetail ?? c.status);
          const look = moduleLook(c.moduleId, c.name);
          return (
            <li
              key={c.id}
              className="flex flex-wrap items-center gap-3 border-t border-line-soft px-4 py-3 first:border-t-0"
            >
              <span className="grid w-6 shrink-0 place-items-center">
                <Logo
                  src={c.logo}
                  text={look.short}
                  palette={look.palette}
                  mark={look.mark}
                  size={30}
                />
              </span>
              <span className="flex min-w-[220px] flex-1 flex-col gap-0.5">
                <span className="text-sm text-ink">
                  {c.name} <span className="text-bad">· {p.summary}</span>
                </span>
                {p.hint ? (
                  <span className="text-[13px] text-ink-2">{p.hint}</span>
                ) : null}
              </span>
              <Button
                size="sm"
                disabled={test.isPending && test.variables === c.id}
                onClick={() => test.mutate(c.id)}
              >
                {test.isPending && test.variables === c.id
                  ? "Testing…"
                  : "Test again"}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** A row of popular apps not yet connected, the way a directory opens with its top picks. */
function PopularToAdd({
  connected,
  onPick,
  onBrowse,
}: {
  connected: Set<string>;
  onPick: (p: PluginDto) => void;
  onBrowse: () => void;
}) {
  const featured = useQuery({
    queryKey: ["plugins-popular"],
    queryFn: () => api.plugins({ source: "featured" }),
    staleTime: 5 * 60_000,
  });
  const picks = (featured.data?.plugins ?? [])
    .filter((p) => !connected.has(p.id))
    .slice(0, 6);
  if (!picks.length) return null;
  return (
    <section aria-labelledby="popular" className="flex flex-col gap-3">
      <div className="flex items-center gap-2 px-1">
        <h2 id="popular" className="m-0 flex-1 text-sm font-medium">
          Popular to add
        </h2>
        <button
          type="button"
          onClick={onBrowse}
          className="text-[13px] text-accent-ink hover:underline"
        >
          Browse all{" "}
          {featured.data?.total ? (
            <span className="font-mono text-xs">{featured.data.total}</span>
          ) : null}
        </button>
      </div>
      <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
        {picks.map((p) => (
          <PluginCard key={p.id} p={p} connected={0} onOpen={() => onPick(p)} />
        ))}
      </ul>
    </section>
  );
}

export function ConnectionsPage() {
  const modules = useQuery({ queryKey: ["modules"], queryFn: api.modules });
  const connections = useQuery({
    queryKey: ["connections"],
    queryFn: api.connections,
  });
  const searchRef = useRef<HTMLInputElement>(null);
  const canManage = useCan("connection:manage");
  // The add window, and the app chosen in it, stay open while you look elsewhere.
  const [adding, setAddingRaw] = useKept("connections:adding", false);
  const [pick, setPick] = useKept<PluginDto | null>(
    "connections:adding:app",
    null,
  );
  const [manual, setManual] = useKept("connections:adding:manual", false);
  const setAdding = (v: boolean) => {
    setAddingRaw(v);
    if (!v) {
      setManual(false);
      setPick(null);
    }
  };
  const [closed, setClosed] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem(CLOSED_KEY) ?? "{}") as Record<
        string,
        boolean
      >;
    } catch {
      return {};
    }
  });
  const toggle = (key: string) =>
    setClosed((c) => {
      const next = { ...c, [key]: !c[key] };
      localStorage.setItem(CLOSED_KEY, JSON.stringify(next));
      return next;
    });
  const byId = useMemo(
    () => new Map((modules.data ?? []).map((m) => [m.id, m])),
    [modules.data],
  );
  const groups = useMemo(() => {
    const map = new Map<string, ConnectionDto[]>();
    for (const c of connections.data ?? []) {
      const g = groupOf(c, byId.get(c.moduleId));
      map.set(g, [...(map.get(g) ?? []), c]);
    }
    if (!map.has("model")) map.set("model", []);
    return [...map.entries()];
  }, [connections.data, byId]);
  const all = connections.data ?? [];
  const needs = all.filter(
    (c) =>
      c.statusDetail !== DISABLED &&
      (c.status === "signed_out" ||
        c.status === "unreachable" ||
        c.status === "rate_limited"),
  );
  const spend = all.reduce((n, c) => n + c.monthSpendUsd, 0);

  return (
    <main className="flex w-full max-w-[1040px] flex-col gap-8 px-4 py-6 md:px-8">
      <PageHeader
        title="Connections"
        subtitle="The models, agents and tools your workspaces can use. Keys are encrypted and never shared when you publish"
        actions={
          canManage && modules.data ? (
            <Button variant="primary" onClick={() => setAdding(true)}>
              Add a connection
            </Button>
          ) : null
        }
      />
      {all.length ? (
        <Overview
          all={all}
          groups={groups.filter(([, l]) => l.length)}
          onJump={(g) => {
            if (closed[g]) toggle(g);
            document
              .getElementById(`cg-${g}`)
              ?.scrollIntoView({ behavior: "smooth", block: "start" });
          }}
        />
      ) : null}
      <NeedsAttention list={needs} />
      {groups.map(([group, list]) => {
        const isClosed = !!closed[group];
        const name = PORT_GROUPS[group] ?? group;
        return (
          <section
            key={group}
            aria-labelledby={`cg-${group}`}
            className="flex flex-col gap-2"
          >
            <button
              type="button"
              onClick={() => toggle(group)}
              aria-expanded={!isClosed}
              className="flex items-center gap-2 rounded-md px-1 text-left text-ink"
            >
              <Mark
                name={GROUP_MARK[group] ?? "module"}
                size={16}
                className="text-muted"
              />
              <h2 id={`cg-${group}`} className="m-0 text-sm font-medium">
                {name}
              </h2>
              <span className="font-mono text-xs text-muted">
                {list.length}
              </span>
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.5}
                aria-hidden
                className={cx(
                  "self-center text-muted transition-transform",
                  isClosed && "-rotate-90",
                )}
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>
            {!isClosed ? (
              list.length ? (
                <ul className="m-0 list-none overflow-hidden rounded-xl border border-line bg-surface p-0">
                  {list.map((c, i) => (
                    <ConnectionRow
                      key={c.id}
                      c={c}
                      mod={byId.get(c.moduleId)}
                      first={i === 0}
                    />
                  ))}
                </ul>
              ) : (
                <div className="flex items-center gap-3 rounded-xl border border-dashed border-line px-4 py-4 text-[13px] text-muted">
                  <span className="flex-1">
                    No{" "}
                    {ADD_LABEL[group]?.replace(/^an? /, "") ??
                      name.toLowerCase()}{" "}
                    yet. The mock model, under AI models, needs no key and costs
                    nothing, so it is a good first one
                  </span>
                  {canManage && modules.data ? (
                    <Button size="sm" onClick={() => setAdding(true)}>
                      Add {ADD_LABEL[group] ?? "one"}
                    </Button>
                  ) : null}
                </div>
              )
            ) : null}
          </section>
        );
      })}
      {canManage && modules.data ? (
        <PopularToAdd
          connected={
            new Set(all.map((c) => c.pluginId).filter((x): x is string => !!x))
          }
          onPick={(p) => {
            setPick(p);
            setAddingRaw(true);
          }}
          onBrowse={() => setAdding(true)}
        />
      ) : null}
      <InstallModule />
      <p className="m-0 text-xs text-muted">
        Knowledge sources, channels and devices appear here as their modules are
        installed. Any module can also run on its own server, as a sidecar, or
        on a computer through the Local Bridge
      </p>
      {modules.data && canManage ? (
        <Modal
          open={adding}
          onClose={() => setAdding(false)}
          label="Add a connection"
          width={manual ? 560 : 980}
        >
          {manual ? (
            <AddConnection
              modules={modules.data}
              focusRef={searchRef}
              onClose={() => setAdding(false)}
              onBack={() => setManual(false)}
            />
          ) : (
            <PluginCatalog
              key={pick?.id ?? "all"}
              initial={pick}
              onClose={() => setAdding(false)}
              onManual={() => setManual(true)}
            />
          )}
        </Modal>
      ) : null}
    </main>
  );
}
