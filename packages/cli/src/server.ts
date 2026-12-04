import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  applyChanges,
  rejectApply,
  type ApplyResult,
  type ApplySelection,
  type ProgressEvent,
  type Recording,
  type TestRunner,
} from "@refactor-fish/engine";
import express from "express";
import { WebSocketServer, type WebSocket } from "ws";

export const DEFAULT_WEB_PORT = 4173;
const LOOPBACK = "127.0.0.1";

/** What POST /api/apply needs from the analysis run. */
export interface ApplyContext {
  /** Absolute path of the real Target_File. */
  targetFilePath: string;
  /** Absolute path of the Relevant_Test_File; undefined when none was found. */
  relevantTestFile: string | undefined;
  testRunner: TestRunner;
}

export interface WebServerOptions {
  /** Directory containing the built Web UI bundle (index.html and assets). */
  staticDir: string;
  apply: ApplyContext;
  /** Preferred port; a free port is chosen when it is in use. Default 4173. */
  port?: number;
  /** Opens the URL in the default browser; rejects/throws on failure. */
  openBrowser?: (url: string) => Promise<void> | void;
  /** Receives the URL line and any notices (CLI passes stdout). */
  log?: (line: string) => void;
  /** Called after the response to a successful apply has been sent (Requirement 21.2, 21.3). */
  onApplied?: (result: Extract<ApplyResult, { kind: "applied" }>) => void;
  /** Called after the response to POST /api/reject has been sent (Requirement 21.4). */
  onRejected?: () => void;
}

export interface WebServerHandle {
  url: string;
  port: number;
  /** Pushes a progress event (depth, positions tested, best line) to all clients. */
  publishProgress(event: ProgressEvent): void;
  /** Stores the final Recording and pushes it to all clients. */
  publishRecording(recording: Recording): void;
  close(): Promise<void>;
}

export type WsMessage =
  | { type: "progress"; score: number; line: ProgressEvent["line"]; depth: number; positionsTested: number }
  | { type: "recording"; recording: Recording };

/** Requirement 1.7: failure to open the browser is a notice, not an error. */
export function browserFailureNotice(url: string, reason: string): string {
  return `Could not open a browser (${reason}). Open this URL manually: ${url}`;
}

export function defaultOpenBrowser(url: string): Promise<void> {
  const [cmd, args]: [string, string[]] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: "ignore", detached: true });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

function listen(server: Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (e: Error) => reject(e);
    server.once("error", onError);
    server.listen(port, LOOPBACK, () => {
      server.off("error", onError);
      resolve();
    });
  });
}

/** Tries the preferred port, then falls back to an OS-assigned free port (Requirement 1.6). */
async function listenWithFallback(server: Server, preferred: number): Promise<void> {
  try {
    await listen(server, preferred);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EADDRINUSE") throw e;
    await listen(server, 0);
  }
}

function parseSelection(body: unknown): ApplySelection | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const sel = (body as { selection?: unknown }).selection;
  if (typeof sel !== "object" || sel === null) return undefined;
  const s = sel as { kind?: unknown; index?: unknown };
  if (s.kind === "best-line") return { kind: "best-line" };
  if (s.kind === "up-to-move" && typeof s.index === "number" && Number.isInteger(s.index)) {
    return { kind: "up-to-move", index: s.index };
  }
  return undefined;
}

/** Requirements 1.1, 1.2, 1.6, 1.7, 17.1, 17.4, 21.6. */
export async function startWebServer(options: WebServerOptions): Promise<WebServerHandle> {
  const log = options.log ?? (() => undefined);
  const progress: ProgressEvent[] = [];
  let recording: Recording | undefined;
  let applying = false;

  const app = express();
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/recording", (_req, res) => {
    if (!recording) {
      res.status(404).json({ error: "The Recording is not ready yet." });
      return;
    }
    res.json(recording);
  });

  app.post("/api/apply", async (req, res) => {
    const selection = parseSelection(req.body);
    if (!selection) {
      res.status(400).json({ error: 'Body must be {"selection": {"kind":"best-line"} | {"kind":"up-to-move","index":n}}.' });
      return;
    }
    if (!recording) {
      res.status(409).json({ error: "The Recording is not ready yet." });
      return;
    }
    if (applying) {
      res.status(409).json({ error: "An apply is already in progress." });
      return;
    }
    applying = true;
    try {
      const result: ApplyResult = await applyChanges({
        targetFilePath: options.apply.targetFilePath,
        originalSource: recording.originalSource,
        bestLine: recording.bestLine,
        selection,
        relevantTestFile: options.apply.relevantTestFile,
        testRunner: options.apply.testRunner,
      });
      if (result.kind === "applied") {
        res.once("finish", () => options.onApplied?.(result));
      }
      res.json(result);
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
    } finally {
      applying = false;
    }
  });

  // Requirement 21.4: Reject never touches the file; it only ends the session.
  app.post("/api/reject", (_req, res) => {
    res.once("finish", () => options.onRejected?.());
    res.json(rejectApply());
  });

  if (existsSync(options.staticDir)) {
    app.use(express.static(options.staticDir));
  }

  const server: Server = createServer(app);
  await listenWithFallback(server, options.port ?? DEFAULT_WEB_PORT);

  const wss = new WebSocketServer({ server, path: "/ws" });
  const send = (ws: WebSocket, msg: WsMessage) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };
  const progressMsg = (e: ProgressEvent): WsMessage => ({
    type: "progress",
    score: e.score,
    line: e.line,
    depth: e.depth,
    positionsTested: e.positionsTested,
  });
  const broadcast = (msg: WsMessage) => {
    for (const client of wss.clients) send(client, msg);
  };
  // Late-joining clients get the history so far.
  wss.on("connection", (ws) => {
    for (const e of progress) send(ws, progressMsg(e));
    if (recording) send(ws, { type: "recording", recording });
  });

  const port = (server.address() as AddressInfo).port;
  const url = `http://localhost:${port}/`;

  log(`Refactor-fish Web UI: ${url}`);
  try {
    await (options.openBrowser ?? defaultOpenBrowser)(url);
  } catch (e) {
    log(browserFailureNotice(url, e instanceof Error ? e.message : String(e)));
  }

  return {
    url,
    port,
    publishProgress(event) {
      progress.push(event);
      broadcast(progressMsg(event));
    },
    publishRecording(r) {
      recording = r;
      broadcast({ type: "recording", recording: r });
    },
    close() {
      return new Promise<void>((resolve) => {
        for (const c of wss.clients) c.terminate();
        wss.close(() => server.close(() => resolve()));
        server.closeAllConnections();
      });
    },
  };
}
