// Fase 4: estadísticas agregadas sobre muchas partidas analizadas.
// Funciones puras (sin DOM) para poder probarlas por separado.
import { judge, sideToMove, type Judgment } from './analysis';
import { KINDS, type ErrorKind } from './errorType';
import type { Evaluation } from './engine';
import type { Outcome } from './chesscom';
import { openingFamily, timeBefore, type ParsedGame } from './pgn';

export interface AnalyzedGame {
  url: string;
  parsed: ParsedGame;
  evals: Evaluation[];
  myColor: 'w' | 'b';
  outcome: Outcome;
  endTime: number;
}

export type Phase = 'apertura' | 'medio' | 'final';
export type TimeBucket = 'mas50' | '20a50' | 'menos20';

export interface Rate {
  moves: number; // jugadas tuyas en esa categoría
  mistakes: number; // errores (?)
  blunders: number; // errores graves (??)
}
const emptyRate = (): Rate => ({ moves: 0, mistakes: 0, blunders: 0 });

export interface OpeningRow {
  name: string;
  color: 'w' | 'b'; // color con el que jugaste
  games: number;
  wins: number;
  draws: number;
  blunders: number;
}

export type ThinkBucket = 'rapida' | 'media' | 'lenta';
/** Límites de tiempo pensado por jugada, en segundos: <5 rápida, 5-15 media, >15 lenta. */
export const THINK_LIMITS = { fast: 5, slow: 15 };

export interface ClockUse {
  games: number; // partidas con reloj
  moves: number; // jugadas tuyas con tiempo medido
  spent: number; // segundos pensados en total
  fast: number; // jugadas en menos de THINK_LIMITS.fast
  endFracSum: number; // suma de (reloj al final / tiempo inicial)
}
const emptyClock = (): ClockUse => ({ games: 0, moves: 0, spent: 0, fast: 0, endFracSum: 0 });

export interface Stats {
  games: number;
  results: Record<'w' | 'b', Record<Outcome, number>>;
  blundersPerGame: number;
  mistakesPerGame: number;
  gamesWithBlunder: number; // nº de partidas con al menos un error grave tuyo
  firstBlunderMoves: number[]; // nº de jugada de tu primer error grave en cada partida que lo tuvo
  lossesWithBlunder: number; // derrotas en las que cometiste al menos un error grave
  losses: number;
  byPhase: Record<Phase, Rate>;
  byTime: Record<TimeBucket, Rate>;
  timedMoves: number; // jugadas con reloj disponible
  byThink: Record<ThinkBucket, Rate>;
  clockByOutcome: Record<Outcome, ClockUse>;
  openings: OpeningRow[];
  oppBlundersPerGame: number;
  oppGamesWithBlunder: number;
  /** Resultado según quién cometió el primer / el último error grave de la partida. */
  byFirst: Record<Who, Record<Outcome, number>>;
  byLast: Record<Who, Record<Outcome, number>>;
  advantage: Record<Outcome, number>; // partidas en las que llegaste a ≥ ADVANTAGE, por resultado
  deficit: Record<Outcome, number>; // partidas en las que bajaste a ≤ 1 − ADVANTAGE, por resultado
  wasted: WastedGame[];
  /** Tus errores por tipo: graves (??) y errores (?). */
  kinds: Record<ErrorKind, { blunders: number; mistakes: number }>;
  /** Errores graves del rival por tipo, para comparar. */
  oppKinds: Record<ErrorKind, number>;
  /** Tus errores graves de cada tipo, para abrirlos en el visor. */
  examples: Record<ErrorKind, KindExample[]>;
}

export interface KindExample {
  url: string;
  ply: number; // posición justo después de tu jugada
  label: string; // "23. Na5"
}

export type Who = 'mine' | 'opp' | 'none';

/** "Ir claramente ganando" = 80% o más de probabilidad de victoria (umbral elegido, no estándar). */
export const ADVANTAGE = 0.8;

export interface WastedGame {
  url: string;
  outcome: Outcome;
  peak: number; // tu máxima probabilidad de victoria (0..1)
  peakMove: number; // jugada en la que la alcanzaste
  escapePly: number; // posición justo después de la jugada con la que se escapó
  escapeMove: number;
  escapeSan: string;
  escapeKind?: ErrorKind; // tipo de fallo de la jugada con la que se escapó (si fue ? o ??)
}

export interface Swing {
  peak: number;
  peakPly: number;
  trough: number;
  escapePly?: number; // tras el pico: tu primer error (?) o error grave (??); si no hay, cuando bajas del 50%
  escapeKind?: ErrorKind;
}

/** Pico y valle de tu probabilidad de victoria, y dónde se escapó la ventaja. */
export function swingOf(g: AnalyzedGame): Swing {
  const { parsed: p, evals, myColor } = g;
  const mine = (e: Evaluation) => (myColor === 'w' ? e.winProb : 1 - e.winProb);
  let peak = 0, peakPly = 0, trough = 1;
  for (let i = 1; i < evals.length; i++) {
    const v = mine(evals[i]);
    if (v > peak) { peak = v; peakPly = i; }
    if (v < trough) trough = v;
  }
  let escapePly: number | undefined;
  let escapeKind: ErrorKind | undefined;
  for (let ply = peakPly + 1; ply < evals.length; ply++) {
    const j = judge(p.fens, p.sans, evals, ply);
    if (j && j.mover === myColor && (j.severity === 'mistake' || j.severity === 'blunder')) { escapePly = ply; escapeKind = j.kind; break; }
  }
  if (escapePly === undefined) {
    const k = evals.findIndex((e, i) => i > peakPly && mine(e) < 0.5);
    if (k !== -1) escapePly = k;
  }
  return { peak, peakPly, trough, escapePly, escapeKind };
}
const emptyOutcomes = (): Record<Outcome, number> => ({ win: 0, draw: 0, loss: 0 });

export function thinkBucket(seconds: number): ThinkBucket {
  return seconds < THINK_LIMITS.fast ? 'rapida' : seconds <= THINK_LIMITS.slow ? 'media' : 'lenta';
}

/** Segundos que pensaste la jugada i: reloj antes − reloj después + incremento. */
export function secondsSpent(p: ParsedGame, i: number): number | undefined {
  const before = timeBefore(p, i);
  const after = p.clocks[i];
  if (before === undefined || after === undefined) return undefined;
  return Math.max(0, before - after + p.inc);
}

const VALUES: Record<string, number> = { n: 3, b: 3, r: 5, q: 9 };

/** Material sin peones de ambos bandos (al inicio: 62). */
export function nonPawnMaterial(fen: string): number {
  let total = 0;
  for (const ch of fen.split(' ')[0]) total += VALUES[ch.toLowerCase()] ?? 0;
  return total;
}

/**
 * Heurística de fase (no hay una definición oficial):
 * apertura = jugadas 1-10; final = quedan 26 puntos o menos de piezas (sin peones);
 * medio juego = el resto.
 */
export function phaseOf(fen: string, moveNumber: number): Phase {
  if (moveNumber <= 10) return 'apertura';
  return nonPawnMaterial(fen) <= 26 ? 'final' : 'medio';
}

/** Fracción del tiempo inicial que te quedaba al pensar la jugada. */
export function timeBucket(remaining: number, base: number): TimeBucket {
  const f = remaining / base;
  return f > 0.5 ? 'mas50' : f >= 0.2 ? '20a50' : 'menos20';
}

export function median(xs: number[]): number | undefined {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function computeStats(list: AnalyzedGame[]): Stats {
  const st: Stats = {
    games: list.length,
    results: { w: { win: 0, loss: 0, draw: 0 }, b: { win: 0, loss: 0, draw: 0 } },
    blundersPerGame: 0,
    mistakesPerGame: 0,
    gamesWithBlunder: 0,
    firstBlunderMoves: [],
    lossesWithBlunder: 0,
    losses: 0,
    byPhase: { apertura: emptyRate(), medio: emptyRate(), final: emptyRate() },
    byTime: { mas50: emptyRate(), '20a50': emptyRate(), menos20: emptyRate() },
    timedMoves: 0,
    byThink: { rapida: emptyRate(), media: emptyRate(), lenta: emptyRate() },
    clockByOutcome: { win: emptyClock(), loss: emptyClock(), draw: emptyClock() },
    openings: [],
    oppBlundersPerGame: 0,
    oppGamesWithBlunder: 0,
    byFirst: { mine: emptyOutcomes(), opp: emptyOutcomes(), none: emptyOutcomes() },
    byLast: { mine: emptyOutcomes(), opp: emptyOutcomes(), none: emptyOutcomes() },
    advantage: emptyOutcomes(),
    deficit: emptyOutcomes(),
    wasted: [],
    kinds: Object.fromEntries(KINDS.map((k) => [k, { blunders: 0, mistakes: 0 }])) as Stats['kinds'],
    oppKinds: Object.fromEntries(KINDS.map((k) => [k, 0])) as Stats['oppKinds'],
    examples: Object.fromEntries(KINDS.map((k) => [k, [] as KindExample[]])) as Stats['examples'],
  };
  const openings = new Map<string, OpeningRow>();
  let blunders = 0;
  let mistakes = 0;
  let oppBlunders = 0;

  for (const g of list) {
    const { parsed: p, evals, myColor } = g;
    st.results[myColor][g.outcome]++;
    if (g.outcome === 'loss') st.losses++;
    let gameBlunders = 0;
    let first: number | undefined;
    let oppGameBlunders = 0;
    let firstBy: Who = 'none';
    let lastBy: Who = 'none';

    for (let ply = 1; ply < p.fens.length; ply++) {
      const j: Judgment | undefined = judge(p.fens, p.sans, evals, ply);
      if (j?.severity === 'blunder') {
        const who: Who = j.mover === myColor ? 'mine' : 'opp';
        if (firstBy === 'none') firstBy = who;
        lastBy = who;
        if (who === 'opp') { oppGameBlunders++; if (j.kind) st.oppKinds[j.kind]++; }
      }
      if (!j || j.mover !== myColor) continue;
      const moveNumber = Math.ceil(ply / 2);
      const isBlunder = j.severity === 'blunder';
      const isMistake = j.severity === 'mistake';
      if (j.kind && isBlunder) {
        st.kinds[j.kind].blunders++;
        st.examples[j.kind].push({ url: g.url, ply, label: `${moveNumber}.${myColor === 'b' ? '..' : ''} ${p.sans[ply - 1]}` });
      }
      if (j.kind && isMistake) st.kinds[j.kind].mistakes++;

      const ph = st.byPhase[phaseOf(p.fens[ply - 1], moveNumber)];
      ph.moves++;
      if (isBlunder) ph.blunders++;
      if (isMistake) ph.mistakes++;

      const t = timeBefore(p, ply - 1);
      if (t !== undefined && p.base) {
        const tb = st.byTime[timeBucket(t, p.base)];
        tb.moves++;
        st.timedMoves++;
        if (isBlunder) tb.blunders++;
        if (isMistake) tb.mistakes++;
      }

      const spent = secondsSpent(p, ply - 1);
      if (spent !== undefined) {
        const tk = st.byThink[thinkBucket(spent)];
        tk.moves++;
        if (isBlunder) tk.blunders++;
        if (isMistake) tk.mistakes++;
        const cu = st.clockByOutcome[g.outcome];
        cu.moves++;
        cu.spent += spent;
        if (spent < THINK_LIMITS.fast) cu.fast++;
      }

      if (isBlunder) {
        gameBlunders++;
        if (first === undefined) first = moveNumber;
      }
      if (isMistake) mistakes++;
    }

    // Reloj que te quedaba al terminar: tu último reloj registrado
    if (p.base) {
      let last: number | undefined;
      for (let i = 0; i < p.clocks.length; i++) if (sideToMove(p.fens[i]) === myColor && p.clocks[i] !== undefined) last = p.clocks[i];
      if (last !== undefined) {
        const cu = st.clockByOutcome[g.outcome];
        cu.games++;
        cu.endFracSum += last / p.base;
      }
    }

    blunders += gameBlunders;
    oppBlunders += oppGameBlunders;
    if (oppGameBlunders > 0) st.oppGamesWithBlunder++;
    st.byFirst[firstBy][g.outcome]++;
    const sw = swingOf(g);
    if (sw.peak >= ADVANTAGE) {
      st.advantage[g.outcome]++;
      if (g.outcome !== 'win' && sw.escapePly !== undefined) {
        st.wasted.push({
          url: g.url,
          outcome: g.outcome,
          peak: sw.peak,
          peakMove: Math.ceil(sw.peakPly / 2),
          escapePly: sw.escapePly,
          escapeMove: Math.ceil(sw.escapePly / 2),
          escapeSan: p.sans[sw.escapePly - 1],
          escapeKind: sw.escapeKind,
        });
      }
    }
    // Margen de 1e-9: en coma flotante 1 - 0.8 = 0.19999999999999996
    if (sw.trough <= 1 - ADVANTAGE + 1e-9) st.deficit[g.outcome]++;
    st.byLast[lastBy][g.outcome]++;
    if (gameBlunders > 0) st.gamesWithBlunder++;
    if (first !== undefined) st.firstBlunderMoves.push(first);
    if (g.outcome === 'loss' && gameBlunders > 0) st.lossesWithBlunder++;

    const name = openingFamily(p.headers);
    const key = `${name}|${myColor}`; // la misma apertura con blancas y con negras son cosas distintas
    const row = openings.get(key) ?? { name, color: myColor, games: 0, wins: 0, draws: 0, blunders: 0 };
    row.games++;
    if (g.outcome === 'win') row.wins++;
    if (g.outcome === 'draw') row.draws++;
    row.blunders += gameBlunders;
    openings.set(key, row);
  }

  st.blundersPerGame = list.length ? blunders / list.length : 0;
  st.mistakesPerGame = list.length ? mistakes / list.length : 0;
  st.oppBlundersPerGame = list.length ? oppBlunders / list.length : 0;
  st.openings = [...openings.values()].sort((a, b) => b.games - a.games);
  return st;
}

/** Errores graves por cada 100 jugadas tuyas. */
export const per100 = (r: Rate) => (r.moves ? (r.blunders / r.moves) * 100 : 0);
