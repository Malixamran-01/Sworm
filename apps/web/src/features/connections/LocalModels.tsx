import {
  LOAD_SETTINGS,
  type BackendDiagnosticDto,
  type BackendStepState,
  type ConnectionDto,
  type HubFileDto,
  type HubModelDto,
  type HubSuggestionsDto,
  type LocalBenchmarkDto,
  type LocalDevice,
  type LocalDownloadDto,
  type LocalFitMode,
  type LocalGenerationSettings,
  type LocalHardwareDto,
  type LocalModelDto,
  type LocalModelKind,
  type LocalModelSettings,
  type LocalModelsDto,
  type LocalModelSource,
  type LocalSetupDto,
  type RunnerStatusDto,
} from "@conclave/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../lib/api";
import { plainLine } from "../../lib/errors";
import { useCan } from "../../lib/auth";
import { ago } from "../../lib/format";
import {
  Button,
  ChipGroup,
  CloseButton,
  cx,
  Empty,
  ErrorNote,
  Field,
  Fold,
  Input,
  Meter,
  Progress,
  Segmented,
  Slider,
  StatusGlyph,
} from "../../ui";
import {
  AutoIcon,
  ChevronIcon,
  CopyIcon,
  CpuIcon,
  GpuIcon,
  MetalIcon,
  RefreshIcon,
  VulkanIcon,
} from "../../ui/icons";
import { StepRail, type Seg } from "../../ui/rail";
import { useKept } from "../../lib/kept";

// ------------------------------------------------------------------ words

const SOURCE: Record<string, string> = {
  conclave: "Downloaded by Conclave",
  ollama: "From Ollama",
  lmstudio: "From LM Studio",
  huggingface: "From the Hugging Face cache",
  jan: "From Jan",
  gpt4all: "From GPT4All",
  "node-llama-cpp": "From node-llama-cpp",
  folder: "From your folders",
};

export const bytes = (n: number) =>
  n >= 2 ** 30
    ? `${(n / 2 ** 30).toFixed(1)} GB`
    : n >= 2 ** 20
      ? `${Math.round(n / 2 ** 20)} MB`
      : `${Math.max(0, Math.round(n / 1024))} KB`;
const tokens = (n: number) =>
  n >= 1024 && n % 1024 === 0
    ? `${n / 1024}k`
    : n >= 10_240
      ? `${Math.floor(n / 1024)}k`
      : n.toLocaleString("en-US");
const count = (n: number) =>
  n >= 1e6
    ? `${(n / 1e6).toFixed(1)}M`
    : n >= 1e3
      ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k`
      : String(n);

type Place = "gpu" | "split" | "cpu" | "too-large";
const PLACE: Record<
  Place,
  { text: string; glyph: "done" | "wait" | "fail"; tone: string }
> = {
  gpu: { text: "Fits the GPU", glyph: "done", tone: "text-good" },
  split: { text: "Runs on GPU and CPU", glyph: "done", tone: "text-good" },
  cpu: { text: "Runs on the CPU", glyph: "wait", tone: "text-warn-ink" },
  "too-large": {
    text: "Too large for this machine",
    glyph: "fail",
    tone: "text-bad",
  },
};

function PlaceMark({ place, className }: { place: Place; className?: string }) {
  const p = PLACE[place];
  return (
    <span
      className={cx(
        "inline-flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap",
        p.tone,
        className,
      )}
    >
      <StatusGlyph glyph={p.glyph} size={14} />
      <span className="text-ink-2">{p.text}</span>
    </span>
  );
}

/** Will it run here? The same rough rule the server uses for the download list. */
export function roughPlace(size: number, hw: LocalHardwareDto): Place {
  const over = 512 * 2 ** 20;
  if (hw.gpu && size * 1.1 + over <= hw.vramFree * 0.92) return "gpu";
  if (
    size * 1.15 + over >
    hw.ramTotal * 0.8 + (hw.gpu ? hw.vramFree * 0.92 : 0)
  )
    return "too-large";
  return hw.gpu && hw.vramFree > 2 ** 30 ? "split" : "cpu";
}

export const KIND: Record<LocalModelKind, string> = {
  chat: "Chat",
  coding: "Coding",
  reasoning: "Reasoning",
  embedding: "Embedding",
};
const describe = (m: LocalModelDto) =>
  [
    KIND[m.kind],
    m.parameters,
    m.quantization,
    bytes(m.sizeBytes),
    m.trainContextSize ? `${tokens(m.trainContextSize)} context` : null,
  ]
    .filter(Boolean)
    .join(" · ");

const Icon = ({ d, size = 16 }: { d: string; size?: number }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.5}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <path d={d} />
  </svg>
);
const BACK = "m15 18-6-6 6-6";
const LINK =
  "M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6";
const DOWNLOAD =
  "M12 15V3M7 10l5 5 5-5M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4";
const SEARCH = "m21 21-4.34-4.34M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z";

// ------------------------------------------------------------------ data

/** Models on this machine and what it has. Polls while the engine starts. */
export function useLocalModels() {
  return useQuery({
    queryKey: ["local-models"],
    queryFn: () => api.localModels(),
    refetchInterval: (q) =>
      q.state.data?.hardware.engine === "starting" ? 1500 : false,
  });
}

/** The engine's state in one line: what it runs on, or why it cannot. */
export function EngineNote({ hw }: { hw: LocalHardwareDto }) {
  if (hw.engine === "ready") {
    const gpu = hw.gpu
      ? `${hw.gpuNames[0] ?? "GPU"} (${hw.gpu.toUpperCase()}), ${bytes(hw.vramTotal)}`
      : "the CPU";
    return (
      <p className="m-0 flex items-start gap-2 text-[13px] text-ink-2">
        <span className="mt-0.5 text-good">
          <StatusGlyph glyph="done" size={14} />
        </span>
        <span>
          Runs on {gpu}, with {bytes(hw.ramTotal)} of memory and {hw.cpuThreads}{" "}
          CPU threads
          {hw.container
            ? ". Conclave runs in a container, so it sees only the folders mounted into it"
            : ""}
        </span>
      </p>
    );
  }
  if (hw.engine === "starting") {
    return (
      <p className="m-0 flex items-center gap-2 text-[13px] text-ink-2">
        <span className="text-accent-ink">
          <StatusGlyph glyph="run" size={14} />
        </span>
        Starting the model engine
      </p>
    );
  }
  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-lg border border-warn-line bg-warn-soft px-3 py-2.5 text-[13px] leading-5 text-ink"
    >
      <span className="mt-0.5 text-warn-ink">
        <StatusGlyph glyph="wait" size={14} />
      </span>
      <span>
        {hw.engineDetail ?? "The model engine is not available here."}
      </span>
    </div>
  );
}

// ------------------------------------------------------------ model lists

/** Models on this machine, grouped by where they came from, with a box each. */
export function ModelChecklist({
  data,
  selected,
  onToggle,
  disabled,
}: {
  data: LocalModelsDto;
  selected: Set<string>;
  onToggle: (id: string, on: boolean) => void;
  disabled?: boolean;
}) {
  const groups = useMemo(() => {
    const map = new Map<LocalModelSource, LocalModelDto[]>();
    for (const m of data.models)
      map.set(m.source, [...(map.get(m.source) ?? []), m]);
    return [...map.entries()];
  }, [data.models]);
  if (!data.models.length) {
    return (
      <Empty title="No models on this computer yet">
        Conclave looked in its own folder and in Ollama's, LM Studio's, Jan's,
        GPT4All's and the Hugging Face cache. Download one below
      </Empty>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {groups.map(([source, models]) => (
        <section
          key={source}
          className="flex flex-col gap-1"
          aria-label={SOURCE[source] ?? "Found on this computer"}
        >
          <h4 className="m-0 px-2.5 text-xs font-normal text-muted">
            {SOURCE[source] ?? "Found on this computer"}
          </h4>
          <ul className="m-0 flex list-none flex-col p-0">
            {models.map((m) => {
              const id = `pick-${m.id}`;
              const usable =
                !m.problem &&
                !m.id.includes(",") &&
                (m.kind !== "embedding" || selected.has(m.id));
              return (
                <li key={m.id}>
                  <label
                    htmlFor={id}
                    className={cx(
                      "grid min-h-12 grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2.5 py-2 transition-colors duration-150",
                      usable && !disabled
                        ? "cursor-pointer hover:bg-raised"
                        : "opacity-60",
                    )}
                  >
                    <input
                      id={id}
                      type="checkbox"
                      className="h-4 w-4 accent-[var(--accent)]"
                      checked={selected.has(m.id)}
                      disabled={!usable || disabled}
                      onChange={(e) => onToggle(m.id, e.target.checked)}
                    />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate text-sm text-ink">{m.id}</span>
                      <span
                        className={cx(
                          "truncate text-[13px]",
                          m.problem ? "text-bad" : "text-muted",
                        )}
                      >
                        {m.problem ?? describe(m)}
                      </span>
                      {!m.problem && m.warning ? (
                        <span className="text-[13px] text-warn-ink">
                          {m.warning}
                        </span>
                      ) : null}
                    </span>
                    {usable && m.sizeBytes ? (
                      <PlaceMark
                        place={m.fits ?? roughPlace(m.sizeBytes, data.hardware)}
                        className="max-sm:hidden"
                      />
                    ) : null}
                  </label>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

// -------------------------------------------------------------- downloads

function useDownloads(enabled: boolean) {
  return useQuery({
    queryKey: ["local-downloads"],
    queryFn: api.downloads,
    enabled,
    refetchInterval: (q) =>
      q.state.data?.some(
        (d) => d.state === "downloading" || d.state === "verifying",
      )
        ? 1000
        : false,
  });
}

function DownloadRow({ d }: { d: LocalDownloadDto }) {
  const qc = useQueryClient();
  const cancel = useMutation({
    mutationFn: () => api.cancelDownload(d.id),
    onSettled: () =>
      void qc.invalidateQueries({ queryKey: ["local-downloads"] }),
  });
  const pct = d.totalBytes ? (d.downloadedBytes / d.totalBytes) * 100 : 0;
  const left =
    d.bytesPerSecond > 0
      ? Math.round((d.totalBytes - d.downloadedBytes) / d.bytesPerSecond)
      : null;
  return (
    <li className="flex flex-col gap-1.5 py-2.5">
      <div className="flex items-baseline gap-3">
        <span className="min-w-0 flex-1 truncate text-[13px] text-ink">
          {d.file.split("/").pop()}
        </span>
        <span className="font-mono text-xs text-muted tabular-nums">
          {d.state === "verifying"
            ? "Checking the file"
            : d.state === "downloading"
              ? `${bytes(d.downloadedBytes)} of ${bytes(d.totalBytes)}${d.bytesPerSecond ? ` · ${bytes(d.bytesPerSecond)}/s` : ""}${left !== null ? ` · ${left > 90 ? `${Math.round(left / 60)} min` : `${left} s`} left` : ""}`
              : bytes(d.totalBytes)}
        </span>
        {d.state === "downloading" || d.state === "verifying" ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={cancel.isPending}
            onClick={() => cancel.mutate()}
          >
            Cancel
          </Button>
        ) : (
          <button
            type="button"
            className="text-xs text-muted hover:text-ink"
            onClick={() => cancel.mutate()}
            aria-label={`Clear ${d.file} from the list`}
          >
            Clear
          </button>
        )}
      </div>
      {d.state === "downloading" ? <Progress value={pct} /> : null}
      {d.state === "done" ? (
        <span className="text-xs text-good">
          Downloaded{d.modelId ? ` as ${d.modelId}` : ""}
          <span className="text-muted">
            {d.verified
              ? ", checksum verified"
              : ". Hugging Face listed no checksum to check it against"}
          </span>
        </span>
      ) : null}
      {d.state === "failed" ? (
        <span className="text-xs text-bad" title={d.error ?? undefined}>
          Stopped: {plainLine(d.error)}
        </span>
      ) : null}
      {d.state === "cancelled" ? (
        <span className="text-xs text-muted">Cancelled. Nothing was kept</span>
      ) : null}
    </li>
  );
}

/**
 * Search Hugging Face for GGUF models, pick a file, download it. Calls
 * onDownloaded once for each download that finishes while this is open.
 */
export function HubBrowser({
  hw,
  onDownloaded,
}: {
  hw: LocalHardwareDto;
  onDownloaded?: (modelId: string) => void;
}) {
  const qc = useQueryClient();
  const [q, setQ] = useKept("local-models:search", "");
  const [query, setQuery] = useState(q.trim());
  const [repo, setRepo] = useState<string | null>(null);
  useEffect(() => {
    const t = window.setTimeout(() => setQuery(q), 350);
    return () => window.clearTimeout(t);
  }, [q]);
  const search = useQuery({
    queryKey: ["hub", query],
    queryFn: () => api.hubSearch(query),
    enabled: !repo && !!query.trim(),
    staleTime: 60_000,
  });
  const suggestions = useQuery({
    queryKey: ["hub-suggestions"],
    queryFn: api.hubSuggestions,
    enabled: !repo && !query.trim(),
    staleTime: 3_600_000,
  });
  const detail = useQuery({
    queryKey: ["hub-repo", repo],
    queryFn: () => api.hubRepo(repo!),
    enabled: !!repo,
    staleTime: 60_000,
  });
  const downloads = useDownloads(true);
  const seen = useRef(new Set<string>());
  useEffect(() => {
    for (const d of downloads.data ?? []) {
      if (d.state === "done" && d.modelId && !seen.current.has(d.id)) {
        seen.current.add(d.id);
        onDownloaded?.(d.modelId);
        void qc.invalidateQueries({ queryKey: ["local-models"] });
        void qc.invalidateQueries({ queryKey: ["hub-repo"] });
      }
    }
  }, [downloads.data, onDownloaded, qc]);
  // Downloads already finished before this opened are not new.
  useEffect(() => {
    if (downloads.data && seen.current.size === 0)
      for (const d of downloads.data)
        if (d.state !== "downloading") seen.current.add(d.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [downloads.isSuccess]);
  const start = useMutation({
    mutationFn: (file: string) => api.startDownload(repo!, file),
    onSuccess: () =>
      void qc.invalidateQueries({ queryKey: ["local-downloads"] }),
  });

  return (
    <div className="flex flex-col gap-3">
      {downloads.data?.length ? (
        <ul
          className="m-0 flex list-none flex-col divide-y divide-line-soft rounded-lg border border-line px-3"
          aria-label="Downloads"
        >
          {downloads.data.map((d) => (
            <DownloadRow key={d.id} d={d} />
          ))}
        </ul>
      ) : null}
      {repo ? (
        <div className="flex flex-col gap-3">
          <button
            type="button"
            onClick={() => setRepo(null)}
            className="-ml-1.5 flex h-8 items-center gap-1 self-start rounded-lg px-1.5 text-[13px] text-ink-2 transition-colors hover:bg-raised hover:text-ink"
          >
            <Icon d={BACK} />
            All models
          </button>
          {detail.isLoading ? (
            <p className="m-0 text-[13px] text-muted">
              Reading the files of {repo}
            </p>
          ) : null}
          <ErrorNote error={detail.error ?? start.error} />
          {detail.data ? (
            <>
              <div className="flex flex-col gap-1">
                <span className="flex items-center gap-2 text-sm text-ink">
                  {detail.data.name}
                  <a
                    href={`https://huggingface.co/${detail.data.repo}`}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 text-[13px] text-accent-ink hover:underline"
                  >
                    {detail.data.author}
                    <Icon d={LINK} size={12} />
                  </a>
                </span>
                <span className="text-[13px] text-muted">
                  {[
                    detail.data.architecture,
                    detail.data.contextSize
                      ? `${tokens(detail.data.contextSize)} context`
                      : null,
                    `${count(detail.data.downloads)} downloads last month`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              {detail.data.warning ? (
                <p className="m-0 text-[13px] text-warn-ink">
                  {detail.data.warning}
                </p>
              ) : null}
              {detail.data.gated ? (
                <p className="m-0 text-[13px] text-warn-ink">
                  Its publisher asks for a sign-in before downloading, which
                  Conclave does not do. Pick another repository
                </p>
              ) : null}
              <ul
                className="m-0 flex list-none flex-col p-0"
                aria-label="Files"
              >
                {detail.data.files.map((f: HubFileDto) => {
                  const running = downloads.data?.some(
                    (d) =>
                      d.repo === repo &&
                      d.file === f.file &&
                      d.state === "downloading",
                  );
                  return (
                    <li
                      key={f.file}
                      className="grid min-h-11 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 rounded-lg px-2.5 py-1.5 hover:bg-raised"
                    >
                      <span className="flex min-w-0 flex-col">
                        <span className="flex items-center gap-2 text-[13px] text-ink">
                          <span className="font-mono">
                            {f.quantization ?? f.file}
                          </span>
                          {f.file === detail.data.recommended ? (
                            <span className="text-xs text-accent-ink">
                              Recommended
                            </span>
                          ) : null}
                        </span>
                        <span className="truncate font-mono text-xs text-muted">
                          {bytes(f.sizeBytes)}
                          {f.parts > 1 ? ` · ${f.parts} parts` : ""}
                          {f.partList.every((p) => p.sha256)
                            ? " · checksum listed"
                            : ""}
                        </span>
                      </span>
                      <PlaceMark place={f.fits} className="max-sm:hidden" />
                      {f.downloaded ? (
                        <span className="w-[104px] text-right text-xs text-muted">
                          On this computer
                        </span>
                      ) : (
                        <Button
                          size="sm"
                          className="w-[104px]"
                          variant={
                            f.file === detail.data.recommended
                              ? "primary"
                              : "secondary"
                          }
                          disabled={
                            detail.data.gated ||
                            f.fits === "too-large" ||
                            running ||
                            start.isPending
                          }
                          onClick={() => start.mutate(f.file)}
                        >
                          {running ? "Downloading" : "Download"}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
              {!detail.data.files.length ? (
                <p className="m-0 text-[13px] text-muted">
                  This repository has no GGUF files Conclave can run
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      ) : (
        <>
          <label className="relative block">
            <span className="sr-only">Search Hugging Face</span>
            <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted">
              <Icon d={SEARCH} />
            </span>
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search Hugging Face, e.g. qwen, llama, gemma, mistral"
              className="pl-9"
            />
          </label>
          <ErrorNote error={search.error} />
          {search.isLoading ? (
            <p className="m-0 text-[13px] text-muted">Searching</p>
          ) : null}
          <ul
            className="m-0 flex list-none flex-col p-0"
            aria-label="Models on Hugging Face"
          >
            {(search.data ?? []).map((m: HubModelDto) => (
              <li key={m.repo}>
                <button
                  type="button"
                  onClick={() => setRepo(m.repo)}
                  className="grid min-h-12 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors duration-150 hover:bg-raised"
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate text-sm text-ink">{m.name}</span>
                    <span className="truncate text-[13px] text-muted">
                      {[
                        m.author,
                        m.kind !== "chat" ? KIND[m.kind] : null,
                        m.estimatedBytes
                          ? `about ${bytes(m.estimatedBytes)} at Q4_K_M`
                          : null,
                        m.gated ? "asks for a sign-in" : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    {m.warning ? (
                      <span className="text-[13px] text-warn-ink">
                        {m.warning}
                      </span>
                    ) : m.fits ? (
                      <PlaceMark place={m.fits} />
                    ) : null}
                  </span>
                  <span className="flex flex-col items-end font-mono text-xs text-muted">
                    <span className="flex items-center gap-1">
                      <Icon d={DOWNLOAD} size={12} />
                      {count(m.downloads)}
                    </span>
                    <span>{m.updatedAt ? ago(m.updatedAt) : ""}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {search.data && !search.data.length ? (
            <p className="m-0 text-[13px] text-muted">
              No GGUF models match “{query}”
            </p>
          ) : null}
          {!query.trim() ? (
            <Suggestions
              data={suggestions.data}
              loading={suggestions.isLoading}
              error={suggestions.error}
              onPick={setRepo}
            />
          ) : null}
          <p className="m-0 text-xs text-muted">
            Files go to <span className="font-mono">{hw.modelsDir}</span>,
            pinned to the repository's current commit and checked against its
            checksums.{" "}
            <span className="font-mono tabular-nums">
              {bytes(hw.disk.usedBytes)} of {bytes(hw.disk.quotaBytes)}
            </span>{" "}
            allowed for models is in use,{" "}
            <span className="font-mono tabular-nums">
              {bytes(hw.disk.freeBytes)}
            </span>{" "}
            free on the disk. Most people run Q4_K_M: close to full quality at a
            third of the size
          </p>
        </>
      )}
    </div>
  );
}

/** Models picked for this machine by what they are for, and popular ones that will not run here. */
function Suggestions({
  data,
  loading,
  error,
  onPick,
}: {
  data: HubSuggestionsDto | undefined;
  loading: boolean;
  error: unknown;
  onPick: (repo: string) => void;
}) {
  if (loading)
    return (
      <p className="m-0 text-[13px] text-muted">
        Picking models for this computer
      </p>
    );
  if (error) return <ErrorNote error={error} />;
  if (!data) return null;
  const row = (m: HubSuggestionsDto["wontRun"][number], warn = false) => (
    <li key={m.repo}>
      <button
        type="button"
        onClick={() => onPick(m.repo)}
        className="grid min-h-11 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2.5 py-1.5 text-left transition-colors duration-150 hover:bg-raised"
      >
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-sm text-ink">{m.name}</span>
          <span
            className={cx(
              "truncate text-[13px]",
              warn ? "text-warn-ink" : "text-muted",
            )}
          >
            {m.reason}
          </span>
        </span>
        <span className="font-mono text-xs text-muted">{m.author}</span>
      </button>
    </li>
  );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h4 className="m-0 text-sm font-medium text-ink">
          Suggested for this computer
        </h4>
        <p className="m-0 text-[13px] text-muted">
          {data.summary.replace(/\.$/, "")}
        </p>
      </div>
      {data.groups.map((g) => (
        <section
          key={g.kind}
          className="flex flex-col gap-1"
          aria-label={g.label}
        >
          <h5 className="m-0 px-2.5 text-xs font-normal text-muted">
            {g.label}
          </h5>
          <ul className="m-0 flex list-none flex-col p-0">
            {g.models.map((m) => row(m))}
          </ul>
        </section>
      ))}
      {data.wontRun.length ? (
        <Fold
          title="Popular models that will not suit this computer"
          summary={`${data.wontRun.length} models, with the reason`}
        >
          <ul className="m-0 flex list-none flex-col p-0 pb-2">
            {data.wontRun.map((m) => row(m, true))}
          </ul>
        </Fold>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------- connecting

/** The catalogue's form for Local models: pick from this machine's models, or download some. */
export function LocalModelsConnect({
  name,
  onName,
  selected,
  onSelected,
}: {
  name: string;
  onName: (v: string) => void;
  selected: Set<string>;
  onSelected: (next: Set<string>) => void;
}) {
  const models = useLocalModels();
  const latest = useRef(selected);
  latest.current = selected;
  const toggle = (id: string, on: boolean) => {
    const n = new Set(latest.current);
    if (on) n.add(id);
    else n.delete(id);
    onSelected(n);
  };
  return (
    <>
      <Field
        label="Name"
        htmlFor="plugin-name"
        help="How it shows in Connections and when you pick a model for a role"
      >
        <Input
          id="plugin-name"
          value={name}
          onChange={(e) => onName(e.target.value)}
          maxLength={120}
          required
        />
      </Field>
      <ErrorNote error={models.error} />
      {models.data ? (
        <>
          <EngineNote hw={models.data.hardware} />
          <div className="flex flex-col gap-2">
            <div className="flex items-baseline gap-2">
              <h4 className="m-0 flex-1 text-sm font-medium text-ink">
                Models on this computer
              </h4>
              <span className="font-mono text-xs text-muted">
                {selected.size} picked
              </span>
            </div>
            <p className="m-0 text-[13px] text-muted">
              Pick the ones this connection offers. Each becomes a model any
              role can use, in any step of any workflow
            </p>
            <ModelChecklist
              data={models.data}
              selected={selected}
              onToggle={toggle}
            />
          </div>
          <Fold
            title="Download a model"
            summary="From Hugging Face, sized for this machine"
            defaultOpen={!models.data.models.length}
          >
            <div className="pb-2">
              <HubBrowser
                hw={models.data.hardware}
                onDownloaded={(id) => toggle(id, true)}
              />
            </div>
          </Fold>
        </>
      ) : models.isLoading ? (
        <p className="m-0 text-[13px] text-muted">
          Looking for models on this computer
        </p>
      ) : null}
    </>
  );
}

// --------------------------------------------------------------- settings

const CONTEXT_STEPS = [
  512, 1024, 2048, 4096, 6144, 8192, 12288, 16384, 24576, 32768, 49152, 65536,
  98304, 131072, 196608, 262144, 393216, 524288, 786432, 1048576,
];
const ANSWER_STEPS = [
  128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536,
];
const KEEP_STEPS = [0, 1, 2, 5, 10, 15, 30, 60, 120, 240, 480, 1440];
const THINK_STEPS = [0, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768];
const BATCH_STEPS = [32, 64, 128, 256, 512, 1024, 2048, 4096];
const QUEUE_STEPS = [0, 1, 2, 4, 8, 16, 32, 64, 128];

const stepsUpTo = (steps: number[], top: number) => {
  const list = steps.filter((s) => s < top);
  return [...list, top];
};
const nearest = (steps: number[], v: number) =>
  steps.reduce(
    (best, s, i) => (Math.abs(s - v) < Math.abs(steps[best]! - v) ? i : best),
    0,
  );
const minutes = (m: number) =>
  m === 0
    ? "Unload at once"
    : m < 60
      ? `${m} min`
      : m < 1440
        ? `${m / 60} h`
        : "1 day";
const ms = (n: number) =>
  n >= 10_000
    ? `${Math.round(n / 1000)} s`
    : n >= 1000
      ? `${(n / 1000).toFixed(1)} s`
      : `${n} ms`;

const MODE_HINT: Record<LocalFitMode, string> = {
  performance:
    "As much on the GPU as fits, a larger context and bigger batches. Leaves little memory for other programs",
  balanced: "Fast, with room left for other programs",
  memory:
    "Counts only the memory free now, with a smaller context and batches. Slower, but loads where the others will not",
};

/** One benchmark in a line of figures. */
function BenchLine({ b }: { b: LocalBenchmarkDto }) {
  return (
    <p className="m-0 font-mono text-xs text-muted tabular-nums">
      Loads in {ms(b.loadMs)} · first word after {ms(b.firstTokenMs)}
      {b.promptTokensPerSecond !== null
        ? ` · reads ${b.promptTokensPerSecond} tokens/s`
        : ""}{" "}
      · writes {b.tokensPerSecond} tokens/s · {b.gpuLayers} of {b.layers} layers
      on the GPU, {tokens(b.contextSize)} context · tested {ago(b.at)}
    </p>
  );
}

/**
 * A model's settings, as sliders whose ranges come from the model and this machine, in three groups:
 * loading (a change reloads the model), answers (the next call uses them) and how long it stays.
 */
function SettingsEditor({
  conn,
  model,
  hw,
  setup,
  canEdit,
}: {
  conn: ConnectionDto;
  model: LocalModelDto;
  hw: LocalHardwareDto;
  setup: LocalSetupDto;
  canEdit: boolean;
}) {
  const qc = useQueryClient();
  const saved = setup.settings[model.id] ?? {};
  const base = setup.settings["*"] ?? {};
  const [draft, setDraft] = useState<LocalModelSettings>(saved);
  useEffect(() => setDraft(setup.settings[model.id] ?? {}), [model.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [debounced, setDebounced] = useState(draft);
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(draft), 200);
    return () => window.clearTimeout(t);
  }, [draft]);
  const effective = { ...base, ...debounced };
  const fit = useQuery({
    queryKey: ["local-fit", model.id, effective],
    queryFn: () => api.localFit(model.id, effective),
    placeholderData: (prev) => prev,
  });
  const benchmarks = useQuery({
    queryKey: ["local-benchmarks"],
    queryFn: api.localBenchmarks,
  });
  const save = useMutation({
    mutationFn: () =>
      api.updateConnection(conn.id, {
        values: {
          settings: JSON.stringify({ ...setup.settings, [model.id]: draft }),
        },
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["connections"] }),
  });
  const warm = useMutation({
    mutationFn: () => api.warmLocalModel(model.id, { ...base, ...draft }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["local-running"] }),
  });
  const bench = useMutation({
    mutationFn: () => api.benchmarkLocalModel(model.id, { ...base, ...draft }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["local-benchmarks"] });
      void qc.invalidateQueries({ queryKey: ["local-running"] });
    },
  });
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const reloads = LOAD_SETTINGS.some((k) => draft[k] !== saved[k]);
  const set = <K extends keyof LocalModelSettings>(
    k: K,
    v: LocalModelSettings[K] | undefined,
  ) =>
    setDraft((d) => {
      const n = { ...d };
      if (v === undefined) delete n[k];
      else n[k] = v;
      return n;
    });
  const f = fit.data;
  if (!f)
    return fit.error ? (
      <ErrorNote error={fit.error} />
    ) : (
      <p className="m-0 text-[13px] text-muted">Reading {model.id}</p>
    );
  const s = f.settings;
  const ctxSteps = stepsUpTo(CONTEXT_STEPS, f.trainContextSize);
  const ctxIndex = nearest(ctxSteps, s.contextSize);
  const fitIndex = ctxSteps.reduce(
    (best, v, i) => (v <= f.maxContextSize ? i : best),
    0,
  );
  const tooBig =
    s.contextSize > f.maxContextSize || f.placement === "too-large";
  const id = (k: string) => `ls-${k}`;
  const place = PLACE[f.placement];
  const last =
    bench.data ?? benchmarks.data?.find((b) => b.modelId === model.id);
  const gpuOn = !!hw.gpu && s.device !== "cpu";

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h3 className="m-0 truncate text-base font-medium text-ink">
          {model.id}
        </h3>
        <p className="m-0 text-[13px] text-muted">
          {model.name !== model.id ? `${model.name} · ` : ""}
          {describe(model)}
        </p>
        {model.warning ? (
          <p className="m-0 text-[13px] text-warn-ink">
            {model.warning.replace(/\.$/, "")}
          </p>
        ) : null}
        {model.origin ? (
          <p className="m-0 font-mono text-xs text-muted">
            {model.origin.repo}
            {model.origin.revision
              ? ` @ ${model.origin.revision.slice(0, 7)}`
              : ""}{" "}
            ·{" "}
            {model.origin.verified ? "checksum verified" : "no checksum listed"}{" "}
            · downloaded {ago(model.origin.downloadedAt)}
          </p>
        ) : null}
      </div>

      <section
        className="flex flex-col gap-3 rounded-xl border border-line p-4"
        aria-label="Loading"
      >
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <h4 className="m-0 flex-1 text-sm font-medium text-ink">Loading</h4>
            <span
              className={cx(
                "inline-flex items-center gap-1.5 text-[13px]",
                place.tone,
              )}
            >
              <StatusGlyph glyph={place.glyph} size={14} />
              <span className="text-ink-2">
                {f.placement === "too-large"
                  ? "Will not fit at these settings"
                  : f.placement === "gpu"
                    ? `All ${f.layers} layers on the GPU`
                    : f.placement === "split"
                      ? `${f.gpuLayers} of ${f.layers} layers on the GPU`
                      : "On the CPU"}
              </span>
            </span>
          </div>
          <span className="text-xs text-muted">
            A change here reloads the model on its next call
          </span>
        </div>
        <Field
          label="Run on"
          htmlFor={id("device")}
          help={
            !hw.gpu
              ? "The engine found no GPU it can use here, so models run on the CPU"
              : s.device === "cpu"
                ? "Keeps the GPU free for other programs. Much slower"
                : s.device === "gpu"
                  ? "Puts as much on the GPU as fits, whatever the mode"
                  : "The mode decides how much goes on the GPU"
          }
        >
          <Segmented
            label="Run on"
            value={s.device}
            disabled={!canEdit}
            onChange={(v: LocalDevice) =>
              set("device", v === "auto" ? undefined : v)
            }
            options={[
              {
                value: "auto",
                label: "Automatic",
                icon: <AutoIcon size={14} />,
              },
              {
                value: "gpu",
                label: "GPU",
                icon: <GpuIcon size={14} />,
                disabled: !hw.gpu,
                title: hw.gpu ? undefined : "No GPU the engine can use here",
              },
              { value: "cpu", label: "CPU", icon: <CpuIcon size={14} /> },
            ]}
          />
        </Field>
        <Field label="Mode" htmlFor={id("mode")} help={MODE_HINT[s.fitMode]}>
          <Segmented
            label="Mode"
            value={s.fitMode}
            disabled={!canEdit}
            onChange={(v: LocalFitMode) =>
              set("fitMode", v === "balanced" ? undefined : v)
            }
            options={[
              { value: "performance", label: "Maximum performance" },
              { value: "balanced", label: "Balanced" },
              { value: "memory", label: "Memory saver" },
            ]}
          />
        </Field>
        <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
          {hw.gpu ? (
            <div className="flex flex-col gap-1.5">
              <span className="flex justify-between text-xs text-muted">
                GPU memory
                <span className="font-mono tabular-nums">
                  {bytes(f.vramBytes)} of {bytes(hw.vramTotal)}
                </span>
              </span>
              <Meter
                used={f.vramBytes + f.heldVramBytes}
                of={hw.vramTotal || 1}
              />
            </div>
          ) : null}
          <div className="flex flex-col gap-1.5">
            <span className="flex justify-between text-xs text-muted">
              Memory
              <span className="font-mono tabular-nums">
                {bytes(f.ramBytes)} of {bytes(hw.ramTotal)}
              </span>
            </span>
            <Meter used={f.ramBytes + f.heldRamBytes} of={hw.ramTotal} />
          </div>
        </div>
        {f.heldRamBytes || f.heldVramBytes ? (
          <p className="m-0 text-xs text-muted">
            The bars include {bytes(f.heldRamBytes + f.heldVramBytes)} other
            loaded models hold. Estimates; the real use shows once it loads
          </p>
        ) : null}
        {f.note ? (
          <p
            className={cx(
              "m-0 text-[13px]",
              f.placement === "too-large" ? "text-bad" : "text-ink-2",
            )}
          >
            {f.note.replace(/\.$/, "")}
          </p>
        ) : null}
        <Slider
          id={id("ctx")}
          label="Context length"
          value={ctxIndex}
          min={0}
          max={ctxSteps.length - 1}
          onChange={(i) => set("contextSize", ctxSteps[i])}
          format={(i) => `${tokens(ctxSteps[i]!)} tokens`}
          mark={fitIndex < ctxSteps.length - 1 ? fitIndex : undefined}
          markLabel={`Fits up to ${tokens(f.maxContextSize)} here`}
          warn={tooBig}
          disabled={!canEdit}
          hint={
            tooBig
              ? `This machine fits up to ${tokens(f.maxContextSize)}. Lower it, or the model will not load`
              : `How much text it reads at once: the brief, earlier steps and its answer. Trained for ${tokens(f.trainContextSize)}; fits up to ${tokens(f.maxContextSize)} here`
          }
        />
        {gpuOn ? (
          <div className="flex flex-col gap-2">
            <Slider
              id={id("gpu")}
              label="Layers on the GPU"
              value={s.gpuLayers ?? f.gpuLayers}
              min={0}
              max={f.layers}
              onChange={(v) => set("gpuLayers", v)}
              format={(v) =>
                s.gpuLayers === undefined
                  ? `Auto, ${v} of ${f.layers}`
                  : `${v} of ${f.layers}`
              }
              disabled={!canEdit}
              hint="More layers on the GPU answer faster. Auto puts as many as the mode allows"
            />
            {s.gpuLayers !== undefined && canEdit ? (
              <button
                type="button"
                className="self-start text-xs text-accent-ink hover:underline"
                onClick={() => set("gpuLayers", undefined)}
              >
                Back to auto
              </button>
            ) : null}
          </div>
        ) : null}
        <Slider
          id={id("par")}
          label="Calls at once"
          value={s.parallel}
          min={1}
          max={8}
          onChange={(v) => set("parallel", v === 1 ? undefined : v)}
          format={(v) => (v === 1 ? "One at a time" : `${v} at once`)}
          disabled={!canEdit}
          hint="Each holds its own context memory. More lets parallel steps share one loaded model"
        />
        <Fold
          title="More loading settings"
          summary={`Batch ${s.batchSize} · ${s.threads ? `${s.threads} threads` : "all threads"} · flash attention ${s.flashAttention === undefined ? "auto" : s.flashAttention ? "on" : "off"}`}
        >
          <div className="flex flex-col gap-3 pb-3">
            <Slider
              id={id("batch")}
              label="Batch size"
              value={nearest(BATCH_STEPS, s.batchSize)}
              min={0}
              max={BATCH_STEPS.length - 1}
              onChange={(i) => set("batchSize", BATCH_STEPS[i])}
              format={(i) => `${BATCH_STEPS[i]} tokens`}
              disabled={!canEdit}
              hint="Tokens read in one step. Bigger reads long briefs faster and takes more memory"
            />
            <Slider
              id={id("threads")}
              label="CPU threads"
              value={s.threads ?? hw.cpuThreads}
              min={1}
              max={hw.cpuThreads}
              onChange={(v) =>
                set("threads", v === hw.cpuThreads ? undefined : v)
              }
              format={(v) =>
                s.threads === undefined ? `Auto, ${v}` : String(v)
              }
              disabled={!canEdit}
              hint="For the layers on the CPU"
            />
            <Field
              label="Flash attention"
              htmlFor={id("fa")}
              help="Less memory for long contexts, on hardware that supports it"
            >
              <Segmented
                label="Flash attention"
                value={
                  s.flashAttention === undefined
                    ? "auto"
                    : s.flashAttention
                      ? "on"
                      : "off"
                }
                disabled={!canEdit}
                onChange={(v: "auto" | "on" | "off") =>
                  set("flashAttention", v === "auto" ? undefined : v === "on")
                }
                options={[
                  { value: "auto", label: "Automatic" },
                  { value: "on", label: "On" },
                  { value: "off", label: "Off" },
                ]}
              />
            </Field>
          </div>
        </Fold>
      </section>

      <section
        className="flex flex-col gap-3 rounded-xl border border-line p-4"
        aria-label="Answers"
      >
        <div className="flex flex-col gap-0.5">
          <h4 className="m-0 text-sm font-medium text-ink">Answers</h4>
          <span className="text-xs text-muted">
            The next call uses these, without reloading. Profiles change them
            per role
          </span>
        </div>
        <Slider
          id={id("temp")}
          label="Temperature"
          value={s.temperature}
          min={0}
          max={2}
          step={0.05}
          onChange={(v) => set("temperature", v)}
          format={(v) => v.toFixed(2)}
          disabled={!canEdit}
          hint={
            s.temperature <= 0.3
              ? "Focused: the same brief gives much the same answer"
              : s.temperature >= 1.2
                ? "Loose: varied, and more likely to wander"
                : "Balanced between focused and varied"
          }
        />
        <Slider
          id={id("max")}
          label="Longest answer"
          value={nearest(ANSWER_STEPS, s.maxTokens)}
          min={0}
          max={ANSWER_STEPS.length - 1}
          onChange={(i) => set("maxTokens", ANSWER_STEPS[i])}
          format={(i) => `${tokens(ANSWER_STEPS[i]!)} tokens`}
          disabled={!canEdit}
          hint="Reasoning models count their thinking in this too"
        />
        <Slider
          id={id("think")}
          label="Thinking budget"
          value={
            s.thinkingBudget === undefined
              ? THINK_STEPS.length - 1
              : nearest(THINK_STEPS, s.thinkingBudget)
          }
          min={0}
          max={THINK_STEPS.length - 1}
          onChange={(i) =>
            set(
              "thinkingBudget",
              i === THINK_STEPS.length - 1 ? undefined : THINK_STEPS[i],
            )
          }
          format={(i) =>
            i === THINK_STEPS.length - 1 && s.thinkingBudget === undefined
              ? "No limit"
              : THINK_STEPS[i] === 0
                ? "No thinking"
                : `${tokens(THINK_STEPS[i]!)} tokens`
          }
          disabled={!canEdit}
          hint="For reasoning models. Less thinking answers sooner. Unset, a role's effort sets it"
        />
        <Fold
          title="Sampling"
          summary={`Top P ${s.topP} · Top K ${s.topK} · Min P ${s.minP} · repeat ${s.repeatPenalty}`}
        >
          <div className="flex flex-col gap-3 pb-3">
            <Slider
              id={id("topp")}
              label="Top P"
              value={s.topP}
              min={0}
              max={1}
              step={0.01}
              onChange={(v) => set("topP", v)}
              format={(v) => v.toFixed(2)}
              disabled={!canEdit}
              hint="Picks from the likeliest words that add up to this share"
            />
            <Slider
              id={id("topk")}
              label="Top K"
              value={s.topK}
              min={0}
              max={200}
              onChange={(v) => set("topK", v)}
              disabled={!canEdit}
              hint="Picks from this many likeliest words. 0 is no limit"
            />
            <Slider
              id={id("minp")}
              label="Min P"
              value={s.minP}
              min={0}
              max={0.5}
              step={0.01}
              onChange={(v) => set("minP", v)}
              format={(v) => v.toFixed(2)}
              disabled={!canEdit}
              hint="Drops words far less likely than the best one"
            />
            <Slider
              id={id("rep")}
              label="Repeat penalty"
              value={s.repeatPenalty}
              min={0.5}
              max={2}
              step={0.01}
              onChange={(v) => set("repeatPenalty", v)}
              format={(v) => v.toFixed(2)}
              disabled={!canEdit}
              hint="Above 1 discourages repeating itself"
            />
            <Slider
              id={id("repn")}
              label="Repeat window"
              value={s.repeatLastN}
              min={0}
              max={1024}
              step={16}
              onChange={(v) => set("repeatLastN", v)}
              format={(v) => `${v} tokens`}
              disabled={!canEdit}
              hint="How far back the penalty looks"
            />
            <Field
              label="Seed (optional)"
              htmlFor={id("seed")}
              help="The same seed and brief give the same answer. Empty picks a new one each time"
            >
              <Input
                id={id("seed")}
                inputMode="numeric"
                className="w-40 font-mono"
                value={draft.seed ?? ""}
                disabled={!canEdit}
                onChange={(e) => {
                  const v = e.target.value.replace(/\D/g, "");
                  set("seed", v ? Math.min(2 ** 31 - 1, Number(v)) : undefined);
                }}
              />
            </Field>
          </div>
        </Fold>
      </section>

      <section
        className="flex flex-col gap-3 rounded-xl border border-line p-4"
        aria-label="Staying loaded"
      >
        <h4 className="m-0 text-sm font-medium text-ink">Staying loaded</h4>
        <Slider
          id={id("keep")}
          label="Stay loaded after the last call"
          value={nearest(KEEP_STEPS, s.keepAliveMinutes)}
          min={0}
          max={KEEP_STEPS.length - 1}
          onChange={(i) => set("keepAliveMinutes", KEEP_STEPS[i])}
          format={(i) => minutes(KEEP_STEPS[i]!)}
          disabled={!canEdit}
          hint="Loading takes a few seconds; staying loaded holds the memory"
        />
        <Slider
          id={id("queue")}
          label="Calls that may wait"
          value={nearest(QUEUE_STEPS, s.queueLimit)}
          min={0}
          max={QUEUE_STEPS.length - 1}
          onChange={(i) => set("queueLimit", QUEUE_STEPS[i])}
          format={(i) =>
            QUEUE_STEPS[i] === 0
              ? "None, busy means turned away"
              : `${QUEUE_STEPS[i]} waiting`
          }
          disabled={!canEdit}
          hint="Past this, new calls are turned away and their steps retry later"
        />
      </section>

      <section className="flex flex-col gap-2" aria-label="Try it">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={!canEdit || warm.isPending || f.placement === "too-large"}
            onClick={() => warm.mutate()}
          >
            {warm.isPending ? "Loading" : "Load now"}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={
              !canEdit || bench.isPending || f.placement === "too-large"
            }
            onClick={() => bench.mutate()}
          >
            {bench.isPending ? "Testing speed" : "Test speed"}
          </Button>
          <span className="text-xs text-muted">
            {warm.isSuccess
              ? `Loaded in ${ms(warm.data.loadMs)}; the first call starts at once`
              : "Loading now saves the wait on the first call. The speed test writes about 100 tokens"}
          </span>
        </div>
        <ErrorNote error={warm.error ?? bench.error} />
        {last ? <BenchLine b={last} /> : null}
      </section>

      <ErrorNote error={save.error} />
      {canEdit ? (
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            disabled={!Object.keys(draft).length}
            onClick={() => setDraft({})}
          >
            Reset to defaults
          </Button>
          <span className="flex-1 text-xs text-muted">
            {save.isSuccess && !dirty
              ? "Saved. The next call uses these"
              : dirty
                ? reloads
                  ? "Not saved yet. Saving reloads the model on its next call"
                  : "Not saved yet"
                : ""}
          </span>
          <Button
            type="button"
            variant="primary"
            disabled={!dirty || save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending ? "Saving" : "Save settings"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- running

const STEP_LOOK: Record<
  BackendStepState,
  { glyph: "done" | "fail" | "wait" | "off" | "idle"; tone: string; seg: Seg }
> = {
  passed: { glyph: "done", tone: "text-good", seg: "done" },
  failed: { glyph: "fail", tone: "text-bad", seg: "fail" },
  warning: { glyph: "wait", tone: "text-warn-ink", seg: "wait" },
  skipped: { glyph: "off", tone: "text-muted", seg: "todo" },
  pending: { glyph: "idle", tone: "text-muted", seg: "todo" },
};

const BACKEND_ICON: Record<string, (p: { size?: number }) => ReactNode> = {
  cuda: GpuIcon,
  vulkan: VulkanIcon,
  metal: MetalIcon,
  cpu: CpuIcon,
};
const BackendIcon = ({
  backend,
  size = 16,
}: {
  backend: string;
  size?: number;
}) => (BACKEND_ICON[backend] ?? CpuIcon)({ size });

/** The rail of a backend's checks, read like a task's: what passed, where it stopped, then the rest. */
const railFor = (d: BackendDiagnosticDto): Seg[] => {
  const stop = d.steps.findIndex((s) => s.state === "failed");
  return d.steps.map((s, i) =>
    stop >= 0 && i > stop ? "todo" : STEP_LOOK[s.state].seg,
  );
};

/** "NVIDIA GeForce RTX 3070 Laptop GPU" reads as "RTX 3070 Laptop". */
const shortDevice = (name: string) =>
  name
    .replace(/\((R|TM)\)/g, "")
    .replace(/^NVIDIA\s+(GeForce\s+)?/i, "")
    .replace(/\s+GPU$/i, "")
    .replace(/\s+/g, " ")
    .trim();

/** A command to copy, wrapped in full, with a Copy button that says when it worked. */
function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-start gap-1 rounded-lg border border-line bg-raised py-1 pr-1 pl-3">
      <code className="min-w-0 flex-1 py-1.5 font-mono text-xs [overflow-wrap:anywhere] whitespace-pre-wrap text-ink select-all">
        {command}
      </code>
      <button
        type="button"
        aria-label={copied ? "Copied" : "Copy command"}
        title={copied ? "Copied" : "Copy"}
        className={cx(
          "grid h-7 w-7 shrink-0 place-items-center rounded-md transition-colors duration-150 hover:bg-card",
          copied ? "text-good" : "text-muted hover:text-ink",
        )}
        onClick={() =>
          void navigator.clipboard?.writeText(command).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          })
        }
      >
        {copied ? (
          <StatusGlyph glyph="done" size={14} />
        ) : (
          <CopyIcon size={14} />
        )}
      </button>
    </div>
  );
}

/**
 * One backend as a row: its icon, name and device, a step rail of the seven checks, and where it
 * stands. The checks open below; only a failed one says more, with its fix.
 */
function BackendRow({
  d,
  hw,
}: {
  d: BackendDiagnosticDto;
  hw: LocalHardwareDto;
}) {
  const hardwareOk =
    d.steps.find((s) => s.key === "hardware")?.state !== "failed";
  // Open by itself only where something can be done: the hardware is here, the backend does not work.
  const [open, setOpen] = useState(
    !d.available && hardwareOk && d.backend !== "cpu",
  );
  const passed = d.steps.filter((s) => s.state === "passed").length;
  const status = d.inUse
    ? { glyph: "done" as const, tone: "text-accent-ink", word: "In use" }
    : d.available
      ? { glyph: "done" as const, tone: "text-good", word: "Ready" }
      : { glyph: "fail" as const, tone: "text-bad", word: "Unavailable" };
  const reason = d.available ? null : (d.summary.split(": ")[1] ?? null);
  const why = reason ? reason.charAt(0).toUpperCase() + reason.slice(1) : null;
  const sub =
    why ??
    (d.backend === "cpu"
      ? `${hw.cpuThreads} threads`
      : d.devices.map(shortDevice).join(", "));
  const panel = `backend-${d.backend}`;
  return (
    <li className="border-t border-line-soft first:border-t-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen((o) => !o)}
        className="grid min-h-12 w-full grid-cols-[28px_minmax(0,1fr)_auto_auto_14px] items-center gap-3 rounded-lg px-1 py-1.5 text-left transition-colors duration-150 hover:bg-raised max-sm:grid-cols-[28px_minmax(0,1fr)_auto_14px]"
      >
        <span
          className={cx(
            "grid w-7 place-items-center",
            d.inUse ? "text-accent-ink" : "text-ink-2",
            !d.available && "opacity-60",
          )}
        >
          <BackendIcon backend={d.backend} />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="text-[13px] text-ink">{d.name}</span>
          <span
            className={cx(
              "truncate text-xs",
              why ? "text-muted" : "font-mono text-muted",
            )}
          >
            {sub}
          </span>
        </span>
        <span
          className="max-sm:hidden"
          title={`${passed} of ${d.steps.length} checks passed`}
        >
          <StepRail segs={railFor(d)} />
        </span>
        <span
          className={cx(
            "inline-flex items-center gap-1.5 text-xs",
            status.tone,
          )}
        >
          <StatusGlyph glyph={status.glyph} size={14} />
          <span className={d.inUse ? "text-accent-ink" : "text-ink-2"}>
            {status.word}
          </span>
        </span>
        <span className="text-muted">
          <ChevronIcon open={open} />
        </span>
      </button>
      {open ? (
        <ol
          id={panel}
          className="m-0 flex list-none flex-col gap-1.5 p-0 pt-1 pb-3 pl-11"
          aria-label={`${d.name} checks`}
        >
          {d.steps.map((s, i) => {
            // Past the first failure a step only says it could not run: the one above explains why.
            const stop = d.steps.findIndex((x) => x.state === "failed");
            const after = stop >= 0 && i > stop;
            const l = STEP_LOOK[after ? "skipped" : s.state];
            const loud =
              !after && (s.state === "failed" || s.state === "warning");
            return (
              <li key={s.key} className="flex flex-col gap-1.5">
                <div
                  className="grid grid-cols-[14px_minmax(0,1fr)_auto] items-center gap-2 text-[13px]"
                  title={s.detail ?? undefined}
                >
                  <span className={l.tone}>
                    <StatusGlyph glyph={l.glyph} size={14} />
                  </span>
                  <span className={loud ? "text-ink" : "text-ink-2"}>
                    {s.label}
                  </span>
                  <span
                    className={cx(
                      "text-xs",
                      !after && s.state === "failed"
                        ? "text-bad"
                        : !after && s.state === "warning"
                          ? "text-warn-ink"
                          : "text-muted",
                    )}
                  >
                    {s.result}
                  </span>
                </div>
                {loud && s.detail ? (
                  <p className="m-0 pl-[22px] text-xs break-words text-muted">
                    {s.detail}
                  </p>
                ) : null}
                {loud && s.state === "failed" && s.fix ? (
                  <div className="ml-[22px] flex flex-col gap-2 rounded-lg border border-line-soft p-3">
                    <p className="m-0 text-xs text-ink-2">{s.fix.text}</p>
                    {s.fix.command ? (
                      <CopyCommand command={s.fix.command} />
                    ) : null}
                    {s.fix.url ? (
                      <a
                        href={s.fix.url}
                        target="_blank"
                        rel="noreferrer"
                        className="self-start text-xs text-accent-ink hover:underline"
                      >
                        Open {new URL(s.fix.url).hostname.replace(/^www\./, "")}
                      </a>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : null}
    </li>
  );
}

/**
 * The engine: what it runs on, a switch between the backends that started, and each backend as a row
 * with a step rail of its checks, from the hardware up to a real answer.
 */
function EngineSwitch({ hw }: { hw: LocalHardwareDto }) {
  const qc = useQueryClient();
  const canManage = useCan("connection:manage");
  const refresh = (h: LocalHardwareDto) => {
    qc.setQueryData<LocalModelsDto>(["local-models"], (d) =>
      d ? { ...d, hardware: h } : d,
    );
    void qc.invalidateQueries({ queryKey: ["local-models"] });
    void qc.invalidateQueries({ queryKey: ["local-running"] });
  };
  const change = useMutation({
    mutationFn: (b: string) => api.setLocalBackend(b),
    onSuccess: refresh,
  });
  const check = useMutation({
    mutationFn: api.checkLocalBackends,
    onSuccess: refresh,
  });
  const order = ["cuda", "metal", "vulkan", "cpu"];
  const listed = [...(hw.backends.diagnostics ?? [])].sort(
    (a, b) => order.indexOf(a.backend) - order.indexOf(b.backend),
  );
  return (
    <section
      className="flex flex-col gap-3 rounded-xl border border-line p-4"
      aria-label="Engine"
    >
      <div className="flex items-center gap-2">
        <h4 className="m-0 flex-1 text-sm font-medium text-ink">Engine</h4>
        <span className="text-xs text-muted">
          {check.isPending
            ? "Checking"
            : hw.backends.checkedAt
              ? `Checked ${ago(hw.backends.checkedAt)}`
              : "Checking"}
        </span>
        {canManage ? (
          <button
            type="button"
            aria-label="Check every backend again"
            title="Check again, after installing a driver or CUDA"
            disabled={check.isPending}
            onClick={() => check.mutate()}
            className="grid h-7 w-7 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-raised hover:text-ink disabled:opacity-50"
          >
            <RefreshIcon size={14} />
          </button>
        ) : null}
      </div>
      <Segmented
        label="Run on"
        value={hw.backends.preferred}
        disabled={
          !canManage ||
          change.isPending ||
          check.isPending ||
          hw.engine === "off"
        }
        onChange={(b) => change.mutate(b)}
        options={[
          {
            value: "auto",
            label: "Automatic",
            icon: <AutoIcon size={14} />,
            title: "The fastest backend that works here",
          },
          ...listed.map((d) => ({
            value: d.backend,
            label: d.name,
            icon: <BackendIcon backend={d.backend} size={14} />,
            disabled: !d.available && d.backend !== hw.backends.preferred,
            title: d.summary,
          })),
        ]}
      />
      <p className="m-0 text-xs text-muted">
        {change.isPending
          ? "Restarting the engine"
          : "Automatic uses the fastest backend that works. Switching unloads loaded models"}
      </p>
      <ErrorNote error={change.error ?? check.error} />
      {listed.length ? (
        <ul className="m-0 list-none p-0" aria-label="Backends">
          {listed.map((d) => (
            <BackendRow key={d.backend} d={d} hw={hw} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** What is loaded now: memory, speed, health, queue, and Unload. Polls while open. */
export function RunningPanel({ hw }: { hw: LocalHardwareDto }) {
  const qc = useQueryClient();
  const canManage = useCan("connection:manage");
  const running = useQuery({
    queryKey: ["local-running"],
    queryFn: api.localRunning,
    refetchInterval: 2000,
  });
  const unload = useMutation({
    mutationFn: (id: string) => api.unloadLocalModel(id),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["local-running"] }),
  });
  const list = running.data ?? [];
  const vram = list.reduce((n, r) => n + r.vramBytes, 0);
  const ram = list.reduce((n, r) => n + r.ramBytes, 0);
  return (
    <div className="flex flex-col gap-4">
      <EngineNote hw={hw} />
      <EngineSwitch hw={hw} />
      <div className="grid grid-cols-2 gap-4 rounded-xl border border-line p-4 max-sm:grid-cols-1">
        {hw.gpu ? (
          <div className="flex flex-col gap-1.5">
            <span className="flex justify-between text-xs text-muted">
              GPU memory held by models
              <span className="font-mono tabular-nums">
                {bytes(vram)} of {bytes(hw.vramTotal)}
              </span>
            </span>
            <Meter used={vram} of={hw.vramTotal || 1} />
          </div>
        ) : null}
        <div className="flex flex-col gap-1.5">
          <span className="flex justify-between text-xs text-muted">
            Memory held by models
            <span className="font-mono tabular-nums">
              {bytes(ram)} of {bytes(hw.ramTotal)}
            </span>
          </span>
          <Meter used={ram} of={hw.ramTotal} />
        </div>
      </div>
      {list.length ? (
        <ul
          className="m-0 flex list-none flex-col divide-y divide-line-soft rounded-xl border border-line p-0"
          aria-label="Loaded models"
        >
          {list.map((r) => {
            const sick = r.health !== "ok";
            return (
              <li
                key={r.path}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3"
              >
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="flex items-center gap-2 text-sm text-ink">
                    <span
                      className={
                        sick
                          ? "text-bad"
                          : r.busy
                            ? "text-accent-ink"
                            : "text-good"
                      }
                    >
                      <StatusGlyph
                        glyph={sick ? "fail" : r.busy ? "run" : "done"}
                        size={14}
                      />
                    </span>
                    <span className="truncate">{r.modelId}</span>
                    <span className="text-[13px] text-ink-2">
                      {sick
                        ? r.health === "stalled"
                          ? "Stopped responding; the call was stopped"
                          : "Broke; reloads on the next call"
                        : r.busy
                          ? `${r.active > 1 ? `Answering ${r.active} calls` : "Answering"}${r.queued ? `, ${r.queued} waiting` : ""}`
                          : r.unloadsAt
                            ? `Idle, unloads ${until(r.unloadsAt)}`
                            : "Idle"}
                    </span>
                  </span>
                  <span className="font-mono text-xs text-muted tabular-nums">
                    {tokens(r.contextSize)} context
                    {r.parallel > 1 ? ` × ${r.parallel}` : ""} · {r.gpuLayers}{" "}
                    GPU layers · {bytes(r.vramBytes + r.ramBytes)} · loaded in{" "}
                    {ms(r.loadMs)} ·{" "}
                    {r.tokensPerSecond !== null
                      ? `${r.tokensPerSecond} tokens/s`
                      : "no calls yet"}
                    {r.firstTokenMs !== null
                      ? ` · first word after ${ms(r.firstTokenMs)}`
                      : ""}{" "}
                    · {r.calls} {r.calls === 1 ? "call" : "calls"},{" "}
                    {count(r.inputTokens + r.outputTokens)} tokens since loaded
                  </span>
                  {sick && r.lastError ? (
                    <span className="text-xs text-bad">{r.lastError}</span>
                  ) : null}
                </span>
                {canManage ? (
                  <Button
                    size="sm"
                    disabled={unload.isPending}
                    onClick={() => unload.mutate(r.modelId)}
                  >
                    Unload
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <Empty title="Nothing loaded">
          Models load on their first call, or with Load now in their settings,
          and unload when they have been idle for their set time
        </Empty>
      )}
    </div>
  );
}

const until = (iso: string) => {
  const s = Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 1000));
  return s < 60 ? `in ${s} s` : `in ${Math.round(s / 60)} min`;
};

// --------------------------------------------------------- profiles setup

const parse = (v: unknown): Record<string, unknown> => {
  try {
    const p = JSON.parse(String(v || "{}")) as unknown;
    return p && typeof p === "object" && !Array.isArray(p)
      ? (p as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
};

/** Read the whole setup from a connection: models, settings, profiles, aliases and routing. */
export function localConfig(c: ConnectionDto): LocalSetupDto {
  const models = String(c.config.models ?? "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  const routing = parse(c.config.routing) as LocalSetupDto["routing"];
  return {
    models,
    settings: parse(c.config.settings) as LocalSetupDto["settings"],
    profiles: parse(c.config.profiles) as LocalSetupDto["profiles"],
    aliases: parse(c.config.aliases) as LocalSetupDto["aliases"],
    routing: { ...routing, enabled: routing.enabled === true },
  };
}

const PRESETS: Record<string, LocalGenerationSettings> = {
  Precise: { temperature: 0.2, topP: 0.9 },
  Balanced: { temperature: 0.7, topP: 0.9 },
  Creative: { temperature: 1.1, topP: 0.95 },
};
const NAME = /^[A-Za-z0-9][A-Za-z0-9 ._:-]{0,47}$/;
const TASKS: { key: "coding" | "reasoning" | "chat"; label: string }[] = [
  { key: "coding", label: "Code" },
  { key: "reasoning", label: "Reasoning and planning" },
  { key: "chat", label: "Writing and everything else" },
];

/**
 * Profiles (saved answer settings), aliases (a friendly name for a model with a profile, so two roles
 * can share one loaded model with different settings), the Automatic model's routing, and moving the
 * whole setup between machines as a file.
 */
function SetupPanel({
  conn,
  setup,
  canEdit,
}: {
  conn: ConnectionDto;
  setup: LocalSetupDto;
  canEdit: boolean;
}) {
  const qc = useQueryClient();
  const [profiles, setProfiles] = useState(setup.profiles);
  const [aliases, setAliases] = useState(
    Object.entries(setup.aliases).map(([name, a]) => ({
      name,
      model: a.model,
      profile: a.profile ?? "",
    })),
  );
  const [routing, setRouting] = useState(setup.routing);
  const [newProfile, setNewProfile] = useState("");
  const [imported, setImported] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const badAlias = aliases.find(
    (a) =>
      !NAME.test(a.name) || a.name === "auto" || setup.models.includes(a.name),
  );
  const dupAlias = new Set(aliases.map((a) => a.name)).size !== aliases.length;
  const values = () => ({
    profiles: JSON.stringify(profiles),
    aliases: JSON.stringify(
      Object.fromEntries(
        aliases.map((a) => [
          a.name,
          { model: a.model, ...(a.profile ? { profile: a.profile } : {}) },
        ]),
      ),
    ),
    routing: JSON.stringify(routing),
  });
  const save = useMutation({
    mutationFn: (v: Record<string, string>) =>
      api.updateConnection(conn.id, { values: v }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["connections"] });
      void qc.invalidateQueries({ queryKey: ["model-list", conn.id] });
    },
  });
  const dirty =
    JSON.stringify(values()) !==
    JSON.stringify({
      profiles: JSON.stringify(setup.profiles),
      aliases: JSON.stringify(setup.aliases),
      routing: JSON.stringify(setup.routing),
    });
  const targets = [...setup.models, ...aliases.map((a) => a.name)];

  const exportFile = () => {
    const blob = new Blob(
      [
        JSON.stringify(
          { kind: "conclave-local-models", version: 1, ...setup },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${conn.name.replace(/[^\w.-]+/g, "-").toLowerCase() || "local-models"}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const importFile = async (file: File) => {
    setImported(null);
    if (file.size > 512 * 1024)
      throw new Error("That file is too large to be a setup");
    const raw = JSON.parse(await file.text()) as Partial<LocalSetupDto> & {
      kind?: string;
    };
    if (raw.kind !== "conclave-local-models")
      throw new Error(
        "That file is not a Local models setup exported from Conclave",
      );
    const v: Record<string, string> = {};
    if (Array.isArray(raw.models))
      v.models = raw.models.filter((m) => typeof m === "string").join(",");
    for (const k of ["settings", "profiles", "aliases", "routing"] as const)
      if (raw[k] && typeof raw[k] === "object") v[k] = JSON.stringify(raw[k]);
    await save.mutateAsync(v);
    const missing = (raw.models ?? []).filter((m) => !setup.models.includes(m));
    setImported(
      missing.length
        ? `Imported. Not chosen here before: ${missing.join(", ")}; models not on this computer show in red under Settings`
        : "Imported",
    );
  };
  const imp = useMutation({ mutationFn: importFile });

  return (
    <div className="flex flex-col gap-5">
      <section
        className="flex flex-col gap-3 rounded-xl border border-line p-4"
        aria-label="Profiles"
      >
        <div className="flex flex-col gap-0.5">
          <h4 className="m-0 text-sm font-medium text-ink">Profiles</h4>
          <span className="text-xs text-muted">
            Saved answer settings. They never reload a model, so roles can share
            one loaded model with different settings
          </span>
        </div>
        {Object.entries(profiles).map(([name, p]) => (
          <div
            key={name}
            className="flex flex-col gap-2 rounded-lg border border-line-soft p-3"
          >
            <div className="flex items-center gap-2">
              <span className="flex-1 text-[13px] text-ink">{name}</span>
              {canEdit ? (
                <button
                  type="button"
                  className="text-xs text-bad hover:underline"
                  onClick={() =>
                    setProfiles(({ [name]: _gone, ...rest }) => rest)
                  }
                >
                  Delete
                </button>
              ) : null}
            </div>
            <Slider
              id={`pf-${name}-t`}
              label="Temperature"
              value={p.temperature ?? 0.8}
              min={0}
              max={2}
              step={0.05}
              format={(v) => v.toFixed(2)}
              disabled={!canEdit}
              onChange={(v) =>
                setProfiles((all) => ({
                  ...all,
                  [name]: { ...all[name], temperature: v },
                }))
              }
            />
            <Slider
              id={`pf-${name}-p`}
              label="Top P"
              value={p.topP ?? 0.9}
              min={0}
              max={1}
              step={0.01}
              format={(v) => v.toFixed(2)}
              disabled={!canEdit}
              onChange={(v) =>
                setProfiles((all) => ({
                  ...all,
                  [name]: { ...all[name], topP: v },
                }))
              }
            />
            <Slider
              id={`pf-${name}-m`}
              label="Longest answer"
              value={nearest(ANSWER_STEPS, p.maxTokens ?? 4096)}
              min={0}
              max={ANSWER_STEPS.length - 1}
              format={(i) => `${tokens(ANSWER_STEPS[i]!)} tokens`}
              disabled={!canEdit}
              onChange={(i) =>
                setProfiles((all) => ({
                  ...all,
                  [name]: { ...all[name], maxTokens: ANSWER_STEPS[i] },
                }))
              }
            />
            <Slider
              id={`pf-${name}-k`}
              label="Thinking budget"
              value={
                p.thinkingBudget === undefined
                  ? THINK_STEPS.length - 1
                  : nearest(THINK_STEPS, p.thinkingBudget)
              }
              min={0}
              max={THINK_STEPS.length - 1}
              format={(i) =>
                i === THINK_STEPS.length - 1 && p.thinkingBudget === undefined
                  ? "The model's own"
                  : THINK_STEPS[i] === 0
                    ? "No thinking"
                    : `${tokens(THINK_STEPS[i]!)} tokens`
              }
              disabled={!canEdit}
              onChange={(i) =>
                setProfiles((all) => {
                  const { thinkingBudget: _t, ...rest } = all[name] ?? {};
                  return {
                    ...all,
                    [name]:
                      i === THINK_STEPS.length - 1
                        ? rest
                        : { ...rest, thinkingBudget: THINK_STEPS[i] },
                  };
                })
              }
            />
          </div>
        ))}
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            {Object.keys(PRESETS)
              .filter((n) => !profiles[n])
              .map((n) => (
                <Button
                  key={n}
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setProfiles((all) => ({ ...all, [n]: PRESETS[n]! }))
                  }
                >
                  Add {n}
                </Button>
              ))}
            <label className="sr-only" htmlFor="pf-new">
              New profile name
            </label>
            <Input
              id="pf-new"
              value={newProfile}
              onChange={(e) => setNewProfile(e.target.value)}
              placeholder="Or name your own"
              className="h-8 w-44"
              maxLength={48}
            />
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={
                !NAME.test(newProfile.trim()) || !!profiles[newProfile.trim()]
              }
              onClick={() => {
                setProfiles((all) => ({
                  ...all,
                  [newProfile.trim()]: { temperature: 0.8 },
                }));
                setNewProfile("");
              }}
            >
              Add
            </Button>
          </div>
        ) : null}
      </section>

      <section
        className="flex flex-col gap-3 rounded-xl border border-line p-4"
        aria-label="Aliases"
      >
        <div className="flex flex-col gap-0.5">
          <h4 className="m-0 text-sm font-medium text-ink">Aliases</h4>
          <span className="text-xs text-muted">
            A friendly name for a model and a profile. Roles pick it like a
            model; point it at another model later and every role follows
          </span>
        </div>
        {aliases.map((a, i) => (
          <div
            key={i}
            className="flex flex-col gap-2 rounded-lg border border-line-soft p-3"
          >
            <div className="flex items-center gap-2">
              <label className="sr-only" htmlFor={`al-${i}`}>
                Alias name
              </label>
              <Input
                id={`al-${i}`}
                value={a.name}
                disabled={!canEdit}
                maxLength={48}
                className="h-8 w-56 font-mono"
                onChange={(e) =>
                  setAliases((all) =>
                    all.map((x, j) =>
                      j === i ? { ...x, name: e.target.value } : x,
                    ),
                  )
                }
              />
              <span className="flex-1" />
              {canEdit ? (
                <button
                  type="button"
                  className="text-xs text-bad hover:underline"
                  onClick={() =>
                    setAliases((all) => all.filter((_, j) => j !== i))
                  }
                >
                  Delete
                </button>
              ) : null}
            </div>
            <ChipGroup
              label={`Model for ${a.name}`}
              value={a.model}
              disabled={!canEdit}
              onChange={(m) =>
                setAliases((all) =>
                  all.map((x, j) => (j === i ? { ...x, model: m } : x)),
                )
              }
              options={setup.models.map((m) => ({ value: m, label: m }))}
            />
            <ChipGroup
              label={`Profile for ${a.name}`}
              value={a.profile}
              disabled={!canEdit}
              onChange={(p) =>
                setAliases((all) =>
                  all.map((x, j) => (j === i ? { ...x, profile: p } : x)),
                )
              }
              options={[
                { value: "", label: "Model's own settings" },
                ...Object.keys(profiles).map((p) => ({ value: p, label: p })),
              ]}
            />
          </div>
        ))}
        {badAlias ? (
          <p className="m-0 text-[13px] text-bad">
            “{badAlias.name}” cannot be an alias: use letters, numbers, spaces,
            dots, dashes or colons, and not a model's own name or “auto”
          </p>
        ) : null}
        {dupAlias ? (
          <p className="m-0 text-[13px] text-bad">Two aliases share a name</p>
        ) : null}
        {canEdit ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="self-start"
            disabled={!setup.models.length}
            onClick={() =>
              setAliases((all) => [
                ...all,
                {
                  name: `alias-${all.length + 1}`,
                  model: setup.models[0]!,
                  profile: "",
                },
              ])
            }
          >
            Add an alias
          </Button>
        ) : null}
      </section>

      <section
        className="flex flex-col gap-3 rounded-xl border border-line p-4"
        aria-label="Automatic model"
      >
        <label className="flex items-start gap-2 text-[13px] text-ink">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
            checked={routing.enabled}
            disabled={!canEdit || setup.models.length < 2}
            onChange={(e) =>
              setRouting((r) => ({ ...r, enabled: e.target.checked }))
            }
          />
          <span className="flex flex-col gap-0.5">
            <span className="font-medium">Offer an Automatic model</span>
            <span className="text-muted">
              Roles that pick it get a model per request: code to a coding
              model, careful questions to a reasoning model, the rest to a chat
              model. It prefers one already loaded
              {setup.models.length < 2 ? ". Needs two models or more" : ""}
            </span>
          </span>
        </label>
        {routing.enabled
          ? TASKS.map((t) => (
              <Field key={t.key} label={t.label} htmlFor={`rt-${t.key}`}>
                <ChipGroup
                  label={t.label}
                  value={routing[t.key] ?? ""}
                  disabled={!canEdit}
                  onChange={(v) =>
                    setRouting((r) => {
                      const n = { ...r };
                      if (v) n[t.key] = v;
                      else delete n[t.key];
                      return n;
                    })
                  }
                  options={[
                    { value: "", label: "Pick by kind" },
                    ...targets.map((m) => ({ value: m, label: m })),
                  ]}
                />
              </Field>
            ))
          : null}
      </section>

      <ErrorNote error={save.error ?? imp.error} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={exportFile}>
          Export setup
        </Button>
        {canEdit ? (
          <>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={imp.isPending}
              onClick={() => fileInput.current?.click()}
            >
              {imp.isPending ? "Importing" : "Import setup…"}
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept="application/json,.json"
              className="hidden"
              aria-label="Setup file to import"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (
                  file &&
                  window.confirm(
                    "Importing replaces this connection's models, settings, profiles, aliases and routing with the file's. Continue?",
                  )
                )
                  imp.mutate(file);
              }}
            />
          </>
        ) : null}
        <span className="flex-1 text-xs text-muted">
          {imported ??
            (dirty ? "Not saved yet" : save.isSuccess ? "Saved" : "")}
        </span>
        {canEdit ? (
          <Button
            type="button"
            variant="primary"
            disabled={!dirty || save.isPending || !!badAlias || dupAlias}
            onClick={() => save.mutate(values())}
          >
            {save.isPending ? "Saving" : "Save"}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

// ----------------------------------------------------------------- window

type Tab = "settings" | "profiles" | "add" | "running";

/** A Local models connection's models: their settings, profiles and routing, adding more, and what is loaded. */
export function LocalModelsWindow({
  conn,
  onClose,
}: {
  conn: ConnectionDto;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const canEdit = useCan("connection:manage");
  const models = useLocalModels();
  const setup = localConfig(conn);
  const chosen = setup.models;
  const [tab, setTab] = useKept<Tab>(
    `local-models:${conn.id}:tab`,
    chosen.length ? "settings" : "add",
  );
  const [keptCurrent, setCurrent] = useKept<string | null>(
    `local-models:${conn.id}:model`,
    chosen[0] ?? null,
  );
  // A model removed since falls back to the first one.
  const current =
    keptCurrent && chosen.includes(keptCurrent)
      ? keptCurrent
      : (chosen[0] ?? null);
  const running = useQuery({
    queryKey: ["local-running"],
    queryFn: api.localRunning,
    refetchInterval: tab === "running" ? false : 5000,
  });
  const choose = useMutation({
    mutationFn: (next: string[]) =>
      api.updateConnection(conn.id, { values: { models: next.join(",") } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["connections"] });
      void qc.invalidateQueries({ queryKey: ["model-list", conn.id] });
    },
  });
  const toggle = (id: string, on: boolean) => {
    const next = on
      ? [...new Set([...chosen, id])]
      : chosen.filter((m) => m !== id);
    choose.mutate(next);
    if (on && !current) setCurrent(id);
  };
  const byId = new Map((models.data?.models ?? []).map((m) => [m.id, m]));
  const selected =
    current && chosen.includes(current) ? current : (chosen[0] ?? null);

  return (
    <div className="flex max-h-[min(760px,calc(90vh-32px))] flex-col">
      <div className="flex items-center gap-3 border-b border-line py-4 pr-4 pl-6">
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="m-0 truncate text-base font-medium">{conn.name}</h2>
          <span className="text-[13px] text-muted">
            Local models, run by Conclave on this machine
          </span>
        </div>
        <CloseButton onClick={onClose} />
      </div>
      <div className="border-b border-line px-6 py-3">
        <Segmented
          label="Show"
          value={tab}
          onChange={setTab}
          options={[
            { value: "settings", label: "Settings", count: chosen.length },
            { value: "profiles", label: "Profiles and routing" },
            { value: "add", label: "Add models" },
            {
              value: "running",
              label: "Running",
              count: running.data?.length ?? 0,
            },
          ]}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5">
        <ErrorNote error={models.error ?? choose.error} />
        {!models.data ? (
          <p className="m-0 text-[13px] text-muted">
            Looking for models on this computer
          </p>
        ) : tab === "settings" ? (
          chosen.length ? (
            <div className="grid grid-cols-[200px_minmax(0,1fr)] gap-6 max-md:grid-cols-1">
              <nav
                aria-label="Models"
                className="flex flex-col gap-0.5 max-md:flex-row max-md:flex-wrap"
              >
                {chosen.map((id) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={id === selected}
                    onClick={() => setCurrent(id)}
                    className={cx(
                      "flex min-h-8 items-center rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors duration-150",
                      id === selected
                        ? "bg-selected text-ink shadow-[inset_0_0_0_1px_var(--accent-line)]"
                        : "text-ink-2 hover:bg-raised hover:text-ink",
                      !byId.has(id) && "text-bad",
                    )}
                  >
                    <span className="truncate">{id}</span>
                  </button>
                ))}
              </nav>
              {selected && byId.get(selected) ? (
                <SettingsEditor
                  key={selected}
                  conn={conn}
                  model={byId.get(selected)!}
                  hw={models.data.hardware}
                  setup={setup}
                  canEdit={canEdit}
                />
              ) : (
                <Empty title={`${selected} is not on this computer any more`}>
                  It may have been moved or deleted. Remove it in Add models, or
                  put the file back
                </Empty>
              )}
            </div>
          ) : (
            <Empty title="No models yet">
              <button
                type="button"
                className="text-accent-ink hover:underline"
                onClick={() => setTab("add")}
              >
                Add models
              </button>{" "}
              from this computer, or download one
            </Empty>
          )
        ) : tab === "profiles" ? (
          <SetupPanel
            key={JSON.stringify(setup)}
            conn={conn}
            setup={setup}
            canEdit={canEdit}
          />
        ) : tab === "add" ? (
          <div className="flex flex-col gap-5">
            <EngineNote hw={models.data.hardware} />
            <div className="flex flex-col gap-2">
              <div className="flex items-baseline gap-2">
                <h3 className="m-0 flex-1 text-sm font-medium text-ink">
                  On this computer
                </h3>
                <button
                  type="button"
                  className="text-xs text-accent-ink hover:underline"
                  onClick={() =>
                    void api
                      .localModels(true)
                      .then((d) => qc.setQueryData(["local-models"], d))
                  }
                >
                  Look again
                </button>
              </div>
              <ModelChecklist
                data={{
                  ...models.data,
                  models: [
                    ...models.data.models,
                    ...chosen.filter((id) => !byId.has(id)).map(missingModel),
                  ],
                }}
                selected={new Set(chosen)}
                onToggle={toggle}
                disabled={!canEdit || choose.isPending}
              />
            </div>
            {canEdit ? (
              <div className="flex flex-col gap-2">
                <h3 className="m-0 text-sm font-medium text-ink">
                  Download from Hugging Face
                </h3>
                <HubBrowser
                  hw={models.data.hardware}
                  onDownloaded={(id) => toggle(id, true)}
                />
              </div>
            ) : null}
          </div>
        ) : (
          <RunningPanel hw={models.data.hardware} />
        )}
      </div>
    </div>
  );
}

/** A chosen model whose file is gone, so it can still be unticked. */
const missingModel = (id: string): LocalModelDto => ({
  id,
  name: id,
  source: "folder",
  path: "",
  sizeBytes: 0,
  architecture: null,
  parameters: null,
  quantization: null,
  trainContextSize: null,
  layers: null,
  kind: "chat",
  fits: null,
  deletable: false,
  defaults: {},
  problem: null,
  warning: "Not on this computer any more",
  origin: null,
});

// ----------------------------------------------------------------- Ollama

/**
 * Ollama's state for its connect form and its connection: running or not,
 * installed or not, a button to start it, and its models to pick from.
 */
export function OllamaPanel({
  host,
  models,
  onModels,
}: {
  host: string;
  models: string;
  onModels: (v: string) => void;
}) {
  const qc = useQueryClient();
  const [h, setH] = useState(host);
  useEffect(() => {
    const t = window.setTimeout(() => setH(host), 400);
    return () => window.clearTimeout(t);
  }, [host]);
  const status = useQuery({
    queryKey: ["ollama", h],
    queryFn: () => api.ollamaStatus(h || undefined),
    retry: false,
  });
  const start = useMutation({
    mutationFn: () => api.startOllama(h || undefined),
    onSuccess: (s) => qc.setQueryData(["ollama", h], s),
  });
  const picked = new Set(
    models
      .split(",")
      .map((m) => m.trim())
      .filter(Boolean),
  );
  const s: RunnerStatusDto | undefined = status.data;
  if (!s)
    return status.isLoading ? (
      <p className="m-0 text-[13px] text-muted">Checking Ollama</p>
    ) : (
      <ErrorNote error={status.error} />
    );
  if (!s.running) {
    return (
      <div
        role="status"
        className="flex flex-col gap-3 rounded-lg border border-warn-line bg-warn-soft px-3 py-3 text-[13px] leading-5 text-ink"
      >
        <span className="flex items-start gap-2">
          <span className="mt-0.5 text-warn-ink">
            <StatusGlyph glyph="wait" size={14} />
          </span>
          <span>
            {s.detail}
            {s.installed === false
              ? " Local models run without it, inside Conclave"
              : ""}
          </span>
        </span>
        <ErrorNote error={start.error} />
        <span className="flex flex-wrap gap-2">
          {s.canStart ? (
            <Button
              type="button"
              size="sm"
              variant="primary"
              disabled={start.isPending}
              onClick={() => start.mutate()}
            >
              {start.isPending ? "Starting Ollama" : "Start Ollama"}
            </Button>
          ) : null}
          {s.installed === false ? (
            <a
              href="https://ollama.com/download"
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong px-3 text-[13px] text-ink transition-colors hover:bg-raised"
            >
              Get Ollama
              <Icon d={LINK} size={12} />
            </a>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={status.isFetching}
            onClick={() => void status.refetch()}
          >
            Check again
          </Button>
        </span>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="m-0 flex items-center gap-2 text-[13px] text-ink-2">
        <span className="text-good">
          <StatusGlyph glyph="done" size={14} />
        </span>
        {s.detail.replace(/\.$/, "")}
      </p>
      {s.models.length ? (
        <>
          <span className="text-[13px] text-muted">
            Pick the models this connection offers. None picked offers all of
            them
          </span>
          <ul
            className="m-0 flex list-none flex-col p-0"
            aria-label="Ollama's models"
          >
            {s.models.map((m) => {
              const id = `ollama-${m.name}`;
              return (
                <li key={m.name}>
                  <label
                    htmlFor={id}
                    className="grid min-h-11 cursor-pointer grid-cols-[20px_minmax(0,1fr)] items-center gap-3 rounded-lg px-2.5 py-1.5 hover:bg-raised"
                  >
                    <input
                      id={id}
                      type="checkbox"
                      className="h-4 w-4 accent-[var(--accent)]"
                      checked={picked.has(m.name)}
                      onChange={(e) => {
                        const n = new Set(picked);
                        if (e.target.checked) n.add(m.name);
                        else n.delete(m.name);
                        onModels([...n].join(","));
                      }}
                    />
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-sm text-ink">
                        {m.name}
                      </span>
                      <span className="truncate text-[13px] text-muted">
                        {[
                          m.family,
                          m.parameters,
                          m.quantization,
                          bytes(m.sizeBytes),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </div>
  );
}
