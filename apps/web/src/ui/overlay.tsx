import { Link } from "@tanstack/react-router";
import {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ChangeEvent,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

// -------------------------------------------------------------------- Menus

export interface MenuItem {
  label: string;
  onSelect?: () => void;
  /** A link instead of an action; opens like any other link. */
  to?: string;
  /** A keyboard hint shown on the right, like "A" or "Del". */
  hint?: string;
  /** A second line under the label, for choices that need explaining. */
  description?: string;
  /** Shows a check: the current value of a choice menu. */
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  /** Draws a divider above this item. */
  divider?: boolean;
}

const floatCard = "rounded-xl border border-line-strong bg-raised shadow-[var(--shadow-float)]";

/** Keeps a floating box inside the window, flipping it up or left when it would run off. */
function useClamp(ref: React.RefObject<HTMLElement | null>, x: number, y: number, anchorH = 0) {
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const left = Math.max(8, Math.min(x, window.innerWidth - width - 8));
    const top = y + height + 8 > window.innerHeight ? Math.max(8, y - height - anchorH - 4) : y;
    setPos({ left, top });
  }, [ref, x, y, anchorH]);
  return pos;
}

function MenuList({ items, title, x, y, anchorH, onClose, width = 240 }: { items: MenuItem[]; title?: string; x: number; y: number; anchorH?: number; onClose: () => void; width?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const pos = useClamp(ref, x, y, anchorH);

  useEffect(() => {
    const first =
      ref.current?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]') ??
      ref.current?.querySelector<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])');
    first?.focus({ preventScroll: true });
    // Show the chosen item by scrolling the menu itself, never the page.
    const box = ref.current;
    if (first && box && first.offsetTop + first.offsetHeight > box.clientHeight) box.scrollTop = first.offsetTop - box.clientHeight / 2;
    const away = (e: Event) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    // While a menu is open, only the menu scrolls: the page under it stays put, so the menu stays
    // beside its button. If something still scrolls (a scrollbar dragged), the menu closes rather
    // than float away from what opened it.
    const hold = (e: Event) => {
      if (ref.current && !ref.current.contains(e.target as Node)) e.preventDefault();
    };
    const scrolled = (e: Event) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("wheel", hold, { capture: true, passive: false });
    window.addEventListener("touchmove", hold, { capture: true, passive: false });
    window.addEventListener("scroll", scrolled, true);
    window.addEventListener("keydown", key);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("wheel", hold, true);
      window.removeEventListener("touchmove", hold, true);
      window.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", key);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  const move = (e: ReactKeyboardEvent) => {
    const all = [...(ref.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      e.preventDefault();
      all[(i + all.length) % all.length]?.focus();
    };
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(all.length - 1);
    else if (e.key === "Tab") onClose();
  };

  const row =
    "flex w-full items-center gap-3 rounded-lg px-3 py-1.5 min-h-8 text-left text-[13px] no-underline transition-colors hover:bg-raised-2 focus:bg-raised-2 focus:outline-none";
  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={title}
      onKeyDown={move}
      className={cx(floatCard, "float-in fixed z-[60] max-h-[min(360px,60vh)] overflow-y-auto overscroll-contain p-1")}
      style={{ left: pos.left, top: pos.top, width }}
    >
      {title ? <div className="truncate px-3 pt-2 pb-1 text-xs text-muted">{title}</div> : null}
      {items.map((it, i) => {
        const body = (
          <>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">{it.label}</span>
              {it.description ? <span className="text-xs text-muted">{it.description}</span> : null}
            </span>
            {it.checked ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="shrink-0 text-accent-ink" aria-hidden>
                <path d="m5 12 5 5L20 7" />
              </svg>
            ) : it.hint ? (
              <kbd className="shrink-0 font-mono text-[11px] text-muted">{it.hint}</kbd>
            ) : null}
          </>
        );
        const tone = it.danger ? "text-bad" : "text-ink";
        const role = it.checked === undefined ? "menuitem" : "menuitemradio";
        return (
          <div key={`${it.label}-${i}`}>
            {it.divider ? <div className="mx-1 my-1 h-px bg-line" role="separator" /> : null}
            {it.to && !it.disabled ? (
              <Link to={it.to} role={role} tabIndex={-1} onClick={onClose} className={cx(row, tone, "hover:text-ink")}>
                {body}
              </Link>
            ) : (
              <button
                type="button"
                role={role}
                tabIndex={-1}
                aria-checked={it.checked}
                aria-disabled={it.disabled || undefined}
                onClick={() => {
                  if (it.disabled) return;
                  onClose();
                  it.onSelect?.();
                }}
                className={cx(row, tone, it.disabled && "cursor-not-allowed opacity-50")}
              >
                {body}
              </button>
            )}
          </div>
        );
      })}
    </div>,
    document.body,
  );
}

/**
 * Right-click menus. Shortcuts only: every item must also live in a visible "⋯" menu or the
 * detail view. The same menu opens from the keyboard with Shift+F10 or the Menu key.
 */
export function useContextMenu<T>(build: (target: T) => { title?: string; items: MenuItem[] }) {
  const [open, setOpen] = useState<{ target: T; x: number; y: number; h: number; from: HTMLElement | null } | null>(null);
  const close = useCallback(() => {
    setOpen((o) => {
      o?.from?.focus?.({ preventScroll: true });
      return null;
    });
  }, []);
  const bind = (target: T) => ({
    onContextMenu: (e: ReactMouseEvent<HTMLElement>) => {
      e.preventDefault();
      setOpen({ target, x: e.clientX, y: e.clientY, h: 0, from: e.currentTarget });
    },
    onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => {
      if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        setOpen({ target, x: r.left + 16, y: r.bottom + 4, h: r.height, from: e.currentTarget });
      }
    },
  });
  const built = open ? build(open.target) : null;
  const menu = open && built ? <MenuList items={built.items} title={built.title} x={open.x} y={open.y} anchorH={open.h} onClose={close} /> : null;
  return { bind, menu };
}

/** A button that opens a menu under itself: the visible home of every right-click shortcut. */
export function MenuButton({
  items,
  title,
  label,
  children,
  className,
  width,
}: {
  items: MenuItem[];
  title?: string;
  label: string;
  children: ReactNode;
  className?: string;
  width?: number;
}) {
  const [at, setAt] = useState<{ x: number; y: number; h: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setAt(null);
    btn.current?.focus({ preventScroll: true });
  }, []);
  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={!!at}
        onClick={(e) => {
          if (at) return setAt(null);
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ x: width && r.right - width > 8 ? r.right - width : r.left, y: r.bottom + 4, h: r.height });
        }}
        className={className}
      >
        {children}
      </button>
      {at ? <MenuList items={items} title={title} x={at.x} y={at.y} anchorH={at.h} onClose={close} width={width} /> : null}
    </>
  );
}

type Opt = { value: string; label: string; disabled: boolean };
function optionsOf(children: ReactNode): Opt[] {
  const out: Opt[] = [];
  Children.forEach(children, (c) => {
    if (!isValidElement(c)) return;
    const p = c.props as { value?: unknown; children?: ReactNode; disabled?: boolean };
    if (c.type === "option") {
      const label = Children.toArray(p.children).join("");
      out.push({ value: String(p.value ?? label), label, disabled: !!p.disabled });
    } else if (p.children) out.push(...optionsOf(p.children));
  });
  return out;
}

/**
 * A dropdown with the same props as a native select (value, onChange, id, disabled and <option>
 * children), drawn as Conclave's own menu so it matches every other menu. A <label htmlFor> still
 * names it, and onChange gets an event whose target.value is the chosen value.
 */
export function Select({
  id,
  value,
  onChange,
  disabled,
  className,
  children,
  title,
  "aria-label": ariaLabel,
  "aria-labelledby": labelledBy,
  "aria-invalid": invalid,
}: SelectHTMLAttributes<HTMLSelectElement>) {
  const options = optionsOf(children);
  const current = options.find((o) => o.value === String(value ?? ""));
  const [at, setAt] = useState<{ x: number; y: number; h: number; w: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setAt(null);
    btn.current?.focus({ preventScroll: true });
  }, []);
  // The accessible name is the field's label followed by what is chosen, so it contains the visible text.
  const valueId = useId();
  const [labelId, setLabelId] = useState<string | null>(null);
  useEffect(() => {
    if (!id || ariaLabel || labelledBy) return;
    const label = document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(id)}"]`);
    if (!label) return;
    if (!label.id) label.id = `${id}-label`;
    setLabelId(label.id);
  }, [id, ariaLabel, labelledBy]);
  const named = labelledBy ? `${labelledBy} ${valueId}` : labelId ? `${labelId} ${valueId}` : undefined;
  const pick = (v: string) => onChange?.({ target: { value: v }, currentTarget: { value: v } } as unknown as ChangeEvent<HTMLSelectElement>);
  const open = (r: DOMRect) => setAt({ x: r.left, y: r.bottom + 4, h: r.height, w: Math.max(r.width, 180) });
  return (
    <>
      <button
        ref={btn}
        id={id}
        type="button"
        title={title}
        disabled={disabled}
        aria-label={ariaLabel ? `${ariaLabel}: ${current?.label ?? "none chosen"}` : undefined}
        aria-labelledby={ariaLabel ? undefined : named}
        aria-invalid={invalid}
        aria-haspopup="menu"
        aria-expanded={!!at}
        onClick={(e) => (at ? setAt(null) : open(e.currentTarget.getBoundingClientRect()))}
        onKeyDown={(e) => {
          if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !at) {
            e.preventDefault();
            open(e.currentTarget.getBoundingClientRect());
          }
        }}
        className={cx(
          "press inline-flex h-9 min-w-0 items-center gap-2 rounded-lg border border-line-strong bg-raised px-3 text-left text-[13px] text-ink transition-[background-color,border-color,transform] hover:border-line-strong hover:bg-raised-2 disabled:cursor-not-allowed disabled:opacity-60",
          className,
        )}
      >
        <span id={valueId} className="min-w-0 flex-1 truncate">
          {current?.label ?? <span className="text-muted">Choose…</span>}
        </span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="shrink-0 text-muted" aria-hidden>
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {at ? (
        <MenuList
          items={options.map((o) => ({ label: o.label, checked: o.value === String(value ?? ""), disabled: o.disabled, onSelect: () => pick(o.value) }))}
          x={at.x}
          y={at.y}
          anchorH={at.h}
          width={at.w}
          onClose={close}
        />
      ) : null}
    </>
  );
}

/** Three dots: opens the row's full set of actions. */
export function MoreButton({ items, title, label }: { items: MenuItem[]; title?: string; label: string }) {
  return (
    <MenuButton
      items={items}
      title={title}
      label={label}
      width={240}
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-ink"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
        <circle cx="5" cy="12" r="1.5" />
        <circle cx="12" cy="12" r="1.5" />
        <circle cx="19" cy="12" r="1.5" />
      </svg>
    </MenuButton>
  );
}

/** A choice shown as a button with its current value; opens a menu of options with explanations. */
export function ChoiceMenu<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
  disabled,
}: {
  value: T;
  options: { value: T; label: string; description?: string }[];
  onChange: (v: T) => void;
  label: string;
  className?: string;
  disabled?: boolean;
}) {
  const current = options.find((o) => o.value === value);
  if (disabled) {
    return <span className={cx("inline-flex h-9 items-center px-3 text-[13px] text-ink-2", className)}>{current?.label ?? value}</span>;
  }
  return (
    <MenuButton
      label={`${label}: ${current?.label ?? value}`}
      width={300}
      items={options.map((o) => ({ label: o.label, description: o.description, checked: o.value === value, onSelect: () => onChange(o.value) }))}
      className={cx(
        "press flex h-9 items-center gap-2 rounded-lg border border-line bg-raised px-3 text-left text-[13px] text-ink transition-[background-color,border-color,transform] hover:border-line-strong hover:bg-raised-2",
        className,
      )}
    >
      <span className="min-w-0 flex-1 truncate">{current?.label ?? value}</span>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="shrink-0 text-muted" aria-hidden>
        <path d="m6 9 6 6 6-6" />
      </svg>
    </MenuButton>
  );
}

// -------------------------------------------------------------- Hover cards

/**
 * Detail on hover or keyboard focus, after a short pause. Never the only copy of a number or an
 * action: the card adds context (progress, budgets, full dates) to something already on screen.
 */
/** How long the pointer rests on something before its hover card opens. */
const HOVER_DELAY = 1000;

export function HoverCard({
  card,
  children,
  side = "bottom",
  align = "start",
  width = 280,
  className,
  focusable,
}: {
  card: ReactNode;
  children: ReactNode;
  side?: "bottom" | "right";
  align?: "start" | "end";
  width?: number;
  className?: string;
  /** Make the wrapper itself reachable with Tab, for triggers that are plain text. */
  focusable?: boolean;
}) {
  const id = useId();
  const ref = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Set by a click or right-click on the trigger; cleared when the pointer leaves. */
  const quiet = useRef(false);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const show = (delay: number) => {
    if (timer.current) clearTimeout(timer.current);
    if (quiet.current) return;
    timer.current = setTimeout(() => {
      // Not over a menu or window that opened in the meantime.
      if (quiet.current || document.querySelector('[role="menu"]')) return;
      const r = ref.current?.getBoundingClientRect();
      if (!r) return;
      if (side === "right") setAt({ x: r.right + 12, y: r.top - 8 });
      else setAt({ x: align === "end" ? r.right - width : r.left, y: r.bottom + 8 });
    }, delay);
  };
  const hide = () => {
    if (timer.current) clearTimeout(timer.current);
    setAt(null);
  };
  /** A click or right-click means the person is acting, not reading: close and stay closed until they move away. */
  const hush = () => {
    quiet.current = true;
    hide();
  };
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  useEffect(() => {
    if (!at) return;
    const off = () => setAt(null);
    window.addEventListener("scroll", off, true);
    window.addEventListener("contextmenu", off, true);
    window.addEventListener("pointerdown", off, true);
    return () => {
      window.removeEventListener("scroll", off, true);
      window.removeEventListener("contextmenu", off, true);
      window.removeEventListener("pointerdown", off, true);
    };
  }, [at]);

  return (
    <span
      ref={ref}
      className={cx("relative", className)}
      tabIndex={focusable ? 0 : undefined}
      aria-describedby={at ? id : undefined}
      onPointerEnter={(e) => e.pointerType === "mouse" && show(HOVER_DELAY)}
      onPointerLeave={() => {
        quiet.current = false;
        hide();
      }}
      onPointerDownCapture={hush}
      onContextMenuCapture={hush}
      // Keyboard focus opens it at once; focus from a mouse click does not.
      onFocus={(e) => e.target.matches(":focus-visible") && show(0)}
      onBlur={hide}
      onKeyDown={(e) => e.key === "Escape" && hide()}
    >
      {children}
      {at ? <FloatingCard id={id} x={at.x} y={at.y} width={width}>{card}</FloatingCard> : null}
    </span>
  );
}

function FloatingCard({ id, x, y, width, children }: { id: string; x: number; y: number; width: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const pos = useClamp(ref, x, y);
  return createPortal(
    <div
      ref={ref}
      id={id}
      role="tooltip"
      className={cx(floatCard, "float-in pointer-events-none fixed z-[55] p-4 text-[13px] text-ink-2")}
      style={{ left: pos.left, top: pos.top, width }}
    >
      {children}
    </div>,
    document.body,
  );
}

/** A thin bar against a limit, with the figures in mono. Used in hover cards and headers. */
export function Meter({ used, of, tone }: { used: number; of: number; tone?: "accent" | "warn" | "bad" }) {
  const pct = of > 0 ? Math.min(100, (used / of) * 100) : 0;
  const t = tone ?? (pct >= 100 ? "bad" : pct >= 80 ? "warn" : "accent");
  return (
    <span className="block h-1 overflow-hidden rounded-sm bg-line" role="img" aria-label={`${Math.round(pct)}% used`}>
      <span className={cx("block h-full min-w-0.5 rounded-sm", t === "bad" ? "bg-bad" : t === "warn" ? "bg-warn-strong" : "bg-chart")} style={{ width: `${pct}%` }} />
    </span>
  );
}

// --------------------------------------------------------- Drawer and modal

let locks = 0;
/**
 * While a drawer or window is open, only it scrolls: the page behind keeps its place and loses its
 * scrollbar, and the gap the scrollbar leaves is padded so nothing shifts sideways.
 */
export function useScrollLock(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const root = document.documentElement;
    if (locks++ === 0) {
      const gap = window.innerWidth - root.clientWidth;
      root.style.overflow = "hidden";
      if (gap > 0) root.style.paddingRight = `${gap}px`;
    }
    return () => {
      if (--locks === 0) {
        root.style.overflow = "";
        root.style.paddingRight = "";
      }
    };
  }, [on]);
}

function useDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useScrollLock(open);
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector('[role="menu"]')) onClose();
      if (e.key === "Tab" && ref.current) {
        const f = [...ref.current.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input,textarea,select,[tabindex="0"]')];
        if (!f.length) return;
        const first = f[0]!;
        const last = f[f.length - 1]!;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
      before?.focus?.({ preventScroll: true });
    };
  }, [open, onClose]);
  return ref;
}

/** Detail over the list, from the right. The list keeps its place; Escape or the backdrop closes it. */
export function Drawer({ open, onClose, label, children, width = 520 }: { open: boolean; onClose: () => void; label: string; children: ReactNode; width?: number }) {
  const ref = useDialog(open, onClose);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} aria-hidden />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className="drawer-in absolute inset-y-0 right-0 flex max-w-full flex-col overscroll-contain border-l border-line bg-surface focus:outline-none"
        style={{ width }}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function Modal({ open, onClose, label, children, width = 480 }: { open: boolean; onClose: () => void; label: string; children: ReactNode; width?: number }) {
  const ref = useDialog(open, onClose);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-contain p-4 pt-[10vh]">
      <div className="fixed inset-0 bg-black/60" onClick={onClose} aria-hidden />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className="float-in relative flex max-w-full flex-col rounded-2xl border border-line-strong bg-surface shadow-[var(--shadow-float)] focus:outline-none"
        style={{ width }}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function CloseButton({ onClick, label = "Close" }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-ink"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" aria-hidden>
        <path d="M18 6 6 18M6 6l12 12" />
      </svg>
    </button>
  );
}
