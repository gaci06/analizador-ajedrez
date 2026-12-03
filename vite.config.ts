import { defineConfig } from 'vite';

// La API de Chess.com no siempre devuelve cabeceras CORS para el navegador.
// Solución: el navegador llama a /chesscom/... (mismo origen) y el servidor
// de Vite reenvía la petición a https://api.chess.com/... desde Node.
const proxy = {
  '/chesscom': {
    target: 'https://api.chess.com',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/chesscom/, ''),
    // Chess.com pide identificar las herramientas con un User-Agent propio.
    headers: { 'User-Agent': 'analizador-ajedrez-local/0.1 (uso personal)' },
  },
};

export default defineConfig({
  server: { proxy },
  preview: { proxy },
});
