import { RecordingParser } from "@refactor-fish/engine/dist/recording.js";
import { ReplayController } from "./replay-controller.js";
import { mountReplay } from "./replay-view.js";

/** Asset path of the bundled Recording; override with <meta name="recording-url" content="..."> (e.g. sample-project/recording.json). */
export const DEFAULT_RECORDING_URL = "./recording.json";

export function resolveRecordingUrl(doc: Document): string {
  return doc.querySelector('meta[name="recording-url"]')?.getAttribute("content") || DEFAULT_RECORDING_URL;
}

export function startReplay(doc: Document, fetchFn: typeof fetch = fetch.bind(globalThis)): ReplayController {
  const root = doc.getElementById("app");
  if (!root) throw new Error("Missing #app element");
  const url = resolveRecordingUrl(doc);
  const controller = new ReplayController({
    loadText: async () => {
      // Only request to the network besides the site's own static assets (Requirement 22.5).
      const res = await fetchFn(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} loading ${url}`);
      return res.text();
    },
    parse: (text) => RecordingParser.parse(text),
  });
  mountReplay(root, controller);
  void controller.start();
  return controller;
}

if (typeof document !== "undefined" && document.getElementById("app")) {
  startReplay(document);
}
