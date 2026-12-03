// Envoltorio de Stockfish (WebAssembly) en un Web Worker.
// Se habla con el motor por UCI: se envían comandos de texto y se leen líneas.

export interface Evaluation {
  cp?: number; // centipeones, desde el punto de vista de blancas
  mate?: number; // jugadas hasta mate (+ ganan blancas, - ganan negras); 0 = posición ya de mate
  winProb: number; // probabilidad aproximada de victoria de blancas (0..1)
  best?: string; // mejor jugada en notación UCI (e2e4)
}

/** Fórmula que usa Lichess para pasar centipeones a % de victoria (aproximación). */
export function cpToWinProb(cp: number): number {
  return 1 / (1 + Math.exp(-0.00368208 * cp));
}

export class Engine {
  private worker: Worker;
  private listeners: ((line: string) => void)[] = [];
  private lock: Promise<unknown> = Promise.resolve();

  private constructor(worker: Worker) {
    this.worker = worker;
    worker.onmessage = (e: MessageEvent) => {
      const text = typeof e.data === 'string' ? e.data : String(e.data);
      for (const line of text.split('\n')) for (const l of [...this.listeners]) l(line);
    };
  }

  static async create(): Promise<Engine> {
    const res = await fetch('/engine/engine.json');
    if (!res.ok) throw new Error('No encuentro /engine/engine.json. Ejecuta npm install (copia el motor).');
    const { js } = (await res.json()) as { js: string };
    const engine = new Engine(new Worker(`/engine/${js}`));
    engine.send('uci');
    await engine.waitFor((l) => l === 'uciok');
    engine.send('isready');
    await engine.waitFor((l) => l === 'readyok');
    return engine;
  }

  send(cmd: string): void {
    this.worker.postMessage(cmd);
  }

  private waitFor(match: (line: string) => boolean, onLine?: (line: string) => void): Promise<string> {
    return new Promise((resolve) => {
      const fn = (line: string) => {
        onLine?.(line);
        if (match(line)) {
          this.listeners = this.listeners.filter((x) => x !== fn);
          resolve(line);
        }
      };
      this.listeners.push(fn);
    });
  }

  /** Evalúa una posición a una profundidad fija. Las llamadas se encolan (una cada vez). */
  evaluate(fen: string, depth: number): Promise<Evaluation> {
    const run = async (): Promise<Evaluation> => {
      const sign = fen.split(' ')[1] === 'w' ? 1 : -1; // UCI puntúa desde el bando que mueve
      let cp: number | undefined;
      let mate: number | undefined;
      this.send(`position fen ${fen}`);
      this.send(`go depth ${depth}`);
      const last = await this.waitFor(
        (l) => l.startsWith('bestmove'),
        (l) => {
          const m = l.match(/score (cp|mate) (-?\d+)/);
          if (!m || l.includes('lowerbound') || l.includes('upperbound')) return;
          if (m[1] === 'cp') { cp = Number(m[2]) * sign; mate = undefined; }
          else { mate = Number(m[2]) * sign; cp = undefined; }
        },
      );
      const best = last.split(' ')[1];
      let winProb = 0.5;
      if (mate !== undefined) {
        // mate 0: el bando que mueve está mateado
        winProb = mate === 0 ? (sign === 1 ? 0 : 1) : mate > 0 ? 1 : 0;
      } else if (cp !== undefined) {
        winProb = cpToWinProb(cp);
      }
      return { cp, mate, winProb, best: best && best !== '(none)' ? best : undefined };
    };
    const p = this.lock.then(run, run);
    this.lock = p.catch(() => undefined);
    return p;
  }

  stop(): void {
    this.send('stop');
  }
}

export function formatEval(ev: Evaluation | undefined): string {
  if (!ev) return '…';
  if (ev.mate !== undefined) {
    if (ev.mate === 0) return '#';
    return `${ev.mate > 0 ? '' : '-'}M${Math.abs(ev.mate)}`;
  }
  const v = (ev.cp ?? 0) / 100;
  return `${v > 0 ? '+' : ''}${v.toFixed(1)}`;
}
