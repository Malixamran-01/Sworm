import { describe, expect, it } from "vitest";
import { fitToolArgs, missingInputsText } from "./tool-args";

const deepwiki = {
  type: "object",
  properties: {
    repoName: { type: "string", description: "GitHub repository: owner/repo." },
    question: { type: "string", description: "The question to ask about the repository." },
  },
  required: ["repoName", "question"],
};

describe("fitting tool arguments", () => {
  it("sends a query to the input the tool calls question, and names what is still missing", () => {
    const fit = fitToolArgs({ query: "How does auth work?" }, deepwiki);
    expect(fit.args).toEqual({ question: "How does auth work?" });
    expect(fit.renamed).toEqual([["query", "question"]]);
    expect(fit.missing.map((f) => f.key)).toEqual(["repoName"]);
    expect(missingInputsText("DeepWiki's ask_wiki_question", fit.missing)).toBe(
      "DeepWiki's ask_wiki_question needs repoName (GitHub repository: owner/repo), which this step does not give it.",
    );
  });

  it("passes everything through once the step gives every required input", () => {
    const fit = fitToolArgs({ repoName: "facebook/react", question: "What is a fiber?" }, deepwiki);
    expect(fit).toMatchObject({ args: { repoName: "facebook/react", question: "What is a fiber?" }, missing: [], unknown: [] });
  });

  it("maps a lone argument onto the one required input, whatever it is called", () => {
    const schema = { properties: { url: { type: "string" }, depth: { type: "number" } }, required: ["url"] };
    expect(fitToolArgs({ query: "https://example.com" }, schema).args).toEqual({ url: "https://example.com" });
  });

  it("treats an empty value as missing, and leaves out arguments the tool does not take", () => {
    const fit = fitToolArgs({ repoName: "  ", question: "Why?", colour: "blue" }, deepwiki);
    expect(fit.missing.map((f) => f.key)).toEqual(["repoName"]);
    expect(fit.unknown).toEqual(["colour"]);
    expect(fit.args).toEqual({ repoName: "  ", question: "Why?" });
  });

  it("keeps extra arguments for a tool that takes more than it lists, and everything for one with no schema", () => {
    expect(fitToolArgs({ a: "1", b: "2" }, { properties: { a: { type: "string" } }, additionalProperties: true }).args).toEqual({ a: "1", b: "2" });
    expect(fitToolArgs({ anything: "x" }, {}).args).toEqual({ anything: "x" });
  });
});
