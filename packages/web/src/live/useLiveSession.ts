import { useCallback, useEffect, useReducer } from "react";
import type { ApplySelection } from "@refactor-fish/ui-core";
import { initialLiveState, liveReducer, parseServerMessage, type ApplyOutcome } from "./state.js";

/** Poll interval for silent connection loss; well inside the 5 s budget of Requirement 17.5. */
const LIVENESS_CHECK_MS = 1000;

async function postJson(url: string, body?: unknown): Promise<ApplyOutcome> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json()) as ApplyOutcome & { error?: string };
    if (!res.ok) return { kind: "request-failed", message: json.error ?? `HTTP ${res.status}` };
    return json;
  } catch (e) {
    return { kind: "request-failed", message: e instanceof Error ? e.message : String(e) };
  }
}

/** Connects to /ws, tracks progress and the Recording, and exposes apply/reject actions. */
export function useLiveSession() {
  const [state, dispatch] = useReducer(liveReducer, initialLiveState);

  useEffect(() => {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.onopen = () => dispatch({ type: "connected" });
    ws.onmessage = (ev) => {
      const message = parseServerMessage(ev.data);
      if (message) dispatch({ type: "message", message });
    };
    const lost = () => dispatch({ type: "disconnected" });
    ws.onclose = lost;
    ws.onerror = lost;
    const timer = setInterval(() => {
      if (ws.readyState === WebSocket.CLOSING || ws.readyState === WebSocket.CLOSED) lost();
    }, LIVENESS_CHECK_MS);
    window.addEventListener("offline", lost);

    // The Recording may already exist (page reload); /ws replays it too, so a 404 is fine.
    void fetch("/api/recording")
      .then((r) => (r.ok ? r.json() : null))
      .then((recording) => {
        if (recording) dispatch({ type: "message", message: { type: "recording", recording } });
      })
      .catch(() => undefined);

    return () => {
      clearInterval(timer);
      window.removeEventListener("offline", lost);
      ws.onclose = ws.onerror = null;
      ws.close();
    };
  }, []);

  const apply = useCallback(async (selection: ApplySelection) => {
    dispatch({ type: "apply-start" });
    dispatch({ type: "apply-done", outcome: await postJson("/api/apply", { selection }) });
  }, []);

  const reject = useCallback(async () => {
    dispatch({ type: "apply-start" });
    dispatch({ type: "apply-done", outcome: await postJson("/api/reject") });
  }, []);

  return { state, dispatch, apply, reject };
}
