import { serveStdio } from "@conclave/module-sdk";
import { cliAgent } from "./index";

/**
 * Serve the command-line agent module on your own computer, as a Local Bridge
 * target. The easy way is `conclave-bridge plan add claude` (or codex, or
 * copilot), which adds a target that runs this for one tool. By hand:
 *
 *   conclave-bridge target add claude --stdio "npx tsx modules/cli-agent/src/serve.ts claude-code"
 *
 * Here the tool runs as you installed and signed in to it, on your machine,
 * for tasks you start. Nothing about your sign-in leaves this computer: the
 * server sends a task and gets the tool's answer.
 */
const preset = process.argv[2];
serveStdio(cliAgent({ ownDevice: true, ...(preset ? { preset } : {}) }));
