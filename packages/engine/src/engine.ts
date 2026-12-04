import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { computeCoverageFromRaw, coverageMessage } from "./coverage.js";
import type { CoverageInfo } from "./recording.js";
import { findRelevantTestFile, VitestTestRunner } from "./test-runner.js";
import type { TestRunner } from "./test-runner.js";
import { annotate } from "./annotator.js";
import { BeamSearch, DEFAULT_BEAM_WIDTH } from "./beam-search.js";
import type { ProgressEvent } from "./beam-search.js";
import { CandidateEvaluator } from "./candidate-evaluator.js";
import { evaluate, scoreOfLine } from "./evaluator/score.js";
import { LLMMoveGenerator } from "./llm-move-generator.js";
import type { LLMFailureRecord } from "./llm-move-generator.js";
import { DeterministicMoveGenerator } from "./moves/deterministic-move-generator.js";
import type { BlunderRecord, LineRecord, MoveRecord, Recording } from "./recording.js";
import { createTestCache } from "./test-cache.js";
import type {
  Candidate,
  DiscardLogEntry,
  GeneratorContext,
  LLMProvider,
  Metrics,
  MoveGenerator,
  Position,
  TestFailure,
  TestOutcome,
} from "./types.js";

export type PreflightStatus = "no-tests" | "tests-failed" | "tests-unrunnable" | "ok";

export interface PreflightResult {
  status: PreflightStatus;
  relevantTestFile?: string;
  failingTests?: TestFailure[];
  /** Present only when status is "ok". */
  coverage?: CoverageInfo;
  /** Shared message for the CLI and Web UI; null when nothing should be shown. */
  message?: string | null;
  /** Coverage warning / unknown text (status "ok" only); null when coverage is adequate. */
  coverageMessage?: string | null;
}

export interface EngineOptions {
  /** Project root; defaults to the nearest ancestor of the target containing package.json. */
  projectRoot?: string;
  /** Injectable runner factory (used by tests). */
  createTestRunner?: (opts: { projectRoot: string; targetFilePath: string }) => TestRunner;
}

export const NO_TESTS_MESSAGE =
  "Refactor-fish needs tests: no test file importing this file was found. Add tests and try again.";
export const TESTS_UNRUNNABLE_MESSAGE = "The tests could not be run";

/** Shared formatter: failing original tests (Requirements 2.5, 2.6). */
export function formatTestsFailedMessage(failures: readonly TestFailure[]): string {
  const lines = failures.map((f) => `  - ${f.testName}`);
  return `The original code fails its tests. Failing tests:\n${lines.join("\n")}`;
}

/** Shared formatter: unrunnable tests (Requirement 2.7). */
export function formatTestsUnrunnableMessage(detail?: string): string {
  return detail ? `${TESTS_UNRUNNABLE_MESSAGE}: ${detail}` : `${TESTS_UNRUNNABLE_MESSAGE}.`;
}

/** Returns the user-facing message for a preflight result, or null when none applies. */
export function formatPreflightMessage(result: PreflightResult): string | null {
  switch (result.status) {
    case "no-tests":
      return NO_TESTS_MESSAGE;
    case "tests-failed":
      return formatTestsFailedMessage(result.failingTests ?? []);
    case "tests-unrunnable":
      return result.message ?? formatTestsUnrunnableMessage();
    case "ok":
      return result.coverageMessage ?? null;
  }
}

export interface AnalysisOptions {
  targetFilePath: string;
  searchDepth: 3 | 4;
  /** Default 3. */
  beamWidth?: number;
  /** undefined => deterministic-only. */
  llmProvider?: LLMProvider;
  onProgress?: (event: ProgressEvent) => void;
  /** Reuse a preflight result already obtained by the caller; must have status "ok". */
  preflight?: PreflightResult;
}

export interface AnalysisResult {
  recording: Recording;
  /** LLM proposals discarded during this run (Requirements 9.3, 9.6, 9.8). */
  discardLog: DiscardLogEntry[];
  /** Provider errors and timeouts, one per failed expansion (Requirement 9.4). */
  llmFailures: LLMFailureRecord[];
}

/** Thrown by `analyze` when preflight does not report "ok". */
export class PreflightNotOkError extends Error {
  readonly preflight: PreflightResult;
  constructor(preflight: PreflightResult) {
    super(formatPreflightMessage(preflight) ?? `Preflight status: ${preflight.status}`);
    this.name = "PreflightNotOkError";
    this.preflight = preflight;
  }
}

/** Deterministic candidates first, then LLM candidates; both enter the same pipeline. */
class CombinedMoveGenerator implements MoveGenerator {
  constructor(
    private readonly deterministic: MoveGenerator,
    private readonly llm: MoveGenerator | undefined,
  ) {}

  async generate(position: Position, context: GeneratorContext): Promise<Candidate[]> {
    const out = await this.deterministic.generate(position, context);
    if (!this.llm) return out;
    return [...out, ...(await this.llm.generate(position, context))];
  }
}

const passed: TestOutcome = { kind: "passed" };

function findProjectRoot(targetFilePath: string): string {
  let dir = path.dirname(path.resolve(targetFilePath));
  for (;;) {
    if (existsSync(path.join(dir, "package.json"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return path.dirname(path.resolve(targetFilePath));
    dir = parent;
  }
}

export class Engine {
  constructor(private readonly options: EngineOptions = {}) {}

  private resolve(targetFilePath: string): { target: string; projectRoot: string } {
    const target = path.resolve(targetFilePath);
    const projectRoot = this.options.projectRoot
      ? path.resolve(this.options.projectRoot)
      : findProjectRoot(target);
    return { target, projectRoot };
  }

  /**
   * Runs the Search and assembles the Recording. All work happens on in-memory
   * Positions plus the Test_Runner's temp copies; the Target_File is only read.
   * Each call creates its own Test_Cache (Requirement 11.5).
   */
  async analyze(options: AnalysisOptions): Promise<AnalysisResult> {
    const { target, projectRoot } = this.resolve(options.targetFilePath);
    const preflight = options.preflight ?? (await this.runPreflight(target));
    if (preflight.status !== "ok" || !preflight.relevantTestFile || !preflight.coverage) {
      throw new PreflightNotOkError(preflight);
    }

    const searchDepth = options.searchDepth;
    const beamWidth = options.beamWidth ?? DEFAULT_BEAM_WIDTH;
    const sourceText = await readFile(target, "utf8");
    const root: Position = { sourceText, filePath: path.relative(projectRoot, target) };

    const runner = (this.options.createTestRunner ?? ((o) => new VitestTestRunner(o)))({
      projectRoot,
      targetFilePath: target,
    });
    const cache = createTestCache();
    const evaluator = new CandidateEvaluator({
      testRunner: runner,
      cache,
      relevantTestFile: preflight.relevantTestFile,
    });

    const scoredRoot = evaluate(root, passed);
    if ("notEvaluable" in scoredRoot) throw new Error("original Position could not be evaluated");

    const llm = options.llmProvider ? new LLMMoveGenerator() : undefined;
    const generator = new CombinedMoveGenerator(new DeterministicMoveGenerator(), llm);
    const context: GeneratorContext = { llmProvider: options.llmProvider, discardLog: [] };

    const rawEvents: ProgressEvent[] = [];
    const search = new BeamSearch({
      evaluator,
      rootScore: scoredRoot.score,
      onProgress: (event) => {
        rawEvents.push(event);
        options.onProgress?.(event);
      },
    });
    const result = await search.run(root, searchDepth, beamWidth, generator, context);

    // Position and evaluation after each Candidate, taken from the explored nodes.
    const range = Math.abs(scoredRoot.score);
    const afterOf = new Map<Candidate, Position>();
    const lineLength = new Map<Position, number>([[root, 0]]);
    for (const node of result.allLines) {
      lineLength.set(node.position, node.line.length);
      const last = node.line[node.line.length - 1];
      if (last) afterOf.set(last, node.position);
    }
    const evalCache = new Map<Position, { metrics: Metrics; score: number }>([
      [root, scoredRoot],
    ]);
    const evalOf = (p: Position) => {
      let e = evalCache.get(p);
      if (!e) {
        const s = evaluate(p, passed);
        if ("notEvaluable" in s) throw new Error("explored Position could not be evaluated");
        e = s;
        evalCache.set(p, e);
      }
      return e;
    };
    const moveRecords = (line: readonly Candidate[]): MoveRecord[] => {
      const out: MoveRecord[] = [];
      let before = root;
      line.forEach((candidate, i) => {
        const after = afterOf.get(candidate);
        if (!after) throw new Error("Line contains a Move with no explored Position");
        const b = evalOf(before);
        const a = evalOf(after);
        out.push({
          index: i + 1,
          kind: candidate.move,
          displayName: candidate.displayName,
          description: candidate.describe(),
          annotation: annotate(a.score - b.score, range),
          sourceBefore: before.sourceText,
          sourceAfter: after.sourceText,
          metricsBefore: b.metrics,
          metricsAfter: a.metrics,
          scoreBefore: b.score,
          scoreAfter: a.score,
        });
        before = after;
      });
      return out;
    };

    const allLines: LineRecord[] = result.allLines.map((n) => ({
      moves: moveRecords(n.line),
      finalScore: scoreOfLine(n.score, n.line.length),
    }));
    const blunders: BlunderRecord[] = result.blunders.map((b) => {
      const rec: BlunderRecord = {
        moveDescription: b.moveDescription,
        lineIndex: (lineLength.get(b.parent) ?? 0) + 1,
        failingTests: b.failingTests.map((t): TestFailure => ({ ...t })),
      };
      if (b.failureReason) rec.failureReason = b.failureReason;
      return rec;
    });

    const recording: Recording = {
      formatVersion: 1,
      targetFileName: path.basename(target),
      originalSource: sourceText,
      originalMetrics: scoredRoot.metrics,
      originalScore: scoredRoot.score,
      searchSettings: { searchDepth, beamWidth, llmEnabled: options.llmProvider !== undefined },
      coverage: {
        percent: preflight.coverage.percent,
        unknown: preflight.coverage.unknown,
        belowThreshold: preflight.coverage.belowThreshold,
      },
      allLines,
      bestLine: moveRecords(result.bestLine),
      blunders,
      progressEvents: rawEvents.map((e) => ({
        score: e.score,
        line: moveRecords(e.line),
        depth: e.depth,
        positionsTested: e.positionsTested,
      })),
    };

    return { recording, discardLog: context.discardLog, llmFailures: llm?.failures ?? [] };
  }

  /**
   * Pre-flight: locate the Relevant_Test_File, run it on the original Position
   * with coverage, and classify the outcome. Never starts a Search and never
   * writes to the Target_File. Coverage warnings do not require confirmation:
   * callers continue to Search whenever status is "ok" (Requirement 3.6).
   */
  async runPreflight(targetFilePath: string): Promise<PreflightResult> {
    const target = path.resolve(targetFilePath);
    const projectRoot = this.options.projectRoot
      ? path.resolve(this.options.projectRoot)
      : findProjectRoot(target);

    const relevantTestFile = await findRelevantTestFile(target, projectRoot);
    if (!relevantTestFile) {
      return { status: "no-tests", message: NO_TESTS_MESSAGE };
    }

    const sourceText = await readFile(target, "utf8");
    const runner = (this.options.createTestRunner ?? ((o) => new VitestTestRunner(o)))({
      projectRoot,
      targetFilePath: target,
    });
    const { outcome, coverage: raw } = await runner.runWithCoverage(
      { sourceText, filePath: path.relative(projectRoot, target) },
      relevantTestFile,
    );

    switch (outcome.kind) {
      case "failed": {
        const result: PreflightResult = {
          status: "tests-failed",
          relevantTestFile,
          failingTests: outcome.failures,
        };
        result.message = formatTestsFailedMessage(outcome.failures);
        return result;
      }
      case "error":
        return {
          status: "tests-unrunnable",
          relevantTestFile,
          message: formatTestsUnrunnableMessage(outcome.message),
        };
      case "timeout":
        return {
          status: "tests-unrunnable",
          relevantTestFile,
          message: formatTestsUnrunnableMessage("the test run timed out"),
        };
      case "passed": {
        const coverage = computeCoverageFromRaw(raw);
        const covMsg = coverageMessage(coverage);
        return {
          status: "ok",
          relevantTestFile,
          coverage,
          coverageMessage: covMsg,
          message: covMsg,
        };
      }
    }
  }
}
