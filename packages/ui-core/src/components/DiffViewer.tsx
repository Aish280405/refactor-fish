import { lineDiff } from "../diff.js";
import { NO_REFACTORING_MESSAGE, NO_TEXTUAL_CHANGE_MESSAGE } from "../move-list.js";
import {
  cumulativeDiffSources,
  hasNoTextualChange,
  moveDiffSources,
  navigationState,
} from "../navigation.js";
import type { MoveRecord } from "../types.js";

export interface DiffViewerProps {
  originalSource: string;
  bestLine: readonly MoveRecord[];
  selectedIndex: number | null;
  /** True after "jump to end": show the original-to-final cumulative diff. */
  cumulative?: boolean;
  onPrevious: () => void;
  onNext: () => void;
  onJumpToEnd: () => void;
}

const PREFIX = { added: "+ ", removed: "- ", unchanged: "  " } as const;

/** Diff viewer with navigation (Requirements 18.1 to 18.9). */
export function DiffViewer(props: DiffViewerProps) {
  const { originalSource, bestLine, selectedIndex, cumulative = false } = props;
  const nav = navigationState(selectedIndex, bestLine.length);
  const sources = nav.empty
    ? null
    : cumulative
      ? cumulativeDiffSources(originalSource, bestLine)
      : moveDiffSources(bestLine, nav.selectedIndex);

  return (
    <section className="diff-viewer" aria-label="Diff viewer">
      <div className="diff-viewer__nav">
        <button type="button" onClick={props.onPrevious} disabled={nav.previousDisabled}>
          Previous
        </button>
        <button type="button" onClick={props.onNext} disabled={nav.nextDisabled}>
          Next
        </button>
        <button type="button" onClick={props.onJumpToEnd} disabled={nav.jumpToEndDisabled}>
          Jump to end
        </button>
        {nav.displayIndex !== null && (
          <span className="diff-viewer__position" data-testid="diff-position">
            {cumulative ? `All ${nav.total} moves` : `Move ${nav.displayIndex} of ${nav.total}`}
          </span>
        )}
      </div>
      {nav.empty && (
        <p data-testid="no-refactoring">{NO_REFACTORING_MESSAGE}</p>
      )}
      {sources && hasNoTextualChange(sources.before, sources.after) && (
        <p data-testid="no-textual-change">{NO_TEXTUAL_CHANGE_MESSAGE}</p>
      )}
      {sources && !hasNoTextualChange(sources.before, sources.after) && (
        <pre className="diff" data-testid="diff">
          {lineDiff(sources.before, sources.after).map((line, i) => (
            <div key={i} className={`diff__line diff__line--${line.kind}`} data-kind={line.kind}>
              {PREFIX[line.kind] + line.text}
            </div>
          ))}
        </pre>
      )}
    </section>
  );
}
