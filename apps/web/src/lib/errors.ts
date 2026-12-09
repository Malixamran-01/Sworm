/**
 * Errors in plain words. The server and the services it calls speak in hosts, status codes and
 * library messages; people need to know what went wrong and what to do about it. Each rule turns a
 * family of raw messages into a short summary and a next step. The raw text is kept for "Details".
 */
export interface PlainError {
  /** What went wrong, in a few words. */
  summary: string;
  /** What to do next, when there is something to do. */
  hint: string | null;
  /** The original message, for the curious and for support. */
  detail: string;
}

type Rule = {
  test: RegExp;
  plain: (m: RegExpMatchArray, raw: string) => Omit<PlainError, "detail">;
};

/** "the MCP server" → "the MCP server"; "n8n" stays "n8n"; a URL becomes its host. */
const nameOf = (s: string) => {
  const t = s.trim().replace(/[.:]+$/, "");
  try {
    if (/^https?:\/\//.test(t)) return new URL(t).host;
  } catch {
    /* not a URL */
  }
  return t;
};

const inDocker = (raw: string) => /host\.docker\.internal/.test(raw);

const RULES: Rule[] = [
  {
    test: /could not reach ollama/i,
    plain: (_m, raw) => ({
      summary: "Ollama isn't running",
      hint: inDocker(raw)
        ? "Open the Ollama app on this computer, then test again. Conclave runs in Docker, so it looks for Ollama on the computer around it"
        : "Open the Ollama app on that computer, then test again",
    }),
  },
  {
    test: /not enough memory|out of memory|insufficient memory|failed to allocate|vram/i,
    plain: () => ({
      summary: "Not enough memory to run this model",
      hint: "Pick a smaller model, use Memory saver, or close other programs",
    }),
  },
  {
    test: /(budget|spend(ing)? limit|monthly limit|limit (was |is )?reached)/i,
    plain: () => ({
      summary: "The spending limit was reached",
      hint: "An owner can raise the limit, or new work waits until next month",
    }),
  },
  {
    test: /\b(401|403)\b|unauthori[sz]ed|forbidden|invalid (api )?key|incorrect api key|api key (is )?(missing|invalid)|refused the (key|code)|not signed in|authentication/i,
    plain: () => ({
      summary: "The key or sign-in was refused",
      hint: "Check the key is right and still active, or sign in again",
    }),
  },
  {
    test: /\b429\b|rate.?limit|too many requests|quota/i,
    plain: () => ({
      summary: "Too many requests right now",
      hint: "The service asked to slow down. Wait a minute, then try again",
    }),
  },
  {
    test: /ENOTFOUND|getaddrinfo|name not resolved|unknown host/i,
    plain: () => ({
      summary: "That address doesn't exist",
      hint: "Check the address for typos",
    }),
  },
  {
    test: /ETIMEDOUT|timed? ?out|did not finish within|deadline exceeded|took too long/i,
    plain: () => ({
      summary: "It took too long to answer",
      hint: "The service may be busy or asleep. Try again in a minute",
    }),
  },
  {
    test: /could not reach (the )?([^:]+?)(?::|\s+at\s|\.|$)/i,
    plain: (m, raw) => ({
      summary: `Can't reach ${nameOf(m[2] ?? "the service")}`,
      hint: inDocker(raw)
        ? "Make sure it is running on this computer. Conclave runs in Docker, so it looks for it on the computer around it"
        : "Make sure it is running and the address is right, then try again",
    }),
  },
  {
    test: /ECONNREFUSED|ECONNRESET|fetch failed|network ?error|socket hang up|connection (was )?refused/i,
    plain: () => ({
      summary: "Can't reach the service",
      hint: "Make sure it is running and the address is right, then try again",
    }),
  },
  {
    test: /\b(500|502|503|504)\b|internal server error|bad gateway|service unavailable|overloaded/i,
    plain: () => ({
      summary: "The service is having trouble",
      hint: "This is on their side. Try again in a few minutes",
    }),
  },
  {
    test: /\b404\b|not found|no such (model|tool|file)/i,
    plain: () => ({
      summary: "Couldn't find what it asked for",
      hint: "The address, model or tool may have been renamed or removed",
    }),
  },
  {
    test: /unexpected token|is not valid json|syntaxerror|invalid json|could not parse/i,
    plain: () => ({
      summary: "Got an answer it couldn't read",
      hint: "The service sent something unexpected. Try again, or check its address",
    }),
  },
  {
    test: /certificate|self.signed|ssl|tls/i,
    plain: () => ({
      summary: "The secure connection wasn't trusted",
      hint: "The service's certificate isn't valid. Check the address uses the right https setup",
    }),
  },
  {
    test: /cancel?led|aborted/i,
    plain: () => ({ summary: "It was cancelled", hint: null }),
  },
];

/** Something a person wrote already reads well: short, a sentence, and no codes or stack lines. */
const readable = (s: string) =>
  s.length <= 160 &&
  !/\b[A-Z]{2,}_[A-Z_]+\b|\bE[A-Z]{3,}\b|\n\s+at |\{|\}|\[object|https?:\/\/\S{30,}/.test(
    s,
  );

export function plainError(raw: unknown): PlainError {
  const detail = (
    raw instanceof Error
      ? raw.message
      : typeof raw === "string"
        ? raw
        : JSON.stringify(raw ?? "")
  ).trim();
  for (const r of RULES) {
    const m = detail.match(r.test);
    if (m) return { ...r.plain(m, detail), detail };
  }
  if (detail && readable(detail)) {
    // Already plain: keep it, without a trailing full stop so it reads like the rest.
    return { summary: detail.replace(/\.$/, ""), hint: null, detail };
  }
  return {
    summary: "Something went wrong",
    hint: "Try again. If it keeps happening, the details below help whoever looks after Conclave",
    detail,
  };
}

/** Summary and next step on one line, for places with room for a single line. */
export const plainLine = (raw: unknown) => {
  const p = plainError(raw);
  return p.hint ? `${p.summary}. ${p.hint}` : p.summary;
};
