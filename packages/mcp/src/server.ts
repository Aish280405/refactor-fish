import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { findBestRefactoringLine, TOOL_NAME, type AnalyzingEngine } from "./tool.js";

export function createServer(createEngine?: () => AnalyzingEngine): McpServer {
  const server = new McpServer({ name: "refactor-fish", version: "0.1.0" });
  server.registerTool(
    TOOL_NAME,
    {
      description:
        "Finds the best verified refactoring line for a TypeScript file (.ts/.tsx). Never modifies files.",
      inputSchema: { path: z.string().describe("Path of the Target_File") },
    },
    async (args: { path?: string }) => {
      const result = await findBestRefactoringLine(args?.path, createEngine);
      if (!result.ok) {
        return { isError: true, content: [{ type: "text" as const, text: result.error }] };
      }
      const { ok: _ok, ...payload } = result;
      return { content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }] };
    },
  );
  return server;
}

export async function startServer(): Promise<void> {
  await createServer().connect(new StdioServerTransport());
}
