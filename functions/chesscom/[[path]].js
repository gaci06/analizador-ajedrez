// Cloudflare Pages Function: hace en producción lo mismo que el proxy de Vite
// en desarrollo. /chesscom/pub/... -> https://api.chess.com/pub/...
export async function onRequest({ params }) {
  const parts = Array.isArray(params.path) ? params.path : [params.path];
  const res = await fetch(`https://api.chess.com/${parts.join('/')}`, {
    headers: { 'User-Agent': 'analizador-ajedrez/0.1 (https://github.com/gaci06/analizador-ajedrez; gacif068@gmail.com)' },
  });
  return new Response(res.body, {
    status: res.status,
    headers: {
      'content-type': res.headers.get('content-type') ?? 'application/json',
      'cache-control': 'public, max-age=300',
    },
  });
}
