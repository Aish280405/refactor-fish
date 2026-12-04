/**
 * Mirrors NO_TESTS_MESSAGE and formatTestsFailedMessage in packages/engine/src/engine.ts
 * (the engine entry point cannot be bundled for the browser).
 */
export const NO_TESTS_MESSAGE =
  "Refactor-fish needs tests: no test file importing this file was found. Add tests and try again.";
export const TESTS_UNRUNNABLE_MESSAGE = "The tests could not be run";

export type PreflightNoticeData =
  | { status: "no-tests" }
  | { status: "tests-failed"; failingTests: readonly string[] }
  | { status: "tests-unrunnable"; detail?: string };

export interface PreflightNoticeProps {
  notice: PreflightNoticeData;
}

/** Messages shown instead of a search (Requirements 2.3, 2.6, 2.7). */
export function PreflightNotice({ notice }: PreflightNoticeProps) {
  switch (notice.status) {
    case "no-tests":
      return (
        <p className="notice notice--error" role="alert" data-testid="no-tests-message">
          {NO_TESTS_MESSAGE}
        </p>
      );
    case "tests-failed":
      return (
        <div className="notice notice--error" role="alert" data-testid="tests-failed-message">
          <p>The original code fails its tests. Failing tests:</p>
          <ul>
            {notice.failingTests.map((name, i) => (
              <li key={i}>{name}</li>
            ))}
          </ul>
        </div>
      );
    case "tests-unrunnable":
      return (
        <p className="notice notice--error" role="alert" data-testid="tests-unrunnable-message">
          {notice.detail ? `${TESTS_UNRUNNABLE_MESSAGE}: ${notice.detail}` : `${TESTS_UNRUNNABLE_MESSAGE}.`}
        </p>
      );
  }
}
