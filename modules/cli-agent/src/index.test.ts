import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent } from "@conclave/contract";
import { runConformance, testCallContext } from "@conclave/module-sdk/conformance";
import { afterAll, describe, expect, it } from "vitest";
import { cliAgent, PRESETS, splitWords } from "./index";

const dir = mkdtempSync(join(tmpdir(), "conclave-cli-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

/** A stand-in for a command-line agent: reads the task from standard input and records how it was started. */
const fake = join(dir, "fake-agent.mjs");
writeFileSync(
  fake,
  `import { writeFileSync } from "node:fs";
let task = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) task += chunk;
const args = process.argv.slice(2);
writeFileSync(${JSON.stringify(join(dir, "seen.json"))}, JSON.stringify({ args, task, cwd: process.cwd(), anthropicKey: process.env.ANTHROPIC_API_KEY ?? null, codexKey: process.env.CODEX_API_KEY ?? null, leaked: process.env.CONCLAVE_TEST_LEAK ?? null }));
if (task.includes("[[fail]]")) { console.error("Something went wrong inside the tool."); process.exit(3); }
if (task.includes("[[slow]]")) await new Promise((r) => setTimeout(r, 30000));
console.error("Reading the task");
if (args.includes("--output-format")) console.log(JSON.stringify({ type: "result", subtype: task.includes("[[refuse]]") ? "error_during_execution" : "success", is_error: task.includes("[[refuse]]"), result: "Done: " + task.split("\\n")[0], total_cost_usd: 0.0123, usage: { input_tokens: 40, output_tokens: 9 }, session_id: "s-1" }));
else console.log("Done: " + task.split("\\n")[0]);
`,
);
const command = `"${process.execPath}" "${fake}"`;
const seen = () => JSON.parse(readFileSync(join(dir, "seen.json"), "utf8")) as { args: string[]; task: string; cwd: string; anthropicKey: string | null; codexKey: string | null; leaked: string | null };

const make = (config: Record<string, string | number>, secrets: Record<string, string> = {}, opts: Parameters<typeof cliAgent>[0] = { ownDevice: true }) =>
  cliAgent(opts).create({ config, secrets, fetch, log: { info() {}, warn() {} } });

async function runTask(instance: ReturnType<typeof make>, text: string, data?: Record<string, unknown>): Promise<AgentEvent[]> {
  const agent = instance.ports.agent!;
  const handle = await agent.startRun({ text, ...(data ? { data } : {}) }, testCallContext());
  const events: AgentEvent[] = [];
  for await (const e of agent.streamEvents(handle, testCallContext())) events.push(e);
  return events;
}

describe("command-line agent", () => {
  it("passes the conformance kit with a stand-in tool", async () => {
    const report = await runConformance(cliAgent({ ownDevice: true }), { config: { preset: "custom", command } });
    expect(report.checks.filter((c) => !c.passed)).toEqual([]);
  });

  it("gives the task on standard input, never on the command line, and returns what the tool printed", async () => {
    process.env.CONCLAVE_TEST_LEAK = "must-not-reach-the-tool";
    const events = await runTask(make({ preset: "custom", command }), "Summarise the tide tables\nwith care", { harbour: "North" });
    delete process.env.CONCLAVE_TEST_LEAK;
    expect(events.at(-1)).toEqual({ type: "completed", text: "Done: Summarise the tide tables", usage: { costUsd: 0 } });
    expect(events.some((e) => e.type === "progress" && e.text === "Reading the task")).toBe(true);
    const s = seen();
    expect(s.task).toBe('Summarise the tide tables\nwith care\n\nData:\n{\n  "harbour": "North"\n}');
    expect(s.args.join(" ")).not.toContain("Summarise");
    // The tool sees none of the host's own environment.
    expect(s.leaked).toBeNull();
    // With no folder set, each run gets its own empty one.
    expect(s.cwd).toMatch(/conclave-cli-/);
  });

  it("starts Claude Code in print mode; with a key it ignores any saved sign-in and reports the cost", async () => {
    const events = await runTask(make({ preset: "claude-code", command, model: "sonnet", mode: "plan", maxTurns: 6 }, { apiKey: "sk-test-key" }), "Check the build");
    expect(events.at(-1)).toEqual({ type: "completed", text: "Done: Check the build", usage: { inputTokens: 40, outputTokens: 9, costUsd: 0.0123 } });
    const s = seen();
    expect(s.args).toEqual(["-p", "Do the task given on standard input, then report what you did and found.", "--output-format", "json", "--bare", "--model", "sonnet", "--max-turns", "6", "--permission-mode", "plan"]);
    expect(s.anthropicKey).toBe("sk-test-key");
    expect(s.codexKey).toBeNull();
  });

  it("grants Claude Code only the ticked, known tools", async () => {
    await runTask(make({ preset: "claude-code", command, allowedTools: "WebSearch,WebFetch,Nonsense" }), "Find the trends");
    const args = seen().args;
    expect(args.slice(args.indexOf("--allowedTools"), args.indexOf("--allowedTools") + 2)).toEqual(["--allowedTools", "WebSearch,WebFetch"]);
    await runTask(make({ preset: "claude-code", command, allowedTools: "" }), "Find the trends");
    expect(seen().args).not.toContain("--allowedTools");
  });

  it("on a person's own computer, runs the tool as it is signed in there and charges nothing", async () => {
    const instance = make({ preset: "claude-code", command });
    expect(await instance.health()).toMatchObject({ status: "working", detail: expect.stringContaining("as it is signed in on this computer") });
    const events = await runTask(instance, "Check the build");
    // The tool's cost figure is an estimate of what an API call would cost, not a charge.
    expect(events.at(-1)).toMatchObject({ type: "completed", usage: { inputTokens: 40, outputTokens: 9, costUsd: 0 } });
    const s = seen();
    expect(s.args).not.toContain("--bare");
    expect(s.anthropicKey).toBeNull();
  });

  it("starts Codex with the task from standard input, read-only unless told otherwise", async () => {
    await runTask(make({ preset: "codex", command }, { apiKey: "sk-codex" }), "List the open TODOs");
    expect(seen().args).toEqual(["exec", "-", "--skip-git-repo-check", "--sandbox", "read-only"]);
    expect(seen().codexKey).toBe("sk-codex");
    await runTask(make({ preset: "codex", command, mode: "workspace-write", model: "gpt-5-codex", workdir: dir }), "x");
    expect(seen().args).toEqual(["exec", "-", "--skip-git-repo-check", "--sandbox", "workspace-write", "--model", "gpt-5-codex"]);
    expect(seen().cwd.toLowerCase()).toBe(dir.toLowerCase());
  });

  it("on a server it needs an API key and the admin's say; a subscription sign-in is never used", async () => {
    const closed = make({ preset: "claude-code" }, { apiKey: "k" }, {});
    expect(await closed.health()).toMatchObject({ status: "unreachable", detail: expect.stringContaining("CONCLAVE_CLI_AGENTS") });
    await expect(closed.ports.agent!.startRun({ text: "x" }, testCallContext())).rejects.toMatchObject({ code: "refused" });

    const noKey = make({ preset: "claude-code" }, {}, { allowed: ["claude-code"] });
    expect(await noKey.health()).toMatchObject({ status: "signed_out", detail: expect.stringContaining("cannot use a tool's subscription sign-in") });
    await expect(noKey.ports.agent!.startRun({ text: "x" }, testCallContext())).rejects.toMatchObject({ code: "auth" });

    // Allowed presets only, and only the admin can point one at another program.
    await expect(make({ preset: "codex" }, { apiKey: "k" }, { allowed: ["claude-code"] }).ports.agent!.startRun({ text: "x" }, testCallContext())).rejects.toMatchObject({ code: "refused" });
    await expect(make({ preset: "claude-code", command }, { apiKey: "k" }, { allowed: ["claude-code"] }).ports.agent!.startRun({ text: "x" }, testCallContext())).rejects.toMatchObject({ code: "refused" });
    expect((await runTask(make({ preset: "claude-code", command }, { apiKey: "k" }, { allowed: ["*"] }), "ok")).at(-1)?.type).toBe("completed");
  });

  it("reports a failed, refused, missing or cancelled run with a contract error", async () => {
    expect((await runTask(make({ preset: "custom", command }), "[[fail]]")).at(-1)).toMatchObject({ type: "failed", code: "internal", message: "Something went wrong inside the tool." });
    expect((await runTask(make({ preset: "claude-code", command }), "[[refuse]]")).at(-1)).toMatchObject({ type: "failed", message: "Done: [[refuse]]" });
    expect((await runTask(make({ preset: "custom", command: "conclave-no-such-tool-xyz" }), "x")).at(-1)).toMatchObject({ type: "failed", code: "not_found" });

    const slow = make({ preset: "custom", command });
    const agent = slow.ports.agent!;
    const handle = await agent.startRun({ text: "[[slow]]" }, testCallContext());
    await agent.cancel(handle);
    const events: AgentEvent[] = [];
    for await (const e of agent.streamEvents(handle, testCallContext())) events.push(e);
    expect(events.at(-1)).toMatchObject({ type: "failed", code: "cancelled" });
    await slow.close!();
  });

  it("refuses arguments a shell could misread, and unknown tools and folders", async () => {
    await expect(make({ preset: "custom", command, extraArgs: "--note a&b" }).ports.agent!.startRun({ text: "x" }, testCallContext())).rejects.toMatchObject({ code: "invalid_request" });
    await expect(make({ preset: "nope" }).ports.agent!.startRun({ text: "x" }, testCallContext())).rejects.toMatchObject({ code: "invalid_request" });
    await expect(make({ preset: "custom", command, workdir: join(dir, "missing") }).ports.agent!.startRun({ text: "x" }, testCallContext())).rejects.toMatchObject({ code: "not_found" });
    expect(splitWords(`"C:\\Program Files\\node.exe" run 'two words' x`)).toEqual(["C:\\Program Files\\node.exe", "run", "two words", "x"]);
    expect(Object.keys(PRESETS)).toEqual(["claude-code", "codex", "copilot", "custom"]);
  });

  it("gives Copilot its task in a file it is pointed at, never on the command line, and removes it after", async () => {
    const events = await runTask(make({ preset: "copilot", command }, {}, { ownDevice: true }), "Tidy the harbour notes\nplease");
    expect(events.at(-1)).toMatchObject({ type: "completed" });
    const s = seen();
    expect(s.args.join(" ")).not.toContain("Tidy");
    const at = s.args.indexOf("--add-dir");
    expect(at).toBeGreaterThan(0);
    const taskDir = s.args[at + 1]!;
    expect(s.args).toContain("-p");
    // The folder with TASK.md is gone once the run ends.
    expect(() => readFileSync(join(taskDir, "TASK.md"), "utf8")).toThrow();
  });

  it("a Local Bridge target made for one tool runs that tool without being told", () => {
    const manifest = cliAgent({ ownDevice: true, preset: "codex" }).manifest;
    expect(manifest.config.find((f) => f.key === "preset")).toMatchObject({ default: "codex", required: false });
  });
});

