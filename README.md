# Campus AR – Realidade Aumentada Markerless

Atividade 03 – MRVA · Grupo Anchieta · Prof. Clayton Valdo

App web de RA *location-based* (GPS + bússola) que mostra, sobre a câmera do celular, um marcador 3D (`map_pin.fbx`) e o nome de cada prédio do campus: Prédio 1, 2, 3, 4, Biblioteca, Prédio Administrativo, Anfiteatro e as 3 Cantinas.

- **App:** https://leoouu.github.io/campus-ar/
- **Modo simulação (computador):** https://leoouu.github.io/campus-ar/?sim

## Estrutura
```
app/        index.html, style.css, app.js, points.json, models/map_pin.fbx
entrega/    documentacao.pdf, entrega.html, roteiro-video.md
```

## Rodar localmente
```
npx http-server app -p 8080
```
Acesse http://localhost:8080/?sim
