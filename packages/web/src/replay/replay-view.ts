import {
  blunderLogView,
  cumulativeDiffSources,
  evalBarView,
  hasNoTextualChange,
  jumpToEndIndex,
  lineDiff,
  metricsPanelView,
  moveDiffSources,
  moveListView,
  navigationState,
  initialSelection,
  nextIndex,
  previousIndex,
  NO_REFACTORING_MESSAGE,
  NO_TEXTUAL_CHANGE_MESSAGE,
} from "@refactor-fish/ui-core";
import type { MoveRecord, Recording } from "@refactor-fish/engine/dist/recording.js";
import { currentEvent, type ReplayController, type ReplayState } from "./replay-controller.js";

export const REPLAY_LABEL = "Recorded replay — not a live analysis";
export const APPLY_CONTROLS = ["Apply best line", "Apply up to selected move", "Reject"] as const;

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  opts: { cls?: string; text?: string; attrs?: Record<string, string> } = {},
  children: Node[] = [],
): HTMLElementTagNameMap[K] {
  const e = doc.createElement(tag);
  if (opts.cls) e.className = opts.cls;
  if (opts.text !== undefined) e.textContent = opts.text;
  for (const [k, v] of Object.entries(opts.attrs ?? {})) e.setAttribute(k, v);
  for (const c of children) e.appendChild(c);
  return e;
}

function coverageText(r: Recording): string {
  const c = r.coverage;
  if (c.unknown || c.percent === null) return "Coverage: unknown";
  return `Coverage: ${c.percent}%${c.belowThreshold ? " (below threshold)" : ""}`;
}

/**
 * Renders the Replay Demo into `root` using the shared ui-core view-models. The label
 * and the (disabled) apply controls are created once and never removed, so the label stays
 * visible in every phase including errors (Requirements 22.4, 22.6).
 */
export function mountReplay(root: HTMLElement, controller: ReplayController): () => void {
  const doc = root.ownerDocument;
  let selected: number | null = null;
  let cumulative = false;
  let lastLineLength = -1;

  const label = el(doc, "div", { cls: "replay-label", text: REPLAY_LABEL, attrs: { role: "status", "data-testid": "replay-label" } });
  const applyBar = el(doc, "div", { cls: "apply-controls" });
  for (const name of APPLY_CONTROLS) {
    applyBar.appendChild(el(doc, "button", { text: name, attrs: { disabled: "", "aria-disabled": "true", title: "Disabled in recorded replay" } }));
  }
  const header = el(doc, "header", { cls: "replay-header" }, [label, applyBar]);
  const body = el(doc, "main", { cls: "replay-body" });
  root.replaceChildren(header, body);

  function render(state: ReplayState): void {
    body.replaceChildren();
    if (state.phase === "loading") {
      body.appendChild(el(doc, "p", { text: "Loading recording…", attrs: { "data-testid": "loading" } }));
      return;
    }
    if (state.phase === "error") {
      const what = state.error.kind === "load" ? "Failed to load the recording" : "Failed to parse the recording";
      body.appendChild(
        el(doc, "p", { cls: "error", text: `${what}: ${state.error.message}`, attrs: { role: "alert", "data-testid": "error", "data-kind": state.error.kind } }),
      );
      return;
    }

    const rec = state.recording;
    const ev = currentEvent(state);
    const finished = state.phase === "finished";
    // While playing show the event's line; once finished show the Best_Line.
    const line: readonly MoveRecord[] = finished ? rec.bestLine : (ev?.line ?? []);
    const score = ev?.score ?? (rec.bestLine.length > 0 ? rec.bestLine[rec.bestLine.length - 1]!.scoreAfter : rec.originalScore);

    if (line.length !== lastLineLength) {
      selected = initialSelection(line.length);
      cumulative = false;
      lastLineLength = line.length;
    }
    const nav = navigationState(selected, line.length);

    // Eval bar
    const bar = evalBarView(score, rec.originalScore);
    const fill = el(doc, "div", { cls: "eval-fill", attrs: { style: `height:${(bar.fill * 100).toFixed(1)}%` } });
    body.appendChild(
      el(doc, "section", { cls: "eval-bar", attrs: { "data-testid": "eval-bar" } }, [
        el(doc, "div", { cls: "eval-track" }, [fill]),
        el(doc, "span", { cls: "eval-label", text: bar.label, attrs: { "data-testid": "eval-label" } }),
      ]),
    );
    const depth = ev?.depth ?? 0;
    const positions = ev?.positionsTested ?? 0;
    body.appendChild(el(doc, "p", { text: `Depth: ${depth} · Positions tested: ${positions}`, attrs: { "data-testid": "progress" } }));
    body.appendChild(el(doc, "p", { text: `${rec.targetFileName} · ${coverageText(rec)}`, attrs: { "data-testid": "coverage" } }));

    // Move list
    const ml = moveListView(line);
    const moveSection = el(doc, "section", { cls: "move-list", attrs: { "data-testid": "move-list" } });
    if (ml.emptyMessage !== null) {
      moveSection.appendChild(el(doc, "p", { text: ml.emptyMessage }));
    } else {
      const ol = el(doc, "ol");
      ml.entries.forEach((text, i) => {
        const li = el(doc, "li", { text, attrs: i === nav.selectedIndex ? { "aria-current": "true" } : {} });
        li.addEventListener("click", () => {
          selected = i;
          cumulative = false;
          render(controller.getState());
        });
        ol.appendChild(li);
      });
      moveSection.appendChild(ol);
    }
    body.appendChild(moveSection);

    // Diff viewer
    const diffSection = el(doc, "section", { cls: "diff", attrs: { "data-testid": "diff" } });
    const navBar = el(doc, "div", { cls: "diff-nav" });
    const mkNav = (text: string, disabled: boolean, onClick: () => void) => {
      const b = el(doc, "button", { text, attrs: disabled ? { disabled: "" } : {} });
      b.addEventListener("click", onClick);
      navBar.appendChild(b);
    };
    mkNav("previous", nav.previousDisabled, () => { selected = previousIndex(selected, line.length); cumulative = false; render(controller.getState()); });
    mkNav("next", nav.nextDisabled, () => { selected = nextIndex(selected, line.length); cumulative = false; render(controller.getState()); });
    mkNav("jump to end", nav.jumpToEndDisabled, () => { selected = jumpToEndIndex(selected, line.length); cumulative = true; render(controller.getState()); });
    diffSection.appendChild(navBar);
    if (nav.empty) {
      diffSection.appendChild(el(doc, "p", { text: NO_REFACTORING_MESSAGE }));
    } else {
      diffSection.appendChild(el(doc, "p", { text: `Move ${nav.displayIndex} of ${nav.total}`, attrs: { "data-testid": "move-position" } }));
      const src = cumulative ? cumulativeDiffSources(rec.originalSource, line) : moveDiffSources(line, nav.selectedIndex);
      if (src) {
        if (hasNoTextualChange(src.before, src.after)) {
          diffSection.appendChild(el(doc, "p", { text: NO_TEXTUAL_CHANGE_MESSAGE }));
        } else {
          const pre = el(doc, "pre");
          for (const d of lineDiff(src.before, src.after)) {
            const prefix = d.kind === "added" ? "+ " : d.kind === "removed" ? "- " : "  ";
            pre.appendChild(el(doc, "div", { cls: `diff-${d.kind}`, text: prefix + d.text }));
          }
          diffSection.appendChild(pre);
        }
      }
    }
    body.appendChild(diffSection);

    // Metrics panel
    const selMove = nav.selectedIndex === null ? undefined : line[nav.selectedIndex];
    const rows = metricsPanelView(rec.originalMetrics, cumulative && line.length > 0 ? line[line.length - 1]!.metricsAfter : selMove?.metricsAfter, selMove === undefined);
    const table = el(doc, "table", { attrs: { "data-testid": "metrics" } }, [
      el(doc, "thead", {}, [el(doc, "tr", {}, ["Metric", "Original", "Selected", "Change"].map((h) => el(doc, "th", { text: h })))]),
      el(doc, "tbody", {}, rows.map((r) =>
        el(doc, "tr", {}, [
          el(doc, "td", { text: r.label }),
          el(doc, "td", { text: r.original }),
          el(doc, "td", { text: r.selected }),
          el(doc, "td", { text: r.mark === null ? r.change : `${r.change} ${r.markSymbol} ${r.markText}` }),
        ]),
      )),
    ]);
    body.appendChild(table);

    // Blunder log
    const bl = blunderLogView(rec.blunders);
    const blSection = el(doc, "section", { cls: "blunders", attrs: { "data-testid": "blunders" } });
    if (bl.emptyMessage !== null) blSection.appendChild(el(doc, "p", { text: bl.emptyMessage }));
    for (const e of bl.entries) {
      const ul = el(doc, "ul", {}, e.failingTests.map((t) => el(doc, "li", { text: `${t.testName}: ${t.message}` })));
      blSection.appendChild(
        el(doc, "div", { cls: "blunder" }, [
          el(doc, "strong", { text: `${e.position}. ${e.moveName}` }),
          ...(e.failureReason ? [el(doc, "span", { text: ` (${e.failureReason})` })] : []),
          ul,
        ]),
      );
    }
    body.appendChild(blSection);

    // Restart control at the end of playback (22.7)
    if (finished) {
      const b = el(doc, "button", { text: "Restart playback", attrs: { "data-testid": "restart" } });
      b.addEventListener("click", () => { lastLineLength = -1; controller.restart(); });
      body.appendChild(b);
    }
  }

  const unsubscribe = controller.subscribe(render);
  render(controller.getState());
  return unsubscribe;
}
