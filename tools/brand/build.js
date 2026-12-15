/*
 * Genera la imagen para compartir el link y los íconos PNG:
 *   public/og-image.jpg (1200 × 630, menos de 300 KB), public/favicon-32.png, public/apple-touch-icon.png
 * y actualiza la versión (?v=) de og:image en public/index.html.
 *
 *   npm run brand                          (CHROMIUM=/ruta/a/chromium si no está en el PATH)
 *
 * Levanta un servidor HTTP en 127.0.0.1 con la raíz del repo, abre tools/brand/og.html en Chromium
 * sin interfaz y espera el resultado, que la página manda con un POST a /result. No usa --dump-dom:
 * Chromium 159 vuelca el DOM apenas carga la página, sin esperar a que termine de dibujar.
 * Hace falta red: las fuentes vienen de Google Fonts.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');
const logo = require('./logo');

const ROOT = path.join(__dirname, '../..');
const TIMEOUT_MS = 90000;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.css': 'text/css'
};

// Ancho y alto de un JPEG: recorre los segmentos hasta el SOF0 (baseline) o el SOF2 (progresivo)
function jpegSize(buf) {
  if (buf[0] !== 0xFF || buf[1] !== 0xD8) throw new Error('No es un JPEG');
  let i = 2;
  while (i + 8 < buf.length) {
    if (buf[i] !== 0xFF) throw new Error('JPEG con un segmento inválido');
    const marker = buf[i + 1];
    if (marker === 0xC0 || marker === 0xC2) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  throw new Error('JPEG sin SOF0 ni SOF2');
}

// Ancho y alto de un PNG, del bloque IHDR
function pngSize(buf) {
  if (buf.readUInt32BE(0) !== 0x89504E47 || buf.toString('latin1', 12, 16) !== 'IHDR') throw new Error('No es un PNG');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

// Versión de un archivo para su URL: WhatsApp y LinkedIn guardan la imagen por URL
const assetVersion = buf => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);

// Los dos símbolos del wordmark como archivos SVG sueltos, a 4 veces el tamaño de su viewBox
function standaloneSvg(viewBox, inner) {
  const [, , w, h] = viewBox.split(' ').map(Number);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w * 4}" height="${h * 4}" viewBox="${viewBox}">${inner}</svg>`;
}
const GENERATED = {
  '/tools/brand/letter.svg': () => standaloneSvg(logo.LETTER_VIEWBOX, logo.letterInner()),
  '/tools/brand/shot.svg': () => standaloneSvg(logo.SHOT_VIEWBOX, logo.shotInner())
};

// Sirve /public/… y /tools/brand/… del repo, más los símbolos generados; recibe el resultado en /result
function startServer(onResult) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'POST' && url.pathname === '/result') {
      const chunks = [];
      req.on('data', c => chunks.push(c));
      req.on('end', () => {
        res.end('ok');
        let result;
        try { result = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { result = { error: 'Resultado ilegible: ' + e.message }; }
        onResult(result);
      });
      return;
    }
    if (GENERATED[url.pathname]) {
      res.writeHead(200, { 'content-type': TYPES['.svg'] });
      return res.end(GENERATED[url.pathname]());
    }
    const file = path.normalize(path.join(ROOT, decodeURIComponent(url.pathname)));
    const allowed = [path.join(ROOT, 'public') + path.sep, path.join(ROOT, 'tools', 'brand') + path.sep];
    if (!allowed.some(dir => file.startsWith(dir))) { res.writeHead(404); return res.end(); }
    fs.readFile(file, (err, body) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
      res.end(body);
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// Promesa de la salida de un proceso, creada apenas se lanza: si muere por una señal, exitCode
// queda en null y el evento 'exit' ya pasó, así que esperarlo después colgaba el script
function childExit(child) {
  return new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
}

function dataUrlBytes(url, type) {
  const prefix = `data:${type};base64,`;
  if (typeof url !== 'string' || !url.startsWith(prefix)) throw new Error(`Se esperaba un ${type}`);
  return Buffer.from(url.slice(prefix.length), 'base64');
}

async function main() {
  const chromium = process.env.CHROMIUM || 'chromium';
  let finish;
  const done = new Promise(resolve => { finish = resolve; });
  const server = await startServer(finish);
  // sin --user-data-dir: el modo sin interfaz usa un perfil temporal propio (Chromium en snap no
  // puede escribir en /tmp ni en carpetas ocultas de la carpeta personal)
  const child = spawn(chromium, [
    '--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--force-device-scale-factor=2', '--window-size=1280,900',
    `http://127.0.0.1:${server.address().port}/tools/brand/og.html`
  ], { stdio: 'ignore' });
  const exited = childExit(child);
  child.on('error', e => finish({ error: `No se pudo abrir Chromium (${chromium}): ${e.message}` }));
  exited.then(({ code, signal }) => finish({ error: `Chromium terminó (${signal ? 'señal ' + signal : 'código ' + code}) sin entregar la imagen` }));
  const timer = setTimeout(() => finish({ error: `Sin resultado en ${TIMEOUT_MS / 1000} s` }), TIMEOUT_MS);

  const result = await done;
  clearTimeout(timer);
  child.kill();
  server.close();
  // si Chromium no llegó a arrancar ('error' sin proceso), no hay salida que esperar
  if (child.pid !== undefined) await exited;
  if (result.error) throw new Error(result.error);

  const og = dataUrlBytes(result.og, 'image/jpeg');
  const files = [
    ['public/og-image.jpg', og],
    ['public/favicon-32.png', dataUrlBytes(result.fav32, 'image/png')],
    ['public/apple-touch-icon.png', dataUrlBytes(result.touch180, 'image/png')]
  ];
  for (const [rel, buf] of files) {
    fs.writeFileSync(path.join(ROOT, rel), buf);
    console.log(`${rel}: ${(buf.length / 1024).toFixed(1)} KB`);
  }

  const v = assetVersion(og);
  const indexPath = path.join(ROOT, 'public/index.html');
  const html = fs.readFileSync(indexPath, 'utf8');
  const re = /og-image\.jpg\?v=[0-9a-f]*/g;
  if (!re.test(html)) {
    console.log(`public/index.html no tiene la etiqueta og:image; la versión es ${v}`);
    return;
  }
  fs.writeFileSync(indexPath, html.replace(re, `og-image.jpg?v=${v}`));
  console.log(`og:image: ?v=${v}`);
}

module.exports = { jpegSize, pngSize, assetVersion, childExit };

if (require.main === module) {
  main().catch(e => { console.error(e.message); process.exit(1); });
}
