/*
 * Connect Four game logic — pure, no DOM.
 * Board: 7 columns x 6 rows. cells[col * ROWS + row], row 0 = bottom.
 * 0 = empty, 1 = red (moves first), 2 = yellow.
 */
export const COLS = 7;
export const ROWS = 6;
export const CELLS = COLS * ROWS;

const DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [0, 1], [1, 1], [1, -1],
];

export interface GameState {
  cells: Int8Array;
  heights: Int8Array;
  player: number;   // player to move
  over: boolean;
  winner: number;   // 0 = draw / none yet
  count: number;
}

export function newGame(): GameState {
  return {
    cells: new Int8Array(CELLS),
    heights: new Int8Array(COLS),
    player: 1,
    over: false,
    winner: 0,
    count: 0,
  };
}

export function cloneState(g: GameState): GameState {
  return {
    cells: g.cells.slice(),
    heights: g.heights.slice(),
    player: g.player,
    over: g.over,
    winner: g.winner,
    count: g.count,
  };
}

export function legalMoves(g: GameState): number[] {
  const out: number[] = [];
  for (let c = 0; c < COLS; c++) if (g.heights[c] < ROWS) out.push(c);
  return out;
}

// Allocation-free terminal check around the last-placed disc.
export function isWinAt(cells: Int8Array, col: number, row: number, p: number): boolean {
  for (let d = 0; d < 4; d++) {
    const dc = DIRS[d][0], dr = DIRS[d][1];
    let n = 1;
    for (let c = col + dc, r = row + dr;
         c >= 0 && c < COLS && r >= 0 && r < ROWS && cells[c * ROWS + r] === p;
         c += dc, r += dr) n++;
    for (let c = col - dc, r = row - dr;
         c >= 0 && c < COLS && r >= 0 && r < ROWS && cells[c * ROWS + r] === p;
         c -= dc, r -= dr) n++;
    if (n >= 4) return true;
  }
  return false;
}

// Same walk, but returns the winning cells for highlighting (UI only).
export function winLineAt(
  cells: Int8Array, col: number, row: number, p: number,
): Array<[number, number]> | null {
  for (let d = 0; d < 4; d++) {
    const dc = DIRS[d][0], dr = DIRS[d][1];
    let n = 1, c2 = col - dc, r2 = row - dr;
    for (let c = col + dc, r = row + dr;
         c >= 0 && c < COLS && r >= 0 && r < ROWS && cells[c * ROWS + r] === p;
         c += dc, r += dr) n++;
    while (c2 >= 0 && c2 < COLS && r2 >= 0 && r2 < ROWS && cells[c2 * ROWS + r2] === p) {
      n++; c2 -= dc; r2 -= dr;
    }
    if (n >= 4) {
      const line: Array<[number, number]> = [];
      let c = c2 + dc, r = r2 + dr;
      for (let i = 0; i < n; i++) { line.push([c, r]); c += dc; r += dr; }
      return line;
    }
  }
  return null;
}

export function playMove(g: GameState, col: number): void {
  const row = g.heights[col]++;
  g.cells[col * ROWS + row] = g.player;
  g.count++;
  if (isWinAt(g.cells, col, row, g.player)) {
    g.over = true; g.winner = g.player;
  } else if (g.count === CELLS) {
    g.over = true; g.winner = 0;
  }
  g.player = 3 - g.player;
}

export function stateFromMoves(moves: readonly number[]): GameState {
  const g = newGame();
  for (const col of moves) playMove(g, col);
  return g;
}
