import type { ErrorCode, NodeCall, NodeEvent, NodeInput } from "./call";

/**
 * Ports (SRS 4.11): typed, versioned interfaces a module plugs into.
 * Core code only knows these; it never names an outside product.
 */
export const portNames = [
  "model",
  "agent",
  "workflow",
  "tool",
  "knowledge",
  "trigger",
  "channel",
  "device",
  "storage",
  "media",
  "identity",
  "secrets",
] as const;
export type PortName = (typeof portNames)[number];

/** A port with its major version, for example "model@1". */
export type PortRef = `${PortName}@${number}`;

export function parsePortRef(ref: string): { port: PortName; major: number } {
  const match = /^([a-z]+)@(\d+)$/.exec(ref);
  if (!match || !(portNames as readonly string[]).includes(match[1]!)) {
    throw new Error(`Invalid port reference "${ref}". Expected <port>@<major>, e.g. model@1.`);
  }
  return { port: match[1] as PortName, major: Number(match[2]) };
}

/** What every port call receives besides its own arguments. */
export interface CallContext {
  call: NodeCall;
  signal: AbortSignal;
  emit(event: Omit<NodeEvent, "at">): void;
}

// ---------------------------------------------------------------- Model port

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface Pricing {
  /** USD per 1M input tokens. */
  inputPerMTok: number;
  /** USD per 1M output tokens. */
  outputPerMTok: number;
}

/** What a model can make besides text. */
export const mediaKinds = ["image", "video", "audio"] as const;
export type MediaKind = (typeof mediaKinds)[number];

export interface ModelInfo {
  id: string;
  displayName?: string;
  pricing?: Pricing;
  /**
   * What the model makes. Omitted means text only. A model listed with
   * "image" can be the role behind an image step, and so on.
   */
  makes?: ("text" | MediaKind)[];
  /** Flat prices for media, when the provider charges per item rather than per token. */
  mediaPricing?: { perImageUsd?: number; perSecondUsd?: number; perMCharsUsd?: number };
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface GenerateRequest {
  model: string;
  system?: string;
  messages: ChatMessage[];
  maxTokens: number;
  effort?: Effort;
  responseFormat?: "text" | "json";
}

export interface GenerateResult {
  text: string;
  model: string;
  usage: {
    inputTokens: number;
    outputTokens: number;
    /** Prompt-cache reads and writes, when the provider reports them. */
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
  };
  /** "estimated" when the provider returned no usage and the module counted characters. */
  usageSource?: "reported" | "estimated";
  stopReason: string;
}

/** A file a model made, or one handed to it to work from. */
export interface MediaFile {
  mimeType: string;
  data: Uint8Array;
  /** A file name to save it as, without a folder. */
  name?: string;
  width?: number;
  height?: number;
  /** Length of a video or sound, in seconds. */
  seconds?: number;
}

export interface MediaRequest {
  model: string;
  kind: MediaKind;
  /** What to make, in words. */
  prompt: string;
  system?: string;
  /** Files to work from: an image to edit, a reference picture. */
  inputs?: MediaFile[];
  /** "1024x1024", "1536x1024", "1024x1536" or "auto" for images; "1280x720" and the like for video. */
  size?: string;
  quality?: "low" | "medium" | "high" | "auto";
  /** Video length. */
  seconds?: number;
  /** Speech: the voice to use. */
  voice?: string;
}

export interface MediaResult {
  files: MediaFile[];
  /** Words that came with the files: the prompt the model actually used, a caption. */
  text?: string;
  model: string;
  usage: GenerateResult["usage"];
  usageSource?: "reported" | "estimated";
  /** The price of the call, when the provider charges per item and the module knows it. */
  costUsd?: number;
}

export interface ModelPortV1 {
  listModels(): Promise<ModelInfo[]>;
  generate(req: GenerateRequest, ctx: CallContext): Promise<GenerateResult>;
  /**
   * Make an image, a video or a sound. Optional: modules that only write text
   * leave it out, and steps that ask them for media fail before any spend.
   */
  generateMedia?(req: MediaRequest, ctx: CallContext): Promise<MediaResult>;
}

// ----------------------------------------------------------------- Tool port

export interface ToolInfo {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  /** Writes default to sensitive until reviewed (SRS 5.1). */
  sensitive?: boolean;
}

export interface ToolPortV1 {
  listTools(): Promise<ToolInfo[]>;
  call(name: string, args: Record<string, unknown>, ctx: CallContext): Promise<{ data: unknown }>;
}

// ---------------------------------------------------------------- Agent port

/** What an outside node reports it spent, when it knows (COST-006). */
export interface ReportedUsage {
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
}

export interface AgentSkill {
  id: string;
  name?: string;
  description?: string;
}

export interface AgentRunInput {
  /** One of listSkills(); omitted means the agent's default. */
  skill?: string;
  text: string;
  data?: Record<string, unknown>;
}

/**
 * A run the agent is doing. Kept in the step's checkpoint, so it must be
 * plain JSON: after a restart the orchestrator passes it back to resume watching.
 */
export interface AgentRunHandle {
  externalRunId: string;
  /** Anything else the module needs to find the run again. */
  state?: Record<string, unknown>;
}

export type AgentEvent =
  | { type: "progress"; text: string }
  /** The agent needs an answer or an approval from a person (MESH-006). */
  | { type: "needs_input"; prompt: string }
  | { type: "completed"; text: string; data?: unknown; usage?: ReportedUsage }
  | { type: "failed"; message: string; code?: ErrorCode; retryable?: boolean };

/**
 * Agent port (SRS 4.11): long-running agents with their own tools and memory.
 * streamEvents may be called again for a run already under way (after a
 * restart or a dropped connection). It yields what happens from then on, and a
 * finished run yields its final event again.
 */
export interface AgentPortV1 {
  listSkills(): Promise<AgentSkill[]>;
  startRun(input: AgentRunInput, ctx: CallContext): Promise<AgentRunHandle>;
  streamEvents(handle: AgentRunHandle, ctx: CallContext): AsyncIterable<AgentEvent>;
  provideInput(handle: AgentRunHandle, answer: string, ctx: CallContext): Promise<void>;
  cancel(handle: AgentRunHandle): Promise<void>;
}

// ------------------------------------------------------------- Workflow port

export interface WorkflowInfo {
  id: string;
  name?: string;
  description?: string;
}

/** An execution in the outside engine; plain JSON, kept in the step's checkpoint. */
export interface WorkflowExecution {
  executionId: string;
  state?: Record<string, unknown>;
}

export type WorkflowStatus =
  | { state: "running"; progress?: string }
  | { state: "succeeded"; output: { text?: string; data?: unknown }; usage?: ReportedUsage }
  | { state: "failed"; message: string; code?: ErrorCode; retryable?: boolean }
  | { state: "cancelled" };

export interface TriggerContext extends CallContext {
  /**
   * A one-time URL the outside engine can POST its result to. Only modules
   * that implement `callback` should hand it out.
   */
  callbackUrl?: string;
}

/**
 * Workflow port (SRS 4.11): outside workflow engines. trigger may finish at
 * once (a synchronous webhook) or return "running"; the orchestrator then
 * polls, or waits for the callback, and survives restarts while it waits.
 */
export interface WorkflowPortV1 {
  listWorkflows(): Promise<WorkflowInfo[]>;
  trigger(workflowId: string, input: NodeInput, ctx: TriggerContext): Promise<{ execution: WorkflowExecution; status: WorkflowStatus }>;
  poll?(execution: WorkflowExecution, ctx: CallContext): Promise<WorkflowStatus>;
  /** Turn a body POSTed to the callback URL into a status. */
  callback?(execution: WorkflowExecution, body: unknown, headers: Record<string, string>): Promise<WorkflowStatus>;
  cancel?(execution: WorkflowExecution): Promise<void>;
}

// ------------------------------------------------------------ Knowledge port

/** A body of knowledge a connection can search: a folder of notes, an index, a collection. */
export interface KnowledgeSource {
  id: string;
  name?: string;
  description?: string;
}

/** One piece of text that answers a query, with where it came from. */
export interface Passage {
  text: string;
  source: {
    /** The document, stable across searches. */
    id: string;
    title?: string;
    /** Where a person can open it: a URL or a path. */
    uri?: string;
  };
  /** How well it fits, 0 to 1, when the store says. Higher is better. */
  score?: number;
}

export interface KnowledgeSearchRequest {
  query: string;
  /** Limit the search to these sources; omitted means all of them. */
  sources?: string[];
  /** Most passages to return. */
  limit: number;
}

export interface KnowledgeSearchResult {
  /** Best first. */
  passages: Passage[];
  usage?: ReportedUsage;
}

/**
 * Knowledge port (SRS 4.11): find the passages that answer a query, in a
 * store that already exists. How the store was filled (chunking, embeddings,
 * indexing) is the module's business and never Conclave's.
 */
export interface KnowledgePortV1 {
  listSources(): Promise<KnowledgeSource[]>;
  search(req: KnowledgeSearchRequest, ctx: CallContext): Promise<KnowledgeSearchResult>;
}

// -------------------------------------------------------------- Channel port

/** A button under a message. Its id comes back in a "button" event when someone presses it. */
export interface ChannelButton {
  id: string;
  label: string;
  style?: "primary" | "danger";
}

/** A message Conclave sends into a chat or an inbox. */
export interface OutgoingMessage {
  /** The first line, bold where the channel can. */
  title: string;
  /** The body, plain text. Channels may shorten it to fit. */
  text: string;
  /** Where to read the whole thing, usually the task in Conclave. */
  link?: { label: string; url: string };
  files?: { name: string; url: string; mimeType: string }[];
  buttons?: ChannelButton[];
  /** Reply inside this thread or to this message, where the channel has threads. */
  thread?: string;
  /** An unguessable key a reply carries back (email puts it in the reply address). */
  replyKey?: string;
  /** A line under the body, in a quieter style where the channel has one: how to answer. */
  hint?: string;
}

export interface SentMessage {
  /** The channel's id for the message, so replies to it and later edits can find it. */
  id?: string;
  /** The thread it started or joined. */
  thread?: string;
}

/** Who wrote in, as the channel knows them. */
export interface ChannelSender {
  id: string;
  name?: string;
  /** Set by channels whose senders are email addresses. */
  email?: string;
}

/** Something that arrived from a channel. */
export type ChannelEvent =
  | {
      kind: "message";
      /** The chat, channel or address it came from; matched against a channel's address. */
      address: string;
      from: ChannelSender;
      text: string;
      /** The channel's id for this message. */
      messageId?: string;
      /** The thread it is in, so an answer can go there too. */
      thread?: string;
      /** The id of the message it answers (a reply, or a message in a thread Conclave started). */
      replyTo?: string;
      /** The reply key of the message it answers, when the channel carries one (email). */
      replyKey?: string;
      /** True for a direct message to the bot. */
      direct?: boolean;
    }
  | {
      kind: "button";
      address: string;
      from: ChannelSender;
      buttonId: string;
      /** The message the button was under. */
      messageId?: string;
      thread?: string;
      /** What the channel needs to answer the press (a callback id, a response URL). Opaque to core. */
      ack?: string;
    };

/** A request that arrived at a channel's webhook address, as the module needs it to check and read it. */
export interface ChannelRequest {
  headers: Record<string, string>;
  /** The body exactly as it arrived, so signatures can be checked. */
  body: string;
}

export interface ChannelReceipt {
  events: ChannelEvent[];
  /** What to answer the caller, when the channel expects something particular (a challenge, an empty 200). */
  response?: { status: number; body?: string; contentType?: string };
}

/** A chat or channel the module can see, offered when someone links one. */
export interface ChannelAddress {
  id: string;
  name?: string;
}

/**
 * Channel port (SRS 4.11): chat apps and email. Conclave sends results and
 * approvals out, and reads messages and button presses back in, through a
 * webhook address or by asking the channel for what is new.
 */
export interface ChannelPortV1 {
  /** How messages arrive: the channel calls Conclave's address, or Conclave asks it every few seconds. */
  receiveMode: "webhook" | "poll";
  /** Senders are email addresses: Conclave matches them to its members by email instead of a linking code. */
  identifiesByEmail?: boolean;
  send(address: string, message: OutgoingMessage, ctx?: { signal?: AbortSignal }): Promise<SentMessage>;
  /** Check and read a webhook request. Throws an auth error when its signature is wrong. */
  receive(req: ChannelRequest): Promise<ChannelReceipt>;
  /** What is new since the cursor (receiveMode "poll"). */
  poll?(cursor: string | null, ctx?: { signal?: AbortSignal }): Promise<{ events: ChannelEvent[]; cursor: string | null }>;
  /** Tell the channel where to send events, when it can be told (Telegram's setWebhook). Returns what it said. */
  register?(hookUrl: string): Promise<string>;
  /** Chats the bot is in, to choose from. */
  listAddresses?(): Promise<ChannelAddress[]>;
  /** Answer a button press, shown only to the person who pressed. */
  acknowledge?(event: Extract<ChannelEvent, { kind: "button" }>, text: string): Promise<void>;
  /** Change a message already sent, for example to take its buttons away once answered. */
  update?(address: string, messageId: string, message: OutgoingMessage): Promise<void>;
}

/**
 * Trigger port: events in other systems that start tasks (an issue opened, a
 * new item in a feed, a payment). A module only reads and checks events; core
 * keeps every event first (deduplicated on the sender's id), then filters it,
 * applies the trigger's limits and starts the task, so modules stay small and
 * every event can be looked at and replayed.
 */
export interface TriggerEventType {
  /** Dotted name, like "issues.opened". Triggers may also match "issues.*" or "*". */
  type: string;
  label: string;
  description?: string;
  /** What one looks like, for building filters and the brief, and for trying a trigger before a real event comes. */
  sample: IncomingEvent;
}

/** One event from another system, in the same shape whatever sent it (after CloudEvents). */
export interface IncomingEvent {
  /** The sender's own id for the event. A second event with the same id from the same connection is a duplicate. */
  id: string;
  type: string;
  /** What the event is about, like "acme/site#42". Limits such as "one task at a time" count per subject. */
  subject?: string;
  /** One line a person can read: "Issue #42 opened: Login fails on Safari". */
  summary?: string;
  /** When it happened, ISO 8601. */
  time?: string;
  /** Where to see it in the other system. */
  link?: string;
  /** Who caused it. `self` marks Conclave's own actions (its token or bot), which never start tasks, so a task cannot set itself off. */
  actor?: { id: string; name?: string; bot?: boolean; self?: boolean };
  /** The event's own fields, read by filters and by {{event.data.field}} in the brief. */
  data: unknown;
}

export interface TriggerReceipt {
  events: IncomingEvent[];
  /** What to answer the caller, when the sender expects something particular (a ping, a challenge). */
  response?: { status: number; body?: string; contentType?: string };
}

export interface TriggerPortV1 {
  /** The other system calls Conclave's address, or Conclave asks it every minute. */
  receiveMode: "webhook" | "poll";
  /** The kinds of event it can send, each with a sample. */
  eventTypes(): TriggerEventType[];
  /** Check and read a webhook request. Throws an auth error when its signature is wrong. */
  receive?(req: ChannelRequest): Promise<TriggerReceipt>;
  /**
   * What is new since the cursor. Called with null the first time: return the
   * current cursor and no events, so a new trigger starts from now, not from
   * everything the other system ever had.
   */
  poll?(cursor: string | null, ctx?: { signal?: AbortSignal }): Promise<{ events: IncomingEvent[]; cursor: string | null }>;
  /** Point the other system at Conclave's address. Must be safe to call again. Returns what it did, for people to read. */
  register?(hookUrl: string): Promise<string>;
  /** Stop the other system calling, when the last trigger on this connection is deleted. */
  unregister?(hookUrl: string): Promise<void>;
}

/**
 * The ports a module instance provides. Ports without an implementation yet
 * are typed as `unknown` so modules can be declared before core supports them.
 */
export interface PortImplementations {
  model?: ModelPortV1;
  tool?: ToolPortV1;
  agent?: AgentPortV1;
  workflow?: WorkflowPortV1;
  knowledge?: KnowledgePortV1;
  trigger?: TriggerPortV1;
  channel?: ChannelPortV1;
  device?: unknown;
  storage?: unknown;
  media?: unknown;
  identity?: unknown;
  secrets?: unknown;
}
