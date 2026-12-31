// Starts the real server on a spare port and plays through it.

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Bot } from './bot.js';

const dir = mkdtempSync(path.join(tmpdir(), 'sidepot-'));
const dbFile = path.join(dir, 'poker.db');
const port = 3900 + Math.floor(Math.random() * 90);
const base = `http://127.0.0.1:${port}`;
let server;

async function start() {
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], { env: { ...process.env, PORT: port, DB_FILE: dbFile, HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve) => server.stdout.once('data', resolve));
}
const kill = (signal) => new Promise((resolve) => { server.once('exit', resolve); server.kill(signal); });
const until = async (test, ms = 20000) => { const end = Date.now() + ms; while (!test()) { if (Date.now() > end) throw new Error('Waited too long: ' + test); await new Promise((r) => setTimeout(r, 20)); } };
const sql = (text) => { const db = new DatabaseSync(dbFile, { readOnly: true }); const rows = db.prepare(text).all(); db.close(); return rows; };
const allChips = () => sql('SELECT (SELECT SUM(wallet) FROM users) + (SELECT COALESCE(SUM(chips), 0) FROM table_chips) AS n')[0].n;

before(start);
after(async () => { await kill('SIGKILL'); rmSync(dir, { recursive: true }); });

const bots = Array.from({ length: 10 }, (_, i) => new Bot(base, `Player ${i}`));
let code;

test('accounts', async () => {
  for (const b of bots) await b.signup();
  assert.equal(bots[0].user.wallet, 10000);
  const other = new Bot(base, 'player 0');
  await assert.rejects(other.signup(), /taken/);
  await assert.rejects(other.call('POST', '/login', { name: 'Player 0', password: 'wrong-pass' }), /wrong/);
  await assert.rejects(other.call('GET', '/rooms'), /Sign in/);
  assert.equal((await other.call('POST', '/login', { name: 'PLAYER 0', password: 'secret-pass' })).name, 'Player 0');
  await assert.rejects(bots[1].call('POST', '/refill', {}), /fewer than 1,000/);
});

test('ten players fill a table and play', { timeout: 100000 }, async () => {
  ({ code } = await bots[0].call('POST', '/rooms', { name: 'Test', blinds: 1, maxSeats: 10, turnTime: 15 }));
  assert.equal((await bots[4].call('GET', `/room?code=${code.toLowerCase()}`)).name, 'Test');
  for (const [i, b] of bots.entries()) { await b.join(code); b.send({ t: 'sit', seat: i, amount: 2000 }); }
  await until(() => bots[9].state.seats.filter(Boolean).length === 10);
  assert.equal(allChips(), 100000);
  bots[3].send({ t: 'start' });
  await until(() => bots[3].errors.length);
  assert.match(bots[3].errors[0], /Only the host/);
  bots[5].send({ t: 'sit', seat: 5, amount: 2000 });
  await until(() => bots[5].errors.length);
  bots[0].send({ t: 'start' });
  await until(() => bots[2].state?.hand.phase === 'betting' && bots[2].state.seats[2].inHand);
  bots[2].send({ t: 'topup', amount: 500 });
  await until(() => bots[2].state.you.topUp === 500 || bots[2].state.hand.no > 1);
  assert.equal(allChips(), 100000);
  bots[2].send({ t: 'topup', amount: 999999 });
  await until(() => bots[2].errors.length);
  assert.match(bots[2].errors[0], /at most/);
  await until(() => bots[0].state.hand.no >= 5, 90000);
  assert.ok(bots.every((b) => b.leaks.length === 0), 'hidden cards stay hidden');
  assert.equal(allChips(), 100000);
  const totals = sql('SELECT SUM(net) AS net, COUNT(DISTINCT hand_id) AS hands FROM hand_results')[0];
  assert.equal(totals.net, 0); assert.ok(totals.hands >= 4);
  assert.equal(sql('SELECT SUM(winnings) AS n FROM users')[0].n, 0);
});

test('someone can leave in the middle of a hand', { timeout: 60000 }, async () => {
  await until(() => bots[0].state.hand.phase === 'betting');
  bots[7].send({ t: 'stand' });
  await until(() => bots[7].state.you.seat === -1, 50000);
  assert.equal(allChips(), 100000);
  assert.equal(sql("SELECT COUNT(*) AS n FROM table_chips t JOIN users u ON u.id = t.user_id WHERE u.name = 'Player 7'")[0].n, 0);
});

test('a killed server gives everyone their chips back', { timeout: 60000 }, async () => {
  await until(() => bots[0].state.hand.phase === 'betting');
  await kill('SIGKILL');
  await start();
  assert.equal(sql('SELECT COUNT(*) AS n FROM table_chips')[0].n, 0);
  assert.equal(sql('SELECT SUM(wallet) AS n FROM users')[0].n, 100000);
  await bots[2].join(code); // the old link still works
  assert.equal(bots[2].state.room.name, 'Test');
});

test('closing a room during a hand returns what was bet', { timeout: 60000 }, async () => {
  const [a, b] = bots;
  await a.join(code); await b.join(code);
  a.passive = b.passive = true;
  a.send({ t: 'sit', seat: 0, amount: 1000 }); b.send({ t: 'sit', seat: 4, amount: 1000 });
  await until(() => a.state.seats.filter(Boolean).length === 2);
  a.send({ t: 'start' });
  await until(() => a.state.hand.phase === 'betting');
  const turn = a.state.you.options ? a : b;
  turn.send({ t: 'act', type: 'raise', amount: 500, turnId: turn.state.hand.turnId });
  await until(() => a.state.hand.pots.length >= 0 && a.state.seats.some((p) => p?.bet === 500));
  await assert.rejects(new Bot(base, 'nobody').call('POST', '/rooms/close', { code }), /Sign in/);
  await a.call('POST', '/rooms/close', { code });
  assert.equal(sql('SELECT SUM(wallet) AS n FROM users')[0].n, 100000);
  await assert.rejects(b.call('GET', `/room?code=${code}`), /No table/);
});

test('a slow player is checked or folded, then sat out', { timeout: 60000 }, async () => {
  const [a, b] = bots;
  const room = await a.call('POST', '/rooms', { name: '', blinds: 0, maxSeats: 2, turnTime: 15 });
  assert.equal(room.name, "Player 0's table");
  a.passive = true; b.passive = true;
  await a.join(room.code); await b.join(room.code);
  a.send({ t: 'sit', seat: 0, amount: 1000 }); b.send({ t: 'sit', seat: 1, amount: 1000 });
  await until(() => a.state.seats.every(Boolean));
  a.send({ t: 'start' });
  await until(() => a.state.hand.phase === 'betting');
  (a.state.you.options ? a : b).ws.close(); // the player to act loses the connection
  await until(() => sql('SELECT COUNT(*) AS n FROM hands WHERE room_name = \'Player 0\'\'s table\'')[0].n === 1, 30000);
  assert.equal(allChips(), 100000);
});

test('other websites cannot open a connection, and odd paths are safe', async () => {
  const b = new Bot(base, 'x'); b.cookie = bots[0].cookie;
  const { default: WebSocket } = await import('ws');
  const ws = new WebSocket(base.replace('http', 'ws') + '/ws', { headers: { Cookie: b.cookie, Origin: 'https://evil.example' } });
  const code = await new Promise((r) => { ws.on('unexpected-response', (_, res) => r(res.statusCode)); ws.on('error', () => {}); });
  assert.equal(code, 403);
  for (const p of ['/../server/db.js', '/%2e%2e/package.json', '/data/poker.db']) {
    const res = await fetch(base + p, { redirect: 'manual' });
    assert.equal(res.status, 302, p);
  }
});

test('the house refills a broke player once', async () => {
  const b = new Bot(base, 'Broke');
  await b.signup();
  execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/admin.js', 'chips', 'Broke', '-9500'], { env: { ...process.env, DB_FILE: dbFile } });
  assert.equal((await b.call('GET', '/me')).canRefill, true);
  assert.equal((await b.call('POST', '/refill', {})).wallet, 2000);
  await assert.rejects(b.call('POST', '/refill', {}), /for today/);
});

test('the host adds bots, they play, and they go when told to', { timeout: 260000 }, async () => {
  const [host, guest] = [new Bot(base, 'Host'), new Bot(base, 'Guest')];
  await host.signup(); await guest.signup();
  const { code } = await host.call('POST', '/rooms', { name: 'Bots', blinds: 1, maxSeats: 6, turnTime: 15 });
  await host.join(code); await guest.join(code);
  guest.send({ t: 'addbot', seat: 3 });
  await until(() => guest.errors.length);
  assert.match(guest.errors[0], /Only the host/);
  host.send({ t: 'addbot', seat: 3 });
  await until(() => host.state.seats[3]?.bot);
  host.send({ t: 'addbot', seat: 3 });
  await until(() => host.errors.length);
  host.send({ t: 'start' });                       // a bot alone is no game
  await until(() => host.errors.length > 1);
  assert.match(host.errors[1], /has to be a person/);
  host.send({ t: 'sit', seat: 0, amount: 2000 });
  await until(() => host.state.you.seat === 0);
  // It plays at random and may lose everything, and then nobody deals until it adds chips.
  host.onstate = (m) => { if (m.hand.phase === 'idle' && m.seats[0]?.stack === 0 && m.you.seat === 0) host.send({ t: 'topup', amount: 1000 }); };
  host.send({ t: 'addbot' });
  await until(() => host.state.seats.every(Boolean));
  assert.equal(new Set(host.state.seats.map((p) => p.name)).size, 6);
  host.send({ t: 'start' });
  const done = () => sql(`SELECT COUNT(*) AS n FROM hands WHERE room_code = '${code}'`)[0].n;
  await until(() => done() >= 3, 170000);
  assert.equal(sql(`SELECT SUM(r.net) AS n FROM hand_results r JOIN hands h ON h.id = r.hand_id WHERE h.room_code = '${code}'`)[0].n, 0);
  assert.ok(host.leaks.length === 0 && guest.leaks.length === 0);
  assert.ok((await host.call('GET', '/leaderboard')).every((p) => !p.name.startsWith('#')), 'bots stay off the winnings page');
  await assert.rejects(new Bot(base, '#River').signup(), /Pick a name/);
  await assert.rejects(new Bot(base, 'x').call('POST', '/login', { name: '#River', password: 'secret-pass' }), /wrong/);
  host.send({ t: 'clearbots' });
  await until(() => host.state.seats.filter(Boolean).length === 1, 40000);
  host.send({ t: 'addbot', seat: 1 });
  await until(() => host.state.seats[1]?.bot);
  host.send({ t: 'stand' });                       // nobody left to play with
  await until(() => host.state.you.seat === -1, 40000);
  host.ws.close(); guest.ws.close();
  await until(() => sql(`SELECT COUNT(*) AS n FROM table_chips WHERE room_code = '${code}'`)[0].n === 0, 40000);
});

test('the server answers pings', async () => {
  const b = new Bot(base, 'Pinger');
  await b.signup();
  await b.join((await b.call('POST', '/rooms', { name: 'p', blinds: 0, maxSeats: 2, turnTime: 15 })).code);
  let answer;
  b.ws.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'pong') answer = m.n; });
  b.send({ t: 'ping', n: 7 });
  await until(() => answer === 7, 3000);
});

test('the shop and the market over HTTP', async () => {
  const b = new Bot(base, 'Shopper');
  await assert.rejects(b.call('GET', '/shop'), { status: 401 });
  await assert.rejects(b.call('POST', '/market/buy', { asset: 'TEA', chips: 100, price: 1 }), { status: 401 });
  await b.signup();
  await assert.rejects(b.call('POST', '/shop/buy', { id: 'avatar-crown' }), { status: 400 });
  const { user, shop } = await b.call('POST', '/shop/buy', { id: 'title-tea', price: 1, userId: 1 }); // extra fields change nothing
  assert.equal(user.wallet, 9500); assert.equal(shop.look.title, 'title-tea');
  await assert.rejects(b.call('POST', '/shop/buy', { id: 'title-tea' }), /already own/);
  // Two clicks at the same moment pay once.
  const twice = await Promise.allSettled([1, 2, 3].map(() => b.call('POST', '/shop/buy', { id: 'avatar-cat' })));
  assert.equal(twice.filter((r) => r.status === 'fulfilled').length, 1);
  const m = await b.call('GET', '/market');
  assert.equal(m.wallet, 7500);
  await assert.rejects(b.call('POST', '/market/buy', { asset: 'TEA', chips: 100, price: 1 }), { status: 409 });
  // An order in the second when the price changes is refused and has to be sent again.
  const send = async (path, body) => { for (;;) { const now = await b.call('GET', '/market'); try { return await b.call('POST', path, { ...body, price: now.assets[0].price }); } catch (err) { if (err.status !== 409) throw err; } } };
  const after = await send('/market/buy', { asset: 'TEA', chips: 1000 });
  assert.equal(after.wallet, 6500);
  const sold = await send('/market/sell', { asset: 'TEA', part: 100 });
  assert.ok(sold.wallet < 7500 && sold.wallet > 7450);
  await assert.rejects(b.call('POST', '/market/deposit', { chips: 99999 }), { status: 400 });
  assert.equal((await b.call('POST', '/market/deposit', { chips: 5000 })).deposit.amount, 5000);
  assert.equal((await b.call('GET', '/me')).invested, 5000);
  const card = await b.call('GET', `/player?id=${user.id}`);
  assert.equal(card.title, 'On a tea break'); assert.equal(card.wallet, undefined, 'what others own is private');
  for (const page of ['/shop', '/market']) assert.match(await (await fetch(base + page)).text(), /id="app"/);
});
