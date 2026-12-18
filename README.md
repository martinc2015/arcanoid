# Arcanoid · Rebote de neón

Juego HTML/JS, publicado en [GitHub Pages](https://martinc2015.github.io/arcanoid/).

## Pruebas

Con Node.js 22:

```sh
npm ci
npx playwright install chromium
npm test
```

La publicación requiere que pasen las pruebas de escritorio y Android emulado.
El récord se simula en las pruebas: no consultan ni escriben en producción.
La web usa PythonAnywhere como fuente del récord; la rama `high-score` conserva
una copia para respaldo, no una fuente de lectura en la partida.

`index.html` sigue siendo autónomo. Las dependencias de pruebas no se publican.
