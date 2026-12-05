// Clasificación del tipo de error (? y ??) con reglas fijas, sin volver a llamar al motor.
// Idea: el motor ya guardó la mejor respuesta del rival tras tu jugada (evals[ply].best).
// Esa respuesta es el "castigo"; mirando qué hace (dar mate, capturar algo gratis...)
// se deduce qué tipo de fallo fue.
//
// Límites (para leer bien los números):
// - El balance de una captura es aproximado: pieza capturada − (pieza que captura si
//   puedes recapturar). No mira clavadas ni cadenas largas de cambios.
// - "Táctica u otro" recoge lo que estas reglas no explican: ataques dobles, jugadas
//   que ganan material más tarde o simples malas posiciones.

import { Chess, type Move, type Square } from 'chess.js';
import type { Evaluation } from './engine';

export type ErrorKind =
  | 'mate_permitido'
  | 'mate_no_visto'
  | 'pieza_colgada'
  | 'amenaza_ignorada'
  | 'pieza_desprotegida'
  | 'cambio_malo'
  | 'ataque_doble'
  | 'material_no_capturado'
  | 'otro';

export const KINDS: ErrorKind[] = [
  'pieza_colgada',
  'amenaza_ignorada',
  'pieza_desprotegida',
  'cambio_malo',
  'ataque_doble',
  'mate_permitido',
  'mate_no_visto',
  'material_no_capturado',
  'otro',
];

export const KIND_LABEL: Record<ErrorKind, string> = {
  mate_permitido: 'Permitiste mate',
  mate_no_visto: 'Mate no visto',
  pieza_colgada: 'Pieza colgada',
  amenaza_ignorada: 'Amenaza no vista',
  pieza_desprotegida: 'Dejaste otra pieza sin defensa',
  cambio_malo: 'Cambio malo',
  ataque_doble: 'Ataque doble',
  material_no_capturado: 'Material gratis no capturado',
  otro: 'Táctica u otro',
};

export const KIND_HELP: Record<ErrorKind, string> = {
  mate_permitido: 'Tras tu jugada, el rival tenía mate forzado.',
  mate_no_visto: 'Tenías mate forzado y no lo jugaste.',
  pieza_colgada: 'Moviste una pieza a una casilla donde el rival la gana.',
  amenaza_ignorada: 'Tu pieza ya estaba atacada antes de mover y no la salvaste.',
  pieza_desprotegida: 'Tu jugada dejó sin defensa otra pieza (quitaste un defensor o abriste una línea).',
  cambio_malo: 'Capturaste algo defendido y en el cambio perdiste más de lo que ganaste.',
  ataque_doble: 'La respuesta del rival ataca a la vez dos piezas tuyas (o da jaque y ataca una) y no puedes salvar ambas.',
  material_no_capturado: 'El rival te dejaba una pieza gratis y no la cogiste.',
  otro: 'El castigo del rival no gana material de inmediato ni es un ataque doble: clavada, táctica más larga o mala posición.',
};

/** Valores clásicos. El rey vale 0 porque nunca se "gana" capturándolo. */
const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const NAME: Record<string, string> = { p: 'peón', n: 'caballo', b: 'alfil', r: 'torre', q: 'dama', k: 'rey' };
/** Torre y dama son femeninas; el resto, masculinas. */
const FEM = new Set(['r', 'q']);
const el = (t: string) => `${FEM.has(t) ? 'la' : 'el'} ${NAME[t]}`;
const lo = (t: string) => (FEM.has(t) ? 'la' : 'lo');
const ado = (t: string) => (FEM.has(t) ? 'a' : 'o');

/** Material mínimo ganado para contar como "pieza perdida" (2 = más que un peón). */
export const MIN_GAIN = 2;

const other = (c: 'w' | 'b'): 'w' | 'b' => (c === 'w' ? 'b' : 'w');

function playUci(fen: string, uci: string): { game: Chess; move: Move } | undefined {
  try {
    const game = new Chess(fen);
    const move = game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return { game, move };
  } catch {
    return undefined;
  }
}

function playSan(fen: string, san: string): Move | undefined {
  try {
    return new Chess(fen).move(san);
  } catch {
    return undefined;
  }
}

/** Material que gana una captura: lo capturado menos lo que pierdes si te recapturan. */
export function captureGain(fen: string, uci: string): { gain: number; move: Move } | undefined {
  const r = playUci(fen, uci);
  if (!r || !r.move.captured) return undefined;
  const { game, move } = r;
  const recapture = game.isAttacked(move.to as Square, other(move.color));
  const promo = move.promotion ? VALUE[move.promotion] - 1 : 0;
  const gain = VALUE[move.captured!] + promo - (recapture ? VALUE[move.piece] : 0);
  return { gain, move };
}

/** ¿La pieza de `sq` ya se podía ganar en esta posición? (atacada y sin defensa, o atacada por algo más barato) */
export function enPrise(fen: string, sq: Square): boolean {
  const c = new Chess(fen);
  const piece = c.get(sq);
  if (!piece) return false;
  const attackers = c.attackers(sq, other(piece.color));
  if (!attackers.length) return false;
  const value = VALUE[piece.type];
  if (!c.isAttacked(sq, piece.color)) return value >= MIN_GAIN;
  const cheapest = Math.min(...attackers.map((s) => VALUE[c.get(s)!.type] || 99));
  return value - cheapest >= MIN_GAIN;
}

/**
 * Tras la jugada `uci` del rival, ¿quedan a la vez dos piezas tuyas que se pueden ganar,
 * o estás en jaque y además hay una pieza tuya que se puede ganar? Devuelve el texto o undefined.
 */
export function doubleAttack(fen: string, uci: string): string | undefined {
  const r = playUci(fen, uci);
  if (!r) return undefined;
  const { game, move } = r;
  const victim = other(move.color);
  const targets: string[] = [];
  for (const row of game.board()) {
    for (const sq of row) {
      if (sq && sq.color === victim && sq.type !== 'k' && enPrise(game.fen(), sq.square)) targets.push(`${NAME[sq.type]} de ${sq.square}`);
    }
  }
  const check = game.inCheck();
  if (targets.length >= 2) return `Tras ${move.san}, el rival ataca a la vez tu ${targets.slice(0, 2).join(' y tu ')}.`;
  if (check && targets.length === 1) return `${move.san} da jaque y a la vez ataca tu ${targets[0]}.`;
  return undefined;
}

export interface Classification {
  kind: ErrorKind;
  detail: string;
}

/**
 * Clasifica la jugada `san` hecha en `fenBefore`.
 * `before`/`after`: evaluaciones antes y después (desde blancas, como en engine.ts).
 */
export function classifyError(
  fenBefore: string,
  san: string,
  fenAfter: string,
  before: Evaluation,
  after: Evaluation,
  bestSan?: string,
): Classification {
  const mover: 'w' | 'b' = fenBefore.split(' ')[1] === 'b' ? 'b' : 'w';
  const mine = (m?: number) => m !== undefined && m !== 0 && (mover === 'w' ? m > 0 : m < 0);
  const theirs = (m?: number) => m !== undefined && m !== 0 && (mover === 'w' ? m < 0 : m > 0);

  // 1. Mates
  if (theirs(after.mate) && !theirs(before.mate)) {
    return { kind: 'mate_permitido', detail: `El rival tenía mate en ${Math.abs(after.mate!)}.` };
  }
  if (mine(before.mate) && !mine(after.mate)) {
    return {
      kind: 'mate_no_visto',
      detail: `Tenías mate en ${Math.abs(before.mate!)}${bestSan ? `, empezando por ${bestSan}` : ''}.`,
    };
  }

  // 2. La respuesta del rival gana material ya
  const my = playSan(fenBefore, san);
  const ref = after.best ? captureGain(fenAfter, after.best) : undefined;
  if (my && ref && ref.gain >= MIN_GAIN) {
    const sq = ref.move.to as Square;
    const t = ref.move.captured!;
    const lost = NAME[t];
    const by = `${ref.move.san}`;
    if (my.captured && my.to === sq) {
      return { kind: 'cambio_malo', detail: `Capturaste en ${sq} pero estaba defendido: tras ${by} pierdes material.` };
    }
    if (my.to === sq) {
      return { kind: 'pieza_colgada', detail: `Pusiste tu ${lost} en ${sq}, donde el rival ${lo(t)} gana con ${by}.` };
    }
    if (enPrise(fenBefore, sq)) {
      return { kind: 'amenaza_ignorada', detail: `Tu ${lost} de ${sq} ya estaba atacad${ado(t)} y no ${lo(t)} salvaste (${by}).` };
    }
    return { kind: 'pieza_desprotegida', detail: `Tu jugada dejó sin defensa tu ${lost} de ${sq} (${by}).` };
  }

  // 3. La respuesta del rival ataca dos cosas a la vez (o jaque + una pieza)
  const fork = after.best ? doubleAttack(fenAfter, after.best) : undefined;
  if (fork) return { kind: 'ataque_doble', detail: fork };

  // 4. Te dejaban algo gratis y no lo cogiste
  const free = before.best ? captureGain(fenBefore, before.best) : undefined;
  if (free && free.gain >= MIN_GAIN && free.move.san !== san) {
    return {
      kind: 'material_no_capturado',
      detail: `Podías ganar ${el(free.move.captured!)} con ${free.move.san}.`,
    };
  }

  return { kind: 'otro', detail: after.best ? 'El castigo no gana material al momento: mira la jugada del rival que propone el motor.' : '' };
}
