// Copia el motor Stockfish (versión "lite single-threaded") desde node_modules
// a public/engine/, para que Vite lo sirva como archivo estático y el
// navegador pueda lanzarlo como Web Worker.
// Los nombres de archivo cambian entre versiones del paquete, así que se buscan.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve('node_modules/stockfish');
const out = path.resolve('public/engine');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}

if (!fs.existsSync(root)) {
  console.error('[copy-stockfish] No encuentro node_modules/stockfish. ¿Has hecho npm install?');
  process.exit(1);
}

const files = walk(root);
// Preferencias: lite single-thread (no necesita cabeceras especiales) > single > asm.
const patterns = [/lite-single\.js$/, /-single\.js$/, /-asm\.js$/];
let js;
for (const re of patterns) {
  js = files.find((f) => re.test(path.basename(f)));
  if (js) break;
}
if (!js) {
  console.error('[copy-stockfish] No he encontrado ningún motor .js en el paquete stockfish.');
  process.exit(1);
}

const base = path.basename(js, '.js');
const dir = path.dirname(js);
fs.mkdirSync(out, { recursive: true });
const copied = fs
  .readdirSync(dir)
  .filter((f) => f.startsWith(base) && /\.(js|wasm)$/.test(f));
for (const f of copied) fs.copyFileSync(path.join(dir, f), path.join(out, f));
fs.writeFileSync(path.join(out, 'engine.json'), JSON.stringify({ js: `${base}.js` }, null, 2));
console.log(`[copy-stockfish] Copiado a public/engine: ${copied.join(', ')}`);
