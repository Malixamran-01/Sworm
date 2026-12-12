import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { conditionSchema, inputFieldSchema, taskTypeTemplateSchema, workflowDefinitionSchema } from "@conclave/contract";
import { createConclave, SecretVault } from "@conclave/core";
import { createTestDb } from "@conclave/db";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildApp } from "./app";
import { BridgeHub } from "./bridge";

/**
 * The Conclave skill (plugins/conclave/skills/conclave) carries a reference generated from the
 * code: every API route with who may call it, and the workflow format as JSON
 * Schema. This test fails when those files are out of date; `npm run
 * skill:update` writes them again.
 */
const root = fileURLToPath(new URL("../../../", import.meta.url));
const refDir = join(root, "plugins/conclave/skills/conclave/reference");
const routesDir = join(root, "apps/server/src");

interface Guard {
  auth?: string;
  perm?: string;
  workspace?: unknown;
}

/** The comment written just above a route in the server's source, as its description. */
function describeRoutes(): Map<string, string> {
  const notes = new Map<string, string>();
  const files = [
    ...readdirSync(join(routesDir, "routes")).map((f) => join(routesDir, "routes", f)),
    ...readdirSync(routesDir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => join(routesDir, f)),
  ].filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  for (const file of files) {
    const lines = readFileSync(file, "utf8").split(/\r?\n/);
    lines.forEach((line, i) => {
      const m = /app\.(get|post|put|patch|delete)\(\s*"([^"]+)"/.exec(line);
      if (!m) return;
      const comment: string[] = [];
      for (let j = i - 1; j >= 0 && /^\s*\/\//.test(lines[j]!); j--) {
        // Section dividers ("// ------ tasks") are not descriptions.
        if (/^\s*\/\/\s*-{4,}/.test(lines[j]!)) break;
        comment.unshift(lines[j]!.replace(/^\s*\/\/\s?/, ""));
      }
      if (comment.length) notes.set(`${m[1]!.toUpperCase()} ${m[2]}`, comment.join(" "));
    });
  }
  return notes;
}

const who = (g: Guard | undefined): string => {
  if (!g) return "none (not an API route)";
  if (g.auth === "public") return "anyone";
  const parts = [g.auth === "user" ? "signed in" : (g.auth ?? "signed in")];
  if (g.perm) parts.push(`\`${g.perm}\``);
  if (g.workspace) parts.push("in that workspace");
  return parts.join(", ");
};

async function apiReference(): Promise<{ text: string; routes: string[] }> {
  const routes: { method: string; url: string; guard?: Guard }[] = [];
  const conclave = await createConclave({ db: await createTestDb(), modules: [], masterKey: SecretVault.generateMasterKey() });
  const app = await buildApp({
    conclave,
    bridge: new BridgeHub(),
    onRoute: (r) => {
      for (const method of [r.method].flat()) {
        if (method === "HEAD" || !r.url.startsWith("/v1/")) continue;
        routes.push({ method, url: r.url, guard: (r.config as { guard?: Guard } | undefined)?.guard });
      }
    },
  });
  await app.ready();
  await app.close();
  const notes = describeRoutes();
  const unique = [...new Map(routes.map((r) => [`${r.method} ${r.url}`, r])).values()];
  const groups = new Map<string, typeof unique>();
  for (const r of unique) {
    const group = r.url.split("/")[2] ?? "other";
    groups.set(group, [...(groups.get(group) ?? []), r]);
  }
  const order = ["GET", "POST", "PUT", "PATCH", "DELETE"];
  const out = [
    "# Conclave API reference",
    "",
    "Generated from the server by `npm run skill:update`; do not edit by hand. Every route, who may call it, and the",
    "comment written above it in the source. Send `Authorization: Bearer <token>` (an access token from",
    "Settings > Access tokens). Its scopes are the permissions shown here; workspace routes also check the person's",
    "role in that workspace. Errors are RFC 9457 problem JSON: `{ title, detail, status }`.",
    "",
  ];
  for (const [group, list] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    out.push(`## /v1/${group}`, "", "| Method | Path | Who may call | What it does |", "|---|---|---|---|");
    list.sort((a, b) => a.url.localeCompare(b.url) || order.indexOf(a.method) - order.indexOf(b.method));
    for (const r of list) {
      const note = (notes.get(`${r.method} ${r.url}`) ?? "").replace(/\|/g, "\\|");
      out.push(`| ${r.method} | \`${r.url}\` | ${who(r.guard)} | ${note} |`);
    }
    out.push("");
  }
  return { text: out.join("\n"), routes: unique.map((r) => `${r.method} ${r.url}`) };
}

/** Routes the skill's guides and the MCP server name, as "METHOD /v1/path" with any variable part as ":p". */
function mentionedRoutes(): { where: string; route: string }[] {
  const plugin = join(root, "plugins/conclave");
  const found: { where: string; route: string }[] = [];
  const docs = ["skills/conclave/SKILL.md", ...["concepts", "recipes", "workflows"].map((n) => `skills/conclave/reference/${n}.md`), "README.md"];
  for (const doc of docs) {
    for (const m of readFileSync(join(plugin, doc), "utf8").matchAll(/\b(GET|POST|PUT|PATCH|DELETE) (\/v1\/(?:[\w:.$-]|<[^>]*>|\/)+)/g)) {
      found.push({ where: doc, route: `${m[1]} ${m[2]!.replace(/\$\w+|<[^>]*>/g, ":p")}` });
    }
  }
  for (const m of readFileSync(join(plugin, "mcp/conclave-mcp.mjs"), "utf8").matchAll(/api\("(\w+)", `([^`]+)`/g)) {
    // A conditional part like ${trace ? "/trace" : ""} is checked with and without it.
    const path = m[2]!;
    const variants = /\$\{[^}]*\?[^}]*\}/.test(path)
      ? [path.replace(/\$\{[^}]*\?\s*"([^"]*)"[^}]*\}/, "$1"), path.replace(/\$\{[^}]*\?[^}]*\}/, "")]
      : [path];
    for (const v of variants) found.push({ where: "mcp/conclave-mcp.mjs", route: `${m[1]} ${v.replace(/\$\{[^}]*\}/g, ":p")}` });
  }
  return found;
}

const sameRoute = (a: string, b: string) => {
  const [ma, pa] = a.split(" ");
  const [mb, pb] = b.split(" ");
  const sa = pa!.split("/");
  const sb = pb!.split("/");
  return ma === mb && sa.length === sb.length && sa.every((seg, i) => seg === sb[i] || seg.startsWith(":") || sb[i]!.startsWith(":"));
};

function workflowSchema(): string {
  const schema = {
    $comment: "Generated from packages/contract by `npm run skill:update`; do not edit by hand.",
    workflow: z.toJSONSchema(workflowDefinitionSchema, { io: "input", unrepresentable: "any" }),
    inputField: z.toJSONSchema(inputFieldSchema, { io: "input", unrepresentable: "any" }),
    condition: z.toJSONSchema(conditionSchema, { io: "input", unrepresentable: "any" }),
  };
  return `${JSON.stringify(schema, null, 2)}\n`;
}

describe("Conclave skill reference", () => {
  it("matches the server's routes and the workflow format", async () => {
    const api = await apiReference();
    const files = { "api.md": api.text, "workflow.schema.json": workflowSchema() };
    for (const [name, text] of Object.entries(files)) {
      const path = join(refDir, name);
      if (process.env.UPDATE_SKILL) writeFileSync(path, text);
      let current = "";
      try {
        current = readFileSync(path, "utf8");
      } catch {
        /* missing: fails below */
      }
      expect(current, `plugins/conclave/skills/conclave/reference/${name} is out of date. Run: npm run skill:update`).toBe(text);
    }
  }, 60_000);

  it("names only routes the server has, in the guides and the MCP server", async () => {
    const { routes } = await apiReference();
    const mentioned = mentionedRoutes();
    expect(mentioned.length).toBeGreaterThan(20);
    const missing = mentioned.filter((m) => !routes.some((r) => sameRoute(m.route, r))).map((m) => `${m.where}: ${m.route}`);
    expect(missing).toEqual([]);
  }, 60_000);

  it("has examples that are valid task types", () => {
    const dir = join(root, "plugins/conclave/skills/conclave/examples");
    const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const { $comment: _, ...body } = JSON.parse(readFileSync(join(dir, f), "utf8")) as Record<string, unknown>;
      const parsed = taskTypeTemplateSchema.safeParse(body);
      expect(parsed.success ? "" : parsed.error.message, f).toBe("");
    }
  });
});
