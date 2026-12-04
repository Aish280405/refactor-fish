import { blunderLogView } from "../blunders.js";
import type { BlunderRecord } from "../types.js";

export interface BlunderLogProps {
  blunders: readonly BlunderRecord[];
}

/** Blunder log (Requirements 20.1 to 20.4). */
export function BlunderLog({ blunders }: BlunderLogProps) {
  const view = blunderLogView(blunders);
  if (view.emptyMessage !== null) {
    return (
      <p className="blunder-log blunder-log--empty" data-testid="blunder-log-empty">
        {view.emptyMessage}
      </p>
    );
  }
  return (
    <ul className="blunder-log" data-testid="blunder-log">
      {view.entries.map((e, i) => (
        <li key={i}>
          <strong>
            {e.moveName} (move {e.position} in its line)
          </strong>
          {e.failureReason && <div>Reason: {e.failureReason}</div>}
          <ul>
            {e.failingTests.map((t, j) => (
              <li key={j}>
                {t.testName}: {t.message}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
