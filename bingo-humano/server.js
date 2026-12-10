import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import QRCode from 'qrcode';

const PORT = process.env.PORT || 3000;
const ROOM = process.env.ROOM || 'bingo';
const ADMIN_KEY = process.env.ADMIN_KEY;
const DATA = process.env.DATA_DIR || './data';
const PUBLIC = path.resolve('public');
const QUESTIONS = 102, MAX_PHOTOS = 400, MAX_BYTES = 600_000;
if (!ADMIN_KEY || ADMIN_KEY.length < 12) { console.error('Falta ADMIN_KEY (mínimo 12 caracteres)'); process.exit(1); }

await fs.mkdir(path.join(DATA, 'photos'), { recursive: true });
const stateFile = path.join(DATA, 'state.json');
let state = { open: false, photos: [] };
try { state = JSON.parse(await fs.readFile(stateFile, 'utf8')); } catch {}
const save = () => fs.writeFile(stateFile, JSON.stringify(state));

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
const sha = s => crypto.createHash('sha256').update(s).digest();
const isAdmin = req => {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  return !!m && crypto.timingSafeEqual(sha(m[1]), sha(ADMIN_KEY));
};
const hits = new Map();
const limited = ip => {
  const now = Date.now(), list = (hits.get(ip) || []).filter(t => now - t < 60_000);
  list.push(now); hits.set(ip, list); return list.length > 20;
};
const send = (res, code, body = '', type = 'application/json') => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' });
  res.end(typeof body === 'object' && !Buffer.isBuffer(body) ? JSON.stringify(body) : body);
};
const readBody = (req, max) => new Promise((ok, fail) => {
  const chunks = []; let size = 0;
  req.on('data', c => { size += c.length; if (size > max) { fail(new Error('413')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => ok(Buffer.concat(chunks)));
  req.on('error', fail);
});

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname, room = url.searchParams.get('room');
    if (p.startsWith('/api/')) {
      if (p === '/api/session' && req.method === 'POST') {
        if (!isAdmin(req)) return send(res, 403, { error: 'clave' });
        state.open = true; await save();
        return send(res, 200, { room: ROOM, hostKey: ADMIN_KEY });
      }
      if (room !== ROOM) return send(res, 404, { error: 'sala' });
      if (p === '/api/join') return state.open ? send(res, 200, { ok: true }) : send(res, 404, { error: 'cerrada' });
      if (p === '/api/photo' && req.method === 'POST') {
        if (!state.open) return send(res, 404, { error: 'cerrada' });
        if (limited(req.socket.remoteAddress)) return send(res, 429, { error: 'ritmo' });
        const index = Number(url.searchParams.get('prompt'));
        if (!Number.isInteger(index) || index < 0 || index >= QUESTIONS) return send(res, 400, { error: 'consigna' });
        if (state.photos.length >= MAX_PHOTOS) return send(res, 507, { error: 'límite' });
        const body = await readBody(req, MAX_BYTES);
        if (body.length < 100 || body[0] !== 0xff || body[1] !== 0xd8) return send(res, 400, { error: 'jpeg' });
        const id = crypto.randomBytes(12).toString('hex');
        await fs.writeFile(path.join(DATA, 'photos', id + '.jpg'), body);
        state.photos.push({ id, index }); await save();
        return send(res, 201, { id });
      }
      if (!isAdmin(req)) return send(res, 403, { error: 'clave' });
      if (p === '/api/session' && req.method === 'GET') return send(res, 200, { room: ROOM, open: state.open, photos: state.photos });
      if (p === '/api/session' && req.method === 'DELETE') {
        for (const ph of state.photos) await fs.rm(path.join(DATA, 'photos', ph.id + '.jpg'), { force: true });
        state = { open: false, photos: [] }; await save();
        return send(res, 200, { ok: true });
      }
      if (p === '/api/qr') {
        const proto = req.headers['x-forwarded-proto'] || 'http';
        const link = `${proto}://${req.headers.host}/?room=${ROOM}`;
        return send(res, 200, await QRCode.toBuffer(link, { width: 900, margin: 2 }), 'image/png');
      }
      const m = /^\/api\/photo\/([0-9a-f]{24})$/.exec(p);
      if (m) {
        const ph = state.photos.find(x => x.id === m[1]);
        if (!ph) return send(res, 404, { error: 'foto' });
        if (req.method === 'DELETE') {
          await fs.rm(path.join(DATA, 'photos', ph.id + '.jpg'), { force: true });
          state.photos = state.photos.filter(x => x.id !== ph.id); await save();
          return send(res, 200, { ok: true });
        }
        return send(res, 200, await fs.readFile(path.join(DATA, 'photos', ph.id + '.jpg')), 'image/jpeg');
      }
      return send(res, 404, { error: 'ruta' });
    }
    const file = path.resolve(PUBLIC, '.' + (p === '/' ? '/index.html' : p));
    if (!file.startsWith(PUBLIC + path.sep) || !types[path.extname(file)]) return send(res, 404, 'No encontrado', 'text/plain');
    const data = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': types[path.extname(file)], 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' });
    res.end(data);
  } catch (e) {
    if (res.headersSent) return res.destroy();
    send(res, e.message === '413' ? 413 : e.code === 'ENOENT' ? 404 : 500, { error: 'fallo' });
  }
}).listen(PORT, () => console.log('Bingo Humano en puerto ' + PORT));
