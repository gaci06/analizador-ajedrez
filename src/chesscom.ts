// Cliente mínimo de la PubAPI de Chess.com (solo lectura, sin autenticación).
// Todas las llamadas pasan por /chesscom (proxy de Vite o Pages Function).

export interface Side {
  username: string;
  rating: number;
  result: string; // "win", "checkmated", "resigned", "timeout", "agreed"...
}

export interface ChessComGame {
  url: string;
  pgn?: string;
  time_control: string;
  time_class: string; // "bullet" | "blitz" | "rapid" | "daily"
  end_time: number; // segundos Unix
  rated: boolean;
  rules: string; // "chess", "chess960"...
  white: Side;
  black: Side;
}

const BASE = '/chesscom';

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (res.status === 404) throw new Error('Usuario no encontrado en Chess.com.');
  if (res.status === 429) throw new Error('Chess.com limita las peticiones: espera un poco y reintenta.');
  if (!res.ok) throw new Error(`Chess.com respondió ${res.status}.`);
  return res.json() as Promise<T>;
}

/** Lista de URLs de archivos mensuales, del más antiguo al más reciente. */
export async function getArchives(username: string): Promise<string[]> {
  const u = encodeURIComponent(username.trim().toLowerCase());
  const data = await getJson<{ archives: string[] }>(`${BASE}/pub/player/${u}/games/archives`);
  return data.archives;
}

/** Partidas de un archivo mensual. Las URL absolutas se reescriben al proxy. */
export async function getMonth(archiveUrl: string): Promise<ChessComGame[]> {
  const proxied = archiveUrl.replace(/^https:\/\/api\.chess\.com/, BASE);
  const data = await getJson<{ games: ChessComGame[] }>(proxied);
  return data.games;
}

/** Carga los últimos `months` meses, partidas más recientes primero. Solo ajedrez estándar. */
export async function getRecentGames(username: string, months: number): Promise<ChessComGame[]> {
  const archives = await getArchives(username);
  const last = archives.slice(-months);
  const games: ChessComGame[] = [];
  // Secuencial a propósito: Chess.com penaliza peticiones en paralelo.
  for (const a of last) games.push(...(await getMonth(a)));
  return games.filter((g) => g.rules === 'chess' && g.pgn).sort((a, b) => b.end_time - a.end_time);
}

export type Outcome = 'win' | 'loss' | 'draw';

const DRAWS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);

export function outcomeFor(game: ChessComGame, me: string): { color: 'w' | 'b'; outcome: Outcome; mine: Side; opp: Side } {
  const isWhite = game.white.username.toLowerCase() === me.toLowerCase();
  const mine = isWhite ? game.white : game.black;
  const opp = isWhite ? game.black : game.white;
  const outcome: Outcome = mine.result === 'win' ? 'win' : DRAWS.has(mine.result) ? 'draw' : 'loss';
  return { color: isWhite ? 'w' : 'b', outcome, mine, opp };
}
