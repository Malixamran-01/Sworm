import type { ReactNode, SVGProps } from "react";

/**
 * Marks: the line icon that stands for a thing (a connection, a step, a workspace) wherever it is
 * listed. Drawn bare in the thing's colour, never on a tile or in a box. 24 px grid, stroke 1.5.
 */
export type MarkName =
  | "model"
  | "local"
  | "agent"
  | "workflow"
  | "tool"
  | "knowledge"
  | "search"
  | "trigger"
  | "channel"
  | "device"
  | "storage"
  | "media"
  | "module"
  | "api"
  | "terminal"
  | "webhook"
  | "workspace"
  | "text"
  | "branch"
  | "router"
  | "merge"
  | "stop"
  | "approval"
  | "lookup"
  | "budget"
  | "calendar"
  | "chart"
  | "shield"
  | "globe"
  | "people"
  | "folder"
  | "cart"
  | "pen"
  | "cloud"
  | "pulse"
  | "megaphone"
  | "headset"
  | "card"
  | "code"
  | "tasks"
  | "key"
  | "signin"
  | "open";

const svg = (size: number): SVGProps<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
});

const PATHS: Record<MarkName, ReactNode> = {
  // A spark: a model that writes.
  model: (
    <path d="M12 3.5c.6 3.9 2.6 5.9 6.5 6.5-3.9.6-5.9 2.6-6.5 6.5-.6-3.9-2.6-5.9-6.5-6.5 3.9-.6 5.9-2.6 6.5-6.5zM18.5 15.5c.3 1.6 1 2.3 2.5 2.5-1.5.2-2.2.9-2.5 2.5-.3-1.6-1-2.3-2.5-2.5 1.5-.2 2.2-.9 2.5-2.5z" />
  ),
  // A machine on the desk: a model run here.
  local: (
    <>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4M12 7.5c.3 1.5 1 2.2 2.5 2.5-1.5.3-2.2 1-2.5 2.5-.3-1.5-1-2.2-2.5-2.5 1.5-.3 2.2-1 2.5-2.5z" />
    </>
  ),
  agent: (
    <>
      <rect x="4.5" y="8" width="15" height="11" rx="3" />
      <path d="M12 8V4.5M10.5 4.5h3M9.5 13v1M14.5 13v1M2.5 13v2M21.5 13v2" />
    </>
  ),
  workflow: (
    <>
      <rect x="3" y="3.5" width="7" height="6" rx="1.5" />
      <rect x="14" y="14.5" width="7" height="6" rx="1.5" />
      <path d="M6.5 9.5v3a2 2 0 0 0 2 2h5.5" />
    </>
  ),
  tool: (
    <>
      <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.4-3.4a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z" />
    </>
  ),
  knowledge: (
    <>
      <path d="M4 19.5V5a1.5 1.5 0 0 1 1.5-1.5H18a1 1 0 0 1 1 1V17H6a2 2 0 0 0-2 2.5 2 2 0 0 0 2 1.5h13" />
      <path d="M8.5 8h6" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.4-4.4" />
    </>
  ),
  lookup: (
    <>
      <path d="M4 18V5a1.5 1.5 0 0 1 1.5-1.5H15l4 4V11" />
      <circle cx="15" cy="16" r="3.5" />
      <path d="m20.5 21.5-3-3" />
    </>
  ),
  trigger: <path d="M13 2.5 4.5 13.5H12l-1 8 8.5-11H12z" />,
  channel: <path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12z" />,
  device: (
    <>
      <rect x="6" y="6" width="12" height="12" rx="2" />
      <path d="M9.5 2.5v3.5M14.5 2.5v3.5M9.5 18v3.5M14.5 18v3.5M2.5 9.5H6M2.5 14.5H6M18 9.5h3.5M18 14.5h3.5" />
    </>
  ),
  storage: (
    <>
      <ellipse cx="12" cy="5.5" rx="7.5" ry="2.5" />
      <path d="M4.5 5.5v13c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5v-13M4.5 12c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5" />
    </>
  ),
  media: (
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="2" />
      <circle cx="9" cy="10" r="1.75" />
      <path d="m21 16-5-5-9 8.5" />
    </>
  ),
  module: (
    <>
      <path d="M12 2.5 20.5 7v10L12 21.5 3.5 17V7z" />
      <path d="M3.5 7 12 11.5 20.5 7M12 11.5v10" />
    </>
  ),
  api: (
    <path d="M8 4.5c-2 0-2.5 1-2.5 2.5v2.5c0 1.2-.8 2.5-2 2.5 1.2 0 2 1.3 2 2.5V17c0 1.5.5 2.5 2.5 2.5M16 4.5c2 0 2.5 1 2.5 2.5v2.5c0 1.2.8 2.5 2 2.5-1.2 0-2 1.3-2 2.5V17c0 1.5-.5 2.5-2.5 2.5" />
  ),
  terminal: (
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="2" />
      <path d="m7 9.5 3 2.5-3 2.5M12.5 15H17" />
    </>
  ),
  webhook: (
    <>
      <path d="M18 16.5a3.5 3.5 0 1 1-3.4 4.3H9" />
      <path d="M6 16.5a3.5 3.5 0 1 1 1.8-6.5L12 3.5" />
      <path d="M12 7a3.5 3.5 0 1 1 3.3 4.7L18 16.5" />
    </>
  ),
  workspace: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
    </>
  ),
  text: <path d="M5 6.5V5h14v1.5M12 5v14M9 19h6" />,
  branch: (
    <>
      <circle cx="6" cy="5.5" r="2" />
      <circle cx="6" cy="18.5" r="2" />
      <circle cx="18" cy="8" r="2" />
      <path d="M6 7.5v9M18 10c0 4-6 3-11.2 7" />
    </>
  ),
  router: (
    <path d="M3.5 12h5l3.5-6.5h8.5M12 12h8.5M8.5 12l3.5 6.5h8.5M17.5 3 20.5 5.5 17.5 8M17.5 9.5l3 2.5-3 2.5M17.5 16l3 2.5-3 2.5" />
  ),
  merge: (
    <path d="M6 3.5v4.5a6 6 0 0 0 6 6h0a6 6 0 0 1 6 6v.5M18 3.5v4.5a6 6 0 0 1-6 6M9 17.5l3 3 3-3M12 14v6.5" />
  ),
  stop: <rect x="5.5" y="5.5" width="13" height="13" rx="2" />,
  approval: (
    <>
      <path d="M15 20v-1.5a4 4 0 0 0-4-4H6.5a4 4 0 0 0-4 4V20" />
      <circle cx="8.75" cy="7.5" r="3.5" />
      <path d="m16 11 2 2 4-4" />
    </>
  ),
  budget: (
    <>
      <path d="M19 7V5.5A1.5 1.5 0 0 0 17.5 4h-12A2.5 2.5 0 0 0 3 6.5v11A2.5 2.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15" />
      <path d="M21 9h-5a3 3 0 0 0 0 6h5zM16.5 12h.01" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M8 3v4M16 3v4M3.5 10h17" />
    </>
  ),
  chart: (
    <>
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.2 7.5 9.5 4.3-1.3 7.5-4.9 7.5-9.5V6z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.3 2.4 3.5 5.2 3.5 8.5s-1.2 6.1-3.5 8.5c-2.3-2.4-3.5-5.2-3.5-8.5S9.7 5.9 12 3.5z" />
    </>
  ),
  people: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.2a6.5 6.5 0 0 1 3 5.8" />
    </>
  ),
  folder: (
    <>
      <path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h4.5l2 2.5H19a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19.5H5A1.5 1.5 0 0 1 3.5 18z" />
    </>
  ),
  cart: (
    <>
      <circle cx="9" cy="20" r="1.25" />
      <circle cx="18" cy="20" r="1.25" />
      <path d="M2.5 3.5h2.5l2.4 11.2a1.5 1.5 0 0 0 1.5 1.3h8.7a1.5 1.5 0 0 0 1.5-1.2l1.4-7.3H6" />
    </>
  ),
  pen: (
    <>
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4z" />
      <path d="m14.5 5.5 3 3" />
    </>
  ),
  cloud: (
    <>
      <path d="M7 19a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.6 1.5A3.75 3.75 0 0 1 17.5 19z" />
    </>
  ),
  pulse: (
    <>
      <path d="M3 12h4l2.5-6 5 12 2.5-6h4" />
    </>
  ),
  megaphone: (
    <>
      <path d="M3.5 10v4a1 1 0 0 0 1 1H7l9 4.5v-15L7 9H4.5a1 1 0 0 0-1 1zM7 15l1.5 5M19.5 9.5a3.5 3.5 0 0 1 0 5" />
    </>
  ),
  headset: (
    <>
      <path d="M4 14v-2a8 8 0 0 1 16 0v2" />
      <rect x="3.5" y="13" width="4" height="6" rx="1.5" />
      <rect x="16.5" y="13" width="4" height="6" rx="1.5" />
      <path d="M18.5 19a3 3 0 0 1-3 2.5H12" />
    </>
  ),
  card: (
    <>
      <rect x="2.5" y="5" width="19" height="14" rx="2" />
      <path d="M2.5 10h19M6.5 15h3" />
    </>
  ),
  code: (
    <>
      <path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.5 4.5l-3 15" />
    </>
  ),
  tasks: (
    <>
      <path d="M10 6h10M10 12h10M10 18h10" />
      <path d="m3.5 6 1.5 1.5L7.5 5M3.5 12l1.5 1.5L7.5 11" />
      <circle cx="5.5" cy="18" r="1.25" />
    </>
  ),
  key: (
    <>
      <circle cx="7.5" cy="15.5" r="4" />
      <path d="m10.5 12.5 9-9M16.5 6.5l3 3M14 9l2 2" />
    </>
  ),
  signin: (
    <>
      <path d="M14 3.5h4.5A1.5 1.5 0 0 1 20 5v14a1.5 1.5 0 0 1-1.5 1.5H14M10 16.5l4.5-4.5L10 7.5M14.5 12H4" />
    </>
  ),
  open: (
    <>
      <rect x="4" y="10.5" width="16" height="10" rx="2" />
      <path d="M8 10.5V7a4 4 0 0 1 7.7-1.5" />
    </>
  ),
};

export function Mark({
  name,
  size = 16,
  color,
  className,
  title,
}: {
  name: MarkName;
  size?: number;
  color?: string;
  className?: string;
  title?: string;
}) {
  return (
    <svg
      {...svg(size)}
      className={className}
      style={color ? { color } : undefined}
    >
      {title ? <title>{title}</title> : null}
      {PATHS[name]}
    </svg>
  );
}

/** What a module is, from its id: the mark that stands for it in every list. */
export function markForModule(id: string, name = ""): MarkName {
  const s = `${id} ${name}`.toLowerCase();
  if (/local-models|ollama|llama|local model/.test(s)) return "local";
  if (/anthropic|openai|mock-model|model|gpt|claude|gemini|mistral/.test(s))
    return "model";
  if (/a2a|agent/.test(s)) return "agent";
  if (/n8n|webhook-workflow|workflow|zapier|make\b/.test(s)) return "workflow";
  if (/notes|knowledge|rag|docs|drive|notion/.test(s)) return "knowledge";
  if (/search/.test(s)) return "search";
  if (/mcp|tool/.test(s)) return "tool";
  if (/cli/.test(s)) return "terminal";
  if (/http|api/.test(s)) return "api";
  if (/webhook|trigger|schedule/.test(s)) return "trigger";
  if (/slack|email|mail|chat|telegram|discord|channel/.test(s))
    return "channel";
  if (/s3|storage|bucket|database|postgres/.test(s)) return "storage";
  if (/image|video|voice|audio|media/.test(s)) return "media";
  return "module";
}

/** The mark of a workflow step, by its kind. */
export const STEP_MARK: Record<string, MarkName> = {
  role: "model",
  tool: "tool",
  lookup: "lookup",
  workspace: "workspace",
  agent: "agent",
  automation: "workflow",
  text: "text",
  branch: "branch",
  classify: "router",
  merge: "merge",
  stop: "stop",
  approval: "approval",
};

/** The mark of each shelf in the app catalogue. */
export const SHELF_MARK: Record<string, MarkName> = {
  ai: "model",
  docs: "knowledge",
  projects: "tasks",
  chat: "channel",
  meetings: "calendar",
  crm: "people",
  marketing: "megaphone",
  support: "headset",
  finance: "card",
  commerce: "cart",
  design: "pen",
  sites: "globe",
  dev: "code",
  cloud: "cloud",
  data: "chart",
  databases: "storage",
  monitoring: "pulse",
  security: "shield",
  search: "search",
  files: "folder",
  people: "people",
  automation: "trigger",
  research: "lookup",
  social: "channel",
};

/** A workspace's mark: its square in the workspace's own colour, as in the sidebar. */
export function WorkspaceMark({
  color,
  size = 10,
}: {
  color: string;
  size?: number;
}) {
  return (
    <span
      aria-hidden
      className="inline-block shrink-0 rounded-[3px]"
      style={{ width: size, height: size, background: color }}
    />
  );
}
