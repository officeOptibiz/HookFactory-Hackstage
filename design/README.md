# /design — Claude Design (referință)

Nu se servește. Aplicația reală e în [`/app`](../app), cu ecranele rescrise în React (responsive).

- `source/*.dc.html` — fișierele originale de pe canvas.
- `export/*.html` — exportul static interactiv (se deschide cu `python3 -m http.server` din `export/`).
- `screenshots/*.png` — capturi la 2x, pentru pitch / slide-uri.

Corecturi față de export: link-urile din sidebar duceau la `*.dc.html` (404), lipsea `index.html` (galeria).

| Ecran din design | Rută în aplicație |
|---|---|
| Landing | `/` |
| Library | `/tracks` |
| Main | `/tracks/:id` |
| Clips | `/tracks/:id/clips` |
| Leak | `/tracks/:id/leaks` |
| ApproveDesk | `/approvals` |
| Approve | `/a/:token` |
| Buffer | `/buffer` |
| Journal | `/journal` |
| Settings | `/settings` |
