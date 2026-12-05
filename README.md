# Analizador de partidas (Chess.com + Stockfish)

Descarga tus partidas de Chess.com, las analiza con Stockfish en tu propio navegador, detecta tus errores, saca estadísticas de tus patrones de error y te entrena con las posiciones en las que te equivocaste.

## Arrancar

```bash
npm install     # instala dependencias y copia Stockfish a public/engine
npm run dev     # abre http://localhost:5173
```

## Qué hace

| Fase | Qué ves | Dónde está |
|---|---|---|
| 1. Partidas | Descarga los últimos 1–12 meses y los lista con resultado, rival, ritmo y Elo. Filtro por ritmo. También acepta un PGN pegado. | `chesscom.ts` |
| 2. Visor | Tablero, barra de evaluación, gráfica de toda la partida y evaluación de cada jugada. Navegación con flechas. | `board.ts`, `engine.ts` |
| 3. Errores | Marca ?!, ? y ?? según la caída de % de victoria, enseña la jugada buena, resumen de errores y botón "Siguiente error" (tecla E). | `analysis.ts` |
| 4. Estadísticas | Errores graves por fase, por tiempo restante y por tiempo pensado; uso del reloj; tú contra tu rival; primer y último error grave; ventajas desperdiciadas y remontadas; aperturas por color. | `stats.ts`, `statsView.ts` |
| 5. Entrenamiento | Puzzles con las posiciones de tus propios errores. Valida con Stockfish, guarda tu progreso y retira los que ya dominas. | `training.ts` |

### Uso
1. Escribe tu usuario y pulsa **Cargar partidas**.
2. Abre una partida para verla con el análisis (fases 2 y 3).
3. En **Tus patrones de error**, pulsa **Calcular estadísticas** (fase 4). Cada partida se analiza una sola vez por profundidad y queda guardada en el navegador.
4. Con las estadísticas calculadas, ve a **Entrena con tus errores** y pulsa **Empezar** (fase 5).

## Cómo está montado

| Pieza | Archivo | Qué aprendes |
|---|---|---|
| Proxy hacia Chess.com | `vite.config.ts` | Qué es CORS y por qué se resuelve con un servidor intermedio |
| Cliente de la API | `src/chesscom.ts` | Consumir una API REST: archivos mensuales, errores 404/429 |
| Lectura de PGN | `src/pgn.ts` | Posiciones, relojes `[%clk]`, control de tiempo y familia de apertura |
| Motor | `src/engine.ts` | Web Workers y el protocolo UCI (`position fen …`, `go depth …`) |
| Tablero | `src/board.ts` | Pasar de la notación FEN a una cuadrícula 8×8 |
| Clasificación de errores | `src/analysis.ts` | Medir errores por caída de % de victoria |
| Tipo de error | `src/errorType.ts` | Deducir qué falló a partir de la respuesta del motor, con reglas fijas |
| Caché | `src/cache.ts` | Guardar análisis en `localStorage` en formato compacto |
| Estadísticas | `src/stats.ts` | Agregar datos con funciones puras, fáciles de probar |
| Vista de estadísticas | `src/statsView.ts` | Barras y tablas en HTML sin librerías de gráficos |
| Entrenamiento | `src/training.ts` | Interacción con el tablero, validación con el motor y repetición |
| Interfaz | `src/main.ts` | Estado, renderizado y eventos sin framework |
| Copia del motor | `scripts/copy-stockfish.mjs` | Scripts `postinstall` y archivos estáticos en Vite |
| Proxy en producción | `functions/chesscom/[[path]].js` | Cloudflare Pages Functions |

## Decisiones y límites (para leer bien los números)

- **Evaluación**: siempre desde el punto de vista de blancas. Stockfish puntúa desde el bando que mueve, por eso `engine.ts` cambia el signo cuando mueven negras.
- **% de victoria**: se usa la fórmula de Lichess para convertir centipeones: `1 / (1 + e^(-0.00368208·cp))`.
- **Umbrales de error** (`THRESHOLDS` en `analysis.ts`): imprecisión ≥ 10, error ≥ 20 y error grave ≥ 30 puntos de % de victoria perdidos. Son una elección propia, **no** los valores oficiales de Lichess ni de Chess.com. Si la jugada coincide con la del motor, no se marca.
- **Fases** (`phaseOf` en `stats.ts`): apertura = jugadas 1–10; final = quedan 26 puntos o menos de piezas sin contar peones. Es una regla aproximada.
- **"Ir claramente ganando"** (`ADVANTAGE` en `stats.ts`): 80% o más de probabilidad de victoria. Otra elección propia.
- **Tiempo pensado** (`THINK_LIMITS`): menos de 5 s, de 5 a 15 s y más de 15 s.
- **"Muestra pequeña"**: aviso con menos de 30 jugadas. Es orientativo, no un contraste estadístico.
- **Puzzles**: vale la jugada del motor o cualquier otra que no pierda más de 10 puntos. Un puzzle queda dominado con 2 aciertos seguidos al primer intento. La promoción es siempre a dama.
- **Profundidad**: a profundidad 8–10, el motor ve lo que importa a niveles bajos (piezas colgadas, mates cortos), pero se le pueden escapar errores sutiles.
- **Tipo de error** (`errorType.ts`): para cada ? y ?? se mira la mejor respuesta del rival según el motor. Si da mate → *permitiste mate*; si gana 2 puntos de material o más → *pieza colgada* (la pieza que moviste), *amenaza no vista* (ya estaba atacada), *otra pieza sin defensa* o *cambio malo* (capturaste algo defendido). Si esa respuesta ataca a la vez dos piezas tuyas, o da jaque y ataca una → *ataque doble*. Si tú tenías mate o una pieza gratis y no la cogiste → *mate no visto* / *material gratis no capturado*. El resto → *táctica u otro*. El balance de material es aproximado: no mira clavadas ni cambios largos, y una amenaza que gana material una jugada más tarde (por ejemplo, un ataque a la dama) cae en *táctica u otro*. En las estadísticas, "Tus errores graves, uno a uno" abre cada caso en el visor para comprobar la clasificación.
- Solo se cargan partidas de ajedrez estándar (no Chess960).
- Stockfish tiene licencia **GPL-3.0**: si publicas la app, tu código también tendrá que ser GPL.

## Desplegar en Cloudflare Pages

Comando de build: `npm run build`. Directorio de salida: `dist`. La carpeta `functions/` hace de proxy hacia Chess.com en producción.

## Hoja de ruta

- [x] Fase 1: descargar y listar partidas
- [x] Fase 2: recorrer una partida con la evaluación del motor
- [x] Fase 3: marcar errores y enseñar la jugada buena
- [x] Fase 4: estadísticas (fase, tiempo, apertura, color, rival, ventajas desperdiciadas)
- [x] Fase 5: entrenamiento con las posiciones de tus propios errores

### Ideas posibles (solo si sirven para mejorar, no por añadir)
- Comparar las estadísticas por periodos (antes y después de cambiar tu forma de entrenar).
- [x] Clasificar el tipo de error (pieza colgada, mate no visto, cambio malo).
- Cargar los puzzles desde la caché sin tener que calcular antes las estadísticas.

## Cómo se hizo

Proyecto personal para analizar mis propias partidas y entrenar con mis errores. La idea, el planteamiento de cada fase, las pruebas y la interpretación de los datos son míos. Gran parte del código se escribió con ayuda de IA (Claude).

## Licencia

[GPL-3.0](LICENSE). La app usa [Stockfish.js](https://github.com/nmrugg/stockfish.js), que se distribuye bajo GPL-3.0, así que este proyecto también.
