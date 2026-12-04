import type { Blunder, CandidateEvaluator, PendingCandidate } from "./candidate-evaluator.js";
import { scoreOfLine } from "./evaluator/score.js";
import type { Candidate, GeneratorContext, MoveGenerator, Position } from "./types.js";

export const DEFAULT_SEARCH_DEPTH = 4;
export const DEFAULT_BEAM_WIDTH = 3;

export interface SearchNode {
  position: Position;
  /** Moves taken to reach this node from the root. */
  line: Candidate[];
  /** This position's raw score (no Move_Penalty). */
  score: number;
}

export interface ProgressEvent {
  /** Score after Move_Penalty. */
  score: number;
  line: Candidate[];
  depth: number;
  /** Legal positions found so far (excluding the root). */
  positionsTested: number;
}

export interface SearchResult {
  /** Empty if no improvement was found. */
  bestLine: Candidate[];
  /** Every Line explored, root first, in the order found. */
  allLines: SearchNode[];
  blunders: Blunder[];
  /** Score of the Best_Line after Move_Penalty. */
  bestScore: number;
}

export interface BeamSearchOptions {
  evaluator: CandidateEvaluator;
  /** Root Position's raw score. */
  rootScore: number;
  onProgress?: (event: ProgressEvent) => void;
}

export class BeamSearch {
  private readonly evaluator: CandidateEvaluator;
  private readonly rootScore: number;
  private readonly onProgress?: (event: ProgressEvent) => void;

  constructor(options: BeamSearchOptions) {
    this.evaluator = options.evaluator;
    this.rootScore = options.rootScore;
    this.onProgress = options.onProgress;
  }

  async run(
    root: Position,
    depth: number = DEFAULT_SEARCH_DEPTH,
    beamWidth: number = DEFAULT_BEAM_WIDTH,
    generator: MoveGenerator,
    context: GeneratorContext,
  ): Promise<SearchResult> {
    const rootNode: SearchNode = { position: root, line: [], score: this.rootScore };
    const allLines: SearchNode[] = [rootNode];
    const blunders: Blunder[] = [];

    let best = rootNode;
    let bestPenalized = scoreOfLine(rootNode.score, 0);
    // Highest penalized score seen so far, root included (14.9).
    let highest = bestPenalized;
    let beam: SearchNode[] = [rootNode];
    let tested = 0;

    for (let d = 1; d <= depth && beam.length > 0; d++) {
      const pending: PendingCandidate[] = [];
      for (const node of beam) {
        const candidates = await generator.generate(node.position, context);
        for (const candidate of candidates) pending.push({ parent: node.position, candidate });
      }
      const parentLine = new Map<Position, Candidate[]>(beam.map((n) => [n.position, n.line]));

      const evaluation = await this.evaluator.evaluateDepth(pending, context.discardLog);
      blunders.push(...evaluation.blunders);

      const found: SearchNode[] = [];
      for (const legal of evaluation.legal) {
        const node: SearchNode = {
          position: legal.position,
          line: [...(parentLine.get(legal.parent) ?? []), legal.candidate],
          score: legal.score,
        };
        found.push(node);
        allLines.push(node);
        tested++;

        const penalized = scoreOfLine(node.score, node.line.length);
        if (penalized > bestPenalized) {
          best = node;
          bestPenalized = penalized;
        }
        if (penalized > highest) {
          highest = penalized;
          this.onProgress?.({ score: penalized, line: node.line, depth: d, positionsTested: tested });
        }
      }

      // Top Beam_Width by raw score; stable sort keeps earliest-found on ties.
      beam = found.map((n, i) => ({ n, i }))
        .sort((a, b) => b.n.score - a.n.score || a.i - b.i)
        .slice(0, Math.max(0, beamWidth))
        .map((x) => x.n);
    }

    return { bestLine: best.line, allLines, blunders, bestScore: bestPenalized };
  }
}
