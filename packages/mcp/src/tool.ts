import { statSync } from "node:fs";
import path from "node:path";
import { Engine, type AnalysisResult } from "@refactor-fish/engine";

export const TOOL_NAME = "find_best_refactoring_line";

export interface BestLineMove {
  index: number;
  kind: string;
  displayName: string;
  description: string;
  annotation: string;
}

export type MetricsSnapshot = AnalysisResult["recording"]["originalMetrics"];

export interface FindBestLineSuccess {
  ok: true;
  bestLine: BestLineMove[];
  originalMetrics: MetricsSnapshot;
  finalMetrics: MetricsSnapshot;
}

export interface FindBestLineFailure {
  ok: false;
  error: string;
}

export type FindBestLineResult = FindBestLineSuccess | FindBestLineFailure;

/** Minimal Engine surface used by the tool; injectable for tests. */
export interface AnalyzingEngine {
  analyze(options: { targetFilePath: string; searchDepth: 3 | 4 }): Promise<Pick<AnalysisResult, "recording">>;
}

/** Returns an error message naming the path and reason, or null when the path is valid. */
export function validatePath(input: unknown): string | null {
  if (typeof input !== "string" || input.length === 0) {
    return `Invalid path ${JSON.stringify(input ?? null)}: the path is missing or empty.`;
  }
  const ext = path.extname(input).toLowerCase();
  if (ext !== ".ts" && ext !== ".tsx") {
    return `Invalid path "${input}": the file must have a .ts or .tsx extension.`;
  }
  try {
    if (!statSync(input).isFile()) return `Invalid path "${input}": the path is not a file.`;
  } catch {
    return `Invalid path "${input}": the file does not exist.`;
  }
  return null;
}

/**
 * Runs the Engine on one Target_File and returns the Best_Line. Validation happens
 * before the Engine is created. The Engine only reads project files (Requirement 25.3).
 */
export async function findBestRefactoringLine(
  input: unknown,
  createEngine: () => AnalyzingEngine = () => new Engine(),
): Promise<FindBestLineResult> {
  const invalid = validatePath(input);
  if (invalid) return { ok: false, error: invalid };
  const target = path.resolve(input as string);
  try {
    const { recording } = await createEngine().analyze({ targetFilePath: target, searchDepth: 3 });
    const moves = recording.bestLine;
    const last = moves[moves.length - 1];
    return {
      ok: true,
      bestLine: moves.map((m) => ({
        index: m.index,
        kind: m.kind,
        displayName: m.displayName,
        description: m.description,
        annotation: m.annotation,
      })),
      originalMetrics: recording.originalMetrics,
      finalMetrics: last ? last.metricsAfter : recording.originalMetrics,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
