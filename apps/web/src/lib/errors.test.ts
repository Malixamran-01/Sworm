import { describe, expect, it } from "vitest";
import { plainError, plainLine } from "./errors";

describe("errors in plain words", () => {
  it("says Ollama is not running, and why Docker matters", () => {
    const p = plainError("Could not reach Ollama at http://host.docker.internal:11434. Open Ollama on that computer, then try again.");
    expect(p.summary).toBe("Ollama isn't running");
    expect(p.hint).toMatch(/Docker/);
    expect(p.detail).toMatch(/host\.docker\.internal/);
  });
  it("names the service it could not reach", () => {
    expect(plainError("Could not reach the MCP server: fetch failed").summary).toBe("Can't reach MCP server");
    expect(plainError("Could not reach n8n: ECONNREFUSED 127.0.0.1:5678").summary).toBe("Can't reach n8n");
  });
  it("turns status codes and library errors into what happened", () => {
    expect(plainError("Request failed with status 401").summary).toBe("The key or sign-in was refused");
    expect(plainError("429 Too Many Requests").summary).toBe("Too many requests right now");
    expect(plainError("getaddrinfo ENOTFOUND api.exmaple.com").summary).toBe("That address doesn't exist");
    expect(plainError("Unexpected token < in JSON at position 0").summary).toBe("Got an answer it couldn't read");
    expect(plainError("503 Service Unavailable").summary).toBe("The service is having trouble");
  });
  it("keeps a message that already reads well", () => {
    expect(plainError("Name is required.").summary).toBe("Name is required");
    expect(plainLine("Name is required.")).toBe("Name is required");
  });
  it("never shows a stack or code dump as the summary", () => {
    const p = plainError("TypeError: Cannot read properties of undefined (reading 'x')\n    at foo (/app/x.js:1:2)");
    expect(p.summary).toBe("Something went wrong");
    expect(p.detail).toMatch(/TypeError/);
  });
});
