import {
  initialSelection,
  jumpToEndIndex,
  nextIndex,
  previousIndex,
  type ApplyResult,
  type PreflightNoticeData,
  type Recording,
} from "@refactor-fish/ui-core";

export type ConnectionStatus = "connecting" | "connected" | "disconnected";

export interface ProgressSnapshot {
  score: number;
  depth: number;
  positionsTested: number;
  line: readonly { displayName: string; annotation?: string }[];
}

/** Server messages (packages/cli/src/server.ts WsMessage), plus the optional preflight notice. */
export type ServerMessage =
  | ({ type: "progress" } & ProgressSnapshot)
  | { type: "recording"; recording: Recording }
  | ({ type: "preflight" } & PreflightNoticeData);

export type ApplyOutcome = ApplyResult | { kind: "rejected" } | { kind: "request-failed"; message: string };

export interface LiveState {
  connection: ConnectionStatus;
  progress: ProgressSnapshot | null;
  /** Lowest score seen while searching; stands in for the original score until the Recording arrives. */
  lowestScore: number | null;
  recording: Recording | null;
  preflight: PreflightNoticeData | null;
  selectedIndex: number | null;
  /** True after "jump to end" (cumulative diff). */
  cumulative: boolean;
  applying: boolean;
  applyOutcome: ApplyOutcome | null;
}

export const initialLiveState: LiveState = {
  connection: "connecting",
  progress: null,
  lowestScore: null,
  recording: null,
  preflight: null,
  selectedIndex: null,
  cumulative: false,
  applying: false,
  applyOutcome: null,
};

export type LiveAction =
  | { type: "connected" }
  | { type: "disconnected" }
  | { type: "message"; message: ServerMessage }
  | { type: "select"; index: number }
  | { type: "previous" }
  | { type: "next" }
  | { type: "jump-to-end" }
  | { type: "apply-start" }
  | { type: "apply-done"; outcome: ApplyOutcome };

export function liveReducer(state: LiveState, action: LiveAction): LiveState {
  switch (action.type) {
    case "connected":
      return { ...state, connection: "connected" };
    // Requirement 17.5: keep every last-received value; only the connection status changes.
    case "disconnected":
      return state.connection === "disconnected" ? state : { ...state, connection: "disconnected" };
    case "message": {
      const m = action.message;
      if (m.type === "progress") {
        const { type: _t, ...progress } = m;
        return {
          ...state,
          progress,
          lowestScore: state.lowestScore === null ? m.score : Math.min(state.lowestScore, m.score),
        };
      }
      if (m.type === "recording") {
        return {
          ...state,
          recording: m.recording,
          selectedIndex: initialSelection(m.recording.bestLine.length),
          cumulative: false,
        };
      }
      const { type: _p, ...preflight } = m;
      return { ...state, preflight: preflight as PreflightNoticeData };
    }
    case "select":
      return { ...state, selectedIndex: action.index, cumulative: false };
    case "previous":
      return {
        ...state,
        selectedIndex: previousIndex(state.selectedIndex, state.recording?.bestLine.length ?? 0),
        cumulative: false,
      };
    case "next":
      return {
        ...state,
        selectedIndex: nextIndex(state.selectedIndex, state.recording?.bestLine.length ?? 0),
        cumulative: false,
      };
    case "jump-to-end": {
      const total = state.recording?.bestLine.length ?? 0;
      return { ...state, selectedIndex: jumpToEndIndex(state.selectedIndex, total), cumulative: total > 0 };
    }
    case "apply-start":
      return { ...state, applying: true, applyOutcome: null };
    case "apply-done":
      return { ...state, applying: false, applyOutcome: action.outcome };
  }
}

/** Parses a WebSocket frame; returns null for anything that is not a known message. */
export function parseServerMessage(data: unknown): ServerMessage | null {
  if (typeof data !== "string") return null;
  try {
    const v: unknown = JSON.parse(data);
    if (typeof v !== "object" || v === null) return null;
    const t = (v as { type?: unknown }).type;
    if (t === "progress" || t === "recording" || t === "preflight") return v as ServerMessage;
  } catch {
    // fall through
  }
  return null;
}

/** Human-readable text for an apply outcome (Requirements 21.5, 21.6, 21.8, 21.9). */
export function applyOutcomeText(o: ApplyOutcome): string {
  switch (o.kind) {
    case "applied":
      return `Wrote ${o.path} (${o.movesApplied} move${o.movesApplied === 1 ? "" : "s"} applied).`;
    case "rejected":
      return "Rejected. The file was not changed.";
    case "tests-failed":
      return `${o.message}${o.failures.length ? ` Failing tests: ${o.failures.map((f) => f.testName).join(", ")}` : ""}`;
    case "request-failed":
      return `Apply request failed: ${o.message}`;
    default:
      return o.message;
  }
}
