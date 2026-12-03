// Caché de análisis en localStorage: cada partida se analiza una vez por profundidad.
// Formato compacto: [winProb×1000, cp, mate, mejor jugada] por posición.
import type { Evaluation } from './engine';

type Row = [number, number | null, number | null, string];
const key = (url: string, depth: number) => `ev:${depth}:${url}`;

export function loadEvals(url: string, depth: number): Evaluation[] | undefined {
  try {
    const raw = localStorage.getItem(key(url, depth));
    if (!raw) return undefined;
    return (JSON.parse(raw) as Row[]).map(([wp, cp, mate, best]) => ({
      winProb: wp / 1000,
      cp: cp ?? undefined,
      mate: mate ?? undefined,
      best: best || undefined,
    }));
  } catch {
    return undefined;
  }
}

export function saveEvals(url: string, depth: number, evals: Evaluation[]): void {
  const rows: Row[] = evals.map((e) => [Math.round(e.winProb * 1000), e.cp ?? null, e.mate ?? null, e.best ?? '']);
  try {
    localStorage.setItem(key(url, depth), JSON.stringify(rows));
  } catch {
    // Almacenamiento lleno o no disponible: se sigue sin caché
  }
}
