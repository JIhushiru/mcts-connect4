'use client';

/*
 * Connect Four vs MCTS — React port of the original single-file game
 * (public/standalone.html). The move list is the single source of truth;
 * board, turn, winner and win line are all derived from it. The chunked
 * MCTS driver runs imperatively on requestAnimationFrame (with a watchdog
 * timer for hidden tabs) and publishes its live stats into React state a
 * few times per frame budget, so the UI shows the AI thinking without
 * ever freezing.
 */
import {
  useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode,
} from 'react';
import {
  COLS, ROWS, newGame, playMove, stateFromMoves, winLineAt,
} from '@/lib/game';
import { createSearch, type ColumnStat } from '@/lib/mcts';

type Mode = 'hva' | 'ava';

interface PanelData {
  sims: number;
  nodes: number;
  simsPerSec: number;
  best: number;              // most-visited column so far, -1 if none
  pv: number[];
  pvFirstPlayer: number;
  fraction: number;          // budget progress 0..1
}

interface LastAiMove {
  col: number;
  thinker: number;
  stat: ColumnStat | null;
}

interface ConfettiPiece {
  id: number; left: number; color: string; dur: number; delay: number; spin: number;
}

const HARD_SIM_CAP = 300000;          // memory backstop in time-budget mode

function fmtInt(n: number) { return n.toLocaleString('en-US'); }
function fmtCompact(n: number) {
  if (n >= 1e6) return (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + 'M';
  if (n >= 1e4) return (n / 1e3).toFixed(n < 1e5 ? 1 : 0) + 'K';
  return fmtInt(Math.round(n));
}
// Log-scale slider (0..100) -> simulations (100..20000), 2 significant digits.
function sliderToSims(t: number) {
  const raw = 100 * Math.pow(200, t / 100);
  const mag = Math.pow(10, Math.max(0, Math.floor(Math.log10(raw)) - 1));
  return Math.round(raw / mag) * mag;
}
const dropSecs = (row: number) => 0.16 + 0.075 * (ROWS - row);
const fmtSecs = (s: number) => s.toFixed(2).replace(/\.?0+$/, '');
// Filled-track position for the custom range styling (WebKit needs a var).
const sliderFill = (v: number, min: number, max: number) =>
  ({ '--sl': (((v - min) / (max - min)) * 100).toFixed(1) + '%' } as CSSProperties);

function Dot({ p }: { p: number }) {
  return <span className={'dot p' + p} aria-hidden="true" />;
}

// The board frame is static: a masked rect with 42 punched holes.
const FRAME = (() => {
  const holes: ReactNode[] = [];
  const rims: ReactNode[] = [];
  for (let vr = 0; vr < ROWS; vr++) {
    for (let c = 0; c < COLS; c++) {
      const cx = c * 100 + 50, cy = vr * 100 + 50;
      holes.push(<circle key={`h${c}-${vr}`} cx={cx} cy={cy} r={40} fill="#000" />);
      rims.push(<circle key={`r${c}-${vr}`} cx={cx} cy={cy} r={38.5} />);
    }
  }
  return (
    <svg className="frame" viewBox="0 0 700 600" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="frameGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2d5cb4" />
          <stop offset="1" stopColor="#1a3c7e" />
        </linearGradient>
        <mask id="holesMask">
          <rect width="700" height="600" fill="#fff" />
          {holes}
        </mask>
      </defs>
      <rect width="700" height="600" fill="url(#frameGrad)" mask="url(#holesMask)" />
      <g fill="none" stroke="rgba(5,15,38,0.42)" strokeWidth="3">{rims}</g>
    </svg>
  );
})();

export default function ConnectFour() {
  const [moves, setMoves] = useState<number[]>([]);
  const [mode, setModeState] = useState<Mode>('hva');
  const [humanFirst, setHumanFirst] = useState(true);
  const [avaPaused, setAvaPaused] = useState(false);
  const [strengthT, setStrengthT] = useState(56.5);
  const [avaRedT, setAvaRedT] = useState(43.5);
  const [avaYellowT, setAvaYellowT] = useState(43.5);
  const [exploration, setExploration] = useState(1.41);
  const [timeMode, setTimeMode] = useState(false);
  const [timeSec, setTimeSec] = useState(1);
  const [overlayOn, setOverlayOn] = useState(true);

  const [thinkingOn, setThinkingOn] = useState(false);
  const [thinkerP, setThinkerP] = useState(0);
  const [budgetText, setBudgetText] = useState('');
  const [panel, setPanel] = useState<PanelData | null>(null);
  const [colStats, setColStats] = useState<Array<ColumnStat | null> | null>(null);
  const [chosenCol, setChosenCol] = useState(-1);
  const [aiFlash, setAiFlash] = useState<{ col: number; seq: number } | null>(null);
  const [lastAi, setLastAi] = useState<LastAiMove | null>(null);
  const [bannerVisible, setBannerVisible] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  // The game is over the instant the winning move lands in the move list,
  // but the win pulse / terminal status / banner all wait for the disc to
  // finish falling — same as the original.
  const [overSettled, setOverSettled] = useState(false);
  const [confetti, setConfetti] = useState<ConfettiPiece[] | null>(null);
  const [hoverCol, setHoverCol] = useState(-1);
  const [hoverCapable, setHoverCapable] = useState(false);

  // Everything derives from the move list.
  const derived = useMemo(() => {
    const g = newGame();
    const placed: Array<{ col: number; row: number; player: number }> = [];
    for (const col of moves) {
      placed.push({ col, row: g.heights[col], player: g.player });
      playMove(g, col);
    }
    let winLine: Array<[number, number]> | null = null;
    if (g.over && g.winner !== 0 && placed.length > 0) {
      const last = placed[placed.length - 1];
      winLine = winLineAt(g.cells, last.col, last.row, g.winner);
    }
    return { g, placed, winLine };
  }, [moves]);
  const game = derived.g;
  const humanPlayer = humanFirst ? 1 : 2;

  // Latest values for the imperative search driver / timers, so the
  // functions below never see stale closures.
  const stateRef = useRef({
    moves, mode, humanFirst, avaPaused,
    strengthT, avaRedT, avaYellowT, exploration, timeMode, timeSec,
  });
  stateRef.current = {
    moves, mode, humanFirst, avaPaused,
    strengthT, avaRedT, avaYellowT, exploration, timeMode, timeSec,
  };
  const thinkingRef = useRef<{ cancel: boolean } | null>(null);
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const flashSeqRef = useRef(0);

  function later(fn: () => void, ms: number) {
    const t = setTimeout(() => { timersRef.current.delete(t); fn(); }, ms);
    timersRef.current.add(t);
    return t;
  }

  function playerName(p: number) {
    const s = stateRef.current;
    if (s.mode === 'ava') return p === 1 ? 'Red AI' : 'Yellow AI';
    return p === (s.humanFirst ? 1 : 2) ? 'You' : 'AI';
  }

  function cancelThinking() {
    if (thinkingRef.current) {
      thinkingRef.current.cancel = true;
      thinkingRef.current = null;
    }
    setThinkingOn(false);
  }

  function clearAnalysis() {
    setPanel(null);
    setColStats(null);
    setChosenCol(-1);
    setLastAi(null);
  }

  /* ---- AI turn (chunked search driver) ---- */
  function startAiTurn(movesNow: number[]) {
    const s = stateRef.current;
    const root = stateFromMoves(movesNow);
    if (root.over || thinkingRef.current) return;
    const thinker = root.player;
    const simBudget = s.mode === 'ava'
      ? sliderToSims(thinker === 1 ? s.avaRedT : s.avaYellowT)
      : sliderToSims(s.strengthT);
    const useTime = s.timeMode;
    const timeMs = s.timeSec * 1000;

    const search = createSearch(root, s.exploration);
    const token = { cancel: false };
    thinkingRef.current = token;
    setThinkingOn(true);
    setThinkerP(thinker);
    setChosenCol(-1);
    setBudgetText(useTime ? fmtSecs(s.timeSec) + 's budget'
                          : fmtInt(simBudget) + ' simulations');

    const t0 = performance.now();
    let activeMs = 0, lastTick = t0;
    const minFrames = 10;               // pacing: several visible updates

    function budgetDone() {
      if (useTime) {
        // Never declare the time budget spent before a single simulation ran
        // (a delayed first frame would otherwise play an unsearched move).
        return (search.sims > 0 && activeMs >= timeMs) ||
               search.sims >= HARD_SIM_CAP;
      }
      return search.sims >= simBudget;
    }
    const fraction = () =>
      useTime ? activeMs / timeMs : search.sims / simBudget;

    function pushPanel(done: boolean) {
      const stats = search.columnStats();
      let best = -1, bestVisits = -1;
      for (let c = 0; c < COLS; c++) {
        const st = stats[c];
        if (st && st.visits > bestVisits) { bestVisits = st.visits; best = c; }
      }
      setColStats(stats);
      setPanel({
        sims: search.sims,
        nodes: search.nodes,
        simsPerSec: activeMs > 30 ? search.sims / (activeMs / 1000) : 0,
        best,
        pv: search.pv(8),
        pvFirstPlayer: thinker,
        fraction: done ? 1 : Math.min(1, fraction()),
      });
      return stats;
    }

    // rAF is suspended in hidden tabs; race it against a watchdog timer so an
    // AI-vs-AI match or a pending search keeps making (throttled) progress.
    function schedule() {
      let fired = false;
      const run = () => {
        if (fired) return;
        fired = true;
        clearTimeout(tid);
        timersRef.current.delete(tid);
        frame();
      };
      const rid = requestAnimationFrame(run);
      const tid = later(() => { cancelAnimationFrame(rid); run(); }, 250);
    }

    function frame() {
      if (token.cancel) return;
      const now = performance.now();
      // Cap the per-frame contribution so time spent suspended in a hidden
      // tab doesn't count against (or instantly exhaust) the time budget.
      activeMs += Math.min(now - lastTick, 50);
      lastTick = now;
      const frameEnd = now + 12;        // ~12ms of work per frame
      const frameCap = useTime ? Infinity : Math.max(1, Math.ceil(simBudget / minFrames));
      let ranThisFrame = 0;
      while (!budgetDone() && ranThisFrame < frameCap && performance.now() < frameEnd) {
        const n = Math.min(
          50,
          useTime ? 50 : simBudget - search.sims,
          frameCap - ranThisFrame);
        search.step(n);
        ranThisFrame += n;
      }
      pushPanel(false);
      if (!budgetDone()) { schedule(); return; }
      finish();
    }

    function finish() {
      const col = search.bestMove();
      const stats = pushPanel(true);
      thinkingRef.current = null;
      setThinkingOn(false);
      setChosenCol(col);
      setAiFlash({ col, seq: ++flashSeqRef.current });
      setLastAi({ col, thinker, stat: stats[col] });
      const next = [...movesNow, col];
      setMoves(next);
      const after = stateFromMoves(next);
      if (!after.over && stateRef.current.mode === 'ava') {
        const landMs = dropSecs(after.heights[col] - 1) * 1000 + 60;
        later(() => {
          const cur = stateRef.current;
          // Bail if anything moved on: mode switch, pause, undo, new game.
          if (cur.mode !== 'ava' || cur.avaPaused || thinkingRef.current) return;
          if (cur.moves !== next) return;
          startAiTurn(next);
        }, landMs + 380);
      }
    }

    schedule();
  }

  /* ---- human interaction ---- */
  function onColumnClick(col: number) {
    const s = stateRef.current;
    if (s.mode !== 'hva' || thinkingRef.current) return;
    const g = stateFromMoves(s.moves);
    if (g.over || g.player !== (s.humanFirst ? 1 : 2)) return;
    if (g.heights[col] >= ROWS) return;
    setHoverCol(-1);
    const next = [...s.moves, col];
    setMoves(next);
    // Think while the disc is still falling — the overlay animates live.
    const after = stateFromMoves(next);
    if (!after.over) startAiTurn(next);
  }

  function newGameFlow(nextMode?: Mode, nextHumanFirst?: boolean) {
    const m = nextMode ?? stateRef.current.mode;
    const hf = nextHumanFirst ?? stateRef.current.humanFirst;
    cancelThinking();
    const empty: number[] = [];
    setMoves(empty);
    setAvaPaused(false);
    setBannerVisible(false);
    setBannerDismissed(false);
    setConfetti(null);
    clearAnalysis();
    if (m === 'ava') {
      later(() => {
        const cur = stateRef.current;
        if (cur.mode !== 'ava' || cur.avaPaused || thinkingRef.current) return;
        if (cur.moves !== empty) return;
        startAiTurn(empty);
      }, 350);
    } else if (!hf) {
      startAiTurn(empty);
    }
  }

  function undo() {
    const s = stateRef.current;
    if (s.moves.length === 0 && !thinkingRef.current) return;
    cancelThinking();
    const m = [...s.moves];
    if (s.mode === 'ava') {
      setAvaPaused(true);
      if (m.length > 0) m.pop();
    } else {
      // Remove one ply, then keep removing until it is the human's turn.
      // (Player to move after k plies is 1 when k is even, 2 when odd.)
      const hp = s.humanFirst ? 1 : 2;
      if (m.length > 0) m.pop();
      while (m.length > 0 && (m.length % 2 === 0 ? 1 : 2) !== hp) m.pop();
    }
    setMoves(m);
    setBannerVisible(false);
    setBannerDismissed(false);
    // Clear the overlay and chosen column like the original, but keep the
    // thinking-panel readout — undo is for studying the last search.
    setColStats(null);
    setChosenCol(-1);
    setLastAi(null);
    if (s.mode === 'hva' && (m.length % 2 === 0 ? 1 : 2) !== (s.humanFirst ? 1 : 2)) {
      // Only possible on an empty board when the AI moves first.
      startAiTurn(m);
    }
  }

  function switchMode(m: Mode) {
    if (m === stateRef.current.mode) return;
    setModeState(m);
    // Refresh the ref immediately: newGameFlow may start a search inside this
    // same handler, before React re-renders and rewrites stateRef.
    stateRef.current = { ...stateRef.current, mode: m };
    newGameFlow(m, undefined);
  }

  function switchFirst(hf: boolean) {
    if (hf === stateRef.current.humanFirst) return;
    setHumanFirst(hf);
    stateRef.current = { ...stateRef.current, humanFirst: hf };
    newGameFlow(undefined, hf);
  }

  function togglePause() {
    const s = stateRef.current;
    if (s.mode !== 'ava') return;
    if (s.avaPaused) {
      setAvaPaused(false);
      const g = stateFromMoves(s.moves);
      if (!g.over && !thinkingRef.current) startAiTurn(s.moves);
    } else {
      setAvaPaused(true);
      cancelThinking();
    }
  }

  /* ---- effects ---- */
  useEffect(() => {
    const mq = window.matchMedia('(hover: hover)');
    const update = () => setHoverCapable(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  // Keyboard shortcuts. The handlers only touch refs and setters, so the
  // first-render instances stay valid for the component's lifetime.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t instanceof HTMLInputElement &&
          t.type !== 'range' && t.type !== 'checkbox') return;
      if (e.key >= '1' && e.key <= '7') onColumnClick(+e.key - 1);
      else if (e.key === 'u' || e.key === 'U') undo();
      else if (e.key === 'n' || e.key === 'N') newGameFlow();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cancel search and timers on unmount.
  useEffect(() => () => {
    if (thinkingRef.current) thinkingRef.current.cancel = true;
    timersRef.current.forEach(clearTimeout);
    timersRef.current.clear();
  }, []);

  // Show the banner (and celebrate) once the final disc has landed.
  const celebrate = game.over && game.winner !== 0 &&
    (mode === 'ava' || game.winner === humanPlayer);
  const endBudgetRef = useRef<{ timeMode: boolean; timeSec: number; strengthT: number } | null>(null);
  useEffect(() => {
    if (!game.over) { setOverSettled(false); return; }
    // Snapshot the budget settings the game was actually won under, so the
    // banner subtitle doesn't change if a slider moves while it is shown.
    const s = stateRef.current;
    endBudgetRef.current = {
      timeMode: s.timeMode, timeSec: s.timeSec, strengthT: s.strengthT,
    };
    const last = derived.placed[derived.placed.length - 1];
    const delay = last ? dropSecs(last.row) * 1000 + 60 : 0;
    const t = later(() => {
      setOverSettled(true);
      setBannerVisible(true);
      if (celebrate) {
        const colors = ['#e0413f', '#f6c332', '#3987e5', '#ffffff'];
        const pieces = Array.from({ length: 70 }, (_, i) => ({
          id: i,
          left: Math.random() * 98,
          color: colors[(Math.random() * colors.length) | 0],
          dur: 1.4 + Math.random() * 1.4,
          delay: Math.random() * 0.5,
          spin: 2 + Math.random() * 3,
        }));
        setConfetti(pieces);
        // Only remove what this timer created — a new game's confetti
        // must survive a stale timer from the previous celebration.
        later(() => setConfetti(cur => (cur === pieces ? null : cur)), 3600);
      }
    }, delay);
    return () => { clearTimeout(t); timersRef.current.delete(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.over]);

  // Tiny hook for end-to-end tests: current game facts without DOM scraping.
  useEffect(() => {
    (window as unknown as Record<string, unknown>).__c4 = {
      moves: moves.length, thinking: thinkingOn,
      over: game.over, winner: game.winner, player: game.player,
      paused: avaPaused,
    };
  });

  /* ---- derived presentation ---- */
  const canMove = mode === 'hva' && !game.over && !thinkingOn &&
    game.player === humanPlayer;

  const aiPlayedNode = (yourMove: boolean): ReactNode => lastAi && <>
    <Dot p={lastAi.thinker} />{playerName(lastAi.thinker)} plays column {lastAi.col + 1}
    {lastAi.stat && <span className="muted">
      {' '}· {Math.round(lastAi.stat.value * 100)}% win estimate
      {' '}· {fmtInt(lastAi.stat.visits)} visits</span>}
    {yourMove && <><span className="muted"> · </span><span className="state">your move</span></>}
  </>;

  const statusNode: ReactNode = (() => {
    if (game.over) {
      // While the final disc is still falling, keep the pre-terminal text.
      if (!overSettled) return aiPlayedNode(false);
      if (game.winner === 0) return 'Draw. The board is full.';
      if (mode === 'ava') {
        return <><Dot p={game.winner} />{playerName(game.winner)} wins.</>;
      }
      return game.winner === humanPlayer ? 'You win!' : 'AI wins.';
    }
    if (thinkingOn) {
      return <>
        <Dot p={thinkerP} />{playerName(thinkerP)} is thinking…{' '}
        <span className="muted">({budgetText})</span>
      </>;
    }
    if (mode === 'ava') {
      if (avaPaused) {
        return <>Paused · <Dot p={game.player} />{playerName(game.player)} to move</>;
      }
      // Between moves (disc falling / hand-off delay), show what was played.
      return lastAi ? aiPlayedNode(false)
        : <><Dot p={game.player} />{playerName(game.player)} is thinking…</>;
    }
    if (lastAi && game.player === humanPlayer) return aiPlayedNode(true);
    return <><Dot p={humanPlayer} />Your turn · click a column</>;
  })();

  const banner = (() => {
    if (!game.over) return null;
    if (game.winner === 0) {
      return { title: 'Draw', sub: 'Every column is full. Nobody connected four.' };
    }
    if (mode === 'ava') {
      return {
        title: (game.winner === 1 ? 'Red AI' : 'Yellow AI') + ' wins',
        sub: 'Four in a row for ' + (game.winner === 1 ? 'red' : 'yellow') + '.',
      };
    }
    if (game.winner === humanPlayer) {
      const b = endBudgetRef.current ??
        { timeMode, timeSec, strengthT };   // settings captured at game over
      return {
        title: 'You win! 🎉',
        sub: b.timeMode
          ? 'You out-thought ' + fmtSecs(b.timeSec) + 's of search per move.'
          : 'You out-searched ' + fmtInt(sliderToSims(b.strengthT)) + ' simulations per move.',
      };
    }
    return {
      title: 'AI wins',
      sub: 'Monte Carlo Tree Search strikes again. Undo to explore where it went wrong.',
    };
  })();

  const winSet = useMemo(() => {
    const set = new Set<string>();
    for (const [c, r] of derived.winLine ?? []) set.add(c + ',' + r);
    return set;
  }, [derived.winLine]);

  const ghost = hoverCapable && canMove && hoverCol >= 0 &&
    game.heights[hoverCol] < ROWS
    ? { col: hoverCol, row: game.heights[hoverCol], player: game.player }
    : null;

  const captionText = overlayOn && colStats
    ? 'Win estimate per column · ' + playerName(thinkerP) +
      (mode === 'ava' ? '' : "'s view")
    : '';

  const pvChips: ReactNode = panel && panel.pv.length > 0
    ? panel.pv.map((col, i) => {
        const p = (i % 2 === 0) ? panel.pvFirstPlayer : 3 - panel.pvFirstPlayer;
        return (
          <span key={i} style={{ display: 'contents' }}>
            {i > 0 && <span className="pv-sep">›</span>}
            <span className="chip" title={playerName(p) + ' plays column ' + (col + 1)}>
              <Dot p={p} />{col + 1}
            </span>
          </span>
        );
      })
    : <span className="muted">–</span>;

  /* ---- render ---- */
  return (
    <>
      <header>
        <h1>Connect Four <span className="muted">vs</span> MCTS</h1>
        <p className="sub">A Monte Carlo Tree Search AI you can watch think</p>
      </header>

      <main className="app">
        <section className="board-area">
          <div className="cs-caption" id="csCaption">{captionText}</div>
          <div className={'colstats' + (overlayOn ? '' : ' hidden')} id="colstats">
            {Array.from({ length: COLS }, (_, c) => {
              const st = colStats ? colStats[c] : null;
              const dead = colStats !== null && !st;
              return (
                <div key={c}
                     className={'cs-cell' + (c === chosenCol ? ' chosen' : '') +
                                (dead ? ' dead' : '')}>
                  <div className="cs-val">
                    {st ? Math.round(st.value * 100) + '%' : (dead ? '' : '–')}
                  </div>
                  <div className="cs-meter-row">
                    <div className="cs-meter">
                      <div className="cs-fill"
                           style={{ height: st ? (st.value * 100).toFixed(1) + '%' : '0%' }} />
                    </div>
                  </div>
                  <div className="cs-visits">{st ? fmtCompact(st.visits) : ''}</div>
                </div>
              );
            })}
          </div>

          <div className="board-wrap" id="boardWrap">
            <div className="discs" id="discs">
              {derived.placed.map((d, i) => {
                const cellsAbove = ROWS - d.row;
                const style = {
                  left: (d.col * 100 / COLS) + '%',
                  bottom: (d.row * 100 / ROWS) + '%',
                  '--fall': (-100 * (cellsAbove + 0.15)).toFixed(1) + '%',
                  '--dur': dropSecs(d.row).toFixed(2) + 's',
                } as CSSProperties;
                const win = overSettled && winSet.has(d.col + ',' + d.row);
                return (
                  <div key={i} style={style}
                       className={'disc drop p' + d.player + (win ? ' win' : '')}>
                    <div className="disc-face" />
                  </div>
                );
              })}
              {ghost && (
                <div className={'disc ghost p' + ghost.player}
                     style={{
                       left: (ghost.col * 100 / COLS) + '%',
                       bottom: (ghost.row * 100 / ROWS) + '%',
                     }}>
                  <div className="disc-face" />
                </div>
              )}
            </div>

            {FRAME}

            <div className="zones" id="zones">
              {Array.from({ length: COLS }, (_, c) => (
                <div
                  key={aiFlash && aiFlash.col === c ? `z${c}-${aiFlash.seq}` : `z${c}`}
                  className={'zone' + (canMove && game.heights[c] < ROWS ? ' playable' : '') +
                             (aiFlash && aiFlash.col === c ? ' ai-chose' : '')}
                  data-col={c}
                  onClick={() => onColumnClick(c)}
                  onMouseEnter={() => setHoverCol(c)}
                  onMouseLeave={() => setHoverCol(-1)}
                />
              ))}
            </div>

            {confetti && confetti.map(p => (
              <div key={p.id} className="confetti-piece"
                   style={{
                     left: p.left + '%',
                     background: p.color,
                     animationDuration: p.dur + 's',
                     animationDelay: p.delay + 's',
                     '--spin': p.spin.toFixed(1) + 'turn',
                   } as CSSProperties} />
            ))}

            {banner && bannerVisible && !bannerDismissed && (
              <div className="banner" id="banner">
                <div className="banner-card">
                  <div className="banner-title" id="bannerTitle">{banner.title}</div>
                  <div className="banner-sub" id="bannerSub">{banner.sub}</div>
                  <div className="btn-row">
                    <button className="btn" id="bannerDismiss"
                            onClick={() => setBannerDismissed(true)}>View board</button>
                    <button className="btn primary" id="bannerAgain"
                            onClick={() => newGameFlow()}>Play again</button>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="status" id="statusLine" aria-live="polite">{statusNode}</div>
        </section>

        <aside className="panel">
          <section className="card">
            <div className="card-title">AI thinking</div>
            <div className={'meter' + (panel && !thinkingOn && panel.fraction >= 1 ? ' done' : '')}>
              <div className="meter-fill" id="meterFill"
                   style={{ width: (panel ? Math.min(100, panel.fraction * 100) : 0) + '%' }} />
            </div>
            <div className="tiles">
              <div>
                <div className="tile-label">Simulations</div>
                <div className="tile-value" id="statSims">
                  {panel ? fmtInt(panel.sims) : '–'}</div>
              </div>
              <div>
                <div className="tile-label">Tree nodes</div>
                <div className="tile-value" id="statNodes">
                  {panel ? fmtInt(panel.nodes) : '–'}</div>
              </div>
              <div>
                <div className="tile-label">Sims per second</div>
                <div className="tile-value" id="statSpeed">
                  {panel && panel.simsPerSec > 0 ? fmtCompact(panel.simsPerSec) : '–'}</div>
              </div>
              <div>
                <div className="tile-label">Best column</div>
                <div className="tile-value" id="statBest">
                  {panel && panel.best >= 0 ? 'C' + (panel.best + 1) : '–'}</div>
              </div>
            </div>
            <div className="pv">
              <div className="tile-label">Principal variation (best line found)</div>
              <div className="pv-chips" id="pvChips">{pvChips}</div>
            </div>
            <div className="hint">Bars above the board show the thinking player&apos;s
              estimated win probability per column, with visit counts underneath.</div>
          </section>

          <section className="card">
            <div className="card-title">Controls</div>

            <div className="ctl-row">
              <div className="ctl-label"><span>Mode</span></div>
              <div className="seg" role="group" aria-label="Mode" id="segMode">
                <button data-mode="hva" className={mode === 'hva' ? 'on' : ''}
                        aria-pressed={mode === 'hva'}
                        onClick={() => switchMode('hva')}>Human vs AI</button>
                <button data-mode="ava" className={mode === 'ava' ? 'on' : ''}
                        aria-pressed={mode === 'ava'}
                        onClick={() => switchMode('ava')}>AI vs AI</button>
              </div>
            </div>

            {mode === 'hva' && (
              <div className="ctl-row">
                <div className="ctl-label"><span>First move</span></div>
                <div className="seg" role="group" aria-label="First move" id="segFirst">
                  <button data-first="human" className={humanFirst ? 'on' : ''}
                          aria-pressed={humanFirst}
                          onClick={() => switchFirst(true)}>You</button>
                  <button data-first="ai" className={!humanFirst ? 'on' : ''}
                          aria-pressed={!humanFirst}
                          onClick={() => switchFirst(false)}>AI</button>
                </div>
              </div>
            )}

            {mode === 'hva' && (
              <div className="ctl-row">
                <div className="ctl-label"><span>AI strength</span>
                  <span className="val" id="strengthVal">
                    {fmtInt(sliderToSims(strengthT))} sims</span></div>
                <input type="range" min={0} max={100} step={0.5} value={strengthT}
                       style={sliderFill(strengthT, 0, 100)}
                       aria-label="AI strength, simulations per move"
                       aria-valuetext={fmtInt(sliderToSims(strengthT)) + ' sims'}
                       onChange={e => setStrengthT(parseFloat(e.target.value))} />
                <div className="ticks">
                  <span>Casual 200</span>
                  <span>Strong 5,000</span>
                  <span>Brutal 20,000</span>
                </div>
              </div>
            )}

            {mode === 'ava' && (
              <div className="ctl-row">
                <div className="ctl-label"><span><Dot p={1} />Red AI strength</span>
                  <span className="val" id="avaRedVal">{fmtInt(sliderToSims(avaRedT))} sims</span></div>
                <input type="range" min={0} max={100} step={0.5} value={avaRedT}
                       style={sliderFill(avaRedT, 0, 100)}
                       aria-label="Red AI strength, simulations per move"
                       aria-valuetext={fmtInt(sliderToSims(avaRedT)) + ' sims'}
                       onChange={e => setAvaRedT(parseFloat(e.target.value))} />
              </div>
            )}
            {mode === 'ava' && (
              <div className="ctl-row">
                <div className="ctl-label"><span><Dot p={2} />Yellow AI strength</span>
                  <span className="val" id="avaYellowVal">{fmtInt(sliderToSims(avaYellowT))} sims</span></div>
                <input type="range" min={0} max={100} step={0.5} value={avaYellowT}
                       style={sliderFill(avaYellowT, 0, 100)}
                       aria-label="Yellow AI strength, simulations per move"
                       aria-valuetext={fmtInt(sliderToSims(avaYellowT)) + ' sims'}
                       onChange={e => setAvaYellowT(parseFloat(e.target.value))} />
              </div>
            )}

            <div className="ctl-row">
              <div className="ctl-label"><span>Exploration constant c (UCB1)</span>
                <span className="val" id="cVal">{exploration.toFixed(2)}</span></div>
              <input type="range" min={0} max={3} step={0.01} value={exploration}
                     style={sliderFill(exploration, 0, 3)}
                     aria-label="UCB1 exploration constant"
                     onChange={e => setExploration(parseFloat(e.target.value))} />
            </div>

            <div className="ctl-row">
              <label className="check">
                <input type="checkbox" id="timeToggle" checked={timeMode}
                       onChange={e => setTimeMode(e.target.checked)} />
                <span>Time budget instead:{' '}
                  <span className="val" id="timeVal">{fmtSecs(timeSec)}s</span> per move</span>
              </label>
              {timeMode && (
                <input type="range" min={0.25} max={10} step={0.25} value={timeSec}
                       style={sliderFill(timeSec, 0.25, 10)}
                       aria-label="Time budget per move, seconds"
                       onChange={e => setTimeSec(parseFloat(e.target.value))} />
              )}
            </div>

            <div className="ctl-row">
              <label className="check">
                <input type="checkbox" id="overlayToggle" checked={overlayOn}
                       onChange={e => setOverlayOn(e.target.checked)} />
                <span>Show win-probability overlay</span>
              </label>
            </div>

            <div className="btn-row">
              <button className="btn primary" id="btnNew"
                      onClick={() => newGameFlow()}>New game</button>
              <button className="btn" id="btnUndo" onClick={undo}>Undo</button>
              {mode === 'ava' && (
                <button className="btn" id="btnPause" onClick={togglePause}>
                  {avaPaused ? 'Resume' : 'Pause'}</button>
              )}
            </div>
            <div className="hint">Keyboard: 1-7 drop a disc · U undo · N new game</div>
          </section>
        </aside>
      </main>

      <footer>
        UCB1 selection · random rollouts · explicit game tree ·{' '}
        <a href="/standalone.html">single-file version</a>
      </footer>
    </>
  );
}
