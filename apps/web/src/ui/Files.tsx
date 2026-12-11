import type { FileDto } from "@conclave/contract";
import { cx } from "./index";
import { DownloadIcon, OpenIcon } from "./icons";

const size = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} B`;

/** What a file is, in figures: its dimensions or length, and its weight. */
function facts(f: FileDto): string {
  return [f.width && f.height ? `${f.width}×${f.height}` : null, f.seconds ? `${Math.round(f.seconds)} s` : null, size(f.bytes)].filter(Boolean).join(" · ");
}

/**
 * Files a step made, shown as what they are: a picture, a player for video and
 * sound, and a plain row for anything else. Each opens full size or downloads.
 */
export function Files({ files, className, compact }: { files: FileDto[] | undefined; className?: string; compact?: boolean }) {
  if (!files?.length) return null;
  return (
    <ul className={cx("m-0 grid list-none gap-3 p-0", files.length > 1 && !compact ? "sm:grid-cols-2" : "", className)}>
      {files.map((f) => (
        <li key={f.id} className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-surface">
          {f.kind === "image" ? (
            <a href={f.url} target="_blank" rel="noreferrer" className="block bg-sunken" title="Open full size">
              <img
                src={f.url}
                alt={f.name}
                loading="lazy"
                className={cx("mx-auto block w-full object-contain", compact ? "max-h-48" : "max-h-[420px]")}
                // Never larger than the picture itself, so a small one stays crisp.
                style={f.width && f.height ? { aspectRatio: `${f.width} / ${f.height}`, maxWidth: f.width } : undefined}
              />
            </a>
          ) : f.kind === "video" ? (
            <video src={f.url} controls preload="metadata" className={cx("block w-full bg-sunken", compact ? "max-h-48" : "max-h-[420px]")} />
          ) : f.kind === "audio" ? (
            <audio src={f.url} controls preload="metadata" className="block w-full p-3" />
          ) : null}
          <div className="flex min-h-9 items-center gap-2 border-t border-line-soft px-3 py-1.5 text-[13px]">
            <span className="min-w-0 flex-1 truncate text-ink" title={f.name}>
              {f.name}
            </span>
            <span className="shrink-0 font-mono text-xs tabular-nums text-muted">{facts(f)}</span>
            <a
              href={f.url}
              target="_blank"
              rel="noreferrer"
              aria-label={`Open ${f.name}`}
              title="Open"
              className="grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors hover:bg-raised hover:text-ink"
            >
              <OpenIcon />
            </a>
            <a
              href={`${f.url}?download`}
              download={f.name}
              aria-label={`Download ${f.name}`}
              title="Download"
              className="grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors hover:bg-raised hover:text-ink"
            >
              <DownloadIcon />
            </a>
          </div>
        </li>
      ))}
    </ul>
  );
}
