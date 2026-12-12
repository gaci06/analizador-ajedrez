import './style.css';
import { parsePgn, type ParsedGame } from './pgn';
import { loadEvals, saveEvals } from './cache';
import { computeStats, type AnalyzedGame } from './stats';
import { renderStats } from './statsView';
import { initTraining } from './training';
import { getRecentGames, outcomeFor, type ChessComGame } from './chesscom';
import { Engine, formatEval, type Evaluation } from './engine';
import { renderBoard } from './board';
import { judge, summarize, LABEL, SYMBOL, type Judgment, type Severity } from './analysis';
import { KIND_LABEL } from './errorType';

// ---------- Estado ----------
interface Loaded {
  title: string;
  fens: string[]; // posición antes de cada jugada + la final (n + 1)
  sans: string[]; // jugadas en notación algebraica
  moves: { from: string; to: string }[];
  evals: (Evaluation | undefined)[];
  flipped: boolean;
  myColor: 'w' | 'b' | null; // null = PGN pegado, se analizan ambos bandos
  url?: string; // identifica la partida en la caché
}

let me = '';
let games: ChessComGame[] = [];
let current: Loaded | null = null;
let ply = 0; // 0 = posición inicial
let engine: Engine | null = null;
let analysisId = 0;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// ---------- Fase 1: descargar y listar partidas ----------
async function loadGames(e: Event) {
  e.preventDefault();
  me = $<HTMLInputElement>('user').value.trim();
  const months = Number($<HTMLSelectElement>('months').value);
  if (!me) return;
  try { localStorage.setItem('user', me); } catch { /* sin almacenamiento */ }
  setStatus(`Descargando partidas de ${me}…`);
  $('list').innerHTML = '';
  try {
    games = await getRecentGames(me, months);
    renderList();
    setStatus(`${games.length} partidas en los últimos ${months} meses.`);
  } catch (err) {
    setStatus((err as Error).message, true);
  }
}

function renderList() {
  const filter = $<HTMLSelectElement>('tclass').value;
  const shown = games.filter((g) => filter === 'all' || g.time_class === filter);
  const label = { win: 'Victoria', loss: 'Derrota', draw: 'Tablas' };
  $('list').innerHTML = shown.length
    ? shown
        .map((g) => {
          const o = outcomeFor(g, me);
          const d = new Date(g.end_time * 1000).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
          return `<button class="game ${o.outcome}" data-i="${games.indexOf(g)}">
            <span class="res">${label[o.outcome]}</span>
            <span class="who">${o.color === 'w' ? '♔' : '♚'} vs ${esc(o.opp.username)} <small>(${o.opp.rating})</small></span>
            <span class="meta">${esc(g.time_class)} · ${d} · ${o.mine.rating}</span>
          </button>`;
        })
        .join('')
    : '<p class="empty">No hay partidas con este filtro.</p>';
}

// ---------- Fase 2: recorrer una partida con la evaluación del motor ----------
function openPgn(pgn: string, title: string, flipped: boolean, myColor: 'w' | 'b' | null, url?: string, startPly = 0) {
  let parsed: ParsedGame;
  try {
    parsed = parsePgn(pgn);
  } catch {
    setStatus('No he podido leer ese PGN.', true);
    return;
  }
  current = {
    title,
    fens: parsed.fens,
    sans: parsed.sans,
    moves: parsed.moves,
    evals: parsed.fens.map(() => undefined),
    flipped,
    myColor,
    url,
  };
  ply = Math.min(startPly, parsed.fens.length - 1);
  $('viewer').hidden = false;
  $('gtitle').textContent = title;
  renderViewer();
  $('viewer').scrollIntoView({ behavior: 'smooth', block: 'start' });
  analyse();
}

async function getEngine(progressEl: HTMLElement): Promise<Engine> {
  if (!engine) {
    progressEl.textContent = 'Arrancando Stockfish…';
    engine = await Engine.create();
  }
  return engine;
}

async function analyse() {
  if (!current) return;
  const token = ++analysisId;
  const game = current;
  const depth = Number($<HTMLSelectElement>('depth').value);
  // Si ya se analizó antes a esta profundidad (aquí o en las estadísticas), no se repite
  const cached = game.url ? loadEvals(game.url, depth) : undefined;
  if (cached && cached.length === game.fens.length) {
    game.evals = cached;
    $('progress').textContent = `Análisis guardado · profundidad ${depth}`;
    renderViewer();
    return;
  }
  try {
    const engine = await getEngine($('progress'));
    for (let i = 0; i < game.fens.length; i++) {
      if (token !== analysisId) return; // se abrió otra partida: se abandona este análisis
      game.evals[i] = await engine.evaluate(game.fens[i], depth);
      $('progress').textContent = `Analizando ${i + 1}/${game.fens.length} (profundidad ${depth})`;
      renderViewer();
    }
    $('progress').textContent = `Análisis completo · profundidad ${depth}`;
    if (game.url) saveEvals(game.url, depth, game.evals as Evaluation[]);
  } catch (err) {
    $('progress').textContent = (err as Error).message;
  }
}

/**
 * Desplaza solo la lista para que se vea la jugada actual.
 * scrollIntoView no vale aquí: también mueve la página entera y el tablero se sale de la pantalla.
 */
function keepVisible(list: HTMLElement, item: HTMLElement | null) {
  if (!item) return;
  const box = list.getBoundingClientRect();
  const it = item.getBoundingClientRect();
  if (it.top < box.top) list.scrollTop -= box.top - it.top;
  else if (it.bottom > box.bottom) list.scrollTop += it.bottom - box.bottom;
}

function renderViewer() {
  if (!current) return;
  const ev = current.evals[ply];
  renderBoard($('board'), current.fens[ply], {
    flipped: current.flipped,
    lastMove: ply > 0 ? current.moves[ply - 1] : undefined,
    best: $<HTMLInputElement>('showbest').checked ? ev?.best : undefined,
  });

  // Barra de evaluación (parte blanca = probabilidad de victoria de blancas)
  const wp = ev ? ev.winProb : 0.5;
  const fill = $('evalfill');
  fill.style.height = `${wp * 100}%`;
  fill.classList.toggle('top', current.flipped); // con el tablero girado, blancas arriba
  $('evaltext').textContent = formatEval(ev);

  const js = judgments();

  // Lista de jugadas en parejas, con el símbolo de error (?!, ?, ??)
  let html = '';
  current.sans.forEach((san, i) => {
    if (i % 2 === 0) html += `<span class="num">${i / 2 + 1}.</span>`;
    const p = i + 1;
    const sev = js[p]?.severity;
    const cls = ['mv', p === ply ? 'on' : '', sev ? `sev-${sev}` : ''].filter(Boolean).join(' ');
    html += `<button class="${cls}" data-ply="${p}">${esc(san)}${sev ? `<b>${SYMBOL[sev]}</b>` : ''}<small>${formatEval(current!.evals[p])}</small></button>`;
  });
  $('moves').innerHTML = html || '<p class="empty">La partida no tiene jugadas.</p>';
  keepVisible($('moves'), $('moves').querySelector<HTMLElement>('.on'));

  renderVerdict(js[ply]);
  renderSummary(js);
  drawGraph(js);
  $('plyinfo').textContent = ply === 0 ? 'Posición inicial' : `Jugada ${Math.ceil(ply / 2)}${ply % 2 ? '' : '…'} ${current.sans[ply - 1]}`;
}

// ---------- Fase 3: errores ----------
function judgments(): (Judgment | undefined)[] {
  if (!current) return [];
  const c = current;
  return c.fens.map((_, p) => (p === 0 ? undefined : judge(c.fens, c.sans, c.evals, p)));
}

/** Panel bajo el tablero: qué tal fue la jugada que se acaba de hacer. */
function renderVerdict(j: Judgment | undefined) {
  const el = $('verdict');
  if (!current || !j?.severity) {
    el.hidden = true;
    return;
  }
  const who = current.myColor === null ? '' : j.mover === current.myColor ? 'Tú: ' : 'Rival: ';
  const san = current.sans[j.ply - 1];
  el.hidden = false;
  el.className = `verdict sev-${j.severity}`;
  el.innerHTML = `
    <div><strong>${who}${esc(san)}${SYMBOL[j.severity]} · ${LABEL[j.severity]}</strong>
      <span>Pierde ${Math.round(j.loss * 100)} puntos de % de victoria.${j.bestSan ? ` Mejor era <b>${esc(j.bestSan)}</b>.` : ''}</span>
      ${j.kind ? `<span><b>${KIND_LABEL[j.kind]}</b>${j.detail ? ` · ${esc(j.detail)}` : ''}</span>` : ''}</div>
    ${j.bestSan ? `<button id="seebest" data-ply="${j.ply - 1}">Ver la buena</button>` : ''}`;
}

/** Resumen de la partida: errores propios y del rival, y el primer error grave. */
function renderSummary(js: (Judgment | undefined)[]) {
  if (!current) return;
  const done = current.evals.every(Boolean);
  const row = (title: string, color: 'w' | 'b' | null) => {
    const s = summarize(js, color);
    const cells = (Object.keys(s.counts) as Severity[])
      .map((k) => `<span class="pill sev-${k}">${SYMBOL[k]} ${s.counts[k]}</span>`)
      .join('');
    const first = s.firstBlunder
      ? `<button class="link" data-ply="${s.firstBlunder}">1er error grave: jugada ${Math.ceil(s.firstBlunder / 2)}</button>`
      : `<span class="muted">${done ? 'Sin errores graves' : '…'}</span>`;
    return `<div class="srow"><span class="sname">${title}</span>${cells}${first}</div>`;
  };
  const mc = current.myColor;
  $('summary').innerHTML =
    mc === null
      ? row('Blancas', 'w') + row('Negras', 'b')
      : row('Tú', mc) + row('Rival', mc === 'w' ? 'b' : 'w');
}

/** Salta al siguiente error tuyo (o de cualquiera, en un PGN pegado). */
function nextError() {
  if (!current) return;
  const js = judgments();
  const mc = current.myColor;
  const isMine = (j?: Judgment) => !!j?.severity && j.severity !== 'inaccuracy' && (mc === null || j.mover === mc);
  const next = js.findIndex((j, p) => p > ply && isMine(j));
  const target = next !== -1 ? next : js.findIndex((j) => isMine(j)); // vuelve al principio
  if (target !== -1) go(target);
}

function drawGraph(js: (Judgment | undefined)[]) {
  if (!current) return;
  const n = current.fens.length - 1 || 1;
  const pts = current.evals
    .map((e, i) => (e ? `${(i / n) * 100},${(1 - e.winProb) * 100}` : null))
    .filter(Boolean)
    .join(' ');
  const x = (ply / n) * 100;
  // Marcas verticales en las jugadas con error o error grave
  const marks = js
    .filter((j): j is Judgment => !!j && (j.severity === 'mistake' || j.severity === 'blunder'))
    .map((j) => {
      const mx = (j.ply / n) * 100;
      return `<line x1="${mx}" x2="${mx}" y1="0" y2="100" class="g-mark sev-${j.severity}"/>`;
    })
    .join('');
  $('graph').innerHTML = `
    <rect width="100" height="100" class="g-bg"/>
    ${pts ? `<polygon points="0,100 ${pts} ${pts.split(' ').at(-1)!.split(',')[0]},100" class="g-area"/>` : ''}
    <line x1="0" x2="100" y1="50" y2="50" class="g-mid"/>
    ${marks}
    <line x1="${x}" x2="${x}" y1="0" y2="100" class="g-cur"/>`;
}

function go(p: number) {
  if (!current) return;
  ply = Math.max(0, Math.min(current.fens.length - 1, p));
  renderViewer();
}

// ---------- Fase 4: estadísticas sobre muchas partidas ----------
let statsId = 0;
let lastAnalyzed: AnalyzedGame[] = []; // partidas de la última estadística: de aquí salen los puzzles

async function runStats() {
  const filter = $<HTMLSelectElement>('tclass').value;
  const n = Number($<HTMLSelectElement>('snum').value);
  const depth = Number($<HTMLSelectElement>('sdepth').value);
  const pool = games.filter((g) => filter === 'all' || g.time_class === filter).slice(0, n);
  const prog = $('sprogress');
  if (!pool.length) {
    prog.textContent = 'Primero carga tus partidas (y revisa el filtro de ritmo).';
    return;
  }
  const token = ++statsId;
  $('sstop').hidden = false;
  $('srun').hidden = true;
  const done: AnalyzedGame[] = [];
  lastAnalyzed = done;
  try {
    for (let gi = 0; gi < pool.length; gi++) {
      if (token !== statsId) break;
      const g = pool[gi];
      let parsed: ParsedGame;
      try {
        parsed = parsePgn(g.pgn!);
      } catch {
        continue; // PGN ilegible: se salta
      }
      let evals = loadEvals(g.url, depth);
      if (!evals || evals.length !== parsed.fens.length) {
        const eng = await getEngine(prog);
        evals = [];
        for (let i = 0; i < parsed.fens.length; i++) {
          if (token !== statsId) break;
          evals.push(await eng.evaluate(parsed.fens[i], depth));
          prog.textContent = `Partida ${gi + 1}/${pool.length} · posición ${i + 1}/${parsed.fens.length}`;
        }
        if (token !== statsId) break; // partida a medias: no se guarda ni se cuenta
        saveEvals(g.url, depth, evals);
      }
      const o = outcomeFor(g, me);
      done.push({ url: g.url, parsed, evals, myColor: o.color, outcome: o.outcome, endTime: g.end_time });
      // Resultados parciales: se ven crecer mientras analiza
      renderStats($('sresults'), computeStats(done));
    }
    prog.textContent =
      token === statsId
        ? `${done.length} partidas analizadas a profundidad ${depth}.`
        : `Detenido: ${done.length} partidas completas incluidas.`;
  } catch (err) {
    prog.textContent = (err as Error).message;
  } finally {
    $('sstop').hidden = true;
    $('srun').hidden = false;
  }
}

/** Lee un archivo .pgn. Si trae varias partidas, abre la primera y avisa. */
async function openPgnFile(file: File) {
  if (file.size > 2_000_000) {
    setStatus('El archivo es demasiado grande para un PGN (máx. 2 MB).', true);
    return;
  }
  const text = (await file.text()).trim();
  const partes = text.split(/\r?\n\s*\r?\n(?=\[Event )/).filter((p) => p.trim());
  if (!partes.length) {
    setStatus('El archivo está vacío.', true);
    return;
  }
  openPgn(partes[0], file.name.replace(/\.pgn$/i, ''), false, null);
  if (partes.length > 1) setStatus(`El archivo tiene ${partes.length} partidas: abro la primera.`);
}

function setStatus(msg: string, error = false) {
  const el = $('status');
  el.textContent = msg;
  el.classList.toggle('error', error);
}

// ---------- Eventos ----------
{
  try { $<HTMLInputElement>('user').value = localStorage.getItem('user') ?? ''; } catch { /* nada */ }
  $('form').addEventListener('submit', loadGames);
  $('tclass').addEventListener('change', renderList);
  $('list').addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('.game');
    if (!btn) return;
    const g = games[Number(btn.dataset.i)];
    const o = outcomeFor(g, me);
    openPgn(g.pgn!, `${g.white.username} (${g.white.rating}) – ${g.black.username} (${g.black.rating})`, o.color === 'b', o.color, g.url);
  });
  $('pgnform').addEventListener('submit', (e) => {
    e.preventDefault();
    const pgn = $<HTMLTextAreaElement>('pgn').value.trim();
    if (pgn) openPgn(pgn, 'Partida pegada', false, null);
  });
  // Subir un archivo .pgn (botón o arrastrar y soltar)
  const drop = $('drop');
  $<HTMLInputElement>('pgnfile').addEventListener('change', (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (file) openPgnFile(file);
    (e.target as HTMLInputElement).value = ''; // permite volver a elegir el mismo archivo
  });
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    const file = e.dataTransfer?.files?.[0];
    if (file) openPgnFile(file);
  });

  // ?user=nombre en la URL: carga directamente las partidas de ese usuario
  const urlUser = new URLSearchParams(location.search).get('user')?.trim();
  if (urlUser) {
    $<HTMLInputElement>('user').value = urlUser;
    $<HTMLFormElement>('form').requestSubmit();
  }
  $('moves').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('.mv');
    if (b) go(Number(b.dataset.ply));
  });
  $('graph').addEventListener('click', (e) => {
    if (!current) return;
    const r = $('graph').getBoundingClientRect();
    go(Math.round(((e.clientX - r.left) / r.width) * (current.fens.length - 1)));
  });
  $('first').addEventListener('click', () => go(0));
  $('prev').addEventListener('click', () => go(ply - 1));
  $('next').addEventListener('click', () => go(ply + 1));
  $('last').addEventListener('click', () => go(Infinity));
  $('flip').addEventListener('click', () => { if (current) { current.flipped = !current.flipped; renderViewer(); } });
  $('showbest').addEventListener('change', renderViewer);
  $('nexterr').addEventListener('click', nextError);
  $('srun').addEventListener('click', runStats);
  initTraining({
    getAnalyzed: () => lastAnalyzed,
    getEngine: () => getEngine($('tfeedback')),
    depth: () => Number($<HTMLSelectElement>('sdepth').value),
  });
  // "Ver" en la lista de ventajas desperdiciadas: abre la partida en la jugada donde se escapó
  $('sresults').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-url]');
    if (!b) return;
    const g = games.find((x) => x.url === b.dataset.url);
    if (!g) return;
    const o = outcomeFor(g, me);
    // La profundidad del visor se iguala a la de las estadísticas para reutilizar la caché
    $<HTMLSelectElement>('depth').value = $<HTMLSelectElement>('sdepth').value;
    openPgn(g.pgn!, `${g.white.username} (${g.white.rating}) – ${g.black.username} (${g.black.rating})`, o.color === 'b', o.color, g.url, Number(b.dataset.ply));
  });
  // Sin engine.stop(): cortaría también el análisis del visor y guardaría una evaluación a medias
  $('sstop').addEventListener('click', () => { statsId++; });
  // "Ver la buena": vuelve a la posición anterior al error y enseña la jugada del motor
  $('verdict').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('#seebest');
    if (!b) return;
    $<HTMLInputElement>('showbest').checked = true;
    go(Number(b.dataset.ply));
  });
  $('summary').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-ply]');
    if (b) go(Number(b.dataset.ply));
  });
  $('depth').addEventListener('change', analyse);
  document.addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement).matches('input, textarea, select')) return;
    if (e.key === 'ArrowLeft') go(ply - 1);
    if (e.key === 'ArrowRight') go(ply + 1);
    if (e.key === 'Home') go(0);
    if (e.key === 'End') go(Infinity);
    if (e.key === 'e') nextError();
  });
}
