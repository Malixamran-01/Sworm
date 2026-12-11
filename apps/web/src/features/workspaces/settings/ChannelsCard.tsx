import type {
  ChannelDto,
  ChannelSends,
  ConnectionDto,
  WorkspaceDetailDto,
} from "@conclave/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { api } from "../../../lib/api";
import { useCan, useWorkspaceCan } from "../../../lib/auth";
import { ago, clock } from "../../../lib/format";
import {
  Button,
  Card,
  CloseButton,
  cx,
  Drawer,
  ErrorNote,
  Field,
  Input,
  Loader,
  MoreButton,
  Segmented,
  Select,
  useContextMenu,
  type MenuItem,
} from "../../../ui";
import {
  ChatIcon,
  CopyIcon,
  LinkIcon,
  ReceivedIcon,
  SentIcon,
  WarnIcon,
} from "../../../ui/icons";

const APP: Record<string, string> = {
  "conclave/slack": "Slack",
  "conclave/telegram": "Telegram",
  "conclave/email": "Email",
};
const appOf = (moduleId: string, fallback = "Chat") => APP[moduleId] ?? fallback;

const ADDRESS: Record<string, { label: string; placeholder: string; help: string }> = {
  "conclave/slack": {
    label: "Slack channel",
    placeholder: "C0123ABCDEF",
    help: "The channel's id, from its details in Slack. Invite the app to the channel first.",
  },
  "conclave/telegram": {
    label: "Telegram chat",
    placeholder: "-1001234567890",
    help: "The chat's id. Add the bot to the chat and send it a message; it answers with the id.",
  },
  "conclave/email": {
    label: "Email addresses",
    placeholder: "ops@example.com, ada@example.com",
    help: "Separated by commas. Members on this list can also start tasks by writing to the inbound address.",
  },
};
const addressOf = (moduleId: string) =>
  ADDRESS[moduleId] ?? { label: "Address", placeholder: "", help: "The chat or channel id." };

const SENDS: { value: ChannelSends; label: string }[] = [
  { value: "results", label: "Results" },
  { value: "approvals", label: "Approvals and questions" },
  { value: "problems", label: "Problems" },
];

function sendsText(c: ChannelDto): string {
  if (!c.sends.length) return "Sends nothing on its own";
  const words = c.sends.map((s) => (s === "approvals" ? "approvals" : s));
  return `Sends ${words.join(", ")}`;
}

function startsText(c: ChannelDto): string {
  if (!c.taskTypeId) return "Tasks are not started here";
  return `Messages start ${c.taskTypeName ?? "a workflow"}, ${c.whoCanStart === "anyone" ? `from anyone, as ${c.createdByName ?? "its maker"}` : "from linked people"}`;
}

// ------------------------------------------------------------------- form

function ChannelForm({
  ws,
  chats,
  editing,
  onDone,
}: {
  ws: WorkspaceDetailDto;
  chats: ConnectionDto[];
  editing: ChannelDto | null;
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const [connectionId, setConnectionId] = useState(
    editing?.connectionId ?? chats[0]?.id ?? "",
  );
  const conn = chats.find((c) => c.id === connectionId);
  const moduleId = editing?.moduleId ?? conn?.moduleId ?? "";
  const [name, setName] = useState(editing?.name ?? "");
  const [address, setAddress] = useState(editing?.address ?? "");
  const [sends, setSends] = useState<ChannelSends[]>(
    editing?.sends ?? ["results", "approvals", "problems"],
  );
  const [taskTypeId, setTaskTypeId] = useState(editing?.taskTypeId ?? "");
  const [who, setWho] = useState<"linked" | "anyone">(
    editing?.whoCanStart ?? "linked",
  );
  const setup = useQuery({
    queryKey: ["channel-setup", connectionId],
    queryFn: () => api.channelSetup(connectionId),
    enabled: !!connectionId,
    retry: false,
  });
  const field = addressOf(moduleId);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name,
        address,
        sends,
        taskTypeId: taskTypeId || null,
        whoCanStart: who,
      };
      return editing
        ? api.updateChannel(ws.id, editing.id, body)
        : api.createChannel(ws.id, { ...body, connectionId });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["channels", ws.id] });
      onDone();
    },
  });
  const picked = setup.data?.addresses ?? [];

  return (
    <form
      className="flex flex-col gap-4 rounded-xl border border-line bg-raised/40 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Chat connection" htmlFor="channel-conn">
          {editing ? (
            <Input
              id="channel-conn"
              value={`${editing.connectionName} · ${appOf(editing.moduleId)}`}
              disabled
            />
          ) : (
            <Select
              id="channel-conn"
              value={connectionId}
              onChange={(e) => {
                setConnectionId(e.target.value);
                setAddress("");
              }}
            >
              {chats.map((c) => (
                <option key={c.id} value={c.id}>
                  {`${c.name} · ${appOf(c.moduleId)}`}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Name" htmlFor="channel-name">
          <Input
            id="channel-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={moduleId === "conclave/email" ? "Ops desk" : "#content-desk"}
            required
          />
        </Field>
      </div>

      <Field label={field.label} htmlFor="channel-address" help={field.help}>
        <div className="flex flex-wrap gap-2">
          <Input
            id="channel-address"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder={field.placeholder}
            className="min-w-[220px] flex-1 font-mono"
            required
          />
          {picked.length ? (
            <div className="w-56">
              <Select
                id="channel-pick"
                aria-label="Channels the app is in"
                value=""
                onChange={(e) => {
                  const a = picked.find((p) => p.id === e.target.value);
                  if (!a) return;
                  setAddress(a.id);
                  if (!name) setName(a.name ?? a.id);
                }}
              >
                <option value="">Channels the app is in</option>
                {picked.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name ?? a.id}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}
        </div>
      </Field>

      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="mb-1.5 p-0 text-[13px] text-ink-2">Send here</legend>
        <div role="group" aria-label="Send here" className="flex flex-wrap gap-2">
          {SENDS.map((o) => {
            const on = sends.includes(o.value);
            return (
              <button
                key={o.value}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  setSends((cur) =>
                    on ? cur.filter((x) => x !== o.value) : [...cur, o.value],
                  )
                }
                className={cx(
                  "h-8 rounded-lg border px-3 text-[13px] transition-colors",
                  on
                    ? "border-accent-line bg-selected text-ink"
                    : "border-line bg-raised text-ink-2 hover:border-line-strong hover:text-ink",
                )}
              >
                {o.label}
              </button>
            );
          })}
        </div>
        <p className="m-0 text-xs text-muted">
          Tasks started from this chat always answer here, whatever is chosen.
        </p>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="A message here starts"
          htmlFor="channel-task"
          help={
            taskTypeId
              ? "The message fills the first field of the brief."
              : undefined
          }
        >
          <Select
            id="channel-task"
            value={taskTypeId}
            onChange={(e) => setTaskTypeId(e.target.value)}
          >
            <option value="">Nothing, it only gets messages</option>
            {ws.taskTypes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </Field>
        {taskTypeId ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] text-ink-2">Who can start tasks</span>
            <Segmented
              label="Who can start tasks"
              value={who}
              onChange={setWho}
              options={[
                { value: "linked", label: "Linked people" },
                { value: "anyone", label: "Anyone in the chat" },
              ]}
            />
            <p className="m-0 text-xs text-muted">
              {who === "linked"
                ? "Each task runs as the person who wrote, with their permissions."
                : "Tasks run as you, so anyone who can write in the chat spends this workspace's budget."}
            </p>
          </div>
        ) : null}
      </div>

      <ErrorNote error={save.error} />
      <div className="flex gap-2">
        <Button
          type="submit"
          variant="primary"
          disabled={save.isPending || !connectionId}
        >
          {save.isPending ? "Saving…" : editing ? "Save changes" : "Add channel"}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

// ------------------------------------------------------- your accounts

function AccountRow({ connectionId, name, moduleId }: { connectionId: string; name: string; moduleId: string }) {
  const qc = useQueryClient();
  const canManage = useCan("connection:manage");
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const key = ["channel-setup", connectionId];
  const setup = useQuery({
    queryKey: key,
    queryFn: () => api.channelSetup(connectionId),
    // While a code is out, look every few seconds for the link to land.
    refetchInterval: code ? 4_000 : false,
  });
  const mine = setup.data?.linked.find((l) => l.mine);
  if (code && mine) setCode(null);
  const makeCode = useMutation({
    mutationFn: () => api.channelLinkCode(connectionId),
    onSuccess: setCode,
  });
  const unlink = useMutation({
    mutationFn: () => api.unlinkChannel(connectionId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key }),
  });
  const register = useMutation({
    mutationFn: () => api.registerChannelHook(connectionId),
  });
  const s = setup.data;
  const app = appOf(moduleId);

  return (
    <li className="flex flex-col gap-2 border-t border-line py-3 first:border-t-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="flex min-w-0 flex-1 items-center gap-2 text-[13px]">
          <span className="text-muted">
            <LinkIcon />
          </span>
          <span className="text-ink">{name}</span>
          <span className="text-muted">{app}</span>
        </span>
        {s?.identifiesByEmail ? (
          <span className="text-xs text-muted">
            You are matched by your account's email address
          </span>
        ) : mine ? (
          <span className="flex items-center gap-3 text-xs">
            <span className="text-ink-2">
              Linked as {mine.externalName ?? "you"}
            </span>
            <button
              type="button"
              className="text-muted transition-colors hover:text-ink"
              disabled={unlink.isPending}
              onClick={() => {
                if (
                  window.confirm(
                    `Unlink your ${app} account? Messages you write there stop counting as yours until you link it again.`,
                  )
                )
                  unlink.mutate();
              }}
            >
              Unlink…
            </button>
          </span>
        ) : s && !code ? (
          <Button
            onClick={() => makeCode.mutate()}
            disabled={makeCode.isPending}
          >
            Link my account
          </Button>
        ) : s ? (
          <button
            type="button"
            className="text-xs text-muted transition-colors hover:text-ink"
            disabled={makeCode.isPending}
            onClick={() => makeCode.mutate()}
          >
            New code
          </button>
        ) : null}
      </div>

      {code && !mine ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-raised px-3 py-2.5 text-[13px]">
          <span className="text-ink-2">Send</span>
          <kbd className="rounded-[5px] border border-line-strong bg-surface px-2 py-0.5 font-mono text-[13px] text-ink">
            link {code.code}
          </kbd>
          <span className="text-ink-2">
            {moduleId === "conclave/telegram"
              ? "to the bot, or in the chat,"
              : "to the app, or in the channel,"}{" "}
            before {new Date(code.expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
          </span>
          <span className="ml-auto flex items-center gap-2 text-xs text-muted">
            <Loader size={12} />
            Waiting for it
          </span>
        </div>
      ) : null}

      {s && s.receiveMode === "poll" ? (
        <p className="m-0 text-xs text-muted">
          Reads new messages every few seconds, so no public address is needed.
        </p>
      ) : null}
      {s && s.receiveMode === "webhook" && canManage ? (
        <div className="flex flex-col gap-1.5 text-xs">
          <span className="text-muted">
            {moduleId === "conclave/slack"
              ? "Give this address to the Slack app, under Event Subscriptions and under Interactivity"
              : moduleId === "conclave/email"
                ? "Have your inbound-mail service forward mail to this address"
                : "Messages arrive at this address"}
          </span>
          {s.hookUrl ? (
            <span className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-md border border-line bg-raised px-2 py-1 font-mono text-[12px] text-ink-2">
                {s.hookUrl}
              </code>
              <button
                type="button"
                aria-label="Copy the address"
                className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-raised hover:text-ink"
                onClick={() => {
                  void navigator.clipboard.writeText(s.hookUrl!);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
              >
                <CopyIcon />
              </button>
              {copied ? <span className="text-muted">Copied</span> : null}
            </span>
          ) : null}
          {s.hookUnreachable ? (
            <span className="flex items-start gap-1.5 text-warn-ink">
              <WarnIcon />
              <span>
                This server's address is local, so {app} cannot reach it. Set
                CONCLAVE_PUBLIC_URL to a public HTTPS address
                {moduleId === "conclave/telegram"
                  ? `, or set the connection to poll`
                  : ""}
                .
              </span>
            </span>
          ) : null}
          {moduleId === "conclave/telegram" ? (
            <span className="flex items-center gap-3">
              <Button
                onClick={() => register.mutate()}
                disabled={register.isPending}
              >
                Point the bot here
              </Button>
              {register.data ? (
                <span className="text-ink-2">{register.data.detail}</span>
              ) : null}
            </span>
          ) : null}
          <ErrorNote error={register.error} />
        </div>
      ) : null}
      <ErrorNote error={setup.error ?? makeCode.error ?? unlink.error} />
    </li>
  );
}

// ------------------------------------------------------------ messages

function MessagesDrawer({
  ws,
  channel,
  onClose,
}: {
  ws: WorkspaceDetailDto;
  channel: ChannelDto | null;
  onClose: () => void;
}) {
  const messages = useQuery({
    queryKey: ["channel-messages", channel?.id],
    queryFn: () => api.channelMessages(ws.id, channel!.id),
    enabled: !!channel,
    refetchInterval: 10_000,
  });
  const STATUS: Record<string, string> = {
    pending: "Waiting to send",
    sending: "Sending",
    sent: "Sent",
    failed: "Did not go out",
    started: "Started a task",
    answered: "Answered an approval",
    refused: "Refused",
    ignored: "Not acted on",
  };
  return (
    <Drawer open={!!channel} onClose={onClose} label={`Messages in ${channel?.name ?? ""}`}>
      <div className="flex items-center gap-3 border-b border-line px-5 py-4">
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="m-0 text-[15px] font-medium">{channel?.name}</h2>
          <span className="text-xs text-muted">
            Last 50 messages in and out
          </span>
        </div>
        <CloseButton onClick={onClose} />
      </div>
      <div className="flex-1 overflow-y-auto px-5 py-2">
        <ErrorNote error={messages.error} />
        {messages.data?.length ? (
          <ul className="m-0 flex list-none flex-col p-0">
            {messages.data.map((m) => (
              <li
                key={m.id}
                className="flex gap-3 border-t border-line py-3 text-[13px] first:border-t-0"
              >
                <span className="mt-0.5 text-muted" title={m.direction === "out" ? "Sent from Conclave" : "Came in from the chat"}>
                  {m.direction === "out" ? <SentIcon /> : <ReceivedIcon />}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="break-words text-ink">{m.text || "(no text)"}</span>
                  <span className={cx("text-xs", m.status === "failed" || m.status === "refused" ? "text-bad" : "text-muted")}>
                    {STATUS[m.status] ?? m.status}
                    {m.error ? `: ${m.error}` : ""}
                    {m.runId ? (
                      <>
                        {" · "}
                        <Link to={`/workspaces/${ws.id}/tasks/${m.runId}`}>open the task</Link>
                      </>
                    ) : null}
                  </span>
                </span>
                <span className="shrink-0 font-mono text-xs tabular-nums text-muted" title={clock(m.createdAt)}>
                  {ago(m.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        ) : messages.isLoading ? null : (
          <p className="m-0 py-6 text-[13px] text-muted">
            Nothing has gone in or out yet.
          </p>
        )}
      </div>
    </Drawer>
  );
}

// ---------------------------------------------------------------- card

/** Slack channels, Telegram chats and email lists that get this workspace's results and approvals, and can start its tasks. */
export function ChannelsCard({ ws }: { ws: WorkspaceDetailDto }) {
  const qc = useQueryClient();
  const canRun = useWorkspaceCan(ws, "task:run");
  const mayChange = useWorkspaceCan(ws, "workspace:edit");
  // A channel open to anyone starts tasks as its maker, so making one takes the right to run tasks too.
  const canEdit = mayChange && canRun;
  const key = ["channels", ws.id];
  const channels = useQuery({ queryKey: key, queryFn: () => api.channels(ws.id) });
  const connections = useQuery({
    queryKey: ["connections"],
    queryFn: () => api.connections(),
    enabled: canEdit,
  });
  const chats = (connections.data ?? []).filter((c) =>
    c.ports.some((p) => p.startsWith("channel@")),
  );
  const [editing, setEditing] = useState<ChannelDto | "new" | null>(null);
  const [viewing, setViewing] = useState<ChannelDto | null>(null);
  const [tested, setTested] = useState<Record<string, { sent: boolean; error: string | null }>>({});
  const refresh = () => void qc.invalidateQueries({ queryKey: key });
  const toggle = useMutation({
    mutationFn: (c: ChannelDto) => api.updateChannel(ws.id, c.id, { enabled: !c.enabled }),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteChannel(ws.id, id),
    onSuccess: refresh,
  });
  const test = useMutation({
    mutationFn: (c: ChannelDto) => api.testChannel(ws.id, c.id),
    onSuccess: (r, c) => {
      setTested((t) => ({ ...t, [c.id]: r }));
      refresh();
    },
  });

  const itemsFor = (c: ChannelDto): MenuItem[] => [
    { label: "Show messages", onSelect: () => setViewing(c) },
    ...(canEdit
      ? [
          { label: "Send a test message", onSelect: () => test.mutate(c), disabled: !c.enabled },
          { label: "Edit", onSelect: () => setEditing(c) },
          { label: c.enabled ? "Turn off" : "Turn on", onSelect: () => toggle.mutate(c) },
          {
            label: "Delete channel…",
            danger: true,
            divider: true,
            onSelect: () => {
              if (
                window.confirm(
                  `Delete the channel ${c.name}? The chat stops getting messages from ${ws.name}, and messages there no longer start tasks or answer approvals. Its message history goes too.`,
                )
              )
                remove.mutate(c.id);
            },
          },
        ]
      : []),
  ];
  const ctx = useContextMenu((c: ChannelDto) => ({ title: c.name, items: itemsFor(c) }));
  const list = channels.data ?? [];
  const accounts = [...new Map(list.map((c) => [c.connectionId, c])).values()];

  return (
    <Card as="section" className="flex flex-col gap-4 p-5 lg:col-span-2">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="m-0 text-[15px] font-medium">Channels</h2>
          <p className="m-0 text-[13px] text-muted">
            Send results and approvals to a Slack channel, a Telegram chat or an
            email list, and start tasks from there. What people do in the chat
            counts as them, once they link their account.
          </p>
        </div>
        {canEdit && !editing && chats.length ? (
          <Button onClick={() => setEditing("new")}>Add a channel</Button>
        ) : null}
      </div>

      <ErrorNote error={channels.error ?? toggle.error ?? remove.error ?? test.error} />

      {list.length ? (
        <ul className="m-0 flex list-none flex-col p-0">
          {list.map((c) => {
            const t = tested[c.id];
            return (
              <li
                key={c.id}
                tabIndex={0}
                aria-label={c.name}
                {...ctx.bind(c)}
                className="flex flex-col gap-1.5 rounded-lg border-t border-line px-1 py-3 outline-none first:border-t-0 focus-visible:ring-2 focus-visible:ring-accent-line"
              >
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 text-muted">
                    <ChatIcon />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
                      <span className={c.enabled ? "text-ink" : "text-muted"}>{c.name}</span>
                      <span className="text-muted">{appOf(c.moduleId)}</span>
                      <span className="truncate font-mono text-xs text-muted">{c.address}</span>
                    </span>
                    <span className="text-xs text-muted">
                      {sendsText(c)} · {startsText(c)}
                    </span>
                  </span>
                  <span className="hidden shrink-0 flex-col items-end gap-0.5 sm:flex">
                    <span className="font-mono text-xs tabular-nums text-ink-2">
                      {c.sent30d} out · {c.received30d} in
                    </span>
                    <span className="text-xs text-muted">last 30 days</span>
                  </span>
                  <MoreButton label={`Actions for ${c.name}`} title={c.name} items={itemsFor(c)} />
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-7 text-xs">
                  {!c.enabled ? (
                    <span className="text-muted">Off: nothing goes out or comes in</span>
                  ) : c.lastError ? (
                    <span className="flex items-start gap-1.5 text-bad">
                      <WarnIcon />
                      <span>Last message did not go out: {c.lastError}</span>
                    </span>
                  ) : (
                    <span className="text-muted">
                      {c.lastSentAt ? `Last sent ${ago(c.lastSentAt)}` : "Nothing sent yet"}
                      {c.lastReceivedAt ? ` · last heard from ${ago(c.lastReceivedAt)}` : ""}
                    </span>
                  )}
                  {t ? (
                    <span className={t.sent ? "text-good" : "text-bad"}>
                      {t.sent ? "Test message sent" : "The test did not go out"}
                    </span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : channels.isLoading || editing ? null : (
        <p className="m-0 text-[13px] text-muted">
          No channels yet. Results reach people through the inbox only.
        </p>
      )}
      {ctx.menu}

      {canEdit && !chats.length && connections.isSuccess ? (
        <p className="m-0 text-[13px] text-muted">
          To add one, first connect Slack, Telegram or email in{" "}
          <Link to="/connections">Connections</Link>.
        </p>
      ) : null}

      {editing ? (
        <ChannelForm
          ws={ws}
          chats={chats}
          editing={editing === "new" ? null : editing}
          onDone={() => setEditing(null)}
        />
      ) : null}

      {accounts.length ? (
        <div className="flex flex-col gap-1">
          <h3 className="m-0 text-[13px] font-medium text-ink-2">Your chat accounts</h3>
          <ul className="m-0 flex list-none flex-col p-0">
            {accounts.map((c) => (
              <AccountRow key={c.connectionId} connectionId={c.connectionId} name={c.connectionName} moduleId={c.moduleId} />
            ))}
          </ul>
        </div>
      ) : null}

      <MessagesDrawer ws={ws} channel={viewing} onClose={() => setViewing(null)} />
    </Card>
  );
}
