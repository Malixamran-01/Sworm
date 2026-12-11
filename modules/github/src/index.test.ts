import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import mod, { toEvent, verifyGitHub } from "./index";

const sign = (secret: string, body: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

describe("GitHub events", () => {
  it("checks the signature against the body as it arrived", () => {
    const body = '{"action":"opened"}';
    expect(verifyGitHub("s3cret", body, sign("s3cret", body))).toBe(true);
    expect(verifyGitHub("s3cret", body, sign("other", body))).toBe(false);
    expect(verifyGitHub("s3cret", `${body} `, sign("s3cret", body))).toBe(false);
    expect(verifyGitHub("s3cret", body, undefined)).toBe(false);
  });

  it("reads a comment into an event: subject, summary, text, and who caused it", () => {
    const e = toEvent(
      "issue_comment",
      "d-1",
      {
        action: "created",
        repository: { full_name: "acme/site", name: "site", owner: { login: "acme" }, html_url: "https://github.com/acme/site", hooks_url: "x" },
        issue: { number: 42, title: "Login fails", labels: [{ name: "bug" }], html_url: "https://github.com/acme/site/issues/42" },
        comment: { body: "@conclave please look", html_url: "https://github.com/acme/site/issues/42#c1" },
        sender: { login: "conclave-bot", id: 9, type: "User" },
        installation: { id: 1 },
      },
      "Conclave-Bot",
    );
    expect(e).toMatchObject({ id: "d-1", type: "issue_comment.created", subject: "acme/site#42", summary: "conclave-bot commented on #42: Login fails", link: "https://github.com/acme/site/issues/42#c1", actor: { name: "conclave-bot", self: true } });
    expect(e.data).toMatchObject({ text: "@conclave please look", labels: ["bug"], repository: { full_name: "acme/site" } });
    expect((e.data as Record<string, unknown>).installation).toBeUndefined();
    expect(((e.data as Record<string, Record<string, unknown>>).repository!).hooks_url).toBeUndefined();
    const bot = toEvent("push", "d-2", { ref: "refs/heads/main", commits: [{}, {}], repository: { full_name: "acme/site" }, sender: { login: "dependabot[bot]", type: "Bot" } });
    expect(bot).toMatchObject({ type: "push", subject: "acme/site@main", summary: "2 commits pushed to main in acme/site", actor: { bot: true } });
  });

  it("answers GitHub's ping, refuses unsigned events, and offers samples for every kind", async () => {
    const inst = mod.create({ config: {}, secrets: { webhookSecret: "s3cret" }, fetch: (async () => new Response("{}")) as typeof fetch } as never);
    const port = inst.ports.trigger!;
    const types = port.eventTypes();
    expect(types.length).toBeGreaterThanOrEqual(10);
    for (const t of types) expect(t.sample.type).toBe(t.type);
    const ping = await port.receive!({ headers: { "x-github-event": "ping", "x-hub-signature-256": sign("s3cret", "{}") }, body: "{}" });
    expect(ping).toMatchObject({ events: [], response: { status: 200 } });
    await expect(port.receive!({ headers: { "x-github-event": "issues", "x-github-delivery": "d" }, body: "{}" })).rejects.toMatchObject({ code: "auth" });
    const body = JSON.stringify({ action: "opened", issue: { number: 1, title: "Hi" }, repository: { full_name: "a/b" }, sender: { login: "ada" } });
    const got = await port.receive!({ headers: { "x-github-event": "issues", "x-github-delivery": "d-9", "x-hub-signature-256": sign("s3cret", body), "content-type": "application/json" }, body });
    expect(got.events[0]).toMatchObject({ id: "d-9", type: "issues.opened", subject: "a/b#1" });
  });
});
