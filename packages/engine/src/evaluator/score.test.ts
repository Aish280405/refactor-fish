import { describe, expect, it } from "vitest";
import { MOVE_PENALTY, evaluate, scoreOfLine, scoreOfMetrics } from "./score.js";

const pos = { sourceText: "export function f(a: number) { if (a) { return 1; } return 2; }\n", filePath: "target.ts" };

describe("score", () => {
  it("is not evaluable unless tests passed", () => {
    expect(evaluate(pos, undefined)).toEqual({ notEvaluable: true });
    expect(evaluate(pos, { kind: "timeout" })).toEqual({ notEvaluable: true });
  });

  it("scores a passed position from its metrics", () => {
    const r = evaluate(pos, { kind: "passed" });
    expect("notEvaluable" in r).toBe(false);
    if ("score" in r) expect(r.score).toBe(scoreOfMetrics(r.metrics));
  });

  it("applies Move_Penalty per move", () => {
    expect(scoreOfLine(-5, 0)).toBe(-5);
    expect(scoreOfLine(-5, 3)).toBe(-5 - 3 * MOVE_PENALTY);
  });
});
