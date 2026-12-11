import { createHmac, timingSafeEqual } from "node:crypto";
import { NodeCallError, type IncomingEvent, type TriggerEventType } from "@conclave/contract";
import { defineModule, httpError, requireString, statusForError } from "@conclave/module-sdk";

/**
 * Events from GitHub that start tasks: an issue opened or labelled, a comment,
 * a pull request, a review, a push, a release, a finished workflow run.
 *
 * GitHub calls Conclave's address with each event, signed with the webhook
 * secret (X-Hub-Signature-256), and its delivery id (X-GitHub-Delivery) makes
 * its redeliveries harmless. With a token and a repository, Conclave can add
 * the webhook to the repository itself; without them, people paste the address
 * into the repository's Settings, Webhooks.
 *
 * Events caused by the token's own account are marked as Conclave's, so a task
 * that comments on an issue never sets itself off again, and events from bots
 * are marked as bots.
 */

const API = "https://api.github.com";

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/** Check X-Hub-Signature-256 against the body exactly as it arrived. */
export function verifyGitHub(secret: string, body: string, signature: string | undefined): boolean {
  if (!signature?.startsWith("sha256=")) return false;
  const want = Buffer.from(`sha256=${createHmac("sha256", secret).update(body).digest("hex")}`);
  const got = Buffer.from(signature);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** The repository, cut down to what a brief or a filter needs: GitHub sends a hundred fields. */
function smallRepo(r: unknown): Json | undefined {
  const repo = obj(r);
  if (!repo.full_name) return undefined;
  return { full_name: repo.full_name, name: repo.name, owner: obj(repo.owner).login, html_url: repo.html_url, default_branch: repo.default_branch, private: repo.private };
}

const labelsOf = (v: unknown): string[] => (Array.isArray(v) ? v.map((l) => str(obj(l).name) ?? "").filter(Boolean) : []);

/** Turn one GitHub delivery into an event. */
export function toEvent(name: string, delivery: string, payload: Json, selfLogin?: string | null): IncomingEvent {
  const action = str(payload.action);
  const type = action ? `${name}.${action}` : name;
  const repo = smallRepo(payload.repository);
  const full = str(repo?.full_name) ?? "";
  const issue = obj(payload.issue);
  const pr = obj(payload.pull_request);
  const comment = obj(payload.comment);
  const review = obj(payload.review);
  const release = obj(payload.release);
  const run = obj(payload.workflow_run);
  const sender = obj(payload.sender);
  const number = (issue.number ?? pr.number) as number | undefined;
  const ref = str(payload.ref)?.replace(/^refs\/(heads|tags)\//, "");

  const subject = number ? `${full}#${number}` : ref ? `${full}@${ref}` : str(release.tag_name) ? `${full}@${release.tag_name}` : full || undefined;
  const title = str(issue.title) ?? str(pr.title);
  const kindOf = payload.pull_request || issue.pull_request ? "Pull request" : "Issue";
  let summary: string;
  switch (name) {
    case "issues":
    case "pull_request":
      summary = `${kindOf} #${number} ${action?.replace(/_/g, " ")}${action === "labeled" && payload.label ? ` “${str(obj(payload.label).name)}”` : ""}: ${title ?? ""}`;
      break;
    case "issue_comment":
      summary = `${str(sender.login) ?? "Someone"} commented on #${number}: ${title ?? ""}`;
      break;
    case "pull_request_review":
      summary = `${str(sender.login) ?? "Someone"} reviewed #${number} (${str(review.state)?.replace(/_/g, " ") ?? "reviewed"}): ${title ?? ""}`;
      break;
    case "push": {
      const commits = Array.isArray(payload.commits) ? payload.commits.length : 0;
      summary = `${commits} commit${commits === 1 ? "" : "s"} pushed to ${ref ?? "a branch"} in ${full}`;
      break;
    }
    case "release":
      summary = `Release ${str(release.name) ?? str(release.tag_name) ?? ""} ${action ?? ""} in ${full}`;
      break;
    case "workflow_run":
      summary = `Workflow “${str(run.name) ?? "run"}” ${str(run.conclusion) ?? str(run.status) ?? action ?? ""} on ${str(run.head_branch) ?? "a branch"}`;
      break;
    default:
      summary = `${type} in ${full}`;
  }

  // The text people wrote, wherever it is, so a filter like "text contains @conclave" works for issues and comments alike.
  const text = str(comment.body) ?? str(review.body) ?? (name === "issues" || name === "pull_request" ? (str(issue.body) ?? str(pr.body)) : undefined);
  const data: Json = { ...payload, repository: repo, sender: { login: sender.login, type: sender.type } };
  delete data.organization;
  delete data.installation;
  delete data.enterprise;
  if (text !== undefined) data.text = text;
  if (issue.labels || pr.labels) data.labels = labelsOf(issue.labels ?? pr.labels);

  const login = str(sender.login);
  return {
    id: delivery,
    type,
    ...(subject ? { subject } : {}),
    summary: summary.replace(/\s+/g, " ").trim().slice(0, 300),
    ...(str(comment.html_url) ?? str(review.html_url) ?? str(issue.html_url) ?? str(pr.html_url) ?? str(release.html_url) ?? str(run.html_url) ?? str(payload.compare) ?? str(repo?.html_url)
      ? { link: (str(comment.html_url) ?? str(review.html_url) ?? str(issue.html_url) ?? str(pr.html_url) ?? str(release.html_url) ?? str(run.html_url) ?? str(payload.compare) ?? str(repo?.html_url))! }
      : {}),
    ...(login
      ? { actor: { id: String(sender.id ?? login), name: login, ...(sender.type === "Bot" || login.endsWith("[bot]") ? { bot: true } : {}), ...(selfLogin && login.toLowerCase() === selfLogin.toLowerCase() ? { self: true } : {}) } }
      : {}),
    time: str(comment.created_at) ?? str(review.submitted_at) ?? str(issue.updated_at) ?? str(pr.updated_at) ?? str(release.published_at) ?? new Date().toISOString(),
    data,
  };
}

const repoSample = { full_name: "acme/site", name: "site", owner: { login: "acme" }, html_url: "https://github.com/acme/site", default_branch: "main", private: true };
const ada = { login: "ada", id: 101, type: "User" };
const issueSample = { number: 42, title: "Login fails on Safari", body: "Steps: open /login in Safari 18, press Sign in. Nothing happens.", html_url: "https://github.com/acme/site/issues/42", labels: [{ name: "bug" }], user: { login: "ada" }, state: "open" };
const prSample = { number: 43, title: "Fix the Safari login button", body: "Closes #42.", html_url: "https://github.com/acme/site/pull/43", labels: [], merged: true, head: { ref: "fix-safari" }, base: { ref: "main" }, user: { login: "ada" } };
const sample = (name: string, payload: Json) => toEvent(name, `sample-${name}`, { repository: repoSample, sender: ada, ...payload });

const TYPES: { type: string; label: string; description: string; sample: () => IncomingEvent }[] = [
  { type: "issues.opened", label: "Issue opened", description: "Someone opens an issue", sample: () => sample("issues", { action: "opened", issue: issueSample }) },
  { type: "issues.labeled", label: "Issue labelled", description: "A label is added to an issue", sample: () => sample("issues", { action: "labeled", issue: issueSample, label: { name: "bug" } }) },
  { type: "issues.closed", label: "Issue closed", description: "An issue is closed", sample: () => sample("issues", { action: "closed", issue: { ...issueSample, state: "closed" } }) },
  {
    type: "issue_comment.created",
    label: "Comment on an issue or pull request",
    description: "Someone comments; filter on text to answer only mentions",
    sample: () => sample("issue_comment", { action: "created", issue: issueSample, comment: { body: "@conclave can you find the cause?", html_url: "https://github.com/acme/site/issues/42#issuecomment-1", created_at: "2026-12-11T09:30:00Z", user: { login: "ada" } } }),
  },
  { type: "pull_request.opened", label: "Pull request opened", description: "Someone opens a pull request", sample: () => sample("pull_request", { action: "opened", pull_request: { ...prSample, merged: false } }) },
  { type: "pull_request.closed", label: "Pull request closed or merged", description: "Filter on data.pull_request.merged for merges only", sample: () => sample("pull_request", { action: "closed", pull_request: prSample }) },
  {
    type: "pull_request_review.submitted",
    label: "Pull request reviewed",
    description: "A review is submitted",
    sample: () => sample("pull_request_review", { action: "submitted", pull_request: prSample, review: { state: "changes_requested", body: "Please add a test.", html_url: "https://github.com/acme/site/pull/43#pullrequestreview-1" } }),
  },
  {
    type: "push",
    label: "Push",
    description: "Commits are pushed to a branch",
    sample: () => sample("push", { ref: "refs/heads/main", compare: "https://github.com/acme/site/compare/a1...b2", commits: [{ id: "b2", message: "Fix the Safari login button", author: { name: "Ada" } }], head_commit: { id: "b2", message: "Fix the Safari login button" } }),
  },
  { type: "release.published", label: "Release published", description: "A release is published", sample: () => sample("release", { action: "published", release: { name: "v2.4.0", tag_name: "v2.4.0", body: "Faster sign-in. Safari fix.", html_url: "https://github.com/acme/site/releases/tag/v2.4.0", published_at: "2026-12-11T10:00:00Z" } }) },
  {
    type: "workflow_run.completed",
    label: "Workflow run finished",
    description: "Filter on data.workflow_run.conclusion for failures",
    sample: () => sample("workflow_run", { action: "completed", workflow_run: { name: "CI", conclusion: "failure", status: "completed", head_branch: "main", html_url: "https://github.com/acme/site/actions/runs/1" } }),
  },
];

export default defineModule({
  manifest: {
    id: "conclave/github",
    version: "1.0.0",
    name: "GitHub",
    description: "Events from a GitHub repository start tasks: issues, comments, pull requests, reviews, pushes, releases and workflow runs.",
    ports: ["trigger@1"],
    docks: ["protocol"],
    config: [
      {
        key: "webhookSecret",
        label: "Webhook secret",
        type: "secret",
        required: true,
        help: "Any long random text. Put the same text in the webhook's Secret field on GitHub; Conclave refuses events not signed with it.",
      },
      { key: "repo", label: "Repository", type: "string", help: "owner/name, like acme/site. Needed only for Conclave to add the webhook itself." },
      {
        key: "token",
        label: "Token (optional)",
        type: "secret",
        help: "A token that may manage the repository's webhooks (admin:repo_hook). With it, Conclave adds the webhook for you and knows its own account, so its own comments never start tasks.",
      },
    ],
    permissions: { egress: ["api.github.com"], secrets: ["webhookSecret", "token"] },
    reference: true,
  },
  create(ctx) {
    const secret = () => requireString(ctx.secrets.webhookSecret, "Webhook secret");
    const token = () => (typeof ctx.secrets.token === "string" && ctx.secrets.token.trim() ? ctx.secrets.token.trim() : null);
    const repo = () => String(ctx.config.repo ?? "").trim().replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "");
    let selfLogin: Promise<string | null> | null = null;

    async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
      const t = token();
      if (!t) throw new NodeCallError("invalid_request", "Add a token to let Conclave manage the repository's webhooks.", false);
      let res: Response;
      try {
        res = await ctx.fetch(`${API}${path}`, {
          method,
          headers: { authorization: `Bearer ${t}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", ...(body ? { "content-type": "application/json" } : {}) },
          ...(body ? { body: JSON.stringify(body) } : {}),
          signal: AbortSignal.timeout(20_000),
        });
      } catch (err) {
        if (err instanceof NodeCallError) throw err;
        throw new NodeCallError("unavailable", `Could not reach GitHub: ${err instanceof Error ? err.message : String(err)}`, true);
      }
      if (res.status === 204) return undefined as T;
      const data = (await res.json().catch(() => ({}))) as T & { message?: string };
      if (!res.ok) {
        if (res.status === 404 && path.includes("/hooks")) throw new NodeCallError("auth", `GitHub did not show the webhooks of ${repo()}. The token needs admin:repo_hook on it, and the name must be owner/name.`, false);
        throw httpError(res.status, `GitHub said: ${data.message ?? res.statusText}`);
      }
      return data;
    }

    /** The token's own account, read once, so its actions are known as Conclave's. */
    const me = () => (selfLogin ??= token() ? call<{ login: string }>("GET", "/user").then((u) => u.login).catch(() => null) : Promise.resolve(null));

    return {
      ports: {
        trigger: {
          receiveMode: "webhook",
          eventTypes: (): TriggerEventType[] => TYPES.map((t) => ({ type: t.type, label: t.label, description: t.description, sample: t.sample() })),
          async receive(req) {
            if (!verifyGitHub(secret(), req.body, req.headers["x-hub-signature-256"])) {
              throw new NodeCallError("auth", "This event is not signed with the webhook secret. Check that GitHub's Secret field matches the connection's.", false);
            }
            const name = req.headers["x-github-event"] ?? "";
            if (name === "ping") return { events: [], response: { status: 200, body: "pong", contentType: "text/plain" } };
            const delivery = req.headers["x-github-delivery"];
            if (!name || !delivery) throw new NodeCallError("invalid_request", "This does not look like a GitHub event.", false);
            // GitHub sends JSON, or a form with a payload field when the webhook is set to that content type.
            let payload: Json;
            try {
              const raw = (req.headers["content-type"] ?? "").includes("form") ? (new URLSearchParams(req.body).get("payload") ?? "{}") : req.body;
              payload = obj(JSON.parse(raw));
            } catch {
              throw new NodeCallError("invalid_request", "GitHub's event could not be read as JSON.", false);
            }
            return { events: [toEvent(name, delivery, payload, await me())] };
          },
          async register(hookUrl) {
            const r = repo();
            if (!/^[\w.-]+\/[\w.-]+$/.test(r)) throw new NodeCallError("invalid_request", "Set the repository as owner/name first.", false);
            const config = { url: hookUrl, content_type: "json", secret: secret(), insecure_ssl: "0" };
            const hooks = await call<{ id: number; config: { url?: string } }[]>("GET", `/repos/${r}/hooks?per_page=100`);
            const found = hooks.find((h) => h.config.url === hookUrl);
            if (found) {
              await call("PATCH", `/repos/${r}/hooks/${found.id}`, { active: true, events: ["*"], config });
              return `The webhook on ${r} was already there. It is on and sends every event.`;
            }
            await call("POST", `/repos/${r}/hooks`, { name: "web", active: true, events: ["*"], config });
            return `Added a webhook to ${r}. GitHub sends a ping first; events start arriving now.`;
          },
          async unregister(hookUrl) {
            const r = repo();
            if (!token() || !r) return;
            const hooks = await call<{ id: number; config: { url?: string } }[]>("GET", `/repos/${r}/hooks?per_page=100`);
            for (const h of hooks.filter((x) => x.config.url === hookUrl)) await call("DELETE", `/repos/${r}/hooks/${h.id}`);
          },
        },
      },

      async health() {
        try {
          secret();
          if (!token()) return { status: "working", detail: "Waiting for GitHub. Add Conclave's address as a webhook in the repository's settings, with the same secret." };
          const login = await me();
          if (!login) return { status: "signed_out", detail: "GitHub did not accept the token." };
          if (repo()) await call("GET", `/repos/${repo()}`);
          return { status: "working", detail: `Signed in as ${login}${repo() ? `, with access to ${repo()}` : ""}. Its own actions never start tasks.` };
        } catch (err) {
          return statusForError(err);
        }
      },
    };
  },
});
