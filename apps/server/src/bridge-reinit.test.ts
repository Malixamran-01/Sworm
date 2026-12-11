import { describe, expect, it } from "vitest";
import { reinitOnReconnect } from "./bridge";

describe("bridge settings after a restart", () => {
  it("sends the connection's settings again once the device reconnects, and only then", async () => {
    const sent: { method: string; params: unknown }[] = [];
    let link: number | null = 1;
    const request = reinitOnReconnect(
      async (method, params) => (sent.push({ method, params }), { ok: method }),
      async () => link,
    );
    const settings = { cmp: "1.0", config: { allowedTools: "WebSearch,WebFetch" }, secrets: {} };
    await request("initialize", settings);
    await request("agent.startRun", { input: 1 });
    expect(sent.map((s) => s.method)).toEqual(["initialize", "agent.startRun"]);

    // The bridge restarted: its target is a new process that has not seen the settings.
    link = 2;
    await request("agent.startRun", { input: 2 });
    await request("agent.events", {});
    expect(sent.map((s) => s.method)).toEqual(["initialize", "agent.startRun", "initialize", "agent.startRun", "agent.events"]);
    expect(sent[2]!.params).toEqual(settings);

    // Offline: nothing to send it to, so the call goes as it is and fails there.
    link = null;
    await request("health", {});
    expect(sent.at(-1)!.method).toBe("health");
  });
});
