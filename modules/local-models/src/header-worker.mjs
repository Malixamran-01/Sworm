// Reads one GGUF header away from the main thread, with its own memory limit, so a malformed or
// hostile file can only crash or stall this worker. Plain JavaScript: it runs without a TypeScript loader.
import { parentPort, workerData } from "node:worker_threads";

const lib = await import("node-llama-cpp");
const info = await lib.readGgufFileInfo(workerData.path, {
  readTensorInfo: false,
  ignoreKeys: ["tokenizer.ggml.tokens", "tokenizer.ggml.scores", "tokenizer.ggml.token_type", "tokenizer.ggml.merges"],
});
const metadata = JSON.parse(JSON.stringify(info.metadata, (_k, v) => (typeof v === "bigint" ? Number(v) : v)));
const fileTypes = Object.fromEntries(Object.entries(lib.GgufFileType).filter(([k]) => /^\d+$/.test(k)));
parentPort.postMessage({ metadata, fileTypes, architectures: Object.values(lib.GgufArchitectureType) });
