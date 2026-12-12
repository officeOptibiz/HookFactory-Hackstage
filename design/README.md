# Hook Factory — export design

Ce e aici:
- `index.html` — galerie cu toate ecranele.
- `*.html` — câte o pagină pentru fiecare ecran, interactivă (mouse, click-uri, aprobare). Merg singure, fără build.
- `assets/dc-runtime.js` — scriptul mic care randează paginile (fără dependențe).
- `screenshots/*.png` — capturi la 2x, pentru pitch sau slide-uri.
- `source/*.dc.html` — fișierele originale de design de pe canvas.

Cum le deschizi:
- Din folder, cu un server static: `python3 -m http.server 8000`, apoi http://localhost:8000
- Sau urci tot folderul pe orice hosting static (Railway, Vercel, Netlify, Cloudflare Pages).
- Fonturile vin de la Google Fonts, deci e nevoie de internet.

Important: sunt machete de design, nu aplicația. Nu au backend, login real, upload sau Buffer.
Datele (piesă, nume, cifre) sunt de exemplu. Pentru aplicația din Next.js, folosiți-le ca referință
pentru culori (#0A0A0C fundal, #C8FF2E accent, #9B8CFF secundar), fonturi (Space Grotesk, Inter,
JetBrains Mono) și layout.
