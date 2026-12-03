// Tablero propio dibujado con HTML/CSS a partir de un FEN. Sin librerías,
// para que veas cómo se pasa de la notación FEN a una cuadrícula 8x8.

const GLYPH: Record<string, string> = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const FILES = 'abcdefgh';

/** Convierte la parte de piezas del FEN en una matriz [fila 8..1][columna a..h]. */
export function parseFen(fen: string): (string | null)[][] {
  return fen
    .split(' ')[0]
    .split('/')
    .map((row) => {
      const out: (string | null)[] = [];
      for (const ch of row) {
        if (/\d/.test(ch)) for (let i = 0; i < Number(ch); i++) out.push(null);
        else out.push(ch);
      }
      return out;
    });
}

export interface BoardOptions {
  flipped: boolean;
  lastMove?: { from: string; to: string };
  best?: string; // jugada UCI a marcar (e2e4)
  selected?: string; // casilla seleccionada (modo entrenamiento)
  targets?: string[]; // casillas a las que puede ir la pieza seleccionada
}

export function renderBoard(el: HTMLElement, fen: string, opts: BoardOptions): void {
  const grid = parseFen(fen);
  const bestFrom = opts.best?.slice(0, 2);
  const bestTo = opts.best?.slice(2, 4);
  const targets = new Set(opts.targets ?? []);
  let html = '';
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const row = opts.flipped ? 7 - r : r;
      const col = opts.flipped ? 7 - c : c;
      const sq = `${FILES[col]}${8 - row}`;
      const piece = grid[row][col];
      const cls = ['sq', (row + col) % 2 === 0 ? 'light' : 'dark'];
      if (opts.lastMove && (sq === opts.lastMove.from || sq === opts.lastMove.to)) cls.push('last');
      if (sq === bestFrom || sq === bestTo) cls.push('best');
      if (sq === opts.selected) cls.push('sel');
      if (targets.has(sq)) cls.push(piece ? 'tgt cap' : 'tgt');
      let inner = '';
      if (piece) {
        const white = piece === piece.toUpperCase();
        inner = `<span class="pc ${white ? 'pw' : 'pb'}">${GLYPH[piece.toLowerCase()]}</span>`;
      }
      // Coordenadas en el borde, como en un tablero real
      if (c === 0) inner += `<i class="rk">${8 - row}</i>`;
      if (r === 7) inner += `<i class="fl">${FILES[col]}</i>`;
      html += `<div class="${cls.join(' ')}" data-sq="${sq}">${inner}</div>`;
    }
  }
  el.innerHTML = html;
}
