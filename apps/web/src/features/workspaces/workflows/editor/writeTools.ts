import { edgesOf, type PolicyEffect, type PolicyRuleDto, type WorkspaceDetailDto } from "@conclave/contract";
import { useQueries, useQuery } from "@tanstack/react-query";
import { api } from "../../../../lib/api";
import type { Draft } from "./graph";

const STRICTNESS: Record<PolicyEffect, number> = { allow: 0, ask: 1, deny: 2 };

/**
 * What the rules say about one tool, the way the server decides it: the
 * strictest of the organisation's rules and this workspace's wins; within one
 * of them a rule for the tool beats one for its connection; and a tool that
 * changes things outside asks first until a rule names it.
 */
export function toolEffect(rules: PolicyRuleDto[], connectionId: string, tool: string, sensitive: boolean): PolicyEffect {
  let effect: PolicyEffect = "allow";
  let reviewed = false;
  for (const scope of ["org", "workspace"] as const) {
    const own = rules.filter((r) => r.scope === scope && r.connectionId === connectionId);
    const forTool = own.find((r) => r.tool === tool);
    if (forTool) reviewed = true;
    const rule = forTool ?? own.find((r) => r.tool === null);
    if (rule && STRICTNESS[rule.effect] > STRICTNESS[effect]) effect = rule.effect;
  }
  if (sensitive && !reviewed && effect === "allow") return "ask";
  return effect;
}

/** Whether an approval step that is switched on leads to this step. */
export function approvalBefore(draft: Draft, key: string): boolean {
  const edges = edgesOf(draft.workflow);
  const steps = new Map(draft.workflow.steps.map((s) => [s.key, s]));
  const seen = new Set([key]);
  const queue = [key];
  while (queue.length) {
    const at = queue.shift()!;
    for (const e of edges) {
      if (e.to !== at || seen.has(e.from)) continue;
      seen.add(e.from);
      const s = steps.get(e.from);
      if (s?.kind === "approval" && !s.disabled) return true;
      queue.push(e.from);
    }
  }
  return false;
}

export interface WriteToolCheck {
  tool: string;
  connectionName: string;
  /** "ask": a person approves every run of the step; "deny": a rule never lets it run. */
  effect: "ask" | "deny";
}

/**
 * Tool steps that will not simply run: a write tool with no approval step
 * before it and no rule allowing it (each run stops to ask a person), or a
 * tool a rule never allows.
 */
export function useWriteToolChecks(ws: WorkspaceDetailDto | undefined, draft: Draft | undefined): Map<string, WriteToolCheck> {
  const policies = useQuery({ queryKey: ["policies", ws?.id], queryFn: () => api.workspacePolicies(ws!.id), enabled: !!ws, staleTime: 60_000 });
  const toolSteps = !ws || !draft ? [] : draft.workflow.steps.flatMap((s) => {
    if (s.kind !== "tool" || s.disabled) return [];
    const role = ws.roles.find((r) => r.key === s.role);
    return role?.connectionId && role.model ? [{ key: s.key, connectionId: role.connectionId, tool: role.model }] : [];
  });
  const ids = [...new Set(toolSteps.map((t) => t.connectionId))];
  const lists = useQueries({
    queries: ids.map((id) => ({ queryKey: ["tools", id], queryFn: () => api.tools(id), staleTime: 60_000 })),
  });
  const out = new Map<string, WriteToolCheck>();
  if (!policies.data || !draft) return out;
  for (const t of toolSteps) {
    const info = lists[ids.indexOf(t.connectionId)]?.data?.find((x) => x.name === t.tool);
    if (!info) continue;
    const effect = toolEffect(policies.data.rules, t.connectionId, t.tool, info.sensitive === true);
    if (effect === "allow" || (effect === "ask" && approvalBefore(draft, t.key))) continue;
    const connectionName = policies.data.connections.find((c) => c.id === t.connectionId)?.name ?? "its app";
    out.set(t.key, { tool: t.tool, connectionName, effect });
  }
  return out;
}
