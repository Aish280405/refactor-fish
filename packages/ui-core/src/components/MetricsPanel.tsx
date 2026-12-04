import { metricsPanelView } from "../metrics.js";
import type { Metrics } from "../types.js";

export interface MetricsPanelProps {
  /** May be missing from a Recording; shown as "unavailable". */
  original: Partial<Metrics> | null | undefined;
  selected: Partial<Metrics> | null | undefined;
  noSelection?: boolean;
}

/** Metrics panel (Requirements 19.1 to 19.6). Marks use text and symbol, not color alone. */
export function MetricsPanel({ original, selected, noSelection = false }: MetricsPanelProps) {
  const rows = metricsPanelView(original, selected, noSelection);
  return (
    <table className="metrics-panel" data-testid="metrics-panel">
      <thead>
        <tr>
          <th>Metric</th>
          <th>Original</th>
          <th>Selected</th>
          <th>Change</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} data-metric={r.key}>
            <th scope="row">{r.label}</th>
            <td data-col="original">{r.original}</td>
            <td data-col="selected">{r.selected}</td>
            <td data-col="change" className={r.mark ? `metric--${r.mark}` : undefined}>
              {r.change}
              {r.mark && (
                <span className="metric__mark">
                  {" "}
                  {r.markSymbol} {r.markText}
                </span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
