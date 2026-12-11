/**
 * A small, real A2A agent for trying Conclave's A2A connections. It is built on
 * the official A2A JavaScript SDK and serves the same skills twice:
 *
 *   http://localhost:41241  protocol 1.0, on @a2a-js/sdk 1.3
 *   http://localhost:41240  protocol 0.3, on @a2a-js/sdk 0.3.14
 *
 * Start it with `npm install` then `npm start` in this folder. Conclave in
 * Docker reaches it at http://host.docker.internal:41241 (or :41240).
 * Set A2A_PUBLIC_HOST to change the host the Agent Cards advertise.
 *
 * Skills, picked by Conclave's `metadata.skill` (or the first word of the text):
 *   summarize  reads the text, reports progress, and returns a summary as text
 *              and data, with what the run cost in task metadata
 *   interview  asks who the summary is for (input-required), then answers
 *   slow       works for about 20 seconds with progress every 2; can be cancelled
 *   fail       fails with a reason
 *   refuse     turns the task down (rejected)
 */
import express from "express";
import { randomUUID } from "node:crypto";
import * as v1 from "a2a-v1/server";
import * as v1x from "a2a-v1/server/express";
import * as v03 from "a2a-v03/server";
import * as v03x from "a2a-v03/server/express";

const HOST = process.env.A2A_PUBLIC_HOST ?? "host.docker.internal";
const PORT_V1 = Number(process.env.A2A_PORT_V1 ?? 41241);
const PORT_V03 = Number(process.env.A2A_PORT_V03 ?? 41240);

const SKILLS = [
  { id: "summarize", name: "Summarize", description: "Reads a text and returns a short summary, with word and sentence counts." },
  { id: "interview", name: "Interview", description: "Asks who the summary is for before writing it." },
  { id: "slow", name: "Slow job", description: "Works for about 20 seconds, reporting progress. Can be cancelled." },
  { id: "fail", name: "Always fails", description: "Fails with a reason, to test error handling." },
  { id: "refuse", name: "Always refuses", description: "Turns every task down, to test rejected tasks." },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (wire: string, ...args: unknown[]) => console.log(new Date().toISOString().slice(11, 19), `[${wire}]`, ...args);

// ------------------------------------------------------------------ the agent's own logic

/** What one turn of the agent does, in neutral terms both servers translate. */
type Step =
  | { kind: "status"; state: "working" | "input-required" | "completed" | "failed" | "canceled" | "rejected"; text?: string; metadata?: Record<string, unknown> }
  | { kind: "artifact"; name: string; text: string; data?: unknown };

function summarize(text: string, audience?: string): { summary: string; words: number; sentences: number } {
  const clean = text.replace(/\s+/g, " ").trim();
  const sentences = clean.split(/(?<=[.!?])\s+/).filter(Boolean);
  const words = clean ? clean.split(" ").length : 0;
  const head = sentences.slice(0, 2).join(" ") || clean.slice(0, 200);
  return { summary: `${audience ? `For ${audience}: ` : ""}${head}`, words, sentences: sentences.length };
}

const cancelled = new Set<string>();

/**
 * Run one turn. `answer` is set when the user replied to an input-required
 * question. Returns the steps in order; `wait` pauses between them.
 */
async function* turn(taskId: string, skill: string, text: string, answer: string | null): AsyncGenerator<Step> {
  if (skill === "fail") {
    yield { kind: "status", state: "working", text: "Trying" };
    await sleep(500);
    yield { kind: "status", state: "failed", text: "The demo agent always fails this skill" };
    return;
  }
  if (skill === "refuse") {
    yield { kind: "status", state: "rejected", text: "The demo agent turns down every task for this skill" };
    return;
  }
  if (skill === "interview" && answer === null) {
    yield { kind: "status", state: "input-required", text: "Who is the summary for?" };
    return;
  }
  if (skill === "slow") {
    for (let i = 1; i <= 10; i++) {
      if (cancelled.has(taskId)) {
        yield { kind: "status", state: "canceled", text: `Stopped at step ${i - 1} of 10` };
        return;
      }
      yield { kind: "status", state: "working", text: `Step ${i} of 10` };
      await sleep(2000);
    }
    yield { kind: "artifact", name: "result", text: "Finished all 10 steps", data: { steps: 10 } };
    yield { kind: "status", state: "completed", metadata: { usage: { costUsd: 0.002 } } };
    return;
  }
  // summarize, and interview once it has its answer
  yield { kind: "status", state: "working", text: "Reading the text" };
  await sleep(1200);
  yield { kind: "status", state: "working", text: "Writing the summary" };
  await sleep(800);
  const s = summarize(text, answer ?? undefined);
  yield { kind: "artifact", name: "summary", text: s.summary, data: { words: s.words, sentences: s.sentences } };
  yield { kind: "status", state: "completed", metadata: { usage: { inputTokens: s.words, outputTokens: s.summary.split(" ").length, costUsd: 0.001 } } };
}

const pickSkill = (metadata: Record<string, unknown> | undefined, text: string): string => {
  const asked = typeof metadata?.skill === "string" ? metadata.skill : "";
  if (SKILLS.some((s) => s.id === asked)) return asked;
  const first = text.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  return SKILLS.some((s) => s.id === first) ? first : "summarize";
};

// ------------------------------------------------------------------ protocol 1.0 (SDK 1.3)

const V1_STATE: Record<string, number> = {
  working: 2,
  completed: 3,
  failed: 4,
  canceled: 5,
  "input-required": 6,
  rejected: 7,
};
const v1Text = (text: string) => ({ content: { $case: "text" as const, value: text }, metadata: undefined, filename: "", mediaType: "text/plain" });
const v1Data = (data: unknown) => ({ content: { $case: "data" as const, value: data }, metadata: undefined, filename: "", mediaType: "application/json" });
const v1TextOf = (parts: { content?: { $case: string; value: unknown } }[] = []) =>
  parts.map((p) => (p.content?.$case === "text" ? String(p.content.value) : "")).filter(Boolean).join("\n");

class V1Executor implements v1.AgentExecutor {
  /** The original text and skill of each task, for its follow-up turns. */
  private started = new Map<string, { skill: string; text: string }>();

  async execute(ctx: v1.RequestContext, bus: v1.ExecutionEventBus): Promise<void> {
    const msg = ctx.userMessage;
    const text = v1TextOf(msg.parts as never);
    const known = this.started.get(ctx.taskId);
    const skill = known?.skill ?? pickSkill(msg.metadata, text);
    if (!known) this.started.set(ctx.taskId, { skill, text });
    log("1.0", known ? "reply" : "start", ctx.taskId.slice(0, 8), skill, JSON.stringify(text.slice(0, 60)), msg.metadata?.traceparent ? `traceparent ${String(msg.metadata.traceparent).slice(0, 20)}…` : "");

    // Every turn starts with the task itself, as the 1.0 SDK requires.
    bus.publish(
      v1.AgentEvent.task(
        ctx.task ?? {
          id: ctx.taskId,
          contextId: ctx.contextId,
          status: { state: 1, message: undefined, timestamp: new Date().toISOString() },
          artifacts: [],
          history: [msg],
          metadata: undefined,
        },
      ),
    );
    for await (const step of turn(ctx.taskId, skill, known?.text ?? text, known ? text : null)) {
      if (step.kind === "artifact") {
        bus.publish(
          v1.AgentEvent.artifactUpdate({
            taskId: ctx.taskId,
            contextId: ctx.contextId,
            artifact: { artifactId: randomUUID(), name: step.name, description: "", parts: [v1Text(step.text), ...(step.data !== undefined ? [v1Data(step.data)] : [])], metadata: undefined, extensions: [] },
            append: false,
            lastChunk: true,
            metadata: undefined,
          }),
        );
        continue;
      }
      const message = step.text
        ? { messageId: randomUUID(), contextId: ctx.contextId, taskId: ctx.taskId, role: 2, parts: [v1Text(step.text)], metadata: undefined, extensions: [], referenceTaskIds: [] }
        : undefined;
      bus.publish(
        v1.AgentEvent.statusUpdate({
          taskId: ctx.taskId,
          contextId: ctx.contextId,
          status: { state: V1_STATE[step.state] as never, message: message as never, timestamp: new Date().toISOString() },
          metadata: step.metadata,
        }),
      );
      log("1.0", " ", ctx.taskId.slice(0, 8), step.state, step.text ?? "");
    }
    bus.finished();
  }

  cancelTask = async (taskId: string): Promise<void> => {
    log("1.0", "cancel", taskId.slice(0, 8));
    cancelled.add(taskId);
  };
}

function serveV1() {
  const base = `http://${HOST}:${PORT_V1}`;
  const card = {
    name: "Demo summarizer (A2A 1.0)",
    description: "A small agent on the official A2A SDK 1.3, for testing. Summarizes text, asks questions, works slowly, fails and refuses on request.",
    supportedInterfaces: [{ url: `${base}/a2a/jsonrpc`, protocolBinding: "JSONRPC", tenant: "", protocolVersion: "1.0" }],
    provider: { organization: "Conclave demo", url: base },
    version: "1.0.0",
    capabilities: { streaming: true, pushNotifications: false, extensions: [], extendedAgentCard: false },
    securitySchemes: {},
    securityRequirements: [],
    defaultInputModes: ["text/plain", "application/json"],
    defaultOutputModes: ["text/plain", "application/json"],
    skills: SKILLS.map((s) => ({ ...s, tags: ["demo"], examples: [], inputModes: [], outputModes: [], securityRequirements: [] })),
    signatures: [],
  };
  const handler = new v1.DefaultRequestHandler(card as never, new v1.InMemoryTaskStore(), new V1Executor());
  const app = express();
  app.use("/.well-known/agent-card.json", v1x.agentCardHandler({ agentCardProvider: handler }));
  app.use("/a2a/jsonrpc", v1x.jsonRpcHandler({ requestHandler: handler, userBuilder: v1x.UserBuilder.noAuthentication }));
  app.listen(PORT_V1, () => log("1.0", `listening on http://localhost:${PORT_V1}, card advertises ${base}`));
}

// ------------------------------------------------------------------ protocol 0.3 (SDK 0.3.14)

class V03Executor implements v03.AgentExecutor {
  private started = new Map<string, { skill: string; text: string }>();

  async execute(ctx: v03.RequestContext, bus: v03.ExecutionEventBus): Promise<void> {
    const msg = ctx.userMessage;
    const text = msg.parts.map((p) => (p.kind === "text" ? p.text : "")).filter(Boolean).join("\n");
    const known = this.started.get(ctx.taskId);
    const skill = known?.skill ?? pickSkill(msg.metadata, text);
    if (!known) this.started.set(ctx.taskId, { skill, text });
    log("0.3", known ? "reply" : "start", ctx.taskId.slice(0, 8), skill, JSON.stringify(text.slice(0, 60)));

    if (!ctx.task) {
      bus.publish({ kind: "task", id: ctx.taskId, contextId: ctx.contextId, status: { state: "submitted", timestamp: new Date().toISOString() }, history: [msg] });
    }
    for await (const step of turn(ctx.taskId, skill, known?.text ?? text, known ? text : null)) {
      if (step.kind === "artifact") {
        bus.publish({
          kind: "artifact-update",
          taskId: ctx.taskId,
          contextId: ctx.contextId,
          artifact: { artifactId: randomUUID(), name: step.name, parts: [{ kind: "text", text: step.text }, ...(step.data !== undefined ? [{ kind: "data" as const, data: step.data as Record<string, unknown> }] : [])] },
          lastChunk: true,
        });
        continue;
      }
      const final = step.state !== "working";
      bus.publish({
        kind: "status-update",
        taskId: ctx.taskId,
        contextId: ctx.contextId,
        status: {
          state: step.state,
          timestamp: new Date().toISOString(),
          // The 0.3 SDK keeps only the status (with its message) on the stored task, so usage also rides on the message.
          ...(step.text || step.metadata
            ? { message: { kind: "message", messageId: randomUUID(), role: "agent", parts: [{ kind: "text", text: step.text ?? "Done" }], taskId: ctx.taskId, contextId: ctx.contextId, ...(step.metadata ? { metadata: step.metadata } : {}) } }
            : {}),
        },
        final,
        ...(step.metadata ? { metadata: step.metadata } : {}),
      });
      log("0.3", " ", ctx.taskId.slice(0, 8), step.state, step.text ?? "");
    }
    bus.finished();
  }

  cancelTask = async (taskId: string): Promise<void> => {
    log("0.3", "cancel", taskId.slice(0, 8));
    cancelled.add(taskId);
  };
}

function serveV03() {
  const base = `http://${HOST}:${PORT_V03}`;
  const card = {
    name: "Demo summarizer (A2A 0.3)",
    description: "The same small agent on the official A2A SDK 0.3.14, for testing older peers.",
    protocolVersion: "0.3.0",
    version: "0.3.0",
    url: `${base}/a2a/jsonrpc`,
    preferredTransport: "JSONRPC",
    capabilities: { streaming: true, pushNotifications: false },
    defaultInputModes: ["text/plain", "application/json"],
    defaultOutputModes: ["text/plain", "application/json"],
    skills: SKILLS.map((s) => ({ ...s, tags: ["demo"] })),
  };
  const handler = new v03.DefaultRequestHandler(card as never, new v03.InMemoryTaskStore(), new V03Executor());
  const app = express();
  app.use("/.well-known/agent-card.json", v03x.agentCardHandler({ agentCardProvider: handler }));
  app.use("/a2a/jsonrpc", v03x.jsonRpcHandler({ requestHandler: handler, userBuilder: v03x.UserBuilder.noAuthentication }));
  app.listen(PORT_V03, () => log("0.3", `listening on http://localhost:${PORT_V03}, card advertises ${base}`));
}

serveV1();
serveV03();
