import { evalBarView } from "../eval-bar.js";

export interface EvalBarProps {
  score: number;
  originalScore: number;
}

/** Eval_Bar (Requirement 17.3): fill clamped to [originalScore, 0], label to 1 decimal. */
export function EvalBar({ score, originalScore }: EvalBarProps) {
  const view = evalBarView(score, originalScore);
  const pct = Math.round(view.fill * 1000) / 10;
  return (
    <div className="eval-bar" data-testid="eval-bar">
      <div
        className="eval-bar__track"
        role="progressbar"
        aria-label="Evaluation score"
        aria-valuemin={view.min}
        aria-valuemax={view.max}
        aria-valuenow={Math.min(0, Math.max(view.min, Number.isNaN(score) ? view.min : score))}
      >
        <div className="eval-bar__fill" style={{ width: `${pct}%` }} />
      </div>
      <span className="eval-bar__label" data-testid="eval-bar-label">
        {view.label}
      </span>
    </div>
  );
}
