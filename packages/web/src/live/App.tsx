import {
  BlunderLog,
  CoverageNotice,
  DiffViewer,
  EvalBar,
  MetricsPanel,
  MoveList,
  PreflightNotice,
  NO_IMPROVEMENT_MESSAGE,
} from "@refactor-fish/ui-core";
import { ApplyControls } from "./ApplyControls.js";
import { useLiveSession } from "./useLiveSession.js";

export const DISCONNECTED_MESSAGE =
  "Disconnected from the Refactor-fish server. Showing the last received values.";

export function App() {
  const { state, dispatch, apply, reject } = useLiveSession();
  const { recording, progress, preflight } = state;

  const bestLine = recording?.bestLine ?? [];
  const searching = recording === null && preflight === null;
  // The original score is only known once the Recording arrives; until then the lowest score seen stands in.
  const originalScore = recording?.originalScore ?? state.lowestScore ?? 0;
  const barScore = recording ? bestLineScore(recording) : (progress?.score ?? originalScore);
  const selected = state.selectedIndex !== null ? bestLine[state.selectedIndex] : undefined;

  return (
    <main className="app">
      <h1>Refactor-fish</h1>

      {state.connection === "disconnected" && (
        <p className="notice notice--error" role="alert" data-testid="disconnected">
          {DISCONNECTED_MESSAGE}
        </p>
      )}

      {preflight && <PreflightNotice notice={preflight} />}
      {recording && <CoverageNotice coverage={recording.coverage} />}

      {!preflight && (
        <>
          <section aria-label="Search progress">
            <EvalBar score={barScore} originalScore={originalScore} />
            <p data-testid="progress-stats">
              Depth: <span data-testid="depth">{progress?.depth ?? 0}</span> · Positions tested:{" "}
              <span data-testid="positions-tested">{progress?.positionsTested ?? 0}</span>
              {searching && state.connection !== "disconnected" ? " · searching…" : ""}
            </p>
          </section>

          {recording && (
            <>
              <section aria-label="Best line">
                <h2>Best line</h2>
                {bestLine.length === 0 && <p data-testid="no-improvement">{NO_IMPROVEMENT_MESSAGE}</p>}
                {bestLine.length > 0 && (
                  <MoveList
                    bestLine={bestLine}
                    selectedIndex={state.selectedIndex}
                    onSelect={(index) => dispatch({ type: "select", index })}
                  />
                )}
              </section>

              <DiffViewer
                originalSource={recording.originalSource}
                bestLine={bestLine}
                selectedIndex={state.selectedIndex}
                cumulative={state.cumulative}
                onPrevious={() => dispatch({ type: "previous" })}
                onNext={() => dispatch({ type: "next" })}
                onJumpToEnd={() => dispatch({ type: "jump-to-end" })}
              />

              <section aria-label="Metrics">
                <h2>Metrics</h2>
                <MetricsPanel
                  original={recording.originalMetrics}
                  selected={selected?.metricsAfter}
                  noSelection={selected === undefined}
                />
              </section>

              <section aria-label="Blunders">
                <h2>Blunder log</h2>
                <BlunderLog blunders={recording.blunders} />
              </section>

              <ApplyControls
                total={bestLine.length}
                selectedIndex={state.selectedIndex}
                busy={state.applying}
                outcome={state.applyOutcome}
                onApply={(selection) => void apply(selection)}
                onReject={() => void reject()}
              />
            </>
          )}

          {!recording && progress && progress.line.length > 0 && (
            <ol data-testid="progress-line">
              {progress.line.map((m, i) => (
                <li key={i}>
                  {i + 1}. {m.displayName}
                  {m.annotation ? ` ${m.annotation}` : ""}
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </main>
  );
}

function bestLineScore(recording: { bestLine: readonly { scoreAfter: number }[]; originalScore: number } | null) {
  if (!recording) return 0;
  const last = recording.bestLine[recording.bestLine.length - 1];
  return last ? last.scoreAfter : recording.originalScore;
}
