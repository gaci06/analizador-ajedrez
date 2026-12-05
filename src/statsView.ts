// Pinta las estadísticas de la fase 4. Barras en HTML (anchos en %), sin librerías.
import { median, per100, ADVANTAGE, type Rate, type Stats } from './stats';
import type { Outcome } from './chesscom';
import { KINDS, KIND_LABEL, KIND_HELP, type ErrorKind } from './errorType';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
const fmt = (n: number, d = 1) => n.toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d });
/** Por debajo de esto, una tasa no dice gran cosa. Es un umbral orientativo, no estadístico. */
const SMALL = 30;

function rateRows(rows: [string, Rate][]): string {
  const max = Math.max(...rows.map(([, r]) => per100(r)), 0.01);
  return rows
    .map(([label, r]) => {
      const v = per100(r);
      const warn = r.moves < SMALL ? ` <em class="warn">muestra pequeña</em>` : '';
      return `<div class="bar">
        <span class="bl">${label}</span>
        <span class="bt"><span class="bf" style="width:${(v / max) * 100}%"></span></span>
        <span class="bv">${fmt(v)}</span>
        <span class="bn">${r.blunders} en ${r.moves} jugadas${warn}</span>
      </div>`;
    })
    .join('');
}

function clockTable(s: Stats): string {
  const names: [Outcome, string][] = [['win', 'Victorias'], ['draw', 'Tablas'], ['loss', 'Derrotas']];
  const rows = names
    .filter(([k]) => s.clockByOutcome[k].moves > 0)
    .map(([k, label]) => {
      const c = s.clockByOutcome[k];
      return `<tr><td>${label}</td><td class="n">${c.games}</td>
        <td class="n">${fmt(c.spent / c.moves)} s</td>
        <td class="n">${pct(c.fast, c.moves)}%</td>
        <td class="n">${c.games ? Math.round((c.endFracSum / c.games) * 100) : 0}%</td></tr>`;
    })
    .join('');
  if (!rows) return '<p class="empty">Sin datos de reloj.</p>';
  return `<div class="scroll"><table><thead><tr><th>Resultado</th><th class="n">Partidas</th>
    <th class="n">Media por jugada</th><th class="n">Jugadas &lt;5 s</th><th class="n">Reloj al final</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

/** Barras por tipo de error: cuántos errores graves de cada tipo y qué parte del total son. */
function kindRows(counts: Record<ErrorKind, number>, extra?: (k: ErrorKind) => string): string {
  const total = KINDS.reduce((a, k) => a + counts[k], 0);
  if (!total) return '<p class="empty">Ningún error grave.</p>';
  const max = Math.max(...KINDS.map((k) => counts[k]));
  return [...KINDS]
    .filter((k) => counts[k] > 0)
    .sort((a, b) => counts[b] - counts[a])
    .map(
      (k) => `<div class="bar wide" title="${esc(KIND_HELP[k])}">
        <span class="bl">${KIND_LABEL[k]}</span>
        <span class="bt"><span class="bf" style="width:${(counts[k] / max) * 100}%"></span></span>
        <span class="bv">${pct(counts[k], total)}%</span>
        <span class="bn">${counts[k]} de ${total}${extra ? extra(k) : ''}</span>
      </div>`,
    )
    .join('');
}

function kindsBlock(s: Stats): string {
  const mine = Object.fromEntries(KINDS.map((k) => [k, s.kinds[k].blunders])) as Record<ErrorKind, number>;
  const total = KINDS.reduce((a, k) => a + mine[k], 0);
  const small = total < SMALL ? ` <em class="warn">muestra pequeña (${total} errores graves)</em>` : '';
  return `
    <div class="cols">
      <div>
        <h3>Qué tipo de errores graves cometes${small}</h3>
        ${kindRows(mine, (k) => { const m = s.kinds[k].mistakes; return m ? ` · además ${m} error${m === 1 ? '' : 'es'} (?)` : ''; })}
      </div>
      <div>
        <h3>…y los de tu rival</h3>
        ${kindRows(s.oppKinds)}
      </div>
      <div class="full">
        <h3>Tus errores graves, uno a uno</h3>
        ${KINDS.filter((k) => s.examples[k].length)
          .sort((a, b) => s.examples[b].length - s.examples[a].length)
          .map(
            (k) => `<details class="examples"><summary>${KIND_LABEL[k]} (${s.examples[k].length})</summary>
              <div>${s.examples[k].map((e) => `<button data-url="${esc(e.url)}" data-ply="${e.ply}">${esc(e.label)}</button>`).join('')}</div></details>`,
          )
          .join('')}
      </div>
      <p class="note full">Clasificado con reglas fijas a partir de la mejor respuesta del motor tras tu jugada, no por el motor en sí. El balance de material es aproximado (no mira clavadas ni cambios largos). "Táctica u otro" es lo que estas reglas no explican. Pasa el ratón por una barra para ver qué significa cada tipo.</p>
    </div>`;
}

function swingBlock(s: Stats): string {
  const total = (r: Record<Outcome, number>) => r.win + r.draw + r.loss;
  const a = s.advantage, d = s.deficit;
  const na = total(a), nd = total(d);
  const list = s.wasted
    .map(
      (w) => `<li><span>${w.outcome === 'loss' ? 'Derrota' : 'Tablas'} · llegaste al ${Math.round(w.peak * 100)}% en la jugada ${w.peakMove}; se escapó con <b>${w.escapeMove}. ${esc(w.escapeSan)}</b>${w.escapeKind ? ` · ${KIND_LABEL[w.escapeKind]}` : ''}</span>
        <button data-url="${esc(w.url)}" data-ply="${w.escapePly}">Ver</button></li>`,
    )
    .join('');
  return `
    <div class="cols">
      <div>
        <h3>Ventajas desperdiciadas</h3>
        <div class="vs">
          <div><b>${na - a.win}</b><span>de ${na} partidas en las que llegaste a ir ganando claramente (≥${Math.round(ADVANTAGE * 100)}%) y no ganaste (${a.loss} derrotas, ${a.draw} tablas)</span></div>
          <div><b>${d.win + d.draw}</b><span>remontadas: de ${nd} partidas en las que estuviste perdido (≤${Math.round((1 - ADVANTAGE) * 100)}%) no perdiste</span></div>
        </div>
        <p class="note">El umbral del ${Math.round(ADVANTAGE * 100)}% es una elección, no un estándar. "Se escapó" es tu primer error o error grave tras el mejor momento; si no hubo ninguno, la jugada en la que bajaste del 50%.</p>
      </div>
      <div>
        <h3>Dónde se te escaparon</h3>
        ${list ? `<ul class="wasted">${list}</ul>` : '<p class="empty">Ninguna: cuando vas ganando, ganas.</p>'}
      </div>
    </div>`;
}

function whoTable(rec: Stats['byFirst'], title: string): string {
  const names: [keyof Stats['byFirst'], string][] = [['mine', 'Tuyo'], ['opp', 'Del rival'], ['none', 'Nadie']];
  const rows = names
    .map(([k, label]) => {
      const r = rec[k];
      const n = r.win + r.draw + r.loss;
      if (!n) return '';
      return `<tr><td>${label}</td><td class="n">${n}</td><td class="n">${pct(r.win, n)}%</td><td class="n">${pct(r.loss, n)}%</td></tr>`;
    })
    .join('');
  return `<div><h3>${title}</h3><div class="scroll"><table><thead><tr><th>Fue</th><th class="n">Partidas</th>
    <th class="n">Ganaste</th><th class="n">Perdiste</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

export function renderStats(el: HTMLElement, s: Stats): void {
  if (!s.games) {
    el.innerHTML = '<p class="empty">Aún no hay partidas analizadas.</p>';
    return;
  }
  const med = median(s.firstBlunderMoves);
  const res = (c: 'w' | 'b') => {
    const r = s.results[c];
    const n = r.win + r.loss + r.draw;
    return `<div class="res3"><span>${c === 'w' ? 'Con blancas' : 'Con negras'} <small>(${n})</small></span>
      <span class="stack3">
        <i class="r-win" style="width:${pct(r.win, n)}%"></i><i class="r-draw" style="width:${pct(r.draw, n)}%"></i><i class="r-loss" style="width:${pct(r.loss, n)}%"></i>
      </span>
      <span class="muted">${pct(r.win, n)}% victorias · ${pct(r.loss, n)}% derrotas</span></div>`;
  };

  const openings = s.openings
    .filter((o) => o.games >= 2)
    .slice(0, 10)
    .map(
      (o) => `<tr><td>${esc(o.name)}</td><td>${o.color === 'w' ? 'Blancas' : 'Negras'}</td><td class="n">${o.games}</td>
        <td class="n">${pct(o.wins, o.games)}%</td><td class="n">${fmt(o.blunders / o.games)}</td></tr>`,
    )
    .join('');

  el.innerHTML = `
    <div class="kpis">
      <div class="kpi"><b>${fmt(s.blundersPerGame)}</b><span>errores graves por partida</span></div>
      <div class="kpi"><b>${pct(s.gamesWithBlunder, s.games)}%</b><span>de partidas con al menos uno (${s.gamesWithBlunder}/${s.games})</span></div>
      <div class="kpi"><b>${med !== undefined ? fmt(med, 0) : '–'}</b><span>jugada típica (mediana) de tu primer error grave</span></div>
      <div class="kpi"><b>${pct(s.lossesWithBlunder, s.losses)}%</b><span>de tus derrotas incluyen un error grave tuyo (${s.lossesWithBlunder}/${s.losses})</span></div>
    </div>

    ${kindsBlock(s)}

    <div class="cols">
      <div>
        <h3>Errores graves por cada 100 jugadas, según la fase</h3>
        ${rateRows([['Apertura', s.byPhase.apertura], ['Medio juego', s.byPhase.medio], ['Final', s.byPhase.final]])}
        <p class="note">Apertura = jugadas 1–10. Final = quedan 26 puntos o menos de piezas sin contar peones. Es una regla aproximada, no oficial.</p>
      </div>
      <div>
        <h3>…según el tiempo que te quedaba</h3>
        ${s.timedMoves
          ? rateRows([['Más del 50%', s.byTime.mas50], ['20–50%', s.byTime['20a50']], ['Menos del 20%', s.byTime.menos20]])
          : '<p class="empty">Sin datos de reloj (¿solo partidas diarias?).</p>'}
        <p class="note">Porcentaje del tiempo inicial que te quedaba al pensar la jugada.</p>
      </div>
    </div>

    <div class="cols">
      <div>
        <h3>Errores graves por cada 100 jugadas, según cuánto pensaste</h3>
        ${s.timedMoves
          ? rateRows([['Menos de 5 s', s.byThink.rapida], ['5–15 s', s.byThink.media], ['Más de 15 s', s.byThink.lenta]])
          : '<p class="empty">Sin datos de reloj.</p>'}
        <p class="note">Ojo: las jugadas de apertura se hacen rápido y además son donde más fallas, así que parte de la diferencia puede venir de la fase y no solo de la prisa.</p>
      </div>
      <div>
        <h3>Uso del reloj según el resultado</h3>
        ${clockTable(s)}
        <p class="note">"Reloj al final" es tu tiempo restante tras tu última jugada, en % del tiempo inicial.</p>
      </div>
    </div>

    ${swingBlock(s)}

    <div class="cols">
      <div class="full">
        <h3>Tú contra tu rival</h3>
        <div class="vs">
          <div><b>${fmt(s.blundersPerGame)}</b><span>tus errores graves por partida · en ${pct(s.gamesWithBlunder, s.games)}% de partidas</span></div>
          <div><b>${fmt(s.oppBlundersPerGame)}</b><span>los de tu rival · en ${pct(s.oppGamesWithBlunder, s.games)}% de partidas</span></div>
        </div>
      </div>
      ${whoTable(s.byFirst, 'Según quién cometió el primer error grave')}
      ${whoTable(s.byLast, 'Según quién cometió el último error grave')}
      <p class="note full">Si el resultado depende mucho más del último error que del primero, la partida no se decide al equivocarte, sino según quién se equivoca el último.</p>
    </div>

    <div class="cols">
      <div>
        <h3>Resultados por color</h3>
        ${res('w')}${res('b')}
      </div>
      <div>
        <h3>Aperturas (2 partidas o más)</h3>
        ${openings
          ? `<div class="scroll"><table><thead><tr><th>Apertura</th><th>Tu color</th><th class="n">Partidas</th><th class="n">Victorias</th><th class="n">?? / partida</th></tr></thead><tbody>${openings}</tbody></table></div>`
          : '<p class="empty">Ninguna apertura se repite todavía.</p>'}
      </div>
    </div>`;
}
