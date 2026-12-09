#!/usr/bin/env node
/**
 * Fills a fresh Conclave instance with demo data for a presentation.
 *
 *   docker compose -f compose.yaml -f compose.demo.yaml up -d --build
 *   CONCLAVE_SETUP_CODE=<the code> node scripts/demo-seed.mjs [http://localhost:8787]
 *   node scripts/demo-seed.mjs --spread        (optional, see below)
 *
 * Everything goes through the public API, the way a person would do it, so
 * every task, cost, trace and audit entry on screen comes from work that
 * really ran. The models are the free mock model; the agent is the sample
 * agent running as a sidecar; the knowledge is the notes in demo/knowledge.
 * The company and people are made up.
 *
 * --spread then moves finished tasks back over the last three weeks in the
 * database, so charts have a history. It changes only timestamps, and only in
 * the Docker demo database (it runs psql in the compose "postgres" service).
 *
 * The sign-ins it creates are written to demo/.demo-account.txt (git-ignored).
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const BASE = (args.find((a) => a.startsWith("http")) ?? "http://localhost:8787").replace(/\/+$/, "");
const ACCOUNT_FILE = "demo/.demo-account.txt";
const ORG = "Tidewater Supply Co.";
const PEOPLE = {
  owner: { name: "Maya Okafor", email: "maya@tidewater.example", role: "owner" },
  editor: { name: "Leo Brandt", email: "leo@tidewater.example", role: "editor" },
  runner: { name: "Ana Ruiz", email: "ana@tidewater.example", role: "runner" },
  viewer: { name: "Sam Whitlock", email: "sam@tidewater.example", role: "viewer" },
};
const SIDECAR = "node --import tsx modules/sample-agent/src/serve.ts --stdio";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (line) => console.log(line);

/** One signed-in person: keeps their session cookie and sends the browser header writes need. */
class Session {
  constructor(label) {
    this.label = label;
    this.cookie = "";
  }
  async call(method, path, body) {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: { "x-requested-with": "conclave", ...(this.cookie ? { cookie: this.cookie } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const set = res.headers.getSetCookie?.() ?? [];
    for (const c of set) if (c.startsWith("conclave_session=")) this.cookie = c.split(";")[0];
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) throw new Error(`${this.label}: ${method} ${path} → ${res.status} ${data?.title ?? ""} ${data?.detail ?? ""}`.trim());
    return data;
  }
}

// ------------------------------------------------------------------ spread

if (args.includes("--spread")) {
  // Finished top-level tasks move back 1 to 20 days, with everything under them; open ones stay today.
  const sql = `
begin;
create temp table shift as
  select id as root, (1 + floor(random() * 20)) * interval '1 day' + floor(random() * 9) * interval '1 hour' as d
    from runs where parent_run_id is null and status in ('succeeded', 'failed', 'cancelled');
update runs r set created_at = r.created_at - s.d, started_at = r.started_at - s.d, finished_at = r.finished_at - s.d from shift s where r.root_run_id = s.root;
update run_steps x set created_at = x.created_at - s.d, started_at = x.started_at - s.d, finished_at = x.finished_at - s.d
  from runs r join shift s on s.root = r.root_run_id where x.run_id = r.id;
update usage_ledger u set at = u.at - s.d from runs r join shift s on s.root = r.root_run_id where u.run_id = r.id;
update budget_reservations b set created_at = b.created_at - s.d, settled_at = b.settled_at - s.d from runs r join shift s on s.root = r.root_run_id where b.run_id = r.id;
update approvals a set requested_at = a.requested_at - s.d, decided_at = a.decided_at - s.d from runs r join shift s on s.root = r.root_run_id where a.run_id = r.id;
update inbox_items i set created_at = i.created_at - s.d, read_at = i.read_at - s.d from runs r join shift s on s.root = r.root_run_id where i.run_id = r.id;
update audit_log l set at = l.at - s.d from shift s where l.target = s.root::text;
update audit_log l set at = l.at - s.d from approvals a join runs r on r.id = a.run_id join shift s on s.root = r.root_run_id where l.target = a.id::text;
commit;
select count(*) as tasks_moved from shift;
`;
  const out = execFileSync("docker", ["compose", "-f", "compose.yaml", "-f", "compose.demo.yaml", "exec", "-T", "postgres", "psql", "-U", "conclave", "-d", "conclave", "-v", "ON_ERROR_STOP=1", "-q"], { input: sql, encoding: "utf8" });
  say(out.trim());
  say("Done: finished tasks now spread over the last three weeks.");
  process.exit(0);
}

// ------------------------------------------------------------------- setup

const owner = new Session(PEOPLE.owner.name);
const accounts = {};
const state = await owner.call("GET", "/v1/auth/state");
if (!state.setupRequired) {
  if (!existsSync(ACCOUNT_FILE)) throw new Error(`This instance is already set up, and ${ACCOUNT_FILE} is missing. To start over: docker compose -f compose.yaml -f compose.demo.yaml down -v`);
  const saved = JSON.parse(readFileSync(ACCOUNT_FILE, "utf8").split("\n---\n")[1]);
  await owner.call("POST", "/v1/auth/sign-in", { email: PEOPLE.owner.email, password: saved.owner });
  if ((await owner.call("GET", "/v1/workspaces")).length) {
    say("This instance already has demo data. To start over: docker compose -f compose.yaml -f compose.demo.yaml down -v, then up again.");
    process.exit(0);
  }
} else {
  const setupCode = process.env.CONCLAVE_SETUP_CODE ?? "";
  if (state.setupCodeRequired && !setupCode) throw new Error("Set CONCLAVE_SETUP_CODE to the code in the server log (docker compose logs conclave).");
  accounts.owner = randomBytes(12).toString("base64url");
  await owner.call("POST", "/v1/auth/setup", { name: PEOPLE.owner.name, email: PEOPLE.owner.email, password: accounts.owner, orgName: ORG, ...(setupCode ? { setupCode } : {}) });
  say(`Set up ${ORG} with ${PEOPLE.owner.name} as owner.`);
}

// Teammates join by invite, each with their own role.
const team = {};
for (const key of ["editor", "runner", "viewer"]) {
  const p = PEOPLE[key];
  const { link } = await owner.call("POST", "/v1/org/invites", { email: p.email, role: p.role });
  const token = link.split("/invite/")[1];
  const s = new Session(p.name);
  accounts[key] = randomBytes(12).toString("base64url");
  await s.call("POST", `/v1/auth/invites/${token}/accept`, { name: p.name, email: p.email, password: accounts[key] });
  team[key] = s;
}
say("Invited Leo (editor), Ana (runner) and Sam (viewer).");
writeFileSync(
  ACCOUNT_FILE,
  `Demo sign-ins for ${BASE} (local demo only; made by scripts/demo-seed.mjs)\n${Object.entries(PEOPLE)
    .map(([k, p]) => `${p.role.padEnd(7)} ${p.email}  ${accounts[k] ?? "(unchanged)"}`)
    .join("\n")}\n---\n${JSON.stringify(accounts)}\n`,
);

// ------------------------------------------------------------- connections

const connect = async (body) => {
  const c = await owner.call("POST", "/v1/connections", body);
  const t = await owner.call("POST", `/v1/connections/${c.id}/test`);
  say(`Connected ${c.name}: ${t.ok ? "working" : `NOT working (${t.detail})`}`);
  return c;
};
const fast = await connect({ moduleId: "conclave/mock-model", name: "Fast model (mock)", values: {}, spendLimitUsd: 20 });
const strong = await connect({ moduleId: "conclave/mock-model", name: "Strong model (mock)", values: { latencyMs: 150 }, spendLimitUsd: 50 });
const handbook = await connect({ moduleId: "conclave/notes", name: "Company handbook", values: { folder: "" } });
const agentConn = await connect({ moduleId: "conclave/sidecar", name: "Field agent (sample)", values: { command: SIDECAR, settings: '{"stepMs": 250}', pricePerMinuteUsd: 0.02 } });

// -------------------------------------------------------------- workspaces

const make = async (templateKey, name, node) => {
  const ws = await owner.call("POST", "/v1/workspaces", { templateKey, name, defaultNode: { connectionId: node.id, model: node === strong ? "mock-large" : "mock-small" } });
  say(`Created workspace ${ws.name}.`);
  return ws;
};
const research = await make("research-brief", "Market research", strong);
const support = await make("support-triage", "Customer support", fast);
await owner.call("PUT", `/v1/workspaces/${support.id}/roles/knowledge`, { connectionId: handbook.id, model: "policies" });
const field = await make("field-research", "Field research", strong);
await owner.call("PUT", `/v1/workspaces/${field.id}/roles/investigator`, { connectionId: agentConn.id, model: "brief" });
const content = await make("content-desk", "Content desk", fast);
await owner.call("PUT", `/v1/workspaces/${content.id}/roles/writer`, { connectionId: strong.id, model: "mock-large" });
await owner.call("PATCH", `/v1/workspaces/${support.id}/budget`, { taskUsd: 0.5, monthUsd: 25 });

// ------------------------------------------------------------------- tasks

const taskType = (ws, key) => (key ? ws.taskTypes.find((t) => t.key === key) : ws.taskTypes[0]).id;
const waitFor = async (id, s = owner) => {
  for (let i = 0; i < 120; i += 1) {
    const run = await s.call("GET", `/v1/tasks/${id}`);
    if (["waiting", "succeeded", "failed", "cancelled"].includes(run.status) && !run.steps.some((x) => x.status === "running")) return run;
    await sleep(250);
  }
  return s.call("GET", `/v1/tasks/${id}`);
};
/** The approval waiting on a task, from the inbox of the person who started it (that is where it goes). */
const approvalOf = async (runId, s = owner) => {
  for (let i = 0; i < 40; i += 1) {
    const item = (await s.call("GET", "/v1/inbox")).find((x) => x.runId === runId && x.kind === "approval" && !x.resolved);
    if (item) return item.approvalId;
    await sleep(150);
  }
  return null;
};
/** Start a task, wait for its review, then decide it: approve, changes, reject, or leave it waiting. */
const runTask = async (ws, key, brief, decision = "approve", by = owner, note) => {
  const run = await by.call("POST", `/v1/workspaces/${ws.id}/tasks`, { taskTypeId: taskType(ws, key), brief });
  let done = await waitFor(run.id, by);
  if (done.status === "waiting" && decision !== "leave") {
    const approvalId = await approvalOf(run.id, by);
    if (approvalId) {
      await by.call("POST", `/v1/approvals/${approvalId}`, { decision, ...(note ? { note } : {}) });
      done = await waitFor(run.id, by);
      // Changes asked for: the revised draft comes back for review, and is approved.
      if (decision === "changes" && done.status === "waiting") {
        const again = await approvalOf(run.id, by);
        if (again) await by.call("POST", `/v1/approvals/${again}`, { decision: "approve" });
        done = await waitFor(run.id, by);
      }
    }
  }
  return done;
};

const { editor: leo, runner: ana } = team;
let count = 0;
const tally = (r) => {
  count += 1;
  process.stdout.write(`\r${count} tasks run…`);
  return r;
};

// Market research: briefs, most approved, one changed, one rejected, two still waiting.
const topics = [
  ["Heat pumps in older homes", "Homeowners in pre-1950 houses", ""],
  ["Demand for e-cargo bikes in mid-size cities", "Retail buyers", ""],
  ["Second-hand furniture marketplaces", "Category managers", ""],
  ["Solar panel recycling", "Sustainability team", "[[fail:1]] First call times out, so the retry shows."],
  ["Subscription models for garden tools", "Product team", ""],
  ["Battery storage for small shops", "Sales leads", ""],
  ["Water-saving fittings for rentals", "Landlord partners", ""],
  ["Insulation grants this winter", "Customer support", ""],
  ["Refill stations in supermarkets", "Partnerships", "[[fail:1]]"],
  ["Repair cafés as a sales channel", "Marketing", ""],
];
for (const [i, [topic, audience, notes]] of topics.entries()) {
  const decision = i === 2 ? "changes" : i === 6 ? "reject" : i >= 8 ? "leave" : "approve";
  const by = i % 3 === 1 ? leo : i % 3 === 2 ? ana : owner;
  tally(await runTask(research, null, { topic, audience, ...(notes ? { notes } : {}) }, decision, by, decision === "changes" ? "Add a short section on installation costs." : decision === "reject" ? "Out of scope this quarter." : undefined));
}
// One that fails for good, so reliability has something to show.
tally(await runTask(research, null, { topic: "Hydrogen boilers", audience: "Product team", notes: "[[fail:9]]" }));

// Customer support: the router picks billing, bug or other; replies cite the handbook.
const messages = [
  ["I was charged twice for order 4471 this month. Can you fix it?", "Priya"],
  ["The app crashes when I open my order history on Android.", "Tom"],
  ["How long does express delivery take to Leeds?", "Grace"],
  ["My parcel is 5 days late and the tracking has not moved.", "Owen"],
  ["Can I return a heat pump controller I bought 3 weeks ago?", "Lena"],
  ["The invoice shows the wrong company name, we need it corrected.", "Kofi"],
  ["Checkout button does nothing after I enter my card.", "Mia"],
  ["Do you deliver on Saturdays?", "Ravi"],
  ["The radiator valve arrived cracked.", "Hannah"],
  ["Refund for a cancelled order has not arrived after 10 days.", "Jonas"],
  ["Is there a discount for buying three units?", "Ewa"],
  ["Password reset email never arrives.", "Chris"],
];
for (const [i, [message, customer]] of messages.entries()) {
  tally(await runTask(support, null, { message, customer }, i >= 10 ? "leave" : "approve", i % 2 ? ana : owner));
}

// Field research: the sample agent works in steps, then a model writes it up.
const questions = [
  "What do installers charge for a heat pump survey in our region?",
  "Which competitors offer next-day delivery on insulation?",
  "How do customers describe our returns process in reviews?",
  "What permits does a shop need for a refill station?",
  "Which repair cafés near our stores take donations of parts?",
];
for (const [i, question] of questions.entries()) tally(await runTask(field, null, { question }, i === 4 ? "leave" : "approve", i % 2 ? leo : owner));

// Content desk: each campaign writes its posts as sub-tasks, side by side.
for (const [i, theme] of ["Winter-proofing your home", "Repair, don't replace", "Spring garden checklist"].entries()) {
  tally(await runTask(content, "campaign", { theme, audience: "Homeowners on our newsletter" }, i === 2 ? "leave" : "approve", owner));
}
process.stdout.write("\n");

// ----------------------------------------------------------------- triggers

await owner.call("POST", `/v1/workspaces/${research.id}/triggers`, {
  name: "Monday market brief",
  kind: "schedule",
  taskTypeId: taskType(research),
  schedule: { mode: "daily", at: "08:00", timeZone: "Europe/London", days: [1] },
  brief: { topic: "What changed in our markets last week ({{date}})", audience: "Leadership team" },
});
const hook = await owner.call("POST", `/v1/workspaces/${support.id}/triggers`, {
  name: "New help-desk ticket",
  kind: "webhook",
  taskTypeId: taskType(support),
  brief: { message: "{{payload.message}}", customer: "{{payload.customer}}" },
});
// The help desk sends one ticket, the way an outside system would.
const fired = await (await fetch(`${BASE}${hook.hookPath}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "My heat pump makes a humming noise at night.", customer: "Dev" }) })).json();
await waitFor(fired.taskId);
say("Added a weekly schedule and a help-desk webhook (it started one task).");

// ------------------------------------------------------------------- rules

// A rule to show in Settings: the support desk asks a person before it uses the strong model.
await owner.call("PUT", `/v1/workspaces/${support.id}/policies`, { connectionId: strong.id, effect: "ask" });
say("Set a rule: Customer support asks a person first before using the strong model.");

const usage = await owner.call("GET", "/v1/insights/usage?days=30");
say(`\nDone. ${usage.totals.tasks} tasks, ${usage.totals.calls} calls, $${usage.totals.costUsd.toFixed(4)} of mock spend.`);
say(`Open ${BASE} and sign in as ${PEOPLE.owner.email}; passwords are in ${ACCOUNT_FILE}.`);
say("For a history in the charts, also run: node scripts/demo-seed.mjs --spread");
