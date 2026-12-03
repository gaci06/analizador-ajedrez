// Fase 5: entrenar con las posiciones de tus propios errores.
// Cada error tuyo (o error grave) se convierte en un puzzle: la posición de justo antes
// y la pregunta "¿qué había que jugar?".
import { Chess, type Square } from 'chess.js';
import { renderBoard } from './board';
import { judge, LABEL, THRESHOLDS, type Severity } from './analysis';
import type { Engine, Evaluation } from './engine';
import type { AnalyzedGame } from './stats';

export interface Puzzle {
  id: string; // url + ply: identifica el puzzle en el progreso guardado
  url: string;
  fen: string; // posición antes de tu error
  best: string; // jugada del motor (UCI)
  playedSan: string; // lo que jugaste en la partida
  severity: Severity;
  color: 'w' | 'b';
  moveNumber: number;
  before: Evaluation; // evaluación de la posición (con la mejor jugada)
  date: number; // fin de la partida, en segundos Unix
}

export function buildPuzzles(list: AnalyzedGame[], includeMistakes: boolean): Puzzle[] {
  const out: Puzzle[] = [];
  for (const g of list) {
    const { parsed: p, evals, myColor } = g;
    for (let ply = 1; ply < p.fens.length; ply++) {
      const j = judge(p.fens, p.sans, evals, ply);
      if (!j || j.mover !== myColor || !j.severity || j.severity === 'inaccuracy') continue;
      if (j.severity === 'mistake' && !includeMistakes) continue;
      const before = evals[ply - 1];
      if (!before.best) continue;
      out.push({
        id: `${g.url}#${ply}`,
        url: g.url,
        fen: p.fens[ply - 1],
        best: before.best,
        playedSan: p.sans[ply - 1],
        severity: j.severity,
        color: myColor,
        moveNumber: Math.ceil(ply / 2),
        before,
        date: g.endTime,
      });
    }
  }
  return out;
}

// ---------- Progreso guardado ----------
export interface Progress { tries: number; solved: number; streak: number }
/** Un puzzle está "dominado" con 2 aciertos seguidos al primer intento. */
export const MASTERED = 2;

function loadProgress(): Record<string, Progress> {
  try {
    return JSON.parse(localStorage.getItem('puzzles') ?? '{}');
  } catch {
    return {};
  }
}
function saveProgress(p: Record<string, Progress>) {
  try { localStorage.setItem('puzzles', JSON.stringify(p)); } catch { /* sin almacenamiento */ }
}

/** Orden: nunca intentados, luego fallados la última vez, luego acertados. */
export function orderQueue(puzzles: Puzzle[], prog: Record<string, Progress>, hideMastered: boolean): Puzzle[] {
  const rank = (pz: Puzzle) => {
    const p = prog[pz.id];
    if (!p) return 0;
    return p.streak === 0 ? 1 : 2;
  };
  return puzzles
    .filter((pz) => !hideMastered || (prog[pz.id]?.streak ?? 0) < MASTERED)
    .sort((a, b) => rank(a) - rank(b) || b.date - a.date);
}

// ---------- Interfaz ----------
interface Deps {
  getAnalyzed: () => AnalyzedGame[];
  getEngine: () => Promise<Engine>;
  depth: () => number;
}

export function initTraining(deps: Deps): void {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const mine = (e: Evaluation, c: 'w' | 'b') => (c === 'w' ? e.winProb : 1 - e.winProb);

  let progress = loadProgress();
  let queue: Puzzle[] = [];
  let idx = 0;
  let pz: Puzzle | null = null;
  let fen = '';
  let selected: string | undefined;
  let targets: string[] = [];
  let lastMove: { from: string; to: string } | undefined;
  let showBest = false;
  let finished = false; // resuelto o solución vista
  let recorded = false; // el primer intento ya cuenta para el progreso
  let busy = false;

  const draw = () => {
    if (!pz) return;
    renderBoard($('tboard'), fen, {
      flipped: pz.color === 'b',
      lastMove,
      selected,
      targets,
      best: showBest ? pz.best : undefined,
    });
  };

  const feedback = (html: string, kind: '' | 'ok' | 'bad' = '') => {
    const el = $('tfeedback');
    el.innerHTML = html;
    el.className = `tfeedback ${kind}`;
  };

  const record = (ok: boolean) => {
    if (recorded || !pz) return;
    recorded = true;
    const p = progress[pz.id] ?? { tries: 0, solved: 0, streak: 0 };
    p.tries++;
    if (ok) { p.solved++; p.streak++; } else p.streak = 0;
    progress[pz.id] = p;
    saveProgress(progress);
  };

  const counter = () => {
    const all = buildPuzzles(deps.getAnalyzed(), $<HTMLSelectElement>('tkind').value === 'all');
    const mastered = all.filter((x) => (progress[x.id]?.streak ?? 0) >= MASTERED).length;
    $('tcount').textContent = `Puzzle ${Math.min(idx + 1, queue.length)} de ${queue.length} · dominados ${mastered} de ${all.length}`;
  };

  const show = () => {
    pz = queue[idx] ?? null;
    if (!pz) {
      $('tarea').hidden = true;
      feedback('');
      $('tmsg').textContent = queue.length
        ? 'Has terminado la ronda. Pulsa "Empezar" para otra.'
        : 'No hay puzzles: calcula primero las estadísticas (los puzzles salen de las partidas analizadas) o desmarca "ocultar dominados".';
      return;
    }
    $('tmsg').textContent = '';
    $('tarea').hidden = false;
    fen = pz.fen;
    selected = undefined;
    targets = [];
    lastMove = undefined;
    showBest = false;
    finished = false;
    recorded = false;
    const d = new Date(pz.date * 1000).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
    $('tprompt').innerHTML = `Juegas con <b>${pz.color === 'w' ? 'blancas' : 'negras'}</b> · jugada ${pz.moveNumber} · partida del ${d}.
      Aquí cometiste un <b>${LABEL[pz.severity].toLowerCase()}</b>. ¿Qué había que jugar?`;
    feedback('Toca una pieza y luego la casilla de destino.');
    $('tnext').textContent = 'Saltar';
    counter();
    draw();
  };

  const start = () => {
    progress = loadProgress();
    const all = buildPuzzles(deps.getAnalyzed(), $<HTMLSelectElement>('tkind').value === 'all');
    queue = orderQueue(all, progress, $<HTMLInputElement>('thide').checked);
    idx = 0;
    show();
  };

  const succeed = (msg: string) => {
    finished = true;
    record(true);
    feedback(`${msg} En la partida jugaste <b>${pz!.playedSan}</b>.`, 'ok');
    $('tnext').textContent = 'Siguiente';
    counter();
  };

  const fail = (msg: string) => {
    record(false);
    feedback(`${msg} Vuelve a intentarlo, pide una pista o mira la solución.`, 'bad');
    counter();
    // Se vuelve a la posición del puzzle para reintentar
    setTimeout(() => {
      if (!pz || finished) return;
      fen = pz.fen;
      lastMove = undefined;
      draw();
    }, 1200);
  };

  const tryMove = async (from: string, to: string) => {
    if (!pz) return;
    const chess = new Chess(fen);
    let mv;
    try {
      mv = chess.move({ from, to, promotion: 'q' }); // promoción: siempre dama
    } catch {
      return;
    }
    const uci = `${from}${to}${mv.promotion ?? ''}`;
    fen = chess.fen();
    lastMove = { from, to };
    selected = undefined;
    targets = [];
    draw();

    if (uci === pz.best || uci.slice(0, 4) === pz.best.slice(0, 4)) {
      succeed(`<b>Correcto: ${mv.san}</b>, la jugada del motor.`);
      return;
    }
    if (mv.san === pz.playedSan) {
      fail(`<b>${mv.san}</b> es justo lo que jugaste en la partida.`);
      return;
    }
    // Otra jugada: Stockfish decide si es casi igual de buena
    busy = true;
    feedback('Comprobando con Stockfish…');
    try {
      const engine = await deps.getEngine();
      const after = await engine.evaluate(fen, deps.depth());
      const loss = Math.max(0, mine(pz.before, pz.color) - mine(after, pz.color));
      if (loss < THRESHOLDS.inaccuracy) {
        succeed(`<b>${mv.san} también vale</b> (pierde solo ${Math.round(loss * 100)} puntos de % de victoria).`);
      } else {
        fail(`<b>${mv.san}</b> pierde ${Math.round(loss * 100)} puntos de % de victoria.`);
      }
    } catch (err) {
      feedback((err as Error).message, 'bad');
    } finally {
      busy = false;
    }
  };

  $('tboard').addEventListener('click', (e) => {
    if (!pz || finished || busy) return;
    const sq = (e.target as HTMLElement).closest<HTMLElement>('[data-sq]')?.dataset.sq;
    if (!sq) return;
    if (fen !== pz.fen) { fen = pz.fen; lastMove = undefined; } // tras un fallo, se reinicia
    if (selected && targets.includes(sq)) {
      tryMove(selected, sq);
      return;
    }
    const chess = new Chess(fen);
    const piece = chess.get(sq as Square);
    if (piece && piece.color === chess.turn()) {
      selected = sq;
      targets = chess.moves({ square: sq as Square, verbose: true }).map((m) => m.to);
    } else {
      selected = undefined;
      targets = [];
    }
    draw();
  });

  $('tstart').addEventListener('click', start);
  $('tnext').addEventListener('click', () => {
    if (pz && !finished) record(false); // saltar sin resolver cuenta como fallo
    idx++;
    show();
  });
  $('thint').addEventListener('click', () => {
    if (!pz || finished) return;
    fen = pz.fen;
    lastMove = undefined;
    selected = pz.best.slice(0, 2);
    // Con la pieza ya seleccionada, basta con tocar el destino
    targets = new Chess(fen).moves({ square: selected as Square, verbose: true }).map((m) => m.to);
    feedback('Pista: la pieza marcada es la que hay que mover.');
    draw();
  });
  $('tsolution').addEventListener('click', () => {
    if (!pz || finished) return;
    record(false); // ver la solución antes de acertar cuenta como fallo
    finished = true;
    fen = pz.fen;
    lastMove = undefined;
    selected = undefined;
    targets = [];
    showBest = true;
    const chess = new Chess(pz.fen);
    let san = pz.best;
    try { san = chess.move({ from: pz.best.slice(0, 2), to: pz.best.slice(2, 4), promotion: pz.best[4] }).san; } catch { /* se deja en UCI */ }
    feedback(`La buena era <b>${san}</b> (marcada en el tablero). En la partida jugaste <b>${pz.playedSan}</b>.`, 'bad');
    $('tnext').textContent = 'Siguiente';
    counter();
    draw();
  });
}
