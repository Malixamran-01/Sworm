import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeCallError, type AgentEvent, type ReportedUsage } from "@conclave/contract";
import { defineModule, type ConclaveModule } from "@conclave/module-sdk";

/** Turns a Claude Code agent may take when the connection sets none: enough for real work, not for a loop. */
const DEFAULT_TURNS = 30;

/**
 * A coding-agent command-line tool as an Agent-port node: Claude Code, the
 * Codex CLI, or any other tool that takes a task on standard input and prints
 * its answer. One run is one process; the task never appears on the command
 * line.
 *
 * Signing in. This module never signs anyone in, and never reads, stores or
 * passes on a login.
 * - On a server it needs an API key, kept as the connection's secret and given
 *   to that one process. This is what both vendors document for automation,
 *   and Anthropic's terms do not allow a product to route requests through
 *   its users' subscription logins.
 * - On a person's own computer (through the Local Bridge) it can instead run
 *   the tool exactly as that person installed and signed in to it. That is
 *   them using their own tool; whether their plan allows a given use is
 *   between them and the vendor.
 *
 * These are agents, not model endpoints: they plan, use their own tools and
 * may take minutes. Use them in Agent steps, not as a role's model.
 */
export interface CliAgentOptions {
  /**
   * True only where the module runs on the computer of the person whose tool
   * it is (a Local Bridge target). It allows using the tool's own sign-in and
   * a custom command.
   */
  ownDevice?: boolean;
  /** Presets this host may run; "*" also allows a custom command. Ignored on a person's own device. */
  allowed?: string[];
  /** The tool to run when the connection does not say: a Local Bridge target made for one tool. */
  preset?: string;
}

interface Preset {
  name: string;
  command: string;
  /** Arguments before the configurable ones. The task itself always arrives on standard input. */
  args(cfg: Settings): string[];
  /** The environment variable the tool reads its API key from. */
  keyEnv: string;
  parse(stdout: string): { text: string; usage?: ReportedUsage; error?: string };
  /** The tool takes its task as a prompt argument, not on standard input: the task goes in a file it is pointed at. */
  taskFile?: boolean;
  /** How to check, on a person's computer, that the tool is there and signed in. */
  check?: { version: string[]; signedIn?: string[] };
}

/** Claude Code's tools that need a grant in print mode; reading files in its folder never does. */
export const AGENT_TOOLS = [
  { value: "WebSearch", label: "Search the web" },
  { value: "WebFetch", label: "Read web pages" },
  { value: "Edit", label: "Change files in its folder" },
  { value: "Write", label: "Create files in its folder" },
  { value: "Bash", label: "Run commands", help: "Any command on the computer it runs on. Give it only to an agent you trust with that computer" },
];

interface Settings {
  model: string;
  mode: string;
  /** Tools granted without asking (Claude Code's --allowedTools). */
  allowedTools: string[];
  maxTurns: number;
  withKey: boolean;
  /** For taskFile tools: the folder holding TASK.md. */
  taskDir?: string;
}

const lastJsonLine = (out: string): Record<string, unknown> | null => {
  for (const line of out.trim().split(/\r?\n/).reverse()) {
    try {
      const v = JSON.parse(line) as unknown;
      if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch {
      /* not this line */
    }
  }
  try {
    const v = JSON.parse(out) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

export const PRESETS: Record<string, Preset> = {
  "claude-code": {
    name: "Claude Code",
    command: "claude",
    keyEnv: "ANTHROPIC_API_KEY",
    check: { version: ["--version"], signedIn: ["auth", "status"] },
    // Print mode with the piped text as the task. With a key, --bare keeps it from reading any saved sign-in.
    args: (c) => [
      "-p",
      "Do the task given on standard input, then report what you did and found.",
      "--output-format",
      "json",
      ...(c.withKey ? ["--bare"] : []),
      ...(c.model ? ["--model", c.model] : []),
      ...(c.maxTurns ? ["--max-turns", String(c.maxTurns)] : []),
      ...(c.mode ? ["--permission-mode", c.mode] : []),
      ...(c.allowedTools.length ? ["--allowedTools", c.allowedTools.join(",")] : []),
    ],
    parse(stdout) {
      const obj = lastJsonLine(stdout);
      if (!obj) return { text: stdout.trim() };
      const usage = obj.usage as { input_tokens?: number; output_tokens?: number } | undefined;
      const failed = obj.is_error === true || (typeof obj.subtype === "string" && obj.subtype.startsWith("error"));
      const text = typeof obj.result === "string" ? obj.result : "";
      return {
        text,
        ...(failed ? { error: text || `The run ended with ${String(obj.subtype ?? "an error")}.` } : {}),
        usage: {
          ...(typeof usage?.input_tokens === "number" ? { inputTokens: usage.input_tokens } : {}),
          ...(typeof usage?.output_tokens === "number" ? { outputTokens: usage.output_tokens } : {}),
          ...(typeof obj.total_cost_usd === "number" ? { costUsd: obj.total_cost_usd } : {}),
        },
      };
    },
  },
  codex: {
    name: "Codex CLI",
    command: "codex",
    keyEnv: "CODEX_API_KEY",
    check: { version: ["--version"], signedIn: ["login", "status"] },
    // "exec -" reads the whole task from standard input and prints only the final message.
    args: (c) => ["exec", "-", "--skip-git-repo-check", "--sandbox", c.mode || "read-only", ...(c.model ? ["--model", c.model] : [])],
    parse: (stdout) => ({ text: stdout.trim() }),
  },
  copilot: {
    name: "GitHub Copilot CLI",
    command: "copilot",
    keyEnv: "COPILOT_GITHUB_TOKEN",
    taskFile: true,
    // Programmatic mode takes the prompt as an argument; the task itself stays in a file, never on the command line.
    args: (c) => [
      "-p",
      "Do the task written in TASK.md in the folder added with add-dir, then report what you did and found.",
      ...(c.taskDir ? ["--add-dir", c.taskDir] : []),
      ...(c.model ? ["--model", c.model] : []),
    ],
    parse: (stdout) => ({ text: stdout.trim() }),
    check: { version: ["--version"] },
  },
  custom: {
    name: "Another tool",
    command: "",
    keyEnv: "",
    args: () => [],
    // A tool may answer with JSON like { "text": "...", "error": "...", "usage": { "costUsd": 0.01 } }, or with plain text.
    parse(stdout) {
      const obj = stdout.trim().startsWith("{") ? lastJsonLine(stdout) : null;
      if (!obj) return { text: stdout.trim() };
      const usage = obj.usage as ReportedUsage | undefined;
      return {
        text: typeof obj.text === "string" ? obj.text : typeof obj.result === "string" ? obj.result : stdout.trim(),
        ...(typeof obj.error === "string" && obj.error ? { error: obj.error } : {}),
        ...(usage && typeof usage === "object" ? { usage } : {}),
      };
    },
  },
};

/** The ticked tools, known ones only: a value from an older or edited config never reaches the command line unchecked. */
export function allowedToolsOf(raw: unknown): string[] {
  const known = new Set(AGENT_TOOLS.map((t) => t.value));
  return String(raw ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter((v) => known.has(v));
}

/** Split a command line into words; quotes group, nothing else is interpreted. */
export function splitWords(line: string): string[] {
  const out: string[] = [];
  for (const m of line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) out.push(m[1] ?? m[2] ?? m[3] ?? "");
  return out;
}

/** What the tool's process may see: enough to start and find its own settings, nothing of Conclave's. */
function toolEnv(extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  const keep = ["PATH", "Path", "PATHEXT", "SYSTEMROOT", "SystemRoot", "WINDIR", "COMSPEC", "TEMP", "TMP", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "LANG", "TZ", "TERM", "XDG_CONFIG_HOME", "XDG_DATA_HOME"];
  for (const k of keep) if (process.env[k]) env[k] = process.env[k]!;
  return { ...env, NO_COLOR: "1", ...extra };
}

interface Run {
  events: AgentEvent[];
  wake: Set<() => void>;
  child: ChildProcess | null;
  done: boolean;
  dir: string | null;
  /** The folder holding TASK.md, for tools that read their task from a file. */
  taskDir?: string | null;
}

export function cliAgent(opts: CliAgentOptions = {}): ConclaveModule {
  const ownDevice = opts.ownDevice === true;
  const allowed = new Set((opts.allowed ?? []).map((a) => a.trim()).filter(Boolean));
  const mayRun = (preset: string) => ownDevice || allowed.has("*") || allowed.has(preset);

  return defineModule({
    manifest: {
      id: "conclave/cli-agent",
      version: "1.0.0",
      name: "Coding agent (command line)",
      description:
        "Claude Code, the Codex CLI or another command-line agent, run once per task. It plans, uses its own tools and may take minutes. An agent, not a model endpoint.",
      ports: ["agent@1"],
      docks: ownDevice ? ["bridge", "sidecar"] : ["built-in"],
      config: [
        { key: "preset", label: "Tool", type: "string", required: !opts.preset, default: opts.preset ?? "claude-code", help: "claude-code, codex, copilot, or custom." },
        {
          key: "apiKey",
          label: "API key",
          type: "secret",
          required: !ownDevice,
          help: ownDevice
            ? "Leave empty to run the tool as it is signed in on this computer, by the person whose computer it is. With a key, the key is used instead."
            : "An Anthropic API key for Claude Code, an OpenAI API key for Codex. Given to the tool's process only. A subscription sign-in cannot be used on a server.",
        },
        { key: "model", label: "Model", type: "string", help: "Optional. Passed to the tool as its model, such as sonnet." },
        {
          key: "mode",
          label: "What it may do",
          type: "string",
          help: "Claude Code: a permission mode, such as plan (read and plan only) or acceptEdits. Codex: a sandbox, read-only (the default), workspace-write or danger-full-access.",
        },
        {
          key: "allowedTools",
          label: "Allowed tools",
          type: "choices",
          options: AGENT_TOOLS,
          help: "Claude Code only. What it may use without asking; anything not ticked is refused. Reading files in its folder is always allowed.",
        },
        { key: "workdir", label: "Folder to work in", type: "string", help: "A folder that exists on the machine running the tool. Empty: a new empty folder for each run, removed afterwards." },
        { key: "maxTurns", label: "Most turns", type: "number", placeholder: String(DEFAULT_TURNS), help: "Claude Code only. Stops an agent that goes round in circles. Blank means 30; 0 means no limit." },
        { key: "timeoutMinutes", label: "Most minutes per run", type: "number", default: 30 },
        { key: "command", label: "Command", type: "string", help: "For custom: the command to run. For the others: where the tool is, if it is not on the PATH." },
        { key: "extraArgs", label: "More arguments", type: "string", help: "Optional, added after the tool's own. The task is never among them: it goes to standard input." },
        { key: "pricePerCallUsd", label: "Price per run (USD)", type: "number", default: 0, help: "Used when the tool does not say what a run cost." },
        { key: "pricePerMinuteUsd", label: "Price per minute (USD)", type: "number", default: 0 },
      ],
      permissions: { egress: [], secrets: ["apiKey"] },
      reference: true,
    },
    create(ctx) {
      const runs = new Map<string, Run>();
      let counter = 0;

      const plan = () => {
        const presetName = String(ctx.config.preset || opts.preset || "claude-code").trim();
        const preset = PRESETS[presetName];
        if (!preset) throw new NodeCallError("invalid_request", `Tool is "${presetName}". Choose claude-code, codex, copilot or custom.`, false);
        if (!mayRun(presetName)) {
          throw new NodeCallError(
            "refused",
            `This server does not run ${preset.name}. Its admin allows it with CONCLAVE_CLI_AGENTS, or you run it on your own computer through the Local Bridge.`,
            false,
          );
        }
        const key = ctx.secrets.apiKey?.trim() ?? "";
        if (!key && !ownDevice) throw new NodeCallError("auth", "API key is not set on this connection. A server cannot use a tool's subscription sign-in.", false);
        const override = String(ctx.config.command ?? "").trim();
        if (presetName === "custom" ? !override : false) throw new NodeCallError("invalid_request", "Command is not set on this connection.", false);
        if (override && presetName !== "custom" && !ownDevice && !allowed.has("*")) {
          throw new NodeCallError("refused", "Only the server admin can point this at another command.", false);
        }
        const words = override ? splitWords(override) : [preset.command];
        const settings: Settings = { model: String(ctx.config.model ?? "").trim(), mode: String(ctx.config.mode ?? "").trim(), allowedTools: allowedToolsOf(ctx.config.allowedTools), maxTurns: Math.max(0, Math.floor(Number(ctx.config.maxTurns ?? DEFAULT_TURNS) || 0)), withKey: !!key };
        const argvFor = (taskDir?: string) => {
          const argv = [...words, ...preset.args({ ...settings, ...(taskDir ? { taskDir } : {}) }), ...splitWords(String(ctx.config.extraArgs ?? ""))];
          // Nothing the shell would read as more than a word; the task itself is never here.
          const unsafe = argv.find((a) => /["&|<>^%!`\r\n]/.test(a));
          if (unsafe) throw new NodeCallError("invalid_request", `An argument has a character that is not allowed: ${unsafe.slice(0, 40)}`, false);
          return argv;
        };
        const argv = argvFor(preset.taskFile ? tmpdir() : undefined);
        const workdir = String(ctx.config.workdir ?? "").trim();
        if (workdir && (!existsSync(workdir) || !statSync(workdir).isDirectory())) throw new NodeCallError("not_found", `There is no folder "${workdir}" on this machine.`, false);
        return { preset, presetName, argv, argvFor, key, workdir, timeoutMs: Math.max(1, Number(ctx.config.timeoutMinutes) || 30) * 60_000 };
      };

      const start = (argv: string[], cwd: string, env: Record<string, string>): ChildProcess => {
        if (process.platform !== "win32") return spawn(argv[0]!, argv.slice(1), { cwd, env, stdio: ["pipe", "pipe", "pipe"], shell: false });
        // On Windows these tools are .cmd launchers, which only a shell can start. Every word was checked above.
        const line = argv.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ");
        return spawn(line, { cwd, env, stdio: ["pipe", "pipe", "pipe"], shell: true, windowsHide: true });
      };

      const push = (id: string, event: AgentEvent) => {
        const run = runs.get(id);
        if (!run || run.done) return;
        run.events.push(event);
        if (event.type === "completed" || event.type === "failed") {
          run.done = true;
          if (run.dir) rmSync(run.dir, { recursive: true, force: true, maxRetries: 3 });
          if (run.taskDir) rmSync(run.taskDir, { recursive: true, force: true, maxRetries: 3 });
        }
        for (const w of run.wake) w();
        run.wake.clear();
      };

      return {
        ports: {
          agent: {
            listSkills: async () => [{ id: "task", name: "Do a task", description: "Hands the task to the tool and returns what it reports." }],

            async startRun(input, call) {
              if (input.skill && input.skill !== "task") throw new NodeCallError("invalid_request", `No skill "${input.skill}".`, false);
              const p = plan();
              const id = `cli-${++counter}-${Date.now().toString(36)}`;
              const dir = p.workdir ? null : mkdtempSync(join(tmpdir(), "conclave-cli-"));
              const run: Run = { events: [], wake: new Set(), child: null, done: false, dir };
              runs.set(id, run);
              const task = input.data && Object.keys(input.data).length ? `${input.text}\n\nData:\n${JSON.stringify(input.data, null, 2)}` : input.text;
              // A tool that cannot read standard input gets the task in its own folder, removed with the run.
              let taskDir: string | null = null;
              if (p.preset.taskFile) {
                taskDir = mkdtempSync(join(tmpdir(), "conclave-task-"));
                writeFileSync(join(taskDir, "TASK.md"), task, "utf8");
              }
              run.taskDir = taskDir;
              const argv = taskDir ? p.argvFor(taskDir) : p.argv;

              let child: ChildProcess;
              try {
                const gateway = call.call.gateway;
                child = start(
                  argv,
                  p.workdir || dir!,
                  toolEnv({
                    ...(p.key && p.preset.keyEnv ? { [p.preset.keyEnv]: p.key } : {}),
                    // The task's own tools and knowledge, for this run only; see GET $CONCLAVE_GATEWAY_URL/context.
                    ...(gateway ? { CONCLAVE_GATEWAY_URL: gateway.url, CONCLAVE_GATEWAY_TOKEN: gateway.token } : {}),
                  }),
                );
              } catch (err) {
                runs.delete(id);
                if (dir) rmSync(dir, { recursive: true, force: true });
                if (taskDir) rmSync(taskDir, { recursive: true, force: true });
                throw new NodeCallError("unavailable", `Could not start ${p.preset.name}: ${err instanceof Error ? err.message : String(err)}`, false);
              }
              run.child = child;
              let stdout = "";
              let stderr = "";
              let lastNote = 0;
              child.stdout?.on("data", (d: Buffer) => {
                if (stdout.length < 8 * 1024 * 1024) stdout += d.toString("utf8");
              });
              child.stderr?.on("data", (d: Buffer) => {
                const text = d.toString("utf8");
                stderr = (stderr + text).slice(-4_000);
                // The tool's own progress, a line at a time and not too often.
                const line = text.trim().split(/\r?\n/).filter(Boolean).at(-1);
                if (line && Date.now() - lastNote > 2_000) {
                  lastNote = Date.now();
                  push(id, { type: "progress", text: line.replace(/\x1b\[[0-9;]*m/g, "").slice(0, 300) });
                }
              });
              const timer = setTimeout(() => {
                push(id, { type: "failed", message: `${p.preset.name} did not finish within ${Math.round(p.timeoutMs / 60_000)} minutes.`, code: "timeout", retryable: false });
                child.kill();
              }, p.timeoutMs);
              child.on("error", (err) => {
                clearTimeout(timer);
                const missing = (err as NodeJS.ErrnoException).code === "ENOENT";
                push(id, {
                  type: "failed",
                  message: missing ? `${p.preset.name} is not installed on this machine (no "${p.argv[0]}" on the PATH).` : `Could not run ${p.preset.name}: ${err.message}`,
                  code: missing ? "not_found" : "unavailable",
                  retryable: false,
                });
              });
              child.on("close", (code) => {
                clearTimeout(timer);
                const parsed = p.preset.parse(stdout);
                const said = stderr.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(" ").slice(0, 500);
                if (code !== 0 || parsed.error) {
                  const notFound = code === 9009 || /is not recognized as an internal or external command|command not found/i.test(stderr);
                  const signedOut = /not (logged|signed) in|invalid api key|unauthorized|authentication/i.test(`${parsed.error ?? ""} ${stderr}`);
                  return push(id, {
                    type: "failed",
                    message: notFound
                      ? `${p.preset.name} is not installed on this machine (no "${p.argv[0]}" on the PATH).`
                      : (parsed.error ?? (said || `${p.preset.name} stopped with exit code ${code}.`)),
                    code: notFound ? "not_found" : signedOut ? "auth" : "internal",
                    retryable: false,
                  });
                }
                // With the tool's own sign-in nothing is billed per run, so its cost estimate is not a charge.
                const usage = parsed.usage ? { ...parsed.usage, ...(p.key ? {} : { costUsd: 0 }) } : p.key ? undefined : { costUsd: 0 };
                push(id, { type: "completed", text: parsed.text, ...(usage ? { usage } : {}) });
              });
              child.stdin?.on("error", () => {});
              child.stdin?.end(task);
              return { externalRunId: id };
            },

            async *streamEvents(handle, call) {
              const run = runs.get(handle.externalRunId);
              if (!run) throw new NodeCallError("not_found", "This run is no longer known here: the tool's host was restarted while it worked.", false);
              let i = 0;
              while (!call.signal.aborted) {
                while (i < run.events.length) {
                  const event = run.events[i++]!;
                  yield event;
                  if (event.type === "completed" || event.type === "failed") return;
                }
                await new Promise<void>((resolve) => {
                  run.wake.add(resolve);
                  call.signal.addEventListener("abort", () => resolve(), { once: true });
                });
              }
            },

            async provideInput() {
              throw new NodeCallError("invalid_request", "A command-line run cannot be asked or answered once it has started.", false);
            },

            async cancel(handle) {
              const run = runs.get(handle.externalRunId);
              if (!run || run.done) return;
              push(handle.externalRunId, { type: "failed", message: "Cancelled.", code: "cancelled", retryable: false });
              run.child?.kill();
            },
          },
        },

        async health() {
          try {
            const p = plan();
            return {
              status: "working",
              detail: `Ready to run ${p.preset.name}${p.key ? " with its API key" : " as it is signed in on this computer"}. A test does not start it; the first task will show whether it is installed.`,
            };
          } catch (err) {
            const e = err instanceof NodeCallError ? err : null;
            return { status: e?.code === "auth" ? "signed_out" : "unreachable", detail: err instanceof Error ? err.message : String(err) };
          }
        },
        discover: async () => ({ skills: [{ id: "task", name: "Do a task" }] }),
        async close() {
          for (const run of runs.values()) {
            if (!run.done) run.child?.kill();
            if (run.dir) rmSync(run.dir, { recursive: true, force: true });
            if (run.taskDir) rmSync(run.taskDir, { recursive: true, force: true });
          }
        },
      };
    },
  });
}

/** For servers: nothing is allowed until the admin lists presets. */
export default cliAgent();

/** The tools a person can use on their own plan, through the Local Bridge on their computer. */
export const PLAN_TOOLS: Record<string, { preset: string; login: string; plan: string }> = {
  claude: { preset: "claude-code", login: "Run claude, then /login, and choose your Claude subscription", plan: "Claude Pro or Max" },
  codex: { preset: "codex", login: "Run codex login and choose Sign in with ChatGPT", plan: "ChatGPT Plus, Pro, Business or Enterprise" },
  copilot: { preset: "copilot", login: "Run copilot, then /login, and sign in with GitHub", plan: "GitHub Copilot Pro, Pro+, Business or Enterprise" },
};

/**
 * On a person's own computer: is the tool installed, and (where the tool can
 * say) signed in? Reads only what the tool itself prints; never its files.
 */
export function checkTool(presetName: string): { installed: boolean; version: string | null; signedIn: boolean | null; detail: string } {
  const preset = PRESETS[presetName];
  if (!preset?.check) return { installed: false, version: null, signedIn: null, detail: `No check for "${presetName}".` };
  const run = (args: string[]) =>
    spawnSync(process.platform === "win32" ? [preset.command, ...args].join(" ") : preset.command, process.platform === "win32" ? [] : args, {
      shell: process.platform === "win32",
      encoding: "utf8",
      timeout: 15_000,
      windowsHide: true,
      env: toolEnv({}),
    });
  const v = run(preset.check.version);
  if (v.error || v.status !== 0) return { installed: false, version: null, signedIn: null, detail: `${preset.name} is not installed here (no "${preset.command}" on the PATH).` };
  const version = `${v.stdout ?? ""}`.trim().split(/\r?\n/)[0]?.slice(0, 80) || null;
  if (!preset.check.signedIn) return { installed: true, version, signedIn: null, detail: `${preset.name} ${version ?? ""} is installed. It cannot say whether it is signed in; the first task will show.`.replace(/\s+/g, " ") };
  const s = run(preset.check.signedIn);
  const out = `${s.stdout ?? ""} ${s.stderr ?? ""}`;
  const signedIn = s.status === 0 && !/not logged in|not signed in|"loggedIn"\s*:\s*false/i.test(out);
  return { installed: true, version, signedIn, detail: signedIn ? `${preset.name} is installed and signed in.` : `${preset.name} is installed but not signed in.` };
}
