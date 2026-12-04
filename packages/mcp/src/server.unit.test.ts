import { mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "./server.js";
import { TOOL_NAME, findBestRefactoringLine, type AnalyzingEngine } from "./tool.js";

const metrics = (n: number) => ({ n }) as never;

function fakeEngine(recording: unknown, onAnalyze?: () => void): () => AnalyzingEngine {
  return () => ({
    async analyze() {
      onAnalyze?.();
      return { recording } as never;
    },
  });
}

async function connect(createEngine: () => AnalyzingEngine) {
  const server = createServer(createEngine);
  const client = new Client({ name: "test", version: "0.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

let dir: string;
let file: string;
const SOURCE = "export const x = 1;\n";

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "mcp-unit-"));
  file = path.join(dir, "target.ts");
  writeFileSync(file, SOURCE);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("MCP wiring", () => {
  it("exposes one tool with a required string `path` input", async () => {
    const client = await connect(fakeEngine({}));
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(1);
    expect(tools[0]!.name).toBe(TOOL_NAME);
    const schema = tools[0]!.inputSchema as { properties: Record<string, { type: string }>; required: string[] };
    expect(schema.properties.path.type).toBe("string");
    expect(schema.required).toEqual(["path"]);
  });

  it("returns the Best_Line with annotations and original/final metrics", async () => {
    const recording = {
      originalMetrics: metrics(0),
      bestLine: [
        { index: 1, kind: "a", displayName: "A", description: "d1", annotation: "n1", metricsAfter: metrics(1) },
        { index: 2, kind: "b", displayName: "B", description: "d2", annotation: "n2", metricsAfter: metrics(2) },
      ],
    };
    const client = await connect(fakeEngine(recording));
    const res = (await client.callTool({ name: TOOL_NAME, arguments: { path: file } })) as {
      isError?: boolean;
      content: { type: string; text: string }[];
    };
    expect(res.isError).toBeFalsy();
    const body = JSON.parse(res.content[0]!.text);
    expect(body.ok).toBeUndefined();
    expect(body.bestLine).toEqual([
      { index: 1, kind: "a", displayName: "A", description: "d1", annotation: "n1" },
      { index: 2, kind: "b", displayName: "B", description: "d2", annotation: "n2" },
    ]);
    expect(body.originalMetrics).toEqual({ n: 0 });
    expect(body.finalMetrics).toEqual({ n: 2 });
  });

  it("treats an empty Best_Line as success with identical metrics", async () => {
    const result = await findBestRefactoringLine(file, fakeEngine({ originalMetrics: metrics(5), bestLine: [] }));
    expect(result).toEqual({
      ok: true,
      bestLine: [],
      originalMetrics: { n: 5 },
      finalMetrics: { n: 5 },
    });
  });

  it("passes Engine errors through with no partial Best_Line", async () => {
    const client = await connect(() => ({
      async analyze() {
        throw new Error("baseline tests fail");
      },
    }));
    const res = (await client.callTool({ name: TOOL_NAME, arguments: { path: file } })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toBe("baseline tests fail");
    expect(res.content[0]!.text).not.toContain("bestLine");
  });

  it("rejects an invalid path without starting the Engine", async () => {
    let started = false;
    const create = () => {
      started = true;
      return fakeEngine({})();
    };
    const result = await findBestRefactoringLine(path.join(dir, "missing.ts"), create);
    expect(result.ok).toBe(false);
    expect(started).toBe(false);
  });

  it("leaves project files byte-identical after invocation", async () => {
    const other = path.join(dir, "other.ts");
    writeFileSync(other, "export {};\n");
    const before = readdirSync(dir).sort();
    const client = await connect(fakeEngine({ originalMetrics: metrics(0), bestLine: [] }));
    await client.callTool({ name: TOOL_NAME, arguments: { path: file } });
    expect(readdirSync(dir).sort()).toEqual(before);
    expect(readFileSync(file, "utf8")).toBe(SOURCE);
    expect(readFileSync(other, "utf8")).toBe("export {};\n");
  });
});
