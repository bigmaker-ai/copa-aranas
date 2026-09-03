# overlay

App React (Vite) que renderiza as composições Remotion via `@remotion/player`.
É o que entra no OBS como **Browser Source** (`http://localhost:5173`), com fundo transparente.

> ⏳ A implementar após aprovação do design. Ver `../DESIGN.md`.

- Um `<Player>` por elemento visual (placar, relógio, escalação, vinheta), posicionado em absoluto.
- `inputProps` de cada Player vêm do `state:snapshot` (WebSocket).
- `cue` controla o `playerRef` correspondente (`seekTo(0)` + `play()`).
- Também é um projeto Remotion (`remotion.config.ts`) para pré-render com alpha:
  `npm run render -- GoalVinheta out/goal.webm --codec=vp8 --pixel-format=yuva420p`
