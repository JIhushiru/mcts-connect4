# Connect Four vs MCTS

Connect Four against a Monte Carlo Tree Search AI that visibly shows its
thinking: per-column win estimates, visit counts, tree size, search speed and
the principal variation all update live while it searches.

The whole app is a single self-contained `index.html` — no libraries, no build
step, no dependencies.

## Play locally

Double-click `index.html`, or serve the folder with any static server.

## Deploy to Vercel

**Dashboard:** import the repository, keep the framework preset **Other**,
leave build command and output directory empty. Vercel serves `index.html`
from the project root as-is.

**CLI:**

```sh
npm i -g vercel
vercel --prod
```

## The AI

Full MCTS with an explicit game tree and the four classic phases per
iteration — selection (UCB1 with a tunable exploration constant `c`),
expansion, uniformly random rollouts to a terminal state, and
backpropagation with rewards credited from the perspective of the player who
moved into each node. The budget is simulations per move (reproducible), with
an optional wall-clock time budget. Search runs in small chunks on
`requestAnimationFrame`, so the UI never freezes.

## Controls

- **AI strength** — simulations per move, log scale from Casual 200 to
  Brutal 20,000
- **Exploration constant c** — watch how UCB1's explore/exploit trade-off
  changes play
- **Mode** — Human vs AI (with first-move toggle) or AI vs AI with per-side
  strength
- **Time budget** — optional per-move wall-clock limit instead of a
  simulation count
- Undo, new game, win-probability overlay toggle; keyboard: `1–7` drop,
  `U` undo, `N` new game
