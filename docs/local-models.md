# Local models without Ollama

Conclave runs GGUF models itself, with llama.cpp built in. Ollama stays as its own connection for
people who already use it.

## What Ollama does, and what Conclave takes over

| Ollama | Conclave |
|---|---|
| `ollama list`, model store | Finds `.gguf` files on this machine: its own folder, Ollama's store, LM Studio, the Hugging Face cache, Jan, GPT4All, node-llama-cpp, and folders in `CONCLAVE_MODEL_DIRS` |
| `ollama pull` | Downloads GGUF files from Hugging Face into `<data dir>/models`: pinned to a commit, checked against the listed SHA-256, resumable, with progress and cancel |
| `ollama rm` | Deletes a file Conclave downloaded. Files owned by other apps are never deleted |
| `ollama show` | Reads and validates the GGUF header in a worker thread |
| `ollama ps`, `ollama stop` | The Running tab: what is loaded, memory, speed, health, queue, and Unload |

## Settings, in three groups

- **Loading** (a change reloads the model): run on (automatic, GPU, CPU), mode (maximum performance,
  balanced, memory saver), context, GPU layers, threads, batch size, flash attention, calls at once.
- **Answers** (never reload): temperature, top P, top K, min P, repeat penalty and window, seed,
  longest answer, thinking budget. Profiles and aliases override these per call, so two roles share
  one loaded model with different settings.
- **Lifecycle**: how long a model stays loaded, and how many calls may wait.

KV cache type is not offered: node-llama-cpp marks it as able to crash the process.

## Fitting

Estimates, not guarantees. The fit counts weights, KV cache per parallel sequence, a compute buffer
sized from batch and vocabulary, memory other loaded models hold, and the mode's headroom. Memory
saver counts only the memory free now. If a load still runs out of memory, Conclave retries once
with half the GPU layers.

## Pieces

- **Runtime** (`modules/local-models`), one per host (a lock file in the temp folder):
  - lifecycle: serial loads, least-recently-used eviction of idle models, drain before unload;
  - scheduler: a global concurrency limit (1 on CPU, 2 with a GPU, `CONCLAVE_LOCAL_CONCURRENCY`),
    per-model queues with a limit, cancellation that leaves the queue, a stall watchdog;
  - backend: automatic, CPU or one GPU backend, saved in `engine.json`. Only backends that started
    are offered; Automatic picks Metal, CUDA, Vulkan, then CPU. On Vulkan, memory an integrated GPU
    shares with the system is not counted as GPU memory;
  - diagnostics (`diagnose.ts`, `backend-probe.mjs`): every backend is checked in seven steps, each
    with a result and, where one failed, a fix: GPU detected, driver (with the CUDA version it runs),
    the engine's build installed, the libraries it needs (named), native loading (a blocked file is
    told apart from a missing library), the engine starting on it (in a child process), and a real
    answer on it. A CUDA Toolkit in its standard folder is put on the engine's library path, so an
    install made after Conclave started works after Check again, without editing PATH or restarting;
  - a GPU load that fails retries with half the layers, then on the CPU;
  - warm-up, speed tests (load time, first token, read and write tokens/s), health.
- **Module** `conclave/local-models` 1.1: chosen models, settings, profiles, aliases, and an optional
  Automatic model that picks coding, reasoning or chat models by the request and prefers loaded ones.
  Setups export and import as JSON.
- **Suggestions**: Hugging Face's most downloaded GGUF models, grouped by use, sized at Q4_K_M and
  checked against this machine; ones that will not run say why.
- **Routes** `/v1/local/*`. Reading needs `connection:read`; changing the machine needs
  `connection:manage`.

## Safety

- The server binds to 127.0.0.1 by default; remote access needs a setup code and sign-in.
- Downloads follow redirects only to `huggingface.co`, `hf.co` and their subdomains, over https;
  repo, revision and file names are validated; files land under a name Conclave builds, inside its
  own folder, within a disk quota (`CONCLAVE_MODELS_QUOTA_GB`, default 200) and leaving 2 GB free.
- No route accepts a file path. Model ids are looked up in the scanned list.
- Headers are parsed in a worker with a memory cap and a timeout; implausible metadata is refused.
- Model output is never run as a command.
- `CONCLAVE_LOCAL_MODELS=off` disables the engine and its management routes, not only the screen.
- Not yet done: running native inference in a separate process.

## Where it runs

- **Linux and Docker**: CPU, or NVIDIA through `compose.gpu.yaml` (not yet tested here).
- **macOS**: Metal or CPU.
- **Windows**: CUDA, Vulkan or CPU. If Windows refuses to load the unsigned library, Conclave reports
  the actual error and points to Ollama or Docker; it never asks to turn a protection off.
