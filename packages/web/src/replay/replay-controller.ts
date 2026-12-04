import type { ProgressEventRecord, Recording } from "@refactor-fish/engine/dist/recording.js";

/** Requirement 22.2: playback begins within 3 s of load. We start on the same tick the Recording is parsed. */
export const DEFAULT_STEP_MS = 400;
/** Requirement 22.6: errors must be shown within 5 s; we give up on a slow load at 4 s. */
export const DEFAULT_LOAD_TIMEOUT_MS = 4000;

export type ReplayErrorKind = "load" | "parse";

export interface ReplayError {
  kind: ReplayErrorKind;
  message: string;
}

export type ReplayState =
  | { phase: "loading" }
  | { phase: "error"; error: ReplayError }
  | { phase: "playing"; recording: Recording; eventIndex: number }
  | { phase: "finished"; recording: Recording; eventIndex: number };

export interface Scheduler {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface ReplayDeps {
  /** Fetches the Recording text. Rejection means a load failure. */
  loadText: () => Promise<string>;
  /** Parses the text. Throwing means a parse failure. */
  parse: (text: string) => Recording;
  scheduler?: Scheduler;
  stepMs?: number;
  loadTimeoutMs?: number;
}

const defaultScheduler: Scheduler = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

/** The progress event shown for a state, or null if there are none. */
export function currentEvent(state: ReplayState): ProgressEventRecord | null {
  if (state.phase !== "playing" && state.phase !== "finished") return null;
  return state.recording.progressEvents[state.eventIndex] ?? null;
}

/**
 * Drives Replay Demo playback. Contains no DOM, network, or backend logic besides the
 * injected `loadText`, so it is fully testable with fake timers.
 */
export class ReplayController {
  private state: ReplayState = { phase: "loading" };
  private listeners = new Set<(s: ReplayState) => void>();
  private timer: unknown = null;
  private loadToken = 0;
  private readonly scheduler: Scheduler;
  private readonly stepMs: number;
  private readonly loadTimeoutMs: number;

  constructor(private readonly deps: ReplayDeps) {
    this.scheduler = deps.scheduler ?? defaultScheduler;
    this.stepMs = deps.stepMs ?? DEFAULT_STEP_MS;
    this.loadTimeoutMs = deps.loadTimeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS;
  }

  getState(): ReplayState {
    return this.state;
  }

  subscribe(listener: (s: ReplayState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Loads, parses, and starts playback. Safe to call once per page load. */
  async start(): Promise<void> {
    const token = ++this.loadToken;
    this.stopTimer();
    this.set({ phase: "loading" });

    let text: string;
    let timeoutHandle: unknown = null;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timeoutHandle = this.scheduler.setTimeout(
          () => reject(new Error(`Timed out after ${this.loadTimeoutMs} ms`)),
          this.loadTimeoutMs,
        );
      });
      text = await Promise.race([this.deps.loadText(), timeout]);
    } catch (e) {
      if (token !== this.loadToken) return;
      this.fail("load", e);
      return;
    } finally {
      this.scheduler.clearTimeout(timeoutHandle);
    }
    if (token !== this.loadToken) return;

    let recording: Recording;
    try {
      recording = this.deps.parse(text);
    } catch (e) {
      this.fail("parse", e);
      return;
    }
    this.play(recording);
  }

  /** Restarts playback from the first recorded event (Requirement 22.7). */
  restart(): void {
    if (this.state.phase !== "finished" && this.state.phase !== "playing") return;
    this.stopTimer();
    this.play(this.state.recording);
  }

  dispose(): void {
    this.loadToken++;
    this.stopTimer();
    this.listeners.clear();
  }

  private play(recording: Recording): void {
    if (recording.progressEvents.length === 0) {
      this.set({ phase: "finished", recording, eventIndex: -1 });
      return;
    }
    this.set({ phase: "playing", recording, eventIndex: 0 });
    this.scheduleNext();
  }

  private scheduleNext(): void {
    this.timer = this.scheduler.setTimeout(() => {
      this.timer = null;
      if (this.state.phase !== "playing") return;
      const { recording, eventIndex } = this.state;
      const next = eventIndex + 1;
      if (next >= recording.progressEvents.length) {
        this.set({ phase: "finished", recording, eventIndex });
        return;
      }
      this.set({ phase: "playing", recording, eventIndex: next });
      this.scheduleNext();
    }, this.stepMs);
  }

  private fail(kind: ReplayErrorKind, e: unknown): void {
    this.stopTimer();
    this.set({ phase: "error", error: { kind, message: e instanceof Error ? e.message : String(e) } });
  }

  private stopTimer(): void {
    if (this.timer !== null) this.scheduler.clearTimeout(this.timer);
    this.timer = null;
  }

  private set(s: ReplayState): void {
    this.state = s;
    for (const l of [...this.listeners]) l(s);
  }
}
