import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { useMe } from "../../lib/auth";
import { Button, cx, ErrorNote, Input, StatusGlyph } from "../../ui";

/** What each tool needs on the person's computer before the bridge can run it. */
const TOOLS: Record<
  string,
  { name: string; install: string; signIn: string; plan: string }
> = {
  claude: {
    name: "Claude Code",
    install: "npm install -g @anthropic-ai/claude-code",
    signIn: "Run claude, type /login and choose your Claude account",
    plan: "Claude Pro or Max",
  },
  codex: {
    name: "the Codex CLI",
    install: "npm install -g @openai/codex",
    signIn: "Run codex login and choose Sign in with ChatGPT",
    plan: "ChatGPT",
  },
  copilot: {
    name: "the GitHub Copilot CLI",
    install: "npm install -g @github/copilot",
    signIn: "Run copilot, type /login and sign in with GitHub",
    plan: "GitHub Copilot",
  },
};

/** A command to run, with a button that copies it. */
function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="flex items-center gap-2">
      <code
        className="min-w-0 flex-1 truncate rounded-md border border-line bg-sunken px-2.5 py-1.5 font-mono text-xs text-ink"
        title={text}
      >
        {text}
      </code>
      <Button
        size="sm"
        type="button"
        onClick={() => {
          void navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? "Copied" : "Copy"}
      </Button>
    </span>
  );
}

function Step({
  n,
  done,
  title,
  children,
}: {
  n: number;
  done: boolean;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <li className="flex gap-3">
      <span
        className={cx(
          "grid h-6 w-6 shrink-0 place-items-center rounded-full border font-mono text-[11px]",
          done ? "border-good/40 text-good" : "border-line text-muted",
        )}
      >
        {done ? <StatusGlyph glyph="done" size={14} /> : n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2 pt-0.5">
        <span className={cx("text-[13px]", done ? "text-ink-2" : "text-ink")}>
          {title}
        </span>
        {children}
      </div>
    </li>
  );
}

/**
 * How to run the bridge from here. When this server offers the bridge package, people install it once
 * from this server's own address and use conclave-bridge, wherever Conclave is hosted. Without it (a
 * development server that has not built it) the commands run from a copy of this project.
 */
export function useBridgeCommands() {
  const pkg = useQuery({
    queryKey: ["bridge-package"],
    queryFn: api.bridgePackage,
    staleTime: 10 * 60_000,
  });
  const origin = location.origin;
  if (pkg.data?.available && pkg.data.path) {
    return {
      ready: true,
      install: `npm install -g ${origin}${pkg.data.path}`,
      where: "In a terminal on your computer",
      run: (args: string) => `conclave-bridge ${args}`,
      origin,
    };
  }
  return {
    ready: !pkg.isLoading,
    install: null,
    where: "In the Conclave folder on your computer",
    run: (args: string) => `npm run bridge -- ${args}`,
    origin,
  };
}

/**
 * Connecting a coding tool on your own plan: install and sign in on your
 * computer, pair it, add the tool, and pick the computer. Each step shows when
 * it is done, from what the server sees of your paired computers.
 */
export function PlanBridgeSetup({
  target,
  device,
  onDevice,
}: {
  target: string;
  device: string;
  onDevice: (name: string) => void;
}) {
  const qc = useQueryClient();
  const me = useMe();
  const toolKey = target.replace(/-plan$/, "");
  const tool = TOOLS[toolKey] ?? TOOLS.claude!;
  const devices = useQuery({
    queryKey: ["devices"],
    queryFn: api.devices,
    refetchInterval: 3_000,
  });
  const mine = (devices.data ?? []).filter((d) => d.userId === me.user.id);
  const [code, setCode] = useState("");
  const claim = useMutation({
    mutationFn: () => api.claimDevice(code.trim()),
    onSuccess: () => {
      setCode("");
      void qc.invalidateQueries({ queryKey: ["devices"] });
    },
  });

  // Pick the computer for them when there is only one sensible choice.
  useEffect(() => {
    if (device || !mine.length) return;
    const ready =
      mine.find((d) => d.targets.some((t) => t.name === target)) ??
      (mine.length === 1 ? mine[0] : undefined);
    if (ready) onDevice(ready.name);
  }, [device, mine, target, onDevice]);

  const chosen = mine.find((d) => d.name === device);
  const added = !!chosen?.targets.some((t) => t.name === target);
  const bridge = useBridgeCommands();

  return (
    <ol className="m-0 flex list-none flex-col gap-4 p-0">
      <Step
        n={1}
        done={added}
        title={`On your computer, install ${tool.name} and sign in with your ${tool.plan} plan`}
      >
        <Command text={tool.install} />
        <span className="text-xs text-muted">
          {tool.signIn}. Skip this if it is already installed and signed in
        </span>
      </Step>

      <Step
        n={2}
        done={mine.length > 0}
        title={
          bridge.install
            ? "Install the bridge and pair your computer"
            : "Pair your computer with Conclave"
        }
      >
        {bridge.install ? (
          <>
            <span className="text-xs text-muted">
              Once per computer. It needs Node 22 or newer, which {tool.name}{" "}
              already uses
            </span>
            <Command text={bridge.install} />
          </>
        ) : null}
        <span className="text-xs text-muted">
          {bridge.where}, run this. It prints a pairing code
        </span>
        <Command text={bridge.run(`pair ${bridge.origin}`)} />
        {/* Inside the connect form, so not a form of its own: Enter pairs instead of saving. */}
        <div className="flex items-center gap-2">
          <Input
            aria-label="Pairing code from the terminal"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="Pairing code, like ABCD-EFGH"
            autoComplete="off"
            className="w-56 font-mono text-[13px] tracking-wider"
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              if (code.trim()) claim.mutate();
            }}
          />
          <Button
            type="button"
            size="sm"
            disabled={!code.trim() || claim.isPending}
            onClick={() => claim.mutate()}
          >
            {claim.isPending ? "Pairing…" : "Pair"}
          </Button>
        </div>
        {claim.data ? (
          <span role="status" className="text-xs text-warn-ink">
            Now type y in the terminal on “{claim.data.name}” to allow it. It
            shows below once confirmed
          </span>
        ) : null}
        <ErrorNote error={claim.error} />
        {mine.length ? (
          <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
            <legend className="mb-1 text-xs text-muted">Your computers</legend>
            {mine.map((d) => (
              <label
                key={d.id}
                className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13px] hover:bg-surface-2"
              >
                <input
                  type="radio"
                  name="plan-device"
                  checked={device === d.name}
                  onChange={() => onDevice(d.name)}
                />
                <span className="flex-1 text-ink">{d.name}</span>
                <span
                  className={cx(
                    "flex items-center gap-1.5 text-xs",
                    d.online ? "text-good" : "text-muted",
                  )}
                >
                  <span
                    className={cx(
                      "h-1.5 w-1.5 rounded-full",
                      d.online ? "bg-good" : "bg-line-strong",
                    )}
                    aria-hidden
                  />
                  {d.online ? "Bridge running" : "Bridge not running"}
                </span>
              </label>
            ))}
          </fieldset>
        ) : null}
      </Step>

      <Step
        n={3}
        done={added && !!chosen?.online}
        title={`Add ${tool.name} and start the bridge`}
      >
        <span className="text-xs text-muted">
          {bridge.install ? "In the same terminal" : "In the same folder"}. It
          checks the tool is installed and signed in
        </span>
        <Command text={bridge.run(`plan add ${toolKey}`)} />
        <span className="text-xs text-muted">
          Then keep this running while tasks use it
        </span>
        <Command text={bridge.run("run")} />
        {chosen ? (
          <span
            className={cx(
              "flex items-center gap-1.5 text-xs",
              added && chosen.online ? "text-good" : "text-muted",
            )}
          >
            <StatusGlyph
              glyph={added && chosen.online ? "done" : "wait"}
              size={14}
            />
            {added && chosen.online
              ? `Ready: ${chosen.name} is running ${target}`
              : added
                ? `${target} is added on ${chosen.name}. Start the bridge there`
                : chosen.online
                  ? `Waiting for ${target} on ${chosen.name}`
                  : `Waiting for the bridge on ${chosen.name}`}
          </span>
        ) : null}
      </Step>
    </ol>
  );
}
