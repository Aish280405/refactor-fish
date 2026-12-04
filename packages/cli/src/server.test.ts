import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { startWebServer, type WebServerHandle } from "./server.js";

const apply = {
  targetFilePath: "/nonexistent/target.ts",
  relevantTestFile: undefined,
  testRunner: {} as never,
};

let handle: WebServerHandle | undefined;
afterEach(async () => {
  await handle?.close();
  handle = undefined;
});

describe("startWebServer", () => {
  it("falls back to a free port, prints the URL, and keeps running when the browser fails", async () => {
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(0, "127.0.0.1", () => r()));
    const busy = (blocker.address() as { port: number }).port;
    const lines: string[] = [];
    handle = await startWebServer({
      staticDir: "/nonexistent",
      apply,
      port: busy,
      openBrowser: () => {
        throw new Error("no browser");
      },
      log: (l) => lines.push(l),
    });
    await new Promise<void>((r) => blocker.close(() => r()));
    expect(handle.port).not.toBe(busy);
    expect(lines[0]).toContain(handle.url);
    expect(lines[1]).toContain("Open this URL manually");
    const res = await fetch(`${handle.url}api/recording`);
    expect(res.status).toBe(404);
  });

  it("serves progress over /ws and rejects invalid apply bodies", async () => {
    handle = await startWebServer({ staticDir: "/nonexistent", apply, openBrowser: () => undefined, port: 0 });
    handle.publishProgress({ score: 1, line: [], depth: 2, positionsTested: 5 } as never);
    const msg = await new Promise<{ type: string; depth: number }>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${handle!.port}/ws`);
      ws.once("message", (d) => {
        ws.close();
        resolve(JSON.parse(String(d)));
      });
      ws.once("error", reject);
    });
    expect(msg).toMatchObject({ type: "progress", depth: 2 });
    const bad = await fetch(`${handle.url}api/apply`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(bad.status).toBe(400);
  });
});
