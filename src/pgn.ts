// Lectura de un PGN: posiciones, jugadas, relojes y cabeceras.
import { Chess } from 'chess.js';

export interface ParsedGame {
  fens: string[]; // n + 1 posiciones
  sans: string[];
  moves: { from: string; to: string }[];
  /** Segundos que le quedan al jugador DESPUÉS de cada jugada (de los comentarios [%clk]). */
  clocks: (number | undefined)[];
  base?: number; // tiempo inicial en segundos (undefined en partidas diarias)
  inc: number; // incremento por jugada
  headers: Record<string, string>;
}

export function parseHeaders(pgn: string): Record<string, string> {
  const h: Record<string, string> = {};
  for (const m of pgn.matchAll(/^\[(\w+) "(.*)"\]\s*$/gm)) h[m[1]] = m[2];
  return h;
}

/** "600" -> 600 s; "180+2" -> 180 s + 2; "1/86400" (diaria) -> sin reloj útil. */
export function parseTimeControl(tc: string | undefined): { base?: number; inc: number } {
  if (!tc || tc.includes('/')) return { inc: 0 };
  const [b, i] = tc.split('+').map(Number);
  return Number.isFinite(b) ? { base: b, inc: Number.isFinite(i) ? i : 0 } : { inc: 0 };
}

/** Lanza un error si el PGN no se puede leer. */
export function parsePgn(pgn: string): ParsedGame {
  const game = new Chess();
  game.loadPgn(pgn);
  const history = game.history({ verbose: true });
  const replay = new Chess();
  const fens = [replay.fen()];
  for (const m of history) {
    replay.move({ from: m.from, to: m.to, promotion: m.promotion });
    fens.push(replay.fen());
  }
  // Chess.com escribe {[%clk 0:09:58.1]} tras cada jugada, en orden.
  const clk = [...pgn.matchAll(/\[%clk (\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)\]/g)].map(
    (m) => Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]),
  );
  const headers = parseHeaders(pgn);
  return {
    fens,
    sans: history.map((m) => m.san),
    moves: history.map((m) => ({ from: m.from, to: m.to })),
    // Si no cuadran con el número de jugadas, no nos fiamos de ellos
    clocks: clk.length === history.length ? clk : history.map(() => undefined),
    ...parseTimeControl(headers.TimeControl),
    headers,
  };
}

/** Tiempo que tenía el jugador ANTES de hacer la jugada i (0 = primera jugada de la partida). */
export function timeBefore(g: ParsedGame, i: number): number | undefined {
  if (g.base === undefined) return undefined;
  return i >= 2 ? g.clocks[i - 2] : g.base;
}

const FAMILY_END = new Set(['Opening', 'Defense', 'Game', 'Gambit', 'Attack', 'System']);

/** Nombre de la familia de apertura a partir de la cabecera ECOUrl de Chess.com. */
export function openingFamily(headers: Record<string, string>): string {
  const url = headers.ECOUrl;
  if (!url) return headers.ECO ? `ECO ${headers.ECO}` : 'Desconocida';
  const slug = decodeURIComponent(url.split('/openings/')[1] ?? '');
  const words: string[] = [];
  for (const w of slug.split('-')) {
    if (!w || /\d/.test(w)) break; // a partir de aquí vienen jugadas concretas
    words.push(w);
    if (FAMILY_END.has(w)) break;
  }
  return (words.length > 4 ? words.slice(0, 3) : words).join(' ') || 'Desconocida';
}
