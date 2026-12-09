import { serveStdio } from "@conclave/module-sdk";
import { cliAgent } from "./index";

/**
 * Serve the command-line agent module on your own computer, as a Local Bridge
 * target:
 *
 *   conclave-bridge target add claude --stdio "npx tsx modules/cli-agent/src/serve.ts"
 *
 * Here the tool runs as you installed and signed in to it, on your machine,
 * for tasks you are allowed to run. Nothing about your sign-in leaves this
 * computer: the server sends a task and gets the tool's answer.
 */
serveStdio(cliAgent({ ownDevice: true }));
