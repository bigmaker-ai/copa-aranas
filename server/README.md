# server

Backend local (Node + Express + `ws`). Fonte da verdade do estado do overlay.

> ⏳ A implementar após aprovação do design. Ver `../DESIGN.md`.

Responsabilidades:
- Manter `OverlayState` em memória (`@aranas/shared` → `createInitialState`).
- Aceitar conexões WebSocket em `/ws` (papéis `overlay` e `control`).
- Aplicar `state:patch` (deep-merge), incrementar `rev`, transmitir `state:snapshot`.
- Relay de `cue` (efêmeros) + reflexo em `visibility` quando aplicável.
- `POST /api/sheets/import` e `{type:"sheets:import"}` → ler Google Sheets e atualizar estado.
- Servir `GET /api/state` (debug) e `GET /healthz`.
