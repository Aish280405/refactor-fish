import type { ApplySelection } from "@refactor-fish/ui-core";
import { applyOutcomeText, type ApplyOutcome } from "./state.js";

export interface ApplyControlsProps {
  /** Number of Moves in the Best_Line; 0 disables the apply controls. */
  total: number;
  selectedIndex: number | null;
  busy: boolean;
  outcome: ApplyOutcome | null;
  onApply: (selection: ApplySelection) => void;
  onReject: () => void;
}

/** "Apply best line", "Apply up to selected move", "Reject" and the result display (Requirements 21.2 to 21.6). */
export function ApplyControls({ total, selectedIndex, busy, outcome, onApply, onReject }: ApplyControlsProps) {
  const empty = total === 0;
  const confirmThen = (text: string, run: () => void) => () => {
    if (window.confirm(text)) run();
  };
  return (
    <section className="apply-controls" aria-label="Apply changes">
      <button
        type="button"
        disabled={empty || busy}
        onClick={confirmThen("Write the final position of the best line to the file?", () =>
          onApply({ kind: "best-line" }),
        )}
      >
        Apply best line
      </button>
      <button
        type="button"
        disabled={empty || busy || selectedIndex === null}
        onClick={() =>
          selectedIndex !== null &&
          confirmThen(`Write the position after move ${selectedIndex + 1} to the file?`, () =>
            onApply({ kind: "up-to-move", index: selectedIndex }),
          )()
        }
      >
        Apply up to selected move
      </button>
      <button type="button" disabled={busy} onClick={onReject}>
        Reject
      </button>
      {busy && <p data-testid="apply-busy">Running tests before writing…</p>}
      {outcome && (
        <p
          role="status"
          data-testid="apply-result"
          data-kind={outcome.kind}
          className={outcome.kind === "applied" || outcome.kind === "rejected" ? "notice" : "notice notice--error"}
        >
          {applyOutcomeText(outcome)}
        </p>
      )}
    </section>
  );
}
