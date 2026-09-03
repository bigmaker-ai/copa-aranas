# control-panel

Interface web local do operador (Vite + React). **Não entra no OBS.**
Roda em `http://localhost:5174` e fala com o servidor via WebSocket.

> ⏳ A implementar após aprovação do design. Ver `../DESIGN.md`.

Painéis:
- Placar (+/- gol de cada time, edição direta).
- Cronômetro (start/pause/corrigir tempo, trocar fase, acréscimos).
- Escalação (selecionar titulares, editar, escolher time no ar).
- Cues (botões: mostrar/esconder placar, vinheta de gol, mostrar escalação, lower third...).
- Importar da planilha (dispara `sheets:import`).
