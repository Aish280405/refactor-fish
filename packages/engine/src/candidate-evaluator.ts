import { evaluate } from "./evaluator/score.js";
import type { TestCache } from "./test-cache.js";
import { DEFAULT_TEST_TIMEOUT_MS } from "./test-runner.js";
import { contentHash } from "./types.js";
import type {
  Candidate,
  DiscardLogEntry,
  Metrics,
  Position,
  TestFailure,
  TestOutcome,
} from "./types.js";

/** The only part of the Test_Runner the legality pipeline needs. */
export interface CandidateTestRunner {
  run(position: Position, relevantTestFile: string, options?: { timeoutMs?: number }): Promise<TestOutcome>;
}

export interface CandidateEvaluatorOptions {
  testRunner: CandidateTestRunner;
  /** One cache per analysis run (Requirement 11.5); owned by the caller. */
  cache: TestCache;
  relevantTestFile: string;
  /** Per-candidate timeout; default 60 s (Requirement 10.7). */
  timeoutMs?: number;
}

/** A candidate produced while expanding `parent`, in the Move_Generator's stable order. */
export interface PendingCandidate {
  parent: Position;
  candidate: Candidate;
}

export interface LegalMove {
  status: "legal";
  parent: Position;
  candidate: Candidate;
  position: Position;
  contentHash: string;
  metrics: Metrics;
  /** Raw Position score, no Move_Penalty. */
  score: number;
  /** True when the outcome came from the Test_Cache. */
  cached: boolean;
}

export type BlunderReason = "timeout" | "test execution error";

export interface Blunder {
  status: "blunder";
  annotation: "??";
  parent: Position;
  candidate: Candidate;
  position: Position;
  contentHash: string;
  moveDescription: string;
  /** Failing test names and messages; empty for timeout / execution error. */
  failingTests: TestFailure[];
  failureReason?: BlunderReason;
  /** Error message for "test execution error" (Requirement 10.8). */
  errorMessage?: string;
  cached: boolean;
}

export interface DuplicateCandidate {
  parent: Position;
  candidate: Candidate;
  contentHash: string;
}

export interface InapplicableCandidate {
  parent: Position;
  candidate: Candidate;
  reason: string;
}

export interface DepthEvaluation {
  /** Legal_Moves in stable order. */
  legal: LegalMove[];
  /** Blunders in stable order. */
  blunders: Blunder[];
  /** Same-depth duplicates dropped before testing (Requirement 11.4). */
  duplicates: DuplicateCandidate[];
  /** Candidates whose apply() failed; never tested. */
  inapplicable: InapplicableCandidate[];
}

/**
 * Legality pipeline shared by deterministic and LLM candidates (Requirement 9.2):
 * hash, same-depth dedup, cache lookup, test run, classification, scoring.
 */
export class CandidateEvaluator {
  private readonly testRunner: CandidateTestRunner;
  private readonly cache: TestCache;
  private readonly relevantTestFile: string;
  private readonly timeoutMs: number;

  constructor(options: CandidateEvaluatorOptions) {
    this.testRunner = options.testRunner;
    this.cache = options.cache;
    this.relevantTestFile = options.relevantTestFile;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TEST_TIMEOUT_MS;
  }

  /**
   * Evaluates every candidate produced at one depth. Candidates are processed
   * sequentially in the given order, so "first" is well defined and the
   * Test_Runner is never invoked twice for one Content_Hash.
   *
   * When `discardLog` is given, every LLM_Move Blunder is appended to it (Requirement 9.6).
   */
  async evaluateDepth(pending: readonly PendingCandidate[], discardLog?: DiscardLogEntry[]): Promise<DepthEvaluation> {
    const result: DepthEvaluation = { legal: [], blunders: [], duplicates: [], inapplicable: [] };
    const seen = new Set<string>();

    for (const { parent, candidate } of pending) {
      const applied = safeApply(candidate, parent);
      if (!applied.ok) {
        result.inapplicable.push({ parent, candidate, reason: applied.reason });
        continue;
      }
      const position: Position = { sourceText: applied.source, filePath: parent.filePath };

      // 11.1: hash before any test run.
      const hash = contentHash(position.sourceText);
      // 11.4: keep the first candidate per hash at this depth.
      if (seen.has(hash)) {
        result.duplicates.push({ parent, candidate, contentHash: hash });
        continue;
      }
      seen.add(hash);

      const { outcome, cached } = await this.outcomeFor(hash, position);

      if (outcome.kind === "passed") {
        const scored = evaluate(position, outcome);
        if ("notEvaluable" in scored) continue; // unreachable: passed outcomes are evaluable
        result.legal.push({
          status: "legal",
          parent,
          candidate,
          position,
          contentHash: hash,
          metrics: scored.metrics,
          score: scored.score,
          cached,
        });
        continue;
      }

      const blunder = toBlunder(outcome, { parent, candidate, position, contentHash: hash, cached });
      result.blunders.push(blunder);
      if (candidate.move === "LLMMove" && discardLog) {
        discardLog.push({
          kind: "tests-failed",
          reason: blunderReasonText(blunder),
          proposalTitle: candidate.displayName,
          proposalSource: position.sourceText,
        });
      }
    }
    return result;
  }

  /** 11.2: reuse cached outcome; 11.3: store every fresh outcome (including timeout). */
  private async outcomeFor(hash: string, position: Position): Promise<{ outcome: TestOutcome; cached: boolean }> {
    const hit = this.cache.get(hash);
    if (hit) return { outcome: hit.outcome, cached: true };

    let outcome: TestOutcome;
    try {
      outcome = await this.testRunner.run(position, this.relevantTestFile, { timeoutMs: this.timeoutMs });
    } catch (err) {
      outcome = { kind: "error", message: err instanceof Error ? err.message : String(err) };
    }
    this.cache.set(hash, { outcome });
    return { outcome, cached: false };
  }
}

function safeApply(candidate: Candidate, parent: Position): { ok: true; source: string } | { ok: false; reason: string } {
  try {
    const r = candidate.apply(parent);
    if (r.ok && typeof r.resultingSource === "string") return { ok: true, source: r.resultingSource };
    return { ok: false, reason: r.error?.reason ?? "move could not be applied" };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

function toBlunder(
  outcome: Exclude<TestOutcome, { kind: "passed" }>,
  base: Pick<Blunder, "parent" | "candidate" | "position" | "contentHash" | "cached">,
): Blunder {
  const common = {
    status: "blunder" as const,
    annotation: "??" as const,
    ...base,
    moveDescription: base.candidate.describe(),
  };
  switch (outcome.kind) {
    case "failed":
      // 10.3/10.4/11.6
      return { ...common, failingTests: outcome.failures.map((f) => ({ ...f })) };
    case "timeout":
      // 10.7
      return { ...common, failingTests: [], failureReason: "timeout" };
    case "error":
      // 10.8
      return { ...common, failingTests: [], failureReason: "test execution error", errorMessage: outcome.message };
  }
}

function blunderReasonText(b: Blunder): string {
  if (b.failureReason === "timeout") return "tests failed: timeout";
  if (b.failureReason === "test execution error") {
    return `tests failed: test execution error${b.errorMessage ? ` (${b.errorMessage})` : ""}`;
  }
  const names = b.failingTests.map((t) => t.testName).join(", ");
  return names ? `tests failed: ${names}` : "tests failed";
}
