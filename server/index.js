// The web server: serves the pages, the small JSON API, and the live
// WebSocket connection that every table runs on.

import http from 'node:http';
import path from 'node:path';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { config } from './config.js';
import { RuleError } from './table.js';
import { Room } from './room.js';
import { warmUp } from './bots.js';
import * as store from './db.js';
import * as shop from './shop.js';
import * as market from './market.js';

store.returnTableChips();
market.openMarket();
warmUp();

// ----- rooms that are open right now -----

const rooms = new Map();
const cleanCode = (code) => String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function openRoom(code) {
  if (rooms.has(code)) return rooms.get(code);
  const row = store.getRoom(code);
  if (!row) return null;
  const room = new Room(row, (r) => rooms.delete(r.code));
  rooms.set(code, room);
  return room;
}

const roomInfo = (row, viewerId) => {
  const seats = rooms.get(row.code)?.table.seats.filter(Boolean) ?? [];
  return {
    code: row.code, name: row.name, host: row.host_name ?? store.getUser(row.host_id).name,
    smallBlind: row.small_blind, bigBlind: row.big_blind, maxSeats: row.max_seats, turnTime: row.turn_time,
    seated: seats.map((p) => ({ name: p.name, color: p.color, bot: !!p.bot, look: p.look })),
    mine: row.host_id === viewerId,
  };
};

// ----- small helpers -----

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

// Allows `max` tries per `ms` for each key.
function limiter(max, ms) {
  const hits = new Map();
  setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.until < now) hits.delete(k); }, 60_000).unref();
  return (key) => {
    const now = Date.now();
    let h = hits.get(key);
    if (!h || h.until < now) hits.set(key, (h = { count: 0, until: now + ms }));
    return ++h.count <= max;
  };
}
const loginByName = limiter(10, 10 * 60_000);
const loginByIp = limiter(60, 10 * 60_000);
const signupByIp = limiter(20, 60 * 60_000);
const codeByUser = limiter(40, 60_000);

// TRUST_PROXY=1 is for Docker, where the only way in is through the HTTPS proxy.
const isLocal = (req) => process.env.TRUST_PROXY === '1' || /^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress ?? '');
// The forwarded headers are only believed when they come from the HTTPS proxy
// on this same machine.
const ipOf = (req) => (isLocal(req) && req.headers['x-forwarded-for']?.split(',').pop().trim()) || req.socket.remoteAddress;
const isHttps = (req) => isLocal(req) && req.headers['x-forwarded-proto'] === 'https';

const COOKIE = 'sidepot';
const tokenOf = (req) => /(?:^|;\s*)sidepot=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
const setCookie = (req, res, value, maxAge) => res.setHeader('Set-Cookie',
  `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`);

async function readJson(req) {
  if (!/^application\/json/.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'Send JSON.');
  let text = '';
  req.setEncoding('utf8');
  for await (const part of req) {
    text += part;
    if (text.length > 10_000) throw new HttpError(413, 'That is too much data.');
  }
  let body;
  try { body = JSON.parse(text || '{}'); } catch { throw new HttpError(400, 'That is not valid JSON.'); }
  if (!body || typeof body !== 'object') throw new HttpError(400, 'That is not valid JSON.');
  return body;
}

const publicUser = (u) => {
  const onTables = store.chipsOnTables(u.id), invested = store.invested(u.id);
  const { poor, usedToday } = store.refillState(u.id);
  return {
    id: u.id, name: u.name, color: u.color, wallet: u.wallet, onTables, invested, look: shop.lookOf(u.id),
    winnings: u.winnings, hands: u.hands, handsWon: u.hands_won, biggestPot: u.biggest_pot,
    canRefill: poor && !usedToday, refillTomorrow: poor && usedToday,
  };
};

// ----- the JSON API -----

const NAME = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{1,14}[\p{L}\p{N}]$/u;

const api = {
  'POST /api/signup': async ({ req, res, body }) => {
    const name = String(body.name ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
    const password = String(body.password ?? '');
    if (!NAME.test(name)) throw new HttpError(400, 'Pick a name of 3 to 16 letters or numbers.');
    if (password.length < 6 || password.length > 200) throw new HttpError(400, 'Pick a password with at least 6 characters.');
    if (!signupByIp(ipOf(req))) throw new HttpError(429, 'Too many new accounts from this network. Try again in an hour.');
    const user = await store.createUser(name, password);
    if (!user) throw new HttpError(409, 'That name is taken. If it is yours, sign in instead.');
    const s = store.createSession(user.id);
    setCookie(req, res, s.token, s.maxAge);
    return publicUser(user);
  },
  'POST /api/login': async ({ req, res, body }) => {
    const name = String(body.name ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!loginByIp(ipOf(req)) || !loginByName(name.toLowerCase())) throw new HttpError(429, 'Too many tries. Wait ten minutes and try again.');
    const user = await store.checkLogin(name, String(body.password ?? '').slice(0, 200));
    if (!user) throw new HttpError(401, 'The name or password is wrong.');
    const s = store.createSession(user.id);
    setCookie(req, res, s.token, s.maxAge);
    return publicUser(user);
  },
  'POST /api/logout': ({ req, res }) => {
    const token = tokenOf(req);
    if (token) store.endSession(token);
    setCookie(req, res, '', 0);
    return {};
  },
  'GET /api/options': () => ({
    blinds: config.blinds, turnTimes: config.turnTimes, minBuyIn: config.minBuyIn, maxBuyIn: config.maxBuyIn,
    startingChips: config.startingChips, refillBelow: config.refillBelow, refillTo: config.refillTo, highStakes: config.highStakes,
  }),
  'GET /api/me': ({ user }) => (user ? publicUser(user) : null),
};

const privateApi = {
  'POST /api/color': ({ user, body }) => {
    if (!Number.isInteger(body.color) || body.color < 0 || body.color > 9) throw new HttpError(400, 'Pick one of the ten chips.');
    store.setColor(user.id, body.color);
    return publicUser(store.getUser(user.id));
  },
  'POST /api/refill': ({ user }) => {
    if (!store.refill(user.id)) {
      throw new HttpError(400, store.refillState(user.id).usedToday ? 'You had your refill for today. The next one is ready after midnight.'
        : `The house refills you once you own fewer than ${config.refillBelow.toLocaleString('en-IN')} chips in all, counting tables and the market.`);
    }
    return publicUser(store.getUser(user.id));
  },
  'GET /api/rooms': ({ user }) => store.roomsFor(user.id).map((r) => roomInfo(r, user.id)),
  'POST /api/rooms': ({ user, body }) => {
    const name = String(body.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 30) || `${user.name}'s table`;
    const blinds = config.blinds[body.blinds];
    if (!blinds) throw new HttpError(400, 'Pick the blinds.');
    if (!Number.isInteger(body.maxSeats) || body.maxSeats < 2 || body.maxSeats > 10) throw new HttpError(400, 'A table has 2 to 10 seats.');
    if (!config.turnTimes.includes(body.turnTime)) throw new HttpError(400, 'Pick the time per turn.');
    if (store.countRooms(user.id) >= config.roomsPerUser) throw new HttpError(400, `You already host ${config.roomsPerUser} tables. Close one first.`);
    return roomInfo(store.createRoom(user.id, { name, smallBlind: blinds[0], bigBlind: blinds[1], maxSeats: body.maxSeats, turnTime: body.turnTime }), user.id);
  },
  'GET /api/room': ({ user, url }) => {
    if (!codeByUser(user.id)) throw new HttpError(429, 'Slow down a little and try again in a minute.');
    const row = store.getRoom(cleanCode(url.searchParams.get('code')));
    if (!row) throw new HttpError(404, 'No table has that code. Check it with the person who invited you.');
    return roomInfo(row, user.id);
  },
  'POST /api/rooms/close': ({ user, body }) => {
    const row = store.getRoom(cleanCode(body.code));
    if (!row) return {};
    if (row.host_id !== user.id) { store.forgetRoom(row.code, user.id); return {}; }
    rooms.get(row.code)?.close('The host closed this table. Any chips you had here are back in your wallet.');
    rooms.delete(row.code);
    store.deleteRoom(row.code);
    return {};
  },
  'GET /api/shop': ({ user }) => shop.shopFor(user.id),
  'POST /api/shop/buy': ({ user, body }) => { shop.buyItem(user.id, body.id); return dressed(user.id); },
  'POST /api/shop/wear': ({ user, body }) => { shop.wearItem(user.id, String(body.slot), body.id ?? null); return dressed(user.id); },
  'GET /api/player': ({ url }) => {
    const p = store.getUser(Number(url.searchParams.get('id')) || 0);
    if (!p) throw new HttpError(404, 'There is no such player.');
    if (p.is_bot) return { name: p.name.slice(1), bot: true, winnings: p.winnings, hands: p.hands, handsWon: p.hands_won };
    const look = shop.lookOf(p.id);
    return { name: p.name, color: p.color, look, title: shop.titleOf(look), winnings: p.winnings, hands: p.hands, handsWon: p.hands_won, biggestPot: p.biggest_pot };
  },
  'GET /api/market': ({ user }) => market.overview(user.id),
  'GET /api/market/history': ({ url }) => market.history(url.searchParams.get('asset'), url.searchParams.get('range')),
  'POST /api/market/buy': ({ user, body }) => { orders(user.id); market.buy(user.id, body.asset, body.chips, body.price); return market.overview(user.id); },
  'POST /api/market/sell': ({ user, body }) => { orders(user.id); const done = market.sell(user.id, body.asset, body.part, body.price); return { ...market.overview(user.id), done }; },
  'POST /api/market/deposit': ({ user, body }) => { orders(user.id); market.putAway(user.id, body.chips); return market.overview(user.id); },
  'POST /api/market/withdraw': ({ user, body }) => { orders(user.id); market.takeOut(user.id, body.chips); return market.overview(user.id); },
  'GET /api/leaderboard': () => store.leaderboard().map((p) => { const look = shop.lookOf(p.id); return { ...p, look, title: shop.titleOf(look) }; }),
  'GET /api/hands': ({ user }) => store.recentHands(user.id),
};

// After a purchase or a change of clothes, every table the player is at shows it.
function dressed(userId) {
  for (const room of rooms.values()) room.refreshLook(userId);
  return { shop: shop.shopFor(userId), user: publicUser(store.getUser(userId)) };
}
const orderLimit = limiter(40, 60_000);
function orders(userId) { if (!orderLimit(userId)) throw new HttpError(429, 'That is a lot of orders. Wait a minute.'); }

async function handleApi(req, res, url) {
  const key = `${req.method} ${url.pathname}`;
  const user = store.sessionUser(tokenOf(req));
  const route = api[key] ?? privateApi[key];
  if (!route) throw new HttpError(404, 'There is nothing here.');
  if (privateApi[key] && !user) throw new HttpError(401, 'Sign in first.');
  const body = req.method === 'POST' ? await readJson(req) : null;
  const out = await route({ req, res, url, body, user });
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(out));
}

// ----- pages, styles, scripts and fonts -----

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
// Every public file is read once at start-up. Nothing else can ever be served.
const files = new Map();
(function load(dir, url) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) { load(full, `${url}${name}/`); continue; }
    const ext = path.extname(name);
    if (!TYPES[ext]) continue;
    const body = readFileSync(full);
    files.set(url + name, {
      body, type: TYPES[ext],
      gzip: ext === '.woff2' ? null : gzipSync(body),
      etag: `"${createHash('sha1').update(body).digest('base64url')}"`,
      cache: ext === '.woff2' ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
  }
})(config.publicDir, '/');

function serveFile(req, res, url) {
  let name = url.pathname;
  if (name === '/guide') name = '/guide.html';
  else if (name === '/' || ['/leaderboard', '/shop', '/market'].includes(name) || /^\/r\/[A-Za-z0-9]+\/?$/.test(name)) name = '/index.html';
  const file = files.get(name);
  if (!file) { res.writeHead(302, { Location: '/' }); return res.end(); }
  res.setHeader('Content-Type', file.type);
  res.setHeader('Cache-Control', file.cache);
  res.setHeader('ETag', file.etag);
  res.setHeader('Vary', 'Accept-Encoding');
  if (req.headers['if-none-match']?.includes(file.etag)) { res.statusCode = 304; return res.end(); }
  const zip = file.gzip && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
  if (zip) res.setHeader('Content-Encoding', 'gzip');
  res.end(req.method === 'HEAD' ? undefined : zip ? file.gzip : file.body);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/health') return res.end('ok');
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Not allowed.');
    serveFile(req, res, url);
  } catch (err) {
    if (err instanceof RuleError) err.status ??= 400; // broken rules of the game, the shop or the market
    if (!err.status) console.error(err);
    if (res.headersSent) return res.end();
    res.statusCode = err.status ?? 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: err.status ? err.message : 'Something broke on the server. Try again.' }));
  }
});

// ----- live connection -----

const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });

server.on('upgrade', (req, socket, head) => {
  const refuse = (line) => { socket.write(`HTTP/1.1 ${line}\r\nConnection: close\r\n\r\n`); socket.destroy(); };
  socket.on('error', () => {});
  let sameSite = false;
  try { sameSite = new URL(req.headers.origin).host === req.headers.host; } catch { /* no origin */ }
  if (new URL(req.url, 'http://localhost').pathname !== '/ws' || !sameSite) return refuse('403 Forbidden');
  const user = store.sessionUser(tokenOf(req));
  if (!user) return refuse('401 Unauthorized');
  wss.handleUpgrade(req, socket, head, (ws) => connect(ws, user));
});

function connect(ws, user) {
  const client = {
    user: { id: user.id, name: user.name, color: user.color },
    room: null,
    sendText: (text) => { if (ws.readyState === ws.OPEN) ws.send(text); },
    send: (msg) => client.sendText(JSON.stringify(msg)),
  };
  let budget = 40, last = Date.now(); // about 10 messages a second, with room for bursts
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('error', () => {});
  ws.on('close', () => client.room?.leave(client));
  ws.on('message', (data) => {
    const now = Date.now();
    budget = Math.min(40, budget + ((now - last) / 1000) * 10);
    last = now;
    if (--budget < 0) return ws.close(1008, 'Too many messages');
    try {
      const msg = JSON.parse(data);
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'ping') return client.send({ t: 'pong', n: Number(msg.n) || 0 }); // for the connection meter
      if (msg.t === 'join') {
        const room = openRoom(cleanCode(msg.code));
        if (!room) return client.send({ t: 'closed', message: 'This table does not exist any more.' });
        if (client.room !== room) { client.room?.leave(client); room.join(client); }
        return;
      }
      client.room?.handle(client, msg);
    } catch (err) {
      if (err instanceof RuleError) return client.send({ t: 'error', text: err.message });
      if (!(err instanceof SyntaxError)) console.error(err);
    }
  });
}

// Drops connections that went silent, for example a phone that lost signal.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 20_000).unref();

server.listen(config.port, config.host, () => console.log(`Side Pot is open on http://localhost:${config.port}`));

function stop() {
  server.close();
  for (const ws of wss.clients) ws.close(1012, 'Restarting');
  store.db.close();
  process.exit(0);
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
