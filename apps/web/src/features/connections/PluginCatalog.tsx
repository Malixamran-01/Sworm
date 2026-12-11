import {
  PLUGIN_CATEGORIES,
  type ConnectionDto,
  type CustomPluginInput,
  type PluginCategory,
  type PluginDto,
  type PluginFieldDto,
} from "@conclave/contract";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../lib/api";
import { moduleLook } from "../../lib/palette";
import {
  Button,
  ChoiceMenu,
  CloseButton,
  cx,
  ErrorNote,
  Field,
  Input,
  Logo,
  Segmented,
  Tile,
} from "../../ui";
import { LocalModelsConnect, OllamaPanel } from "./LocalModels";
import { PlanBridgeSetup } from "./PlanBridgeSetup";
import { Mark, SHELF_MARK, type MarkName } from "../../ui/marks";
import { useForgetKept, useKept, useKeptFields } from "../../lib/kept";

type Source = "featured" | "custom" | "directory";

const SHELF = new Map<string, string>(
  PLUGIN_CATEGORIES.map((c) => [c.id, c.label]),
);

const KIND: Record<PluginDto["kind"], string> = {
  mcp: "MCP server",
  api: "REST API",
  model: "Models",
  workflow: "Workflows",
  agent: "Agent",
  knowledge: "Knowledge",
};

const AUTH: Record<PluginDto["auth"], string> = {
  oauth: "Sign in",
  key: "API key",
  none: "No key",
};

/** What connecting it adds, in plain words. */
const ADDS: Record<PluginDto["kind"], string> = {
  mcp: "Its tools become steps in your workflows. Tools that change things ask a person first until you allow them",
  api: "Two steps to start: read anything, and send any request. With an OpenAPI description, one step per operation",
  model: "Its models can fill roles in any workspace, priced per token",
  workflow: "Its workflows run as steps, and the task waits for their result",
  agent: "Hands a task to the agent and waits, however long it takes",
  knowledge: "Look-up steps search it and pass on what they find",
};

/** Modules whose models cost nothing per call. */
const FREE = new Set([
  "conclave/ollama",
  "conclave/mock-model",
  "conclave/local-models",
]);

const lookOf = (p: PluginDto) => moduleLook(`plugin:${p.id}`, p.name);

const Icon = ({
  d,
  size = 16,
  className,
}: {
  d: string;
  size?: number;
  className?: string;
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.5}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
    className={className}
  >
    <path d={d} />
  </svg>
);
const CHECK = "M20 6 9 17l-5-5";
const BACK = "m15 18-6-6 6-6";
const SEARCH = "m21 21-4.34-4.34M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z";
const BADGE =
  "M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76ZM9 12l2 2 4-4";
const LINK =
  "M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6";

/**
 * Sign in to a connection with OAuth: a window opens at the service, and this
 * resolves when it comes back (or the window is closed).
 */
export function signInWithOAuth(
  connectionId: string,
): Promise<{ ok: boolean; message: string }> {
  return api.startOAuth(connectionId).then(
    ({ authorizeUrl }) =>
      new Promise((resolve) => {
        const popup = window.open(
          authorizeUrl,
          "conclave-oauth",
          "popup,width=520,height=720",
        );
        if (!popup) {
          // Pop-ups are blocked: sign in in this tab; the page links back.
          window.location.assign(authorizeUrl);
          return;
        }
        let done = false;
        const finish = (r: { ok: boolean; message: string }) => {
          if (done) return;
          done = true;
          window.removeEventListener("message", onMessage);
          window.clearInterval(timer);
          resolve(r);
        };
        const onMessage = (e: MessageEvent) => {
          const d = e.data as {
            type?: string;
            id?: string | null;
            ok?: boolean;
            message?: string;
          } | null;
          if (
            d?.type === "conclave-oauth" &&
            (d.id === connectionId || d.id === null)
          )
            finish({ ok: !!d.ok, message: d.message ?? "" });
        };
        window.addEventListener("message", onMessage);
        // When the window closes without a word (another origin, or closed by hand), read the connection instead.
        const timer = window.setInterval(() => {
          if (!popup.closed) return;
          void api.connections().then((list) => {
            const c = list.find((x) => x.id === connectionId);
            finish(
              c?.oauth?.signedIn
                ? {
                    ok: true,
                    message:
                      c.status === "working"
                        ? "Signed in. The connection works."
                        : "Signed in.",
                  }
                : {
                    ok: false,
                    message: "The sign-in window closed before it finished.",
                  },
            );
          });
        }, 800);
      }),
  );
}

/** One shelf button in the rail. */
function ShelfButton({
  active,
  label,
  count,
  mark,
  onClick,
}: {
  active: boolean;
  label: string;
  count?: number;
  mark?: MarkName;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cx(
        "flex min-h-8 w-full shrink-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] leading-5 transition-colors duration-150",
        active
          ? "bg-selected text-ink shadow-[inset_0_0_0_1px_var(--accent-line)]"
          : "text-ink-2 hover:bg-raised hover:text-ink",
      )}
    >
      {mark ? (
        <Mark
          name={mark}
          size={16}
          className={active ? "text-accent-ink" : "text-muted"}
        />
      ) : null}
      <span className="min-w-0 flex-1">{label}</span>
      {count !== undefined ? (
        <span className="font-mono text-xs text-muted">{count}</span>
      ) : null}
    </button>
  );
}

const KIND_MARK: Record<PluginDto["kind"], MarkName> = {
  mcp: "tool",
  api: "api",
  model: "model",
  workflow: "workflow",
  agent: "agent",
  knowledge: "knowledge",
};
const AUTH_MARK: Record<PluginDto["auth"], MarkName> = {
  oauth: "signin",
  key: "key",
  none: "open",
};

/**
 * One app as a card: its logo, name and what it does, then what it becomes and how it signs in,
 * each as a small mark. Connected ones say so with a tick.
 */
export function PluginCard({
  p,
  connected,
  onOpen,
}: {
  p: PluginDto;
  connected: number;
  onOpen: () => void;
}) {
  const look = lookOf(p);
  const auth =
    p.source === "directory" && p.auth === "none"
      ? "Sign in if asked"
      : AUTH[p.auth];
  return (
    <li className="flex">
      <button
        type="button"
        onClick={onOpen}
        className={cx(
          "flex w-full flex-col gap-3 rounded-xl border p-4 text-left transition-colors duration-150 hover:border-line-strong hover:bg-raised focus-visible:bg-raised",
          connected ? "border-accent-line" : "border-line",
        )}
      >
        <span className="flex items-center gap-3">
          <span className="grid h-7 w-7 shrink-0 place-items-center">
            <Logo
              src={p.logo}
              text={look.short}
              palette={look.palette}
              mark={look.mark}
              size={44}
            />
          </span>
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className="truncate text-sm font-medium text-ink">
              {p.name}
            </span>
            {p.verified && p.source === "directory" ? (
              <span
                className="flex shrink-0 text-accent-ink"
                title="The registry checked the publisher's domain"
              >
                <Icon d={BADGE} size={14} />
                <span className="sr-only">Verified publisher</span>
              </span>
            ) : null}
          </span>
          {connected ? (
            <span
              className="flex shrink-0 items-center gap-1 text-xs text-good"
              title={`Connected${connected > 1 ? ` ${connected} times` : ""}`}
            >
              <Icon d={CHECK} size={14} />
              {connected > 1 ? (
                <span className="font-mono">{connected}</span>
              ) : (
                <span className="sr-only">Connected</span>
              )}
            </span>
          ) : null}
        </span>
        <span className="line-clamp-2 min-h-10 text-[13px] leading-5 text-muted">
          {p.description || p.publisher}
        </span>
        <span className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-2">
          <span className="inline-flex items-center gap-1.5">
            <Mark name={KIND_MARK[p.kind]} size={14} className="text-muted" />
            {KIND[p.kind]}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Mark name={AUTH_MARK[p.auth]} size={14} className="text-muted" />
            {auth}
          </span>
        </span>
      </button>
    </li>
  );
}

/** For MCP servers that take several headers, the header fields become one JSON secret. */
function valuesFor(
  p: PluginDto,
  entered: Record<string, string>,
): Record<string, unknown> {
  const values: Record<string, unknown> = { ...p.values };
  const headers: Record<string, string> = {};
  for (const f of p.fields) {
    const v = entered[f.key]?.trim();
    if (!v) continue;
    if (f.header) headers[f.header] = v;
    else values[f.key] = v;
  }
  if (Object.keys(headers).length) {
    values.headers = JSON.stringify(headers);
    values.auth = "token";
  }
  return values;
}

function Connect({
  p,
  redirectUri,
  onBack,
  onDone,
  onClose,
}: {
  p: PluginDto;
  redirectUri: string | undefined;
  onBack: () => void;
  onDone: (c: ConnectionDto) => void;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const look = lookOf(p);
  const forget = useForgetKept();
  // What was typed stays if the window closes or you look elsewhere, except keys and tokens.
  const [name, setName] = useKept(`connect:${p.id}:name`, p.name);
  const [entered, setEntered] = useKeptFields(
    `connect:${p.id}:values`,
    p.fields.filter((f) => f.type === "secret").map((f) => f.key),
  );
  const [limit, setLimit] = useKept(`connect:${p.id}:limit`, "");
  const [result, setResult] = useState<{
    ok: boolean;
    message: string;
    conn: ConnectionDto | null;
    canSignIn?: boolean;
  } | null>(null);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);
  const oauthApi = p.kind === "api" && p.auth === "oauth";
  const local = p.moduleId === "conclave/local-models";
  // A coding tool on the person's own plan: the setup steps pick the device, so there is no field to type it in.
  const planBridge =
    p.moduleId === "conclave/bridge" && p.values.plan === "yes";
  const setDevice = useCallback(
    (name: string) =>
      setEntered((v) => (v.device === name ? v : { ...v, device: name })),
    [],
  );
  const ollama = p.moduleId === "conclave/ollama";
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const finishWith = async (conn: ConnectionDto) => {
    if (p.auth === "oauth") {
      const signed = await signInWithOAuth(conn.id);
      return { ...signed, conn };
    }
    const test = await api.testConnection(conn.id);
    return {
      ok: test.ok,
      message: test.ok ? test.detail : test.detail,
      conn,
      // An MCP server that turned the request away may take OAuth instead of a key.
      canSignIn: !test.ok && p.kind === "mcp" && test.status === "signed_out",
    };
  };

  const save = useMutation({
    mutationFn: async () => {
      const conn =
        result?.conn ??
        (await api.createConnection({
          moduleId: p.moduleId,
          name: name.trim() || p.name,
          values: local
            ? { models: [...picked].join(",") }
            : {
                ...valuesFor(p, entered),
                ...(ollama && entered.models ? { models: entered.models } : {}),
              },
          pluginId: p.id,
          ...(limit
            ? { spendLimitUsd: Number(limit.replace(/[^0-9.]/g, "")) }
            : {}),
        }));
      return finishWith(conn);
    },
    onSuccess: (r) => {
      setResult(r);
      void qc.invalidateQueries({ queryKey: ["connections"] });
      if (r.ok && r.conn) {
        forget(`connect:${p.id}:`);
        onDone(r.conn);
      }
    },
  });
  const signIn = useMutation({
    mutationFn: async () => {
      const conn = result!.conn!;
      return { ...(await signInWithOAuth(conn.id)), conn };
    },
    onSuccess: (r) => {
      setResult(r);
      void qc.invalidateQueries({ queryKey: ["connections"] });
      if (r.ok) {
        forget(`connect:${p.id}:`);
        onDone(r.conn);
      }
    },
  });
  const remove = useMutation({
    mutationFn: () => api.removePlugin(p.id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["plugins"] });
      onBack();
    },
  });

  const busy = save.isPending || signIn.isPending;
  const action =
    p.id === "chatgpt-plan"
      ? "Sign in with ChatGPT"
      : p.auth === "oauth"
        ? `Sign in with ${p.name}`
        : local
          ? picked.size
            ? `Connect ${picked.size} model${picked.size === 1 ? "" : "s"}`
            : "Pick at least one model"
          : "Save and test";

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-6 py-5">
        <button
          type="button"
          onClick={onBack}
          className="-ml-1.5 flex h-8 items-center gap-1 self-start rounded-lg px-1.5 text-[13px] text-ink-2 transition-colors hover:bg-raised hover:text-ink"
        >
          <Icon d={BACK} />
          All apps
        </button>
        <div className="flex items-start gap-3">
          <Logo
            src={p.logo}
            text={look.short}
            palette={look.palette}
            mark={look.mark}
            size={32}
          />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h3 className="m-0 text-base font-medium text-ink">{p.name}</h3>
            <p className="m-0 text-[13px] text-muted">
              {KIND[p.kind]} · {SHELF.get(p.category)} ·{" "}
              {p.website ? (
                <a
                  href={p.website}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center gap-1 text-accent-ink hover:underline"
                >
                  {p.publisher}
                  <Icon d={LINK} size={12} />
                </a>
              ) : (
                p.publisher
              )}
              {p.source === "directory"
                ? p.verified
                  ? " · verified publisher"
                  : " · publisher not verified"
                : null}
              {p.source === "custom" ? " · added by your organisation" : null}
            </p>
          </div>
        </div>
        {p.description ? (
          <p className="m-0 text-sm leading-[22px] text-ink-2">
            {p.description}
          </p>
        ) : null}
        {planBridge || PLAN_STEPS[p.id] ? (
          <PlanNote steps={PLAN_STEPS[p.id] ?? []}>
            {planBridge ? (
              <PlanBridgeSetup
                target={String(p.values.target ?? "claude-plan")}
                device={entered.device ?? ""}
                onDevice={setDevice}
              />
            ) : null}
          </PlanNote>
        ) : null}
        <p className="m-0 rounded-lg border border-line bg-raised px-3 py-2.5 text-[13px] leading-5 text-ink-2">
          {FREE.has(p.moduleId)
            ? "Its models can fill roles in any workspace, at no cost per call"
            : ADDS[p.kind]}
        </p>

        {oauthApi ? (
          <div className="flex flex-col gap-1.5 text-[13px] text-ink-2">
            <span>
              First, register an app with {p.name} and give it this redirect
              URL. It gives you the client ID and secret to paste below
            </span>
            <span className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-md border border-line bg-raised px-2 py-1.5 font-mono text-xs text-ink">
                {redirectUri ?? "…"}
              </code>
              <Button
                size="sm"
                onClick={() =>
                  redirectUri && void navigator.clipboard.writeText(redirectUri)
                }
              >
                Copy
              </Button>
            </span>
          </div>
        ) : null}
        {local ? (
          <LocalModelsConnect
            name={name}
            onName={setName}
            selected={picked}
            onSelected={setPicked}
          />
        ) : null}
        {local ? null : (
          <Field
            label="Name"
            htmlFor="plugin-name"
            help="How it shows in Connections and when you pick it for a role"
          >
            <Input
              id="plugin-name"
              ref={p.fields.length ? undefined : first}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
              required
            />
          </Field>
        )}
        {(planBridge ? [] : p.fields).map((f: PluginFieldDto, i) => (
          <Field
            key={f.key}
            label={`${f.label}${f.required ? "" : " (optional)"}`}
            help={f.help}
            htmlFor={`plugin-${f.key}`}
          >
            <Input
              id={`plugin-${f.key}`}
              ref={i === 0 ? first : undefined}
              type={
                f.type === "secret"
                  ? "password"
                  : f.type === "url"
                    ? "url"
                    : f.type === "number"
                      ? "number"
                      : "text"
              }
              autoComplete="off"
              required={f.required}
              placeholder={
                f.placeholder ?? (f.type === "secret" ? "Paste it here" : "")
              }
              value={entered[f.key] ?? ""}
              onChange={(e) =>
                setEntered((v) => ({ ...v, [f.key]: e.target.value }))
              }
              className={
                f.type === "secret" || f.type === "url"
                  ? "font-mono text-[13px]"
                  : ""
              }
            />
          </Field>
        ))}
        {ollama ? (
          <OllamaPanel
            host={entered.host ?? ""}
            models={entered.models ?? ""}
            onModels={(v) => setEntered((e) => ({ ...e, models: v }))}
          />
        ) : null}
        {FREE.has(p.moduleId) || planBridge ? null : (
          <Field
            label="Monthly limit (optional)"
            htmlFor="plugin-limit"
            help="New calls stop when this connection reaches it"
          >
            <Input
              id="plugin-limit"
              inputMode="decimal"
              placeholder="$25"
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
            />
          </Field>
        )}
        {p.auth === "none" &&
        !p.fields.some((f) => f.type === "secret") ? null : (
          <p className="m-0 text-xs text-muted">
            {p.id === "chatgpt-plan"
              ? "A window opens at chatgpt.com. Requests count against your plan's own limits, so nothing is charged here"
              : p.auth === "oauth"
                ? `A window opens at ${p.publisher} to sign in. Conclave keeps the access it grants encrypted, renews it, and never shares it when you publish`
                : "Keys are encrypted at rest, never shown again, and never shared when you publish"}
          </p>
        )}
        {p.source === "custom" ? (
          <button
            type="button"
            onClick={() => remove.mutate()}
            disabled={remove.isPending}
            className="self-start text-[13px] text-bad hover:underline"
          >
            Remove from your catalogue…
          </button>
        ) : null}
        <ErrorNote error={save.error ?? signIn.error ?? remove.error} />
        {result ? (
          <div
            role="status"
            className={cx(
              "flex items-start gap-2 text-[13px]",
              result.ok ? "text-good" : "text-bad",
            )}
          >
            {result.ok ? <Icon d={CHECK} className="mt-0.5 shrink-0" /> : null}
            <span>
              {result.ok
                ? (/^Signed in/.test(result.message)
                    ? result.message
                    : `Connected. ${result.message}`
                  ).replace(/\.\s*$/, "")
                : `Saved, but it does not work yet: ${result.message}`}
            </span>
          </div>
        ) : null}
      </div>
      <div className="flex shrink-0 gap-2 border-t border-line px-6 py-4">
        {result?.ok ? (
          <>
            <Button type="button" onClick={onBack}>
              Connect another
            </Button>
            <Button
              type="button"
              variant="primary"
              className="flex-1"
              onClick={onClose}
            >
              Done
            </Button>
          </>
        ) : result && !result.ok && result.canSignIn ? (
          <Button
            type="button"
            variant="primary"
            className="flex-1"
            disabled={busy}
            onClick={() => signIn.mutate()}
          >
            {signIn.isPending
              ? "Waiting for sign-in…"
              : `Sign in to ${p.publisher} instead`}
          </Button>
        ) : (
          <Button
            type="submit"
            variant="primary"
            className="flex-1"
            disabled={
              busy ||
              (local && !picked.size && !result) ||
              (planBridge && !entered.device)
            }
          >
            {busy
              ? p.auth === "oauth"
                ? "Waiting for sign-in…"
                : "Connecting…"
              : result && !result.ok
                ? "Try again"
                : action}
          </Button>
        )}
      </div>
    </form>
  );
}

/** How to connect each "your plan" entry, in the order a person does it. */
const PLAN_STEPS: Record<string, string[]> = {
  "chatgpt-plan": [
    "Sign in with your ChatGPT account in the window that opens, and allow Conclave to use your plan",
    "Works when Conclave runs on this computer. On a shared server, use an OpenAI API key instead",
  ],
};

/** What "your plan" means, and the steps to connect it. */
function PlanNote({
  steps,
  children,
}: {
  steps: string[];
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-raised p-4">
      <p className="m-0 flex items-start gap-2 text-[13px] text-ink">
        <Mark
          name="people"
          size={16}
          className="mt-0.5 shrink-0 text-accent-ink"
        />
        <span>
          Uses your own plan, no API key. It is yours alone: only tasks you
          start run on it, and your teammates' tasks never do, so one plan is
          never shared across the team
        </span>
      </p>
      {children}
      <ol
        className={cx(
          "m-0 flex list-none flex-col gap-2 p-0",
          !steps.length && "hidden",
        )}
      >
        {steps.map((t, i) => (
          <li
            key={t}
            className="flex items-start gap-2.5 text-[13px] text-ink-2"
          >
            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-line font-mono text-[11px] text-muted">
              {i + 1}
            </span>
            <span>{t}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

const CUSTOM_SHELVES = PLUGIN_CATEGORIES.map((c) => ({
  value: c.id,
  label: c.label,
}));

function AddOwn({
  onBack,
  onAdded,
}: {
  onBack: () => void;
  onAdded: (p: PluginDto) => void;
}) {
  const qc = useQueryClient();
  const [form, setForm] = useState<CustomPluginInput>({
    name: "",
    category: "other",
    kind: "mcp",
    url: "",
    auth: "oauth",
    authType: "bearer",
  });
  const set = <K extends keyof CustomPluginInput>(
    k: K,
    v: CustomPluginInput[K],
  ) => setForm((f) => ({ ...f, [k]: v }));
  const save = useMutation({
    mutationFn: () =>
      api.addPlugin({
        ...form,
        ...(form.kind === "api" && form.auth === "oauth"
          ? { auth: "key" }
          : {}),
      }),
    onSuccess: (p) => {
      void qc.invalidateQueries({ queryKey: ["plugins"] });
      onAdded(p);
    },
  });
  const needsName =
    form.kind === "api" &&
    form.auth === "key" &&
    (form.authType === "header" || form.authType === "query");
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-6 py-5">
        <button
          type="button"
          onClick={onBack}
          className="-ml-1.5 flex h-8 items-center gap-1 self-start rounded-lg px-1.5 text-[13px] text-ink-2 transition-colors hover:bg-raised hover:text-ink"
        >
          <Icon d={BACK} />
          All apps
        </button>
        <div className="flex flex-col gap-1">
          <h3 className="m-0 text-base font-medium">Add your own</h3>
          <p className="m-0 text-[13px] text-muted">
            An MCP server or REST API your team uses. It joins your
            organisation's catalogue, and anyone who manages connections can
            connect it
          </p>
        </div>
        <Segmented
          label="What it is"
          value={form.kind}
          onChange={(v) =>
            setForm((f) => ({
              ...f,
              kind: v,
              auth: v === "mcp" ? "oauth" : "key",
            }))
          }
          options={[
            { value: "mcp", label: "MCP server" },
            { value: "api", label: "REST API" },
          ]}
        />
        <Field label="Name" htmlFor="own-name">
          <Input
            id="own-name"
            value={form.name}
            onChange={(e) => set("name", e.target.value)}
            maxLength={80}
            required
            autoFocus
          />
        </Field>
        <Field
          label={form.kind === "mcp" ? "Server URL" : "Base URL"}
          htmlFor="own-url"
        >
          <Input
            id="own-url"
            type="url"
            className="font-mono text-[13px]"
            placeholder={
              form.kind === "mcp"
                ? "https://tools.example.com/mcp"
                : "https://api.example.com/v1"
            }
            value={form.url}
            onChange={(e) => set("url", e.target.value)}
            required
          />
        </Field>
        <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
          <Field label="Shelf">
            <ChoiceMenu
              label="Shelf"
              value={form.category}
              options={CUSTOM_SHELVES}
              onChange={(v) => set("category", v as PluginCategory)}
              className="w-full"
            />
          </Field>
          <Field label="Signs in with">
            <ChoiceMenu
              label="Signs in with"
              value={form.auth}
              onChange={(v) => set("auth", v)}
              className="w-full"
              options={[
                ...(form.kind === "mcp"
                  ? [
                      {
                        value: "oauth" as const,
                        label: "Sign in with the service",
                        description: "OAuth, as most hosted MCP servers do",
                      },
                    ]
                  : []),
                {
                  value: "key" as const,
                  label: "An API key",
                  description: "Each connection pastes its own",
                },
                {
                  value: "none" as const,
                  label: "Nothing",
                  description: "An open server",
                },
              ]}
            />
          </Field>
        </div>
        {form.kind === "api" && form.auth === "key" ? (
          <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
            <Field label="Key is sent as">
              <ChoiceMenu
                label="Key is sent as"
                value={form.authType ?? "bearer"}
                onChange={(v) => set("authType", v)}
                className="w-full"
                options={[
                  { value: "bearer", label: "Authorization: Bearer" },
                  { value: "header", label: "A header" },
                  { value: "basic", label: "Basic, with a username" },
                  { value: "query", label: "A query parameter" },
                ]}
              />
            </Field>
            {needsName ? (
              <Field
                label={
                  form.authType === "header" ? "Header name" : "Parameter name"
                }
                htmlFor="own-auth-name"
              >
                <Input
                  id="own-auth-name"
                  className="font-mono text-[13px]"
                  placeholder={
                    form.authType === "header" ? "X-API-Key" : "api_key"
                  }
                  value={form.authName ?? ""}
                  onChange={(e) => set("authName", e.target.value)}
                  required
                />
              </Field>
            ) : null}
          </div>
        ) : null}
        {form.kind === "api" ? (
          <Field
            label="OpenAPI description (optional)"
            htmlFor="own-openapi"
            help="A JSON URL. Each operation in it becomes its own step"
          >
            <Input
              id="own-openapi"
              type="url"
              className="font-mono text-[13px]"
              value={form.openapiUrl ?? ""}
              onChange={(e) => set("openapiUrl", e.target.value || undefined)}
            />
          </Field>
        ) : null}
        <Field label="What it does (optional)" htmlFor="own-desc">
          <Input
            id="own-desc"
            value={form.description ?? ""}
            onChange={(e) => set("description", e.target.value)}
            maxLength={400}
            placeholder="Invoices and customers in our billing system"
          />
        </Field>
        <ErrorNote error={save.error} />
      </div>
      <div className="flex shrink-0 gap-2 border-t border-line px-6 py-4">
        <Button
          type="submit"
          variant="primary"
          className="flex-1"
          disabled={save.isPending}
        >
          {save.isPending ? "Adding…" : "Add to your catalogue"}
        </Button>
      </div>
    </form>
  );
}

/**
 * The plugin catalogue (a window): featured services, your organisation's own
 * and the MCP directory, by shelf, with search. Choosing one connects it.
 */
export function PluginCatalog({
  onClose,
  onConnected,
  onManual,
  initial,
  title = "Add a connection",
}: {
  /** Open straight at this app's connect form. */
  initial?: PluginDto | null;
  onClose: () => void;
  onConnected?: (c: ConnectionDto) => void;
  /** Set up any installed module with its own form, for ones the catalogue does not list. */
  onManual?: () => void;
  title?: string;
}) {
  const [source, setSource] = useKept<Source>("catalogue:source", "featured");
  const [shelf, setShelf] = useKept<PluginCategory | null>(
    "catalogue:shelf",
    null,
  );
  const [typed, setTyped] = useKept("catalogue:search", "");
  const [q, setQ] = useState(typed.trim());
  const [open, setOpen] = useState<PluginDto | null>(initial ?? null);
  const [adding, setAdding] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  // Search as you type, a moment after the last key.
  useEffect(() => {
    const t = window.setTimeout(
      () => setQ(typed.trim()),
      source === "directory" ? 350 : 120,
    );
    return () => window.clearTimeout(t);
  }, [typed, source]);

  const meta = useQuery({
    queryKey: ["plugin-meta"],
    queryFn: api.pluginMeta,
    staleTime: 5 * 60_000,
  });
  const connections = useQuery({
    queryKey: ["connections"],
    queryFn: api.connections,
  });
  const counts = useQuery({
    queryKey: [
      "plugins",
      "counts",
      source === "directory" ? "featured" : source,
      q,
    ],
    queryFn: () =>
      api.plugins({ source: source === "directory" ? "featured" : source, q }),
  });
  const ownCount = useQuery({
    queryKey: ["plugins", "own-count"],
    queryFn: () => api.plugins({ source: "custom" }),
  });
  const list = useInfiniteQuery({
    queryKey: ["plugins", source, shelf, q],
    queryFn: ({ pageParam }) =>
      api.plugins({
        source,
        ...(q ? { q } : {}),
        ...(shelf ? { category: shelf } : {}),
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: "",
    getNextPageParam: (last) => last.next ?? undefined,
    enabled: source !== "directory" || !!q || !!shelf,
  });
  const plugins = useMemo(
    () => list.data?.pages.flatMap((p) => p.plugins) ?? [],
    [list.data],
  );
  const used = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of connections.data ?? [])
      if (c.pluginId) m.set(c.pluginId, (m.get(c.pluginId) ?? 0) + 1);
    return m;
  }, [connections.data]);
  const shelves = counts.data?.categories ?? [];
  const totalHere = counts.data?.total ?? 0;
  const shelfOptions = [
    {
      value: "",
      label:
        source === "directory" ? "Every shelf" : `Every shelf (${totalHere})`,
    },
    ...PLUGIN_CATEGORIES.map((c) => ({ value: c.id, label: c.label })),
  ];

  const header = (
    <div className="flex shrink-0 items-center gap-3 border-b border-line py-4 pr-4 pl-6">
      <h2 className="m-0 flex-1 text-base font-medium">{title}</h2>
      <CloseButton onClick={onClose} />
    </div>
  );

  if (adding) {
    return (
      <div className="flex h-[min(760px,calc(90vh-32px))] flex-col">
        {header}
        <AddOwn
          onBack={() => setAdding(false)}
          onAdded={(p) => {
            setAdding(false);
            setSource("custom");
            setOpen(p);
          }}
        />
      </div>
    );
  }
  if (open) {
    return (
      <div className="flex h-[min(760px,calc(90vh-32px))] flex-col">
        {header}
        <Connect
          key={open.id}
          p={open}
          redirectUri={meta.data?.redirectUri}
          onBack={() => {
            setOpen(null);
            window.setTimeout(() => search.current?.focus(), 0);
          }}
          onDone={(c) => onConnected?.(c)}
          onClose={onClose}
        />
      </div>
    );
  }

  const empty = !list.isFetching && plugins.length === 0;
  return (
    <div className="flex h-[min(760px,calc(90vh-32px))] flex-col">
      {header}
      <div className="flex shrink-0 flex-col gap-3 border-b border-line px-6 py-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="relative min-w-[220px] flex-1">
            <span className="sr-only">Search apps</span>
            <Icon
              d={SEARCH}
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
            />
            <Input
              ref={search}
              type="search"
              autoFocus
              placeholder={
                source === "directory"
                  ? "Search thousands of MCP servers"
                  : "Search apps, such as Gmail, Jira or Stripe"
              }
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              className="pl-9"
            />
          </label>
          <Button onClick={() => setAdding(true)}>Add your own</Button>
        </div>
        <Segmented
          label="Where to look"
          value={source}
          onChange={(v) => {
            setSource(v);
            setShelf(null);
          }}
          options={[
            { value: "featured", label: "Featured" },
            {
              value: "custom",
              label: "Your organisation",
              ...(ownCount.data ? { count: ownCount.data.total } : {}),
            },
            ...(meta.data?.directory === false
              ? []
              : [{ value: "directory" as const, label: "MCP directory" }]),
          ]}
        />
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[208px_minmax(0,1fr)] max-md:grid-cols-1">
        <nav
          aria-label="Shelves"
          className="flex min-h-0 flex-col gap-0.5 overflow-y-auto overscroll-contain border-r border-line p-3 max-md:hidden"
        >
          <ShelfButton
            active={shelf === null}
            label="Everything"
            mark="module"
            count={source === "directory" ? undefined : totalHere}
            onClick={() => setShelf(null)}
          />
          {PLUGIN_CATEGORIES.filter(
            (c) => source === "directory" || shelves.some((s) => s.id === c.id),
          ).map((c) => (
            <ShelfButton
              key={c.id}
              active={shelf === c.id}
              label={c.label}
              mark={SHELF_MARK[c.id] ?? "module"}
              count={
                source === "directory"
                  ? undefined
                  : shelves.find((s) => s.id === c.id)?.count
              }
              onClick={() => setShelf(c.id)}
            />
          ))}
          {onManual ? (
            <button
              type="button"
              onClick={onManual}
              className="mt-3 rounded-lg px-2.5 py-1.5 text-left text-xs text-muted transition-colors hover:bg-raised hover:text-ink"
            >
              Set up a module by hand, such as the mock model or a dock
            </button>
          ) : null}
        </nav>
        <div className="flex min-h-0 flex-col overflow-y-auto overscroll-contain p-3">
          <div className="mb-2 md:hidden">
            <ChoiceMenu
              label="Shelf"
              value={(shelf ?? "") as string}
              options={shelfOptions}
              onChange={(v) => setShelf((v || null) as PluginCategory | null)}
              className="w-full"
            />
          </div>
          {source === "directory" && !q && !shelf ? (
            <div className="flex flex-col gap-2 px-2.5 py-4 text-[13px] leading-5 text-ink-2">
              <p className="m-0 text-ink">
                The official MCP registry, searched live
              </p>
              <p className="m-0">
                Tens of thousands of servers that anyone can publish. Search by
                name or pick a shelf. Servers with the badge are hosted on their
                publisher's own, checked domain; others are run by whoever
                published them, so read what they do before you connect one
              </p>
            </div>
          ) : null}
          {list.error ? <ErrorNote error={list.error} /> : null}
          {empty && (source !== "directory" || q || shelf) ? (
            <div className="flex flex-col items-start gap-3 px-2.5 py-4 text-[13px] text-muted">
              <span>
                {source === "custom" && !q
                  ? "Your organisation has not added any of its own yet"
                  : `Nothing matches${q ? ` “${q}”` : ""}${shelf ? ` in ${SHELF.get(shelf)}` : ""}`}
              </span>
              {source !== "directory" && q && meta.data?.directory !== false ? (
                <Button size="sm" onClick={() => setSource("directory")}>
                  Search the MCP directory
                </Button>
              ) : null}
            </div>
          ) : null}
          <ul
            aria-label="Apps"
            className="m-0 grid list-none grid-cols-1 gap-3 p-1 sm:grid-cols-2"
          >
            {plugins.map((p) => (
              <PluginCard
                key={p.id}
                p={p}
                connected={used.get(p.id) ?? 0}
                onOpen={() => setOpen(p)}
              />
            ))}
          </ul>
          {list.isFetching ? (
            <p className="m-0 px-2.5 py-3 text-[13px] text-muted">
              {source === "directory"
                ? "Searching the MCP registry…"
                : "Loading…"}
            </p>
          ) : null}
          {onManual ? (
            <button
              type="button"
              onClick={onManual}
              className="mx-2.5 mt-4 self-start text-xs text-muted hover:text-ink md:hidden"
            >
              Set up a module by hand
            </button>
          ) : null}
          {list.hasNextPage && !list.isFetching ? (
            <Button
              size="sm"
              className="mx-2.5 my-2 self-start"
              onClick={() => void list.fetchNextPage()}
            >
              Show more
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
