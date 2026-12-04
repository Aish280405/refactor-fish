import { moveListView } from "../move-list.js";
import type { MoveRecord } from "../types.js";

export interface MoveListProps {
  bestLine: readonly MoveRecord[];
  selectedIndex: number | null;
  onSelect?: (index: number) => void;
}

/** Best_Line move list (Requirements 17.2, 17.6). */
export function MoveList({ bestLine, selectedIndex, onSelect }: MoveListProps) {
  const view = moveListView(bestLine);
  if (view.emptyMessage !== null) {
    return (
      <p className="move-list move-list--empty" data-testid="move-list-empty">
        {view.emptyMessage}
      </p>
    );
  }
  return (
    <ol className="move-list" data-testid="move-list">
      {view.entries.map((text, i) => (
        <li key={i}>
          <button
            type="button"
            className={i === selectedIndex ? "move-list__item move-list__item--selected" : "move-list__item"}
            aria-current={i === selectedIndex ? "true" : undefined}
            onClick={() => onSelect?.(i)}
          >
            {text}
          </button>
        </li>
      ))}
    </ol>
  );
}
