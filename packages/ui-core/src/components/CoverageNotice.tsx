export const COVERAGE_WARNING_THRESHOLD = 60.0;

/**
 * Mirrors `coverageMessage` in packages/engine/src/coverage.ts. Duplicated because the engine
 * entry point pulls in Node-only dependencies that cannot be bundled for the browser.
 */
export const COVERAGE_UNKNOWN_MESSAGE =
  "Test coverage is unknown: it could not be measured. The search will continue.";

export function coverageNoticeText(coverage: { percent: number | null; unknown: boolean }): string | null {
  if (coverage.unknown || coverage.percent === null) return COVERAGE_UNKNOWN_MESSAGE;
  if (coverage.percent < COVERAGE_WARNING_THRESHOLD) {
    return `Warning: tests cover only ${coverage.percent.toFixed(1)}% of the statements in this file. Moves that pass may not be fully verified.`;
  }
  return null;
}

export interface CoverageNoticeProps {
  coverage: { percent: number | null; unknown: boolean };
}

/** Coverage warning or coverage-unknown message (Requirements 3.2, 3.4). Renders nothing at 60.0% or above. */
export function CoverageNotice({ coverage }: CoverageNoticeProps) {
  const text = coverageNoticeText(coverage);
  if (text === null) return null;
  return (
    <p className="notice notice--warning" role="alert" data-testid="coverage-notice">
      {text}
    </p>
  );
}
