import type {
  ButtonHTMLAttributes,
  ComponentProps,
  CSSProperties,
  ReactNode,
  TextareaHTMLAttributes,
} from "react";
import { useEffect, useState } from "react";
import { ApiError } from "../lib/api";
import { type TilePalette } from "../lib/palette";
import { Mark, type MarkName } from "./marks";
import { plainError } from "../lib/errors";

export const cx = (...parts: (string | false | null | undefined)[]) =>
  parts.filter(Boolean).join(" ");

// ------------------------------------------------------------------ Buttons

type Variant =
  "primary" | "secondary" | "quiet" | "success" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";

/** Navy moves work forward; everything else is a quiet surface. Red is text, never a fill. */
const VARIANTS: Record<Variant, string> = {
  primary:
    "bg-accent text-on-accent border-transparent hover:bg-accent-fill-hover shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] font-medium",
  secondary:
    "bg-raised text-ink border-line hover:bg-raised-2 hover:border-line-strong font-medium",
  quiet:
    "bg-raised text-ink-2 border-line hover:text-ink hover:border-line-strong",
  success:
    "bg-accent text-on-accent border-transparent hover:bg-accent-fill-hover shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] font-medium",
  ghost:
    "bg-transparent text-ink-2 border-transparent hover:bg-raised hover:text-ink font-medium",
  danger:
    "bg-transparent text-bad border-transparent hover:bg-bad-soft font-medium",
};
const SIZES: Record<Size, string> = {
  sm: "h-8 px-3 rounded-lg text-[13px]",
  md: "h-9 px-4 rounded-lg text-sm",
  lg: "h-10 px-5 rounded-lg text-sm",
};

export function Button({
  variant = "secondary",
  size = "md",
  className,
  ...props
}: ComponentProps<"button"> & { variant?: Variant; size?: Size }) {
  return (
    <button
      type="button"
      {...props}
      className={cx(
        "press inline-flex shrink-0 items-center justify-center gap-2 border transition-[background-color,border-color,color,transform] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:transform-none",
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
    />
  );
}

// ------------------------------------------------------------ Status marks

export type Tone = "neutral" | "accent" | "good" | "warn" | "bad";
const TONE_TEXT: Record<Tone, string> = {
  neutral: "text-muted",
  accent: "text-accent-ink",
  good: "text-good",
  warn: "text-warn-ink",
  bad: "text-bad",
};

/** Quiet text in a meaning colour. No pills: counts, tags and states read as words. */
export function Pill({
  tone = "neutral",
  children,
  live,
  className,
}: {
  tone?: Tone;
  children: ReactNode;
  live?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cx(
        "inline-flex shrink-0 items-center gap-1.5 text-[13px] whitespace-nowrap",
        TONE_TEXT[tone],
        className,
      )}
    >
      {live ? <Loader size={12} /> : null}
      {children}
    </span>
  );
}

type Glyph = "wait" | "run" | "done" | "fail" | "idle" | "off";
const STATUS: Record<string, { label: string; tone: Tone; glyph: Glyph }> = {
  queued: { label: "Queued", tone: "neutral", glyph: "run" },
  running: { label: "Running", tone: "accent", glyph: "run" },
  waiting: { label: "Waiting on you", tone: "warn", glyph: "wait" },
  succeeded: { label: "Done", tone: "good", glyph: "done" },
  failed: { label: "Stopped", tone: "bad", glyph: "fail" },
  cancelled: { label: "Cancelled", tone: "neutral", glyph: "off" },
  pending: { label: "Not started", tone: "neutral", glyph: "idle" },
  superseded: { label: "Revised", tone: "neutral", glyph: "off" },
  skipped: { label: "Skipped", tone: "neutral", glyph: "off" },
  not_taken: { label: "Not taken", tone: "neutral", glyph: "off" },
  working: { label: "Working", tone: "good", glyph: "done" },
  rate_limited: { label: "Rate limited", tone: "warn", glyph: "wait" },
  signed_out: { label: "Signed out", tone: "bad", glyph: "fail" },
  unreachable: { label: "Unreachable", tone: "bad", glyph: "fail" },
  unknown: { label: "Not tested", tone: "neutral", glyph: "idle" },
  off: { label: "Turned off", tone: "neutral", glyph: "off" },
};

/**
 * Something is running: four dots that trade corners, in the colour of the
 * text around it. Still, as four dots, when the person asks for less motion.
 */
export function Loader({
  size = 16,
  label,
  className,
}: {
  size?: number;
  label?: string;
  className?: string;
}) {
  return (
    <span
      className={cx("loader", className)}
      style={{ width: Math.round(size * 0.8), margin: Math.round(size * 0.1) }}
      {...(label
        ? { role: "status", "aria-label": label }
        : { "aria-hidden": true })}
    />
  );
}

export function StatusGlyph({
  glyph,
  size = 16,
}: {
  glyph: Glyph;
  size?: number;
}) {
  const p = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.5,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (glyph === "wait")
    return (
      <svg {...p}>
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="2" fill="currentColor" />
      </svg>
    );
  if (glyph === "run") return <Loader size={size} />;
  if (glyph === "done")
    return (
      <svg {...p}>
        <path d="m5 12 5 5L20 7" />
      </svg>
    );
  if (glyph === "fail")
    return (
      <svg {...p}>
        <circle cx="12" cy="12" r="9" />
        <path d="M15 9l-6 6M9 9l6 6" />
      </svg>
    );
  if (glyph === "off")
    return (
      <svg {...p}>
        <circle cx="12" cy="12" r="9" />
        <path d="M8 12h8" />
      </svg>
    );
  return (
    <svg {...p}>
      <circle cx="12" cy="12" r="9" strokeDasharray="3 3" />
    </svg>
  );
}

/** A line icon in the state's colour and the state in words. `iconOnly` keeps the words for screen readers. */
export function StatusPill({
  status,
  iconOnly,
  label,
}: {
  status: string;
  iconOnly?: boolean;
  label?: string;
}) {
  const s = STATUS[status] ?? {
    label: status,
    tone: "neutral" as const,
    glyph: "idle" as const,
  };
  const text = label ?? s.label;
  return (
    <span
      className={cx(
        "inline-flex shrink-0 items-center gap-1.5 text-[13px] whitespace-nowrap",
        TONE_TEXT[s.tone],
      )}
      title={iconOnly ? text : undefined}
    >
      <StatusGlyph glyph={s.glyph} />
      {iconOnly ? (
        <span className="sr-only">{text}</span>
      ) : (
        <span className="text-ink-2">{text}</span>
      )}
    </span>
  );
}
export const statusTone = (status: string): Tone =>
  STATUS[status]?.tone ?? "neutral";

// ------------------------------------------------------------- Tiles, cards

/** Logos that would not load, so a list of hundreds asks once each. */
const missingLogos = new Set<string>();

/** The room a mark takes beside a row's text: no tile, no border, just the drawing. */
const MARK_PX = { 22: 16, 30: 20, 32: 20, 36: 22, 44: 26 } as const;
type MarkSize = keyof typeof MARK_PX;

/**
 * An app's own logo, bare, from this server's logo cache; its mark when there is none or it does
 * not load.
 */
export function Logo({
  src,
  text,
  palette,
  mark,
  size = 30,
  className,
}: {
  src?: string | null;
  text: string;
  palette: TilePalette;
  mark?: MarkName;
  size?: MarkSize;
  className?: string;
}) {
  const [failed, setFailed] = useState(() => !src || missingLogos.has(src));
  useEffect(() => setFailed(!src || missingLogos.has(src)), [src]);
  if (failed || !src)
    return (
      <Tile
        text={text}
        palette={palette}
        mark={mark}
        size={size}
        className={className}
      />
    );
  const px = MARK_PX[size] + 2;
  return (
    <img
      src={src}
      alt=""
      aria-hidden
      loading="lazy"
      decoding="async"
      draggable={false}
      width={px}
      height={px}
      className={cx("shrink-0 rounded-[3px] object-contain", className)}
      onError={() => {
        missingLogos.add(src);
        setFailed(true);
      }}
    />
  );
}

/**
 * The mark of a thing in a list, drawn bare in its colour. With no mark it falls back to its
 * initials in the same colour, still without a tile behind them.
 */
export function Tile({
  text,
  palette,
  mark,
  size = 30,
  className,
}: {
  text: string;
  palette: TilePalette;
  mark?: MarkName;
  size?: MarkSize;
  round?: boolean;
  className?: string;
}) {
  const px = MARK_PX[size];
  const color = `var(--tile-${palette}-fg)`;
  if (mark)
    return (
      <Mark
        name={mark}
        size={px}
        color={color}
        className={cx("shrink-0", className)}
      />
    );
  return (
    <span
      aria-hidden
      className={cx(
        "inline-flex shrink-0 items-center justify-center font-mono text-xs font-medium",
        className,
      )}
      style={{ color, minWidth: px, height: px }}
    >
      {text}
    </span>
  );
}

export function Card({
  children,
  className,
  style,
  as: As = "div",
  ...rest
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  as?: "div" | "section" | "article";
} & Record<string, unknown>) {
  return (
    <As
      {...rest}
      style={style}
      className={cx("rounded-xl border border-line bg-surface", className)}
    >
      {children}
    </As>
  );
}

export function SectionTitle({
  children,
  count,
  className,
}: {
  children: ReactNode;
  count?: number;
  className?: string;
}) {
  return (
    <h2 className={cx("m-0 text-sm font-medium", className)}>
      {children}
      {count !== undefined ? (
        <span className="ml-2 font-mono text-xs font-normal text-muted">
          {count}
        </span>
      ) : null}
    </h2>
  );
}

// ------------------------------------------------------------------ Fields

export function Field({
  label,
  help,
  children,
  htmlFor,
  className,
}: {
  label: ReactNode;
  help?: ReactNode;
  children: ReactNode;
  htmlFor?: string;
  className?: string;
}) {
  return (
    <div className={cx("flex flex-col gap-1.5", className)}>
      <label htmlFor={htmlFor} className="text-[13px] text-ink-2">
        {label}
      </label>
      {children}
      {help ? <p className="m-0 text-xs text-muted">{help}</p> : null}
    </div>
  );
}

const control =
  "w-full rounded-lg border border-line-strong bg-raised px-3 text-sm text-ink placeholder:text-muted transition-[border-color] hover:border-line-dashed focus:border-accent-ink focus:outline-none";
export const Input = ({ className, ...props }: ComponentProps<"input">) => (
  <input {...props} className={cx(control, "h-9", className)} />
);
export const Textarea = ({
  className,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) => (
  <textarea
    {...props}
    className={cx(
      control,
      "min-h-20 resize-y rounded-[10px] py-2.5 leading-relaxed",
      className,
    )}
  />
);

/** Filter buttons like "All 12 · Needs review 1". */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  disabled,
}: {
  value: T;
  onChange: (v: T) => void;
  options: {
    value: T;
    label: string;
    count?: number;
    disabled?: boolean;
    title?: string;
    icon?: ReactNode;
  }[];
  label: string;
  disabled?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          disabled={disabled || o.disabled}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={cx(
            "inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-[13px] transition-colors disabled:cursor-not-allowed disabled:opacity-50",
            value === o.value
              ? "border-line-strong bg-raised text-ink"
              : "border-transparent text-ink-2 hover:text-ink",
          )}
        >
          {o.icon ? (
            <span className={value === o.value ? "text-ink" : "text-muted"}>
              {o.icon}
            </span>
          ) : null}
          {o.label}
          {o.count !== undefined ? (
            <span className="ml-1.5 font-mono text-xs text-muted">
              {o.count}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

/** Chips like the task-type picker: the selected one is dark. */
export function ChipGroup<T extends string>({
  value,
  onChange,
  options,
  label,
  disabled,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  label: string;
  disabled?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          disabled={disabled}
          onClick={() => onChange(o.value)}
          className={cx(
            "h-8 rounded-lg border px-3 text-[13px] transition-colors disabled:cursor-not-allowed disabled:opacity-50",
            value === o.value
              ? "border-accent-line bg-selected text-ink"
              : "border-line bg-raised text-ink-2 hover:text-ink hover:border-line-strong",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- Feedback

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  const messages =
    error instanceof ApiError
      ? error.errors.length
        ? error.errors
        : [error.message]
      : [error instanceof Error ? error.message : String(error)];
  return (
    <div role="alert" className="flex flex-col gap-2">
      {messages.map((m) => (
        <PlainErrorText key={m} raw={m} />
      ))}
    </div>
  );
}

/**
 * One error in plain words: what went wrong, what to do, and the original message folded away
 * under Details for whoever needs it.
 */
export function PlainErrorText({
  raw,
  compact,
}: {
  raw: unknown;
  compact?: boolean;
}) {
  const p = plainError(raw);
  const [open, setOpen] = useState(false);
  const extra = p.detail && p.detail.replace(/\.$/, "") !== p.summary;
  return (
    <div
      className={cx(
        "flex gap-2.5 text-[13px]",
        !compact && "rounded-lg border border-bad-line bg-bad-soft px-3 py-2.5",
      )}
    >
      <span className="mt-px shrink-0 text-bad">
        <StatusGlyph glyph="fail" size={16} />
      </span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="font-medium text-ink">{p.summary}</span>
        {p.hint ? <span className="text-ink-2">{p.hint}</span> : null}
        {extra ? (
          <>
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((o) => !o)}
              className="self-start text-xs text-muted underline-offset-2 hover:text-ink hover:underline"
            >
              {open ? "Hide details" : "Details"}
            </button>
            {open ? (
              <code className="font-mono text-xs break-words whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">
                {p.detail}
              </code>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}

export function Empty({
  title,
  children,
  className,
}: {
  title: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cx(
        "rounded-xl border border-dashed border-line-strong px-6 py-10 text-center",
        className,
      )}
    >
      <p className="m-0 font-medium">{title}</p>
      {children ? (
        <div className="mt-1 text-[13px] text-muted">{children}</div>
      ) : null}
    </div>
  );
}

export function Progress({
  value,
  tone = "accent",
}: {
  value: number;
  tone?: "accent" | "bad";
}) {
  return (
    <div className="h-1 overflow-hidden rounded-sm bg-line" aria-hidden>
      <div
        className={cx(
          "h-full min-w-0.5 rounded-sm",
          tone === "bad" ? "bg-bad" : "bg-chart",
        )}
        style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
      />
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-center gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <h1 className="m-0 text-2xl leading-8 font-medium">{title}</h1>
        {subtitle ? <p className="m-0 text-sm text-ink-2">{subtitle}</p> : null}
      </div>
      {actions}
    </header>
  );
}

export * from "./overlay";
export * from "./rail";

/**
 * A section that folds. The title row says what is inside and, folded, a short summary of it, so
 * nothing needs opening just to be read.
 */
export function Fold({
  title,
  summary,
  defaultOpen,
  children,
  className,
}: {
  title: ReactNode;
  summary?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <details
      open={defaultOpen}
      className={cx("group border-t border-line-soft", className)}
    >
      <summary className="flex h-10 cursor-pointer list-none items-center gap-2 text-[13px] text-ink transition-colors select-none hover:text-ink [&::-webkit-details-marker]:hidden">
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinecap="round"
          aria-hidden
          className="shrink-0 text-muted transition-transform duration-150 group-open:rotate-90"
        >
          <path d="m9 6 6 6-6 6" />
        </svg>
        <span className="font-medium">{title}</span>
        <span className="min-w-0 flex-1 truncate text-right text-xs text-muted group-open:invisible">
          {summary}
        </span>
      </summary>
      <div className="flex flex-col gap-3 pb-4">{children}</div>
    </details>
  );
}

/**
 * A slider with its value in figures. `mark` puts a tick on the track, such as
 * the most this machine can give; `warn` colours the value when it is past it.
 */
export function Slider({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  format,
  hint,
  warn,
  mark,
  markLabel,
  disabled,
}: {
  id: string;
  label: ReactNode;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  hint?: ReactNode;
  warn?: boolean;
  mark?: number;
  markLabel?: string;
  disabled?: boolean;
}) {
  const span = max > min ? max - min : 1;
  const pct = ((Math.min(max, Math.max(min, value)) - min) / span) * 100;
  const markPct =
    mark === undefined
      ? null
      : ((Math.min(max, Math.max(min, mark)) - min) / span) * 100;
  const shown = format ? format(value) : String(value);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline gap-3">
        <label
          htmlFor={id}
          className="min-w-0 flex-1 truncate text-[13px] text-ink"
        >
          {label}
        </label>
        <output
          htmlFor={id}
          className={cx(
            "font-mono text-xs tabular-nums",
            warn ? "text-warn-ink" : "text-ink-2",
          )}
        >
          {shown}
        </output>
      </div>
      <div className="relative">
        <input
          id={id}
          type="range"
          className="slider"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          aria-valuetext={shown}
          onChange={(e) => onChange(Number(e.target.value))}
          style={{ "--fill": `${pct}%` } as CSSProperties}
        />
        {markPct !== null && markPct < 100 ? (
          <span
            aria-hidden
            title={markLabel}
            className="pointer-events-none absolute top-[3px] h-[14px] w-0.5 rounded-full bg-warn-strong"
            style={{
              left: `calc(7px + (100% - 14px) * ${markPct / 100} - 1px)`,
            }}
          />
        ) : null}
      </div>
      {hint ? (
        <span
          className={cx(
            "text-xs leading-[18px]",
            warn ? "text-warn-ink" : "text-muted",
          )}
        >
          {hint}
        </span>
      ) : null}
    </div>
  );
}
