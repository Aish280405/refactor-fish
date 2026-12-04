import path from "node:path";
import {
  Engine,
  VitestTestRunner,
  formatPreflightMessage,
  formatTestsUnrunnableMessage,
  type AnalysisOptions,
  type AnalysisResult,
  type PreflightResult,
  type TestRunner,
} from "@refactor-fish/engine";
import { USAGE, validateCliArgs, type CliOptions, type FileReader } from "./args.js";
import { startWebServer, type WebServerHandle, type WebServerOptions } from "./server.js";

export interface CliIo {
  fs: FileReader;
  stderr: (line: string) => void;
}

export interface CliResult {
  exitCode: number;
  options?: CliOptions;
  source?: string;
}

/**
 * Validates arguments and target file. On any validation failure writes to stderr
 * and returns a non-zero exit code; callers start the Engine/Web UI only on exitCode 0.
 */
export function validateAndReport(argv: readonly string[], io: CliIo): CliResult {
  const result = validateCliArgs(argv, io.fs);
  if (!result.ok) {
    io.stderr(`Error: ${result.error}`);
    if (result.showUsage) io.stderr(USAGE);
    return { exitCode: 1 };
  }
  return { exitCode: 0, options: result.options, source: result.source };
}

/** Default Search_Depth (Requirement 14.3). */
export const DEFAULT_SEARCH_DEPTH = 4;

/** The slice of Engine that the CLI drives; injectable for tests. */
export interface CliEngine {
  runPreflight(targetFilePath: string): Promise<PreflightResult>;
  analyze(options: AnalysisOptions): Promise<AnalysisResult>;
}

export interface CliDeps extends CliIo {
  stdout: (line: string) => void;
  /** Absolute path of the Web UI bundle directory. */
  staticDir: string;
  /** Resolves relative file arguments; defaults to process.cwd(). */
  cwd?: string;
  createEngine?: (projectRoot: string) => CliEngine;
  createTestRunner?: (opts: { projectRoot: string; targetFilePath: string }) => TestRunner;
  startServer?: (options: WebServerOptions) => Promise<WebServerHandle>;
  openBrowser?: WebServerOptions["openBrowser"];
  port?: number;
  /** Receives a function that ends the session (used by the bin for SIGINT). */
  onReady?: (stop: () => void) => void;
}

function findProjectRoot(file: string, fs: FileReader): string {
  let dir = path.dirname(file);
  for (;;) {
    if (fs.exists(path.join(dir, "package.json"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return path.dirname(file);
    dir = parent;
  }
}

/**
 * Runs the whole CLI: validation, preflight, Web UI server, Search, and the
 * Apply/Reject flow. Resolves with the process exit code once the session ends
 * (Requirements 1.1, 2.x, 3.x, 21.2-21.4).
 */
export async function runCli(argv: readonly string[], deps: CliDeps): Promise<number> {
  const validated = validateAndReport(argv, deps);
  if (validated.exitCode !== 0 || !validated.options) return validated.exitCode;
  const options = validated.options;
  const target = path.resolve(deps.cwd ?? process.cwd(), options.file);
  const projectRoot = findProjectRoot(target, deps.fs);

  const engine: CliEngine = deps.createEngine
    ? deps.createEngine(projectRoot)
    : new Engine({ projectRoot, ...(deps.createTestRunner ? { createTestRunner: deps.createTestRunner } : {}) });

  // Preflight (Requirements 2.2, 2.5-2.7): refuse to search without runnable, passing tests.
  let preflight: PreflightResult;
  try {
    preflight = await engine.runPreflight(target);
  } catch (e) {
    deps.stderr(formatTestsUnrunnableMessage(e instanceof Error ? e.message : String(e)));
    return 1;
  }
  if (preflight.status !== "ok") {
    deps.stderr(formatPreflightMessage(preflight) ?? `Preflight status: ${preflight.status}`);
    return 1;
  }
  // Requirements 3.3, 3.5: coverage warning or "unknown" message; the Search continues (3.6).
  const covMessage = formatPreflightMessage(preflight);
  if (covMessage) deps.stdout(covMessage);

  const testRunner = (deps.createTestRunner ?? ((o) => new VitestTestRunner(o)))({
    projectRoot,
    targetFilePath: target,
  });

  let finish!: (code: number) => void;
  const ended = new Promise<number>((resolve) => {
    finish = resolve;
  });

  const startServer = deps.startServer ?? startWebServer;
  const server = await startServer({
    staticDir: deps.staticDir,
    apply: { targetFilePath: target, relevantTestFile: preflight.relevantTestFile, testRunner },
    ...(deps.port !== undefined ? { port: deps.port } : {}),
    ...(deps.openBrowser ? { openBrowser: deps.openBrowser } : {}),
    log: deps.stdout,
    onApplied: (r) => {
      deps.stdout(`Applied ${r.movesApplied} move${r.movesApplied === 1 ? "" : "s"} to ${r.path}`);
      finish(0);
    },
    onRejected: () => {
      deps.stdout("Rejected; the file was not changed.");
      finish(0);
    },
  });
  deps.onReady?.(() => finish(0));

  // Search runs in the background so the Web UI can stream progress and handle apply/reject.
  engine
    .analyze({
      targetFilePath: target,
      searchDepth: options.depth ?? DEFAULT_SEARCH_DEPTH,
      preflight,
      onProgress: (event) => server.publishProgress(event),
    })
    .then(({ recording }) => {
      server.publishRecording(recording);
      if (recording.bestLine.length === 0) deps.stdout("No improvement found.");
    })
    .catch((e: unknown) => {
      deps.stderr(`Analysis failed: ${e instanceof Error ? e.message : String(e)}`);
      finish(1);
    });

  const code = await ended;
  await server.close();
  return code;
}
