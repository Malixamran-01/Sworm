/**
 * Fitting a tool step's arguments to the tool's own input schema.
 *
 * Workflows are written before anyone knows which tool fills a role, so a
 * step often sends `query` to a tool that calls it `question`, or leaves out
 * an input the tool needs (DeepWiki's `repoName`). This maps what it can and
 * says plainly what is still missing, before any call is made.
 */
export interface ToolInputField {
  key: string;
  description: string;
  type: string;
  required: boolean;
}

export interface FittedToolArgs {
  args: Record<string, unknown>;
  /** Required inputs the step does not give, even after mapping. */
  missing: ToolInputField[];
  /** Arguments the tool does not take; they are left out of the call. */
  unknown: string[];
  /** Arguments sent under another name: [as written, as sent]. */
  renamed: [string, string][];
}

/** Names that mean "the thing to look for or ask", most likely first. */
const ASK_WORDS = ["question", "query", "q", "prompt", "text", "input", "search", "keywords", "topic", "message", "content"];

type Prop = { type?: string | string[]; description?: string; anyOf?: Prop[]; oneOf?: Prop[]; items?: unknown };
type Schema = { properties?: Record<string, Prop>; required?: string[] } | undefined;

/** "string", "number", or "string or array" for inputs that take either. */
function typeOf(p: Prop | undefined): string {
  if (!p) return "string";
  if (Array.isArray(p.type)) return p.type.join(" or ");
  if (p.type) return p.type;
  const alts = p.anyOf ?? p.oneOf;
  return alts?.length ? [...new Set(alts.map(typeOf))].join(" or ") : "string";
}

/** The inputs a tool takes, required ones first. */
export function toolInputs(inputSchema: Record<string, unknown> | undefined): ToolInputField[] {
  const schema = inputSchema as Schema;
  const required = new Set(schema?.required ?? []);
  return Object.entries(schema?.properties ?? {})
    .map(([key, p]) => ({
      key,
      description: (p?.description ?? "").trim(),
      type: typeOf(p),
      required: required.has(key),
    }))
    .sort((a, b) => Number(b.required) - Number(a.required));
}

export function fitToolArgs(args: Record<string, unknown>, inputSchema: Record<string, unknown> | undefined): FittedToolArgs {
  const schema = inputSchema as Schema;
  const props = schema?.properties;
  // A tool that does not describe its inputs gets the arguments as written.
  if (!props || !Object.keys(props).length) return { args, missing: [], unknown: [], renamed: [] };
  const inputs = toolInputs(inputSchema);
  const isText = (f: ToolInputField) => f.type.includes("string");
  const given = (v: unknown) => v !== undefined && v !== null && !(typeof v === "string" && !v.trim());

  const out: Record<string, unknown> = {};
  const extra: [string, unknown][] = [];
  for (const [k, v] of Object.entries(args)) (k in props ? (out[k] = v) : extra.push([k, v]));

  const renamed: [string, string][] = [];
  const open = () => inputs.filter((f) => isText(f) && !given(out[f.key]));
  // Each argument the tool does not know goes to the open text input it most likely means.
  for (const [k, v] of [...extra]) {
    if (!given(v)) continue;
    const choices = open();
    if (!choices.length) break;
    const rank = (f: ToolInputField) => {
      const i = ASK_WORDS.indexOf(f.key.toLowerCase());
      return (f.required ? 0 : 100) + (i === -1 ? 50 : i);
    };
    const pick =
      choices.find((f) => f.key.toLowerCase() === k.toLowerCase()) ??
      // A step that gives just one value, with one open required input: that is where it goes.
      // Otherwise only an input with a clear "ask" name takes it.
      (Object.keys(args).length === 1 && choices.filter((f) => f.required).length === 1 ? choices.find((f) => f.required) : undefined) ??
      [...choices].sort((a, b) => rank(a) - rank(b)).find((f) => ASK_WORDS.includes(f.key.toLowerCase()));
    if (!pick) continue;
    out[pick.key] = v;
    renamed.push([k, pick.key]);
    extra.splice(extra.findIndex(([e]) => e === k), 1);
  }
  // A tool that takes inputs beyond the ones it lists still gets the rest.
  const open_ = (inputSchema as { additionalProperties?: unknown }).additionalProperties;
  const keepExtra = open_ === true || (typeof open_ === "object" && open_ !== null);
  if (keepExtra) for (const [k, v] of extra) out[k] = v;
  return {
    args: out,
    missing: inputs.filter((f) => f.required && !given(out[f.key])),
    unknown: keepExtra ? [] : extra.map(([k]) => k),
    renamed,
  };
}

/** One sentence saying which inputs a tool step still needs, for the step's error and the editor. */
export function missingInputsText(toolName: string, missing: ToolInputField[]): string {
  const list = missing.map((f) => `${f.key}${f.description ? ` (${f.description.replace(/\.$/, "")})` : ""}`);
  const joined = list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : list[0];
  return `${toolName} needs ${joined}, which this step does not give it.`;
}
