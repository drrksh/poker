// Chips, shop, market and house limits, tested directly against a scratch database.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

process.env.DB_FILE = path.join(mkdtempSync(path.join(tmpdir(), 'sidepot-')), 'poker.db');
const store = await import('../server/db.js');
const shop = await import('../server/shop.js');
const market = await import('../server/market.js');
const { ASSETS, MAX_OFF, FEE } = await import('../server/market-model.js');
const { Room } = await import('../server/room.js');
const { config } = await import('../server/config.js');
const { q } = store;

market.openMarket();
const wallet = (u) => store.getUser(u.id).wallet;
const set = (u, n) => store.giveChips(u.id, n - wallet(u), 'test');
const logged = (u) => q('SELECT SUM(amount) AS n FROM wallet_log WHERE user_id = ?').get(u.id).n;
const price = (id) => market.overview(1).assets.find((a) => a.id === id).price;
const [ann, ben] = [await store.createUser('Ann', 'secret1'), await store.createUser('Ben', 'secret1')];

test('one refill a day, counting everything a player owns', () => {
  assert.equal(store.refill(ann.id), 0, 'not poor');
  market.putAway(ann.id, 9500);
  assert.equal(wallet(ann), 500);
  assert.equal(store.refill(ann.id), 0, 'chips on deposit count');
  market.takeOut(ann.id, 9500);
  set(ann, 300);
  assert.equal(store.refill(ann.id), 1700);
  set(ann, 0);
  assert.equal(store.refill(ann.id), 0, 'only once a day');
  q("UPDATE wallet_log SET at = at - 86400000 WHERE user_id = ? AND reason = 'refill'").run(ann.id);
  assert.equal(store.refill(ann.id), 2000, 'again the next day');
});

test('the shop takes the price once, and only sells what there is', () => {
  set(ben, 1400);
  assert.throws(() => shop.buyItem(ben.id, 'frame-brass'), /100 more chips/);
  set(ben, 4000);
  shop.buyItem(ben.id, 'frame-brass');
  assert.equal(wallet(ben), 2500);
  assert.deepEqual({ ...shop.lookOf(ben.id) }, { frame: 'frame-brass' });
  assert.throws(() => shop.buyItem(ben.id, 'frame-brass'), /already own/);
  assert.throws(() => shop.wearItem(ben.id, 'frame', 'frame-rope'), /do not own/);
  assert.throws(() => shop.wearItem(ben.id, 'name', 'frame-brass'), /do not own/);
  assert.throws(() => shop.wearItem(ben.id, 'constructor', null), /no such/);
  assert.throws(() => shop.buyItem(ben.id, '__proto__'), /does not have/);
  shop.wearItem(ben.id, 'frame', null);
  assert.deepEqual(shop.lookOf(ben.id), {});
  set(ann, 10_000_000); set(ben, 10_000_000);
  shop.buyItem(ann.id, 'avatar-crown');
  assert.throws(() => shop.buyItem(ben.id, 'avatar-crown'), /last one is gone/);
  assert.equal(wallet(ann), 0); assert.equal(wallet(ben), 10_000_000);
});

test('trading: fees, limits, stale prices and rounding', () => {
  set(ben, 100_000);
  const p = price('KITE');
  assert.throws(() => market.buy(ben.id, 'KITE', 1000, p + 1), /just changed/);
  assert.throws(() => market.buy(ben.id, 'GOLD', 1000, p), /not on the market/);
  assert.throws(() => market.buy(ben.id, 'constructor', 1000, undefined), /not on the market/);
  for (const bad of [0, -5, 1.5, NaN, '100', 5]) assert.throws(() => market.buy(ben.id, 'KITE', bad, p));
  assert.throws(() => market.buy(ben.id, 'KITE', 200_000, p), /that many/);
  market.buy(ben.id, 'KITE', 10_000, p);
  const { chips } = market.sell(ben.id, 'KITE', 100, p);
  assert.ok(chips <= 10_000 * (1 - FEE) ** 2 && chips > 9_800, String(chips));
  assert.throws(() => market.sell(ben.id, 'KITE', 100, p), /do not have any/);
  // Many tiny orders must never beat one big one.
  const before = wallet(ben);
  for (let i = 0; i < 200; i++) { market.buy(ben.id, 'TEA', 10, price('TEA')); market.sell(ben.id, 'TEA', 100, price('TEA')); }
  assert.ok(wallet(ben) < before - 300);
  set(ben, 3_000_000);
  market.buy(ben.id, 'TEA', 1_000_000, price('TEA'));
  assert.throws(() => market.buy(ben.id, 'RAIL', 20_000, price('RAIL')), /at most/);
  market.sell(ben.id, 'TEA', 100, price('TEA'));
});

test('deposits earn slow interest and nothing extra for tricks', () => {
  set(ben, 200_000);
  const t = Date.now(), DAY = 86400_000;
  market.putAway(ben.id, 100_000, t);
  market.putAway(ben.id, 100_000, t + 10 * DAY);              // 10 days of 30 chips so far
  market.takeOut(ben.id, 200_300, t + 10 * DAY);
  assert.throws(() => market.takeOut(ben.id, 1, t + 10 * DAY), /not that many/);
  assert.equal(wallet(ben), 200_300);
  // Depositing and withdrawing every minute gives no more than leaving it alone.
  market.putAway(ben.id, 1000, t + 11 * DAY);
  for (let i = 1; i <= 1440; i++) { market.putAway(ben.id, 1, t + 11 * DAY + i * 60_000); market.takeOut(ben.id, 1, t + 11 * DAY + i * 60_000); }
  assert.ok(q('SELECT amount FROM deposits WHERE user_id = ?').get(ben.id).amount <= 1001);
  assert.throws(() => market.putAway(ben.id, 199_000 + 500_000), /at most/);
});

test('prices move by the minute, stay near fair value, and survive a long break', () => {
  market.catchUp(Date.now() + 3 * 86400_000);
  for (const id of Object.keys(ASSETS)) {
    const { state, price: now } = q('SELECT state, price FROM market_assets WHERE id = ?').get(id);
    assert.ok(Math.abs(JSON.parse(state).off) <= MAX_OFF && now >= 1);
    assert.ok(market.history(id, 'week').length > 150);
  }
  assert.throws(() => market.history('TEA', '__proto__'), /no such/);
});

test('every wallet can be explained by its log', () => {
  for (const u of [ann, ben]) assert.equal(wallet(u), logged(u));
});

test('what the bots lose is counted, shared out, and limited', () => {
  assert.deepEqual(store.houseShares([{ id: 1, net: 100 }, { id: 9, net: -100, bot: true }]), [{ id: 1, won: 100 }]);
  assert.deepEqual(store.houseShares([{ id: 1, net: 150 }, { id: 2, net: -50 }, { id: 9, net: -100, bot: true }]), [{ id: 1, won: 100 }]);
  assert.deepEqual(store.houseShares([{ id: 1, net: -60 }, { id: 2, net: 20 }, { id: 9, net: 40, bot: true }]), [{ id: 1, won: -40 }]);
  assert.deepEqual(store.houseShares([{ id: 1, net: 60 }, { id: 2, net: -60 }, { id: 9, net: 0, bot: true }]), []);
  const bot = store.botUser('River'), row = store.createRoom(ann.id, { name: 'x', smallBlind: 2500, bigBlind: 5000, maxSeats: 4, turnTime: 15 });
  const hand = (won) => store.saveHand({ room: row, handNo: 1, board: '', pot: won, bigBlind: 5000, players: [{ id: ann.id, cards: '', hand: null, won, net: won, chips: 0 }, { id: bot.id, cards: '', hand: null, won: 0, net: -won, chips: 0, bot: true }] });
  hand(1_000_000);
  assert.equal(store.houseIsDone(5000, [ann.id]), false);
  hand(250_000);
  assert.equal(store.houseIsDone(5000, [ann.id]), true, '250 big blinds a day');
  assert.equal(store.houseIsDone(5000, [ben.id]), false, 'others may still play');
  assert.equal(store.houseIsDone(10, [ann.id]), false, 'other blinds are counted apart');
});

function sitIn(user, blinds = 0, seats = 6) {
  const [smallBlind, bigBlind] = config.blinds[blinds];
  const room = new Room(store.createRoom(user.id, { name: 't', smallBlind, bigBlind, maxSeats: seats, turnTime: 15 }), () => {});
  const inbox = [], client = { user: { id: user.id, name: user.name, color: 0 }, send: (m) => inbox.push(m), sendText: (m) => inbox.push(JSON.parse(m)) };
  room.join(client);
  return { room, client, inbox };
}

test('high-stakes tables: 20 to 200 big blinds, and the chips to back it', () => {
  assert.deepEqual(config.blinds.slice(-3).map(([, bb]) => [bb * config.minBuyIn, bb * config.maxBuyIn]), [[25_000, 250_000], [50_000, 500_000], [100_000, 1_000_000]]);
  assert.equal(config.blinds.length, 9);
  set(ben, 99_999);
  const { room, client } = sitIn(ben, 8);
  assert.throws(() => room.handle(client, { t: 'sit', seat: 0, amount: 99_999 }), /Buy in with|at least/);
  assert.throws(() => room.handle(client, { t: 'sit', seat: 0, amount: 100_000 }), /at least 1,00,000/);
  set(ben, 2_000_000);
  assert.throws(() => room.handle(client, { t: 'sit', seat: 0, amount: 1_000_001 }), /Buy in with/);
  room.handle(client, { t: 'sit', seat: 0, amount: 1_000_000 });
  room.handle(client, { t: 'addbot', seat: 1 });
  assert.equal(room.table.seats[1].stack, 500_000, 'bots bring 100 big blinds');
  // Dropping the blinds must not leave a bot sitting there with a mountain of chips.
  room.handle(client, { t: 'settings', blinds: 0 });
  assert.equal(room.table.seats[1].stack, 1000);
  room.close('done');
});

test('a small stack cannot be carried into high stakes by raising the blinds', () => {
  set(ben, 50_000);
  const { room, client } = sitIn(ben, 1);
  room.handle(client, { t: 'sit', seat: 0, amount: 2000 });
  assert.throws(() => room.handle(client, { t: 'settings', blinds: 8 }), /fewer than/);
  assert.equal(room.table.bigBlind, 20);
  room.close('done');
});

test('bots leave once the house has lost its limit', () => {
  set(ann, 2_000_000);
  const { room, client, inbox } = sitIn(ann, 8);
  room.handle(client, { t: 'sit', seat: 0, amount: 500_000 });
  assert.throws(() => room.handle(client, { t: 'addbot', seat: 1 }), /back tomorrow/);
  void inbox;
  room.close('done');
});

test('everyone in a room gets their own colour', () => {
  const { room } = sitIn(ben, 0, 10);
  const inks = Array.from({ length: 24 }, (_, i) => room.inkOf(i + 100));
  assert.equal(new Set(inks).size, 24);
  assert.equal(room.inkOf(100), inks[0]);
  room.close('done');
});

test('a player who keeps shoving is noticed', () => {
  const row = store.createRoom(ann.id, { name: 'y', smallBlind: 5, bigBlind: 10, maxSeats: 4, turnTime: 15 });
  const play = (id, shoved, times) => { for (let i = 0; i < times; i++) store.saveHand({ room: row, handNo: i, board: '', pot: 0, bigBlind: 10, shovers: new Set(shoved ? [id] : []), players: [{ id, cards: '', hand: null, won: 0, net: 0, chips: 0 }] }); };
  play(ben.id, true, 30);
  assert.ok(store.shoveShare(ben.id) > 0.55);
  play(ann.id, false, 30);
  assert.ok(store.shoveShare(ann.id) < 0.12);
});
