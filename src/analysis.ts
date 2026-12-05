// Fase 3: clasificar cada jugada según cuánto empeora la posición de quien la hace.
// La medida es la caída de probabilidad de victoria (0..1) desde el punto de vista
// del bando que mueve. Usar % de victoria en lugar de centipeones evita que
// perder 3 peones con +15 cuente igual que perderlos con +0.

import { Chess } from 'chess.js';
import type { Evaluation } from './engine';
import { classifyError, type ErrorKind } from './errorType';

export type Severity = 'inaccuracy' | 'mistake' | 'blunder';

/**
 * Umbrales de caída de % de victoria (0.10 = 10 puntos porcentuales).
 * Son una elección razonable, NO los valores oficiales de Lichess ni de Chess.com:
 * ajústalos si ves que marca demasiado o demasiado poco.
 */
export const THRESHOLDS: Record<Severity, number> = {
  inaccuracy: 0.1,
  mistake: 0.2,
  blunder: 0.3,
};

export const LABEL: Record<Severity, string> = {
  inaccuracy: 'Imprecisión',
  mistake: 'Error',
  blunder: 'Error grave',
};

export const SYMBOL: Record<Severity, string> = {
  inaccuracy: '?!',
  mistake: '?',
  blunder: '??',
};

export interface Judgment {
  ply: number; // índice de la posición DESPUÉS de la jugada (1 = primera jugada)
  mover: 'w' | 'b';
  loss: number; // caída de % de victoria para quien movió (0..1)
  severity?: Severity;
  bestSan?: string; // la jugada que proponía el motor en la posición anterior
  kind?: ErrorKind; // tipo de fallo, solo para errores (?) y errores graves (??)
  detail?: string; // explicación corta del tipo de fallo
}

/** Bando que mueve en una posición FEN. */
export const sideToMove = (fen: string): 'w' | 'b' => (fen.split(' ')[1] === 'b' ? 'b' : 'w');

/** Convierte una jugada UCI (e2e4, e7e8q) a notación algebraica (e4, e8=Q). */
export function uciToSan(fen: string, uci: string): string | undefined {
  try {
    const c = new Chess(fen);
    return c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
  } catch {
    return undefined;
  }
}

/** Juzga la jugada que lleva de fens[ply-1] a fens[ply]. Devuelve undefined si falta alguna evaluación. */
export function judge(
  fens: string[],
  sans: string[],
  evals: (Evaluation | undefined)[],
  ply: number,
): Judgment | undefined {
  const before = evals[ply - 1];
  const after = evals[ply];
  if (!before || !after) return undefined;
  const mover = sideToMove(fens[ply - 1]);
  const pov = (e: Evaluation) => (mover === 'w' ? e.winProb : 1 - e.winProb);
  const loss = Math.max(0, pov(before) - pov(after));

  let severity: Severity | undefined;
  if (loss >= THRESHOLDS.blunder) severity = 'blunder';
  else if (loss >= THRESHOLDS.mistake) severity = 'mistake';
  else if (loss >= THRESHOLDS.inaccuracy) severity = 'inaccuracy';

  // Si el jugador hizo justo la jugada del motor, no es un error aunque la evaluación oscile
  const bestSan = before.best ? uciToSan(fens[ply - 1], before.best) : undefined;
  if (bestSan && bestSan === sans[ply - 1]) severity = undefined;

  let kind: ErrorKind | undefined;
  let detail: string | undefined;
  if (severity === 'mistake' || severity === 'blunder') {
    ({ kind, detail } = classifyError(fens[ply - 1], sans[ply - 1], fens[ply], before, after, bestSan));
  }

  return { ply, mover, loss, severity, bestSan, kind, detail };
}

export interface Summary {
  counts: Record<Severity, number>;
  firstBlunder?: number; // ply del primer error grave
}

/** Resumen de los errores de un bando (o de ambos si color es null). */
export function summarize(judgments: (Judgment | undefined)[], color: 'w' | 'b' | null): Summary {
  const counts: Record<Severity, number> = { inaccuracy: 0, mistake: 0, blunder: 0 };
  let firstBlunder: number | undefined;
  for (const j of judgments) {
    if (!j?.severity || (color && j.mover !== color)) continue;
    counts[j.severity]++;
    if (j.severity === 'blunder' && firstBlunder === undefined) firstBlunder = j.ply;
  }
  return { counts, firstBlunder };
}
