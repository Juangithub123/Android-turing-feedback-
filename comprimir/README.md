# Compresor

Web app instalable para comprimir fotos, videos y audios en el teléfono, sin subir nada a ningún servidor.
Usa WebCodecs (codificadores por hardware del teléfono) vía [Mediabunny](https://mediabunny.dev).

- `src/app.js` es el código fuente; `app.js` + `chunk-*.js` + `mp3-*.js` son el build.
- Rebuild: `npx esbuild src/app.js --bundle --splitting --format=esm --minify --outdir=. --chunk-names=[name]-[hash]` (con `mediabunny` y `@mediabunny/mp3-encoder` instalados).
