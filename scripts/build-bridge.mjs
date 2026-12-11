// Builds the Local Bridge as one installable npm package: a single bundled file with no
// dependencies, so a person can install it from their Conclave server (or npm) and pair a
// computer without a copy of this project. Output: apps/bridge/dist/conclave-bridge.tgz
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "apps/bridge/dist");
const pkgDir = join(out, "package");
const version = JSON.parse(readFileSync(join(root, "apps/bridge/package.json"), "utf8")).version;

rmSync(out, { recursive: true, force: true });
mkdirSync(pkgDir, { recursive: true });

await build({
  entryPoints: [join(root, "apps/bridge/src/cli.ts")],
  outfile: join(pkgDir, "conclave-bridge.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  banner: {
    // A shebang for the bin, and require() for the few CommonJS pieces inside the bundle.
    js: "#!/usr/bin/env node\nimport { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  legalComments: "none",
  logLevel: "warning",
});

writeFileSync(
  join(pkgDir, "package.json"),
  JSON.stringify(
    {
      name: "conclave-bridge",
      version,
      description: "Conclave Local Bridge: lets your Conclave server use tools on this computer, such as Claude Code on your own plan, through one outbound connection.",
      type: "module",
      bin: { "conclave-bridge": "conclave-bridge.mjs" },
      files: ["conclave-bridge.mjs", "README.md"],
      engines: { node: ">=22" },
      license: "MIT",
    },
    null,
    2,
  ),
);
writeFileSync(
  join(pkgDir, "README.md"),
  `# conclave-bridge

Lets a Conclave server, on your own computer or in the cloud, use tools on this computer through one
outbound connection. Nothing here is reachable until you add it.

    conclave-bridge pair https://conclave.example.com
    conclave-bridge plan add claude      # or codex, copilot: your own plan, signed in here
    conclave-bridge run

Your tools keep their own sign-in; Conclave never sees it.
`,
);

execFileSync(process.platform === "win32" ? "npm.cmd" : "npm", ["pack", "--pack-destination", out], { cwd: pkgDir, stdio: "ignore", shell: process.platform === "win32" });
const tgz = readdirSync(out).find((f) => f.endsWith(".tgz"));
renameSync(join(out, tgz), join(out, "conclave-bridge.tgz"));
console.log(`Built ${join(out, "conclave-bridge.tgz")} (conclave-bridge ${version})`);
