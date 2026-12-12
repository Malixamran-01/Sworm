// Regenerates the Conclave skill's reference files (API routes, workflow schema) from the code.
// The same test fails in CI when they are out of date, so run this after changing routes or the workflow format.
import { spawnSync } from "node:child_process";

const result = spawnSync("npx", ["vitest", "run", "apps/server/src/skill-reference.test.ts"], {
  stdio: "inherit",
  shell: process.platform === "win32",
  env: { ...process.env, UPDATE_SKILL: "1" },
});
process.exit(result.status ?? 1);
