const http = require('node:http');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');

const ROOT = path.join(__dirname, 'assets', 'spine');
const PREFIX = '/pcr-character/board-assets';
const PORETS = [51424, 51425, 51426, 51427, 51428, 51429];
const UPSTREAM = 'https://redive.estertion.win/spine/';
const UPSTREAM_DIR = { still: 'still/unit/', unit: 'unit/', common: 'common/' };
const STILL_RX = /^(still|unit|common)\/[0-9A-Za-z_]+\.(?:skel|atlas|png|cysp)$/;
const MIME = {
  '.json': 'application/json; charset=utf-8',
  '.atlas': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.cysp': 'application/octet-stream',
  '.skel': 'application/octet-stream'
};

function send(res, code, body, headers) {
  res.writeHead(code, Object.assign({ 'Access-Control-Allow-Origin': '*' }, headers || {}));
  res.end(body);
}

async function ensureStill(rel) {
  const target = path.join(ROOT, rel);
  try { await fsp.stat(target); return true; } catch {}
  if (!STILL_RX.test(rel)) return false;
  const cut = rel.indexOf('/');
  const url = UPSTREAM + UPSTREAM_DIR[rel.slice(0, cut)] + rel.slice(cut + 1).split('/').map(encodeURIComponent).join('/');
  const r = await fetch(url);
  if (!r.ok) return false;
  const buf = Buffer.from(await r.arrayBuffer());
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const tmp = target + '.part';
  await fsp.writeFile(tmp, buf);
  await fsp.rename(tmp, target);
  console.log('[fallback] downloaded ' + rel + ' (' + buf.length + ' bytes)');
  return true;
}

const server = http.createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
  }
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); }
  catch { return send(res, 400, 'Bad Request'); }
  if (pathname.indexOf(PREFIX + '/') !== 0) return send(res, 404, 'Not Found');
  const rel = pathname.slice(PREFIX.length + 1);
  const target = path.resolve(ROOT, rel);
  if (target !== ROOT && target.indexOf(ROOT + path.sep) !== 0) return send(res, 403, 'Forbidden');
  try {
    let st;
    try { st = await fsp.stat(target); }
    catch { if (!(await ensureStill(rel))) throw new Error('missing'); st = await fsp.stat(target); }
    if (!st.isFile()) return send(res, 404, 'Not Found');
    const ext = path.extname(target).toLowerCase();
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': rel.indexOf('still/') === 0 ? 'no-cache' : 'public, max-age=86400'
    };
    res.writeHead(200, Object.assign({ 'Access-Control-Allow-Origin': '*' }, headers));
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(target).pipe(res);
  } catch (e) {
    send(res, 404, 'Not Found');
  }
});

let i = 0;
function tryListen() {
  if (i >= PORETS.length) { console.error('[fallback] no port'); process.exit(1); }
  const port = PORETS[i++];
  server.once('error', (e) => {
    if (e && e.code === 'EADDRINUSE') { tryListen(); return; }
    console.error(e); process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => {
    console.log('[fallback] listening http://127.0.0.1:' + port + PREFIX);
  });
}
tryListen();
