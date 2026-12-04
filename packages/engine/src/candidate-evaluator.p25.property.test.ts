// Feature: refactor-fish, Property 25: Test_Cache correctness
// **Validates: Requirements 11.2, 11.3, 11.4, 11.6**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FakeTestRunner } from "../test-utils/index.js";
import { CandidateEvaluator, type PendingCandidate } from "./candidate-evaluator.js";
import { createTestCache } from "./test-cache.js";
import { contentHash } from "./types.js";
import type { Candidate, Position, TestOutcome } from "./types.js";

const parent: Position = { sourceText: "export const base = 0;\n", filePath: "target.ts" };

const sourceFor = (n: number): string => `export function f${n}() {\n  return ${n};\n}\n`;

const candidateFor = (n: number, label: string): Candidate => ({
  move: "RemoveUnused",
  displayName: label,
  describe: () => label,
  apply: () => ({ ok: true, resultingSource: sourceFor(n) }),
});

const arbOutcome: fc.Arbitrary<TestOutcome> = fc.oneof(
  fc.constant<TestOutcome>({ kind: "passed" }),
  fc.constant<TestOutcome>({ kind: "timeout" }),
  fc.string({ maxLength: 8 }).map<TestOutcome>((message) => ({ kind: "error", message })),
  fc
    .array(fc.record({ testName: fc.string({ minLength: 1, maxLength: 8 }), message: fc.string({ maxLength: 8 }) }), {
      minLength: 1,
      maxLength: 3,
    })
    .map<TestOutcome>((failures) => ({ kind: "failed", failures })),
);

interface Scenario {
  /** Candidate source ids in order (repeats create same-depth duplicates). */
  ids: number[];
  outcomes: Map<number, TestOutcome>;
  /** Ids whose outcome is pre-populated in the cache. */
  cachedIds: Set<number>;
}

const arbScenario: fc.Arbitrary<Scenario> = fc
  .uniqueArray(fc.integer({ min: 0, max: 30 }), { minLength: 1, maxLength: 8 })
  .chain((unique) =>
    fc.record({
      ids: fc
        .array(fc.constantFrom(...unique), { minLength: 0, maxLength: 8 })
        .map((extra) => [...unique, ...extra])
        .chain((all) => fc.shuffledSubarray(all, { minLength: all.length, maxLength: all.length })),
      outcomes: fc.array(arbOutcome, { minLength: unique.length, maxLength: unique.length }).map(
        (os) => new Map(unique.map((id, i) => [id, os[i]!] as const)),
      ),
      cachedIds: fc.subarray(unique).map((s) => new Set(s)),
    }),
  );

const toPending = (ids: number[]): PendingCandidate[] =>
  ids.map((id, i) => ({ parent, candidate: candidateFor(id, `c${i}:${id}`) }));

const outcomesBySource = (s: Scenario): Record<string, TestOutcome> =>
  Object.fromEntries([...s.outcomes].map(([id, o]) => [sourceFor(id), o]));

describe("Property 25: Test_Cache correctness", () => {
  it("cached hashes never re-invoke the runner; duplicates tested once (first kept); fresh outcomes stored", async () => {
    await fc.assert(
      fc.asyncProperty(arbScenario, async (s) => {
        const cache = createTestCache();
        for (const id of s.cachedIds) cache.set(contentHash(sourceFor(id)), { outcome: s.outcomes.get(id)! });

        const runner = new FakeTestRunner({ outcomes: outcomesBySource(s) });
        const evaluator = new CandidateEvaluator({ testRunner: runner, cache, relevantTestFile: "t.test.ts" });
        const pending = toPending(s.ids);
        const res = await evaluator.evaluateDepth(pending);

        // 11.2: cached hashes are never run.
        for (const id of s.cachedIds) expect(runner.runSources).not.toContain(sourceFor(id));

        // 11.4: each uncached distinct source tested exactly once.
        const distinct = [...new Set(s.ids)];
        const expectedRuns = distinct.filter((id) => !s.cachedIds.has(id)).map(sourceFor);
        expect([...runner.runSources].sort()).toEqual([...expectedRuns].sort());

        // 11.4: the first candidate per hash is the one kept; later ones are duplicates.
        const firstIndex = new Map<number, number>();
        s.ids.forEach((id, i) => {
          if (!firstIndex.has(id)) firstIndex.set(id, i);
        });
        const kept = [...res.legal, ...res.blunders];
        expect(kept.length).toBe(distinct.length);
        expect(res.duplicates.length).toBe(s.ids.length - distinct.length);
        for (const k of kept) {
          const id = Number(k.candidate.displayName.split(":")[1]);
          expect(k.candidate).toBe(pending[firstIndex.get(id)!]!.candidate);
          expect(k.cached).toBe(s.cachedIds.has(id));
        }

        // 11.3: every outcome (including timeout) is stored in the cache.
        for (const id of distinct) {
          expect(cache.get(contentHash(sourceFor(id)))?.outcome).toEqual(s.outcomes.get(id));
        }
      }),
      { numRuns: 100 },
    );
  });

  it("cached outcomes are classified identically to uncached ones", async () => {
    await fc.assert(
      fc.asyncProperty(arbScenario, async (s) => {
        const pending = toPending(s.ids);
        const cache = createTestCache();

        const runner1 = new FakeTestRunner({ outcomes: outcomesBySource(s) });
        const first = await new CandidateEvaluator({
          testRunner: runner1,
          cache,
          relevantTestFile: "t.test.ts",
        }).evaluateDepth(pending);

        // Second pass is served entirely from the cache.
        const runner2 = new FakeTestRunner({ defaultOutcome: { kind: "passed" } });
        const second = await new CandidateEvaluator({
          testRunner: runner2,
          cache,
          relevantTestFile: "t.test.ts",
        }).evaluateDepth(pending);

        expect(runner2.callCount).toBe(0);
        const strip = <T extends { cached: boolean }>(xs: T[]) => xs.map(({ cached: _c, ...rest }) => rest);
        expect(strip(second.blunders)).toEqual(strip(first.blunders));
        expect(strip(second.legal)).toEqual(strip(first.legal));
        expect(second.blunders.every((b) => b.cached)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });
});
