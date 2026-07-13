# Connect Four vs MCTS

Connect Four against a Monte Carlo Tree Search AI that visibly shows its
thinking: per-column win estimates, visit counts, tree size, search speed and
the principal variation all update live while it searches.

Built with Next.js (App Router) + React + TypeScript, no other dependencies.
The original zero-build single-file version of the game is kept at
[`public/standalone.html`](public/standalone.html) — it still opens with a
double-click and is served at `/standalone.html` when deployed.

## Develop

```sh
npm install
npm run dev       # http://localhost:3000
```

## Deploy to Vercel

Push the repo and import it in Vercel — Next.js is auto-detected, no
configuration needed. Or from the CLI:

```sh
npm i -g vercel
vercel --prod
```

## Structure

| Path | What it is |
|---|---|
| `lib/game.ts` | Pure Connect Four rules: board state, legal moves, win/draw detection |
| `lib/mcts.ts` | The MCTS engine: UCB1 selection, expansion, random rollouts, backpropagation over an explicit tree |
| `components/ConnectFour.tsx` | The whole UI; the move list is the single source of truth and the chunked search driver runs on `requestAnimationFrame` |
| `public/standalone.html` | The original self-contained single-file version |

## The AI

Full MCTS with an explicit game tree and the four classic phases per
iteration — selection (UCB1 with a tunable exploration constant `c`),
expansion, uniformly random rollouts to a terminal state, and backpropagation
with rewards credited from the perspective of the player who moved into each
node. The budget is simulations per move (reproducible), with an optional
wall-clock time budget. Search runs in ~12ms chunks per animation frame, so
the UI never freezes.

## Controls

- **AI strength** — simulations per move, log scale from Casual 200 to
  Brutal 20,000
- **Exploration constant c** — watch how UCB1's explore/exploit trade-off
  changes play
- **Mode** — Human vs AI (with first-move toggle) or AI vs AI with per-side
  strength and pause/resume
- **Time budget** — optional per-move wall-clock limit instead of a
  simulation count
- Undo, new game, win-probability overlay toggle; keyboard: `1–7` drop,
  `U` undo, `N` new game
