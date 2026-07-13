/*
 * MCTS — Monte Carlo Tree Search, the four phases spelled out:
 *
 *   1. Selection       — walk the tree from the root, at each node picking the
 *                        child that maximizes UCB1:
 *                        wins/visits + c * sqrt(ln(parentVisits) / visits)
 *   2. Expansion       — add one new child node for an untried move
 *   3. Simulation      — play uniformly random moves from the new node until
 *                        the game reaches a terminal state (win/loss/draw)
 *   4. Backpropagation — walk back up to the root, updating visit counts and
 *                        win totals; rewards are credited from the perspective
 *                        of the player who moved into each node, which is how
 *                        the two-player minimax nature is handled
 *
 * Every tree node records the player who JUST MOVED into it, and its win
 * total is counted from that player's perspective. UCB1 selection therefore
 * always maximizes from the point of view of the player about to move at the
 * parent — that is the minimax flip.
 */
import {
  CELLS, COLS, ROWS, cloneState, isWinAt, legalMoves, playMove,
  type GameState,
} from './game';

interface Node {
  parent: Node | null;
  move: number;
  player: number;        // the player who just moved into this node
  children: Node[];
  untried: number[];
  visits: number;
  wins: number;
}

export interface ColumnStat {
  visits: number;
  value: number;         // visit-weighted win estimate, thinker's perspective
}

export interface Search {
  readonly sims: number;
  readonly nodes: number;
  step(n: number): void;
  columnStats(): Array<ColumnStat | null>;
  bestMove(): number;
  pv(maxLen?: number): number[];
}

// Phase 3 helper: uniformly random playout to a terminal state.
// Mutates the scratch state it is given. Returns 1, 2, or 0 (draw).
export function rollout(state: GameState): number {
  const cells = state.cells, heights = state.heights;
  let player = state.player, count = state.count;
  const open: number[] = [];
  for (let c = 0; c < COLS; c++) if (heights[c] < ROWS) open.push(c);
  for (;;) {
    const i = (Math.random() * open.length) | 0;
    const col = open[i];
    const row = heights[col]++;
    cells[col * ROWS + row] = player;
    count++;
    if (isWinAt(cells, col, row, player)) return player;
    if (count === CELLS) return 0;
    if (heights[col] === ROWS) { open[i] = open[open.length - 1]; open.pop(); }
    player = 3 - player;
  }
}

function makeNode(
  parent: Node | null, move: number, playerJustMoved: number, untried: number[],
): Node {
  return { parent, move, player: playerJustMoved,
           children: [], untried, visits: 0, wins: 0 };
}

// One search instance per AI move. The caller drives it with step(n)
// so the UI layer owns chunking, budgets and cancellation.
export function createSearch(rootState: GameState, exploration: number): Search {
  const c = exploration;
  const root = makeNode(null, -1, 3 - rootState.player,
                        rootState.over ? [] : legalMoves(rootState));
  let nodes = 1, sims = 0;

  // Phase 1 helper: UCB1 argmax over a node's children.
  function ucbSelect(node: Node): Node {
    const logN = Math.log(node.visits);
    let best: Node | null = null, bestVal = -Infinity;
    for (let i = 0; i < node.children.length; i++) {
      const ch = node.children[i];
      const v = ch.wins / ch.visits + c * Math.sqrt(logN / ch.visits);
      if (v > bestVal) { bestVal = v; best = ch; }
    }
    return best!;
  }

  function simulateOnce(): void {
    const state = cloneState(rootState);
    let node: Node | null = root;

    // 1. Selection — descend while fully expanded and non-terminal.
    while (node.untried.length === 0 && node.children.length > 0) {
      node = ucbSelect(node);
      playMove(state, node.move);
    }

    // 2. Expansion — attach one child for a random untried move.
    if (!state.over && node.untried.length > 0) {
      const i = (Math.random() * node.untried.length) | 0;
      const move = node.untried[i];
      node.untried[i] = node.untried[node.untried.length - 1];
      node.untried.pop();
      playMove(state, move);
      const child = makeNode(node, move, 3 - state.player,
                             state.over ? [] : legalMoves(state));
      node.children.push(child);
      nodes++;
      node = child;
    }

    // 3. Simulation — random rollout unless already terminal.
    const winner = state.over ? state.winner : rollout(state);

    // 4. Backpropagation — credit each node from the perspective of
    //    the player who moved into it (draw counts half).
    while (node) {
      node.visits++;
      node.wins += winner === 0 ? 0.5 : (winner === node.player ? 1 : 0);
      node = node.parent;
    }
    sims++;
  }

  function bestChild(): Node | null {
    let best: Node | null = null;
    for (const ch of root.children) {
      if (!best || ch.visits > best.visits ||
          (ch.visits === best.visits && ch.wins > best.wins)) best = ch;
    }
    return best;
  }

  return {
    get sims() { return sims; },
    get nodes() { return nodes; },
    step(n: number) { for (let i = 0; i < n; i++) simulateOnce(); },
    // Visit-weighted value per column, from the root player's perspective.
    columnStats() {
      const stats: Array<ColumnStat | null> = new Array(COLS).fill(null);
      for (const ch of root.children) {
        stats[ch.move] = { visits: ch.visits,
                           value: ch.visits > 0 ? ch.wins / ch.visits : 0 };
      }
      return stats;
    },
    bestMove() {
      const b = bestChild();
      return b ? b.move : legalMoves(rootState)[0];
    },
    // Principal variation: repeatedly follow the most-visited child.
    pv(maxLen = 8) {
      const line: number[] = [];
      let node = root;
      while (line.length < maxLen && node.children.length > 0) {
        let best: Node | null = null;
        for (const ch of node.children) {
          if (!best || ch.visits > best.visits) best = ch;
        }
        if (!best || best.visits === 0) break;
        line.push(best.move);
        node = best;
      }
      return line;
    },
  };
}
