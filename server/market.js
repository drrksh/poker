// The market: keeps the prices moving, and buys, sells and pays interest. The next
// price does not exist until the minute it is due, so there is nothing to peek at,
// and trades never move a price, so there is nothing to push around.

import { randomBytes } from 'node:crypto';
import { db, q, transaction, log, getUser, countAlso } from './db.js';
import { RuleError } from './table.js';
import { ASSETS, FEE, DEPOSIT_RATE, freshState, priceOf, step } from './market-model.js';
import { headline } from './headlines.js';

const MINUTE = 60_000, HOUR = 3600_000, DAY = 24 * HOUR;
const MICRO = 1_000_000;                   // holdings are counted in millionths of a share
export const LIMITS = { invest: 1_000_000, deposit: 500_000, smallest: 10 };

db.exec(`
  -- price is in hundredths of a chip, state is what the model needs to go on.
  CREATE TABLE IF NOT EXISTS market_assets (id TEXT PRIMARY KEY, price INTEGER NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS market_candles (
    asset TEXT NOT NULL, span TEXT NOT NULL, at INTEGER NOT NULL, price INTEGER NOT NULL,
    PRIMARY KEY (asset, span, at)
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS market_news (id INTEGER PRIMARY KEY, asset TEXT NOT NULL, text TEXT NOT NULL, up INTEGER NOT NULL, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS market_holdings (
    user_id INTEGER NOT NULL REFERENCES users(id), asset TEXT NOT NULL,
    units INTEGER NOT NULL CHECK (units >= 0), cost INTEGER NOT NULL,
    PRIMARY KEY (user_id, asset)
  );
  CREATE TABLE IF NOT EXISTS market_trades (
    id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), asset TEXT NOT NULL, side TEXT NOT NULL,
    units INTEGER NOT NULL, price INTEGER NOT NULL, chips INTEGER NOT NULL, fee INTEGER NOT NULL, gain INTEGER, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS market_trades_user ON market_trades(user_id, id DESC);
  CREATE TABLE IF NOT EXISTS deposits (user_id INTEGER PRIMARY KEY REFERENCES users(id), amount INTEGER NOT NULL CHECK (amount >= 0), since INTEGER NOT NULL);
`);

// ----- prices -----

let pool = Buffer.alloc(0), at = 0;
function secureRandom() {                  // 0 up to 1, from the system's secure source
  if (at + 6 > pool.length) { pool = randomBytes(6 * 512); at = 0; }
  const n = pool.readUIntBE(at, 6);
  at += 6;
  return n / 2 ** 48;
}

const live = new Map();                    // asset id -> { price, state, at }
const round = (state) => Math.max(1, Math.round(priceOf(state) * 100));

// Brings every price up to `now`, minute by minute, also after the server was off.
export function catchUp(now = Date.now()) {
  const minute = Math.floor(now / MINUTE) * MINUTE;
  transaction(() => {
    for (const [id, spec] of Object.entries(ASSETS)) {
      const a = live.get(id);
      // After a very long break the model starts again from the same price.
      if (minute - a.at > 60 * DAY) a.at = minute - 60 * DAY;
      while (a.at < minute) {
        const shock = step(a.state, spec, secureRandom);
        a.at += MINUTE;
        a.price = round(a.state);
        resize(id, a);
        if (shock) q('INSERT INTO market_news (asset, text, up, at) VALUES (?, ?, ?, ?)').run(id, headline(id, shock / spec.shock, secureRandom), shock > 0 ? 1 : 0, a.at);
        if (minute - a.at < 2 * DAY) q("INSERT OR REPLACE INTO market_candles VALUES (?, 'm', ?, ?)").run(id, a.at, a.price);
        if (a.at % HOUR === 0) q("INSERT OR REPLACE INTO market_candles VALUES (?, 'h', ?, ?)").run(id, a.at, a.price);
      }
      q('UPDATE market_assets SET price = ?, state = ?, at = ? WHERE id = ?').run(a.price, JSON.stringify(a.state), a.at, id);
    }
    if (minute % HOUR === 0 || !lastTrim) {
      lastTrim = minute;
      q("DELETE FROM market_candles WHERE span = 'm' AND at < ?").run(minute - 2 * DAY);
      q("DELETE FROM market_candles WHERE span = 'h' AND at < ?").run(minute - 400 * DAY);
      q('DELETE FROM market_news WHERE id NOT IN (SELECT id FROM market_news ORDER BY at DESC, id DESC LIMIT 200)').run();
    }
  });
}
let lastTrim = 0;

// A share that got very cheap or very dear is merged or split ten to one, as real
// ones are. Everybody's holdings change with it and are worth the same as before.
function resize(id, a) {
  const by = a.price < 500 ? 10 : a.price > 1_000_000 ? 0.1 : 0;
  if (!by) return;
  a.state.fair += Math.log(by);
  a.price = round(a.state);
  q('UPDATE market_candles SET price = MAX(1, CAST(ROUND(price * ?) AS INTEGER)) WHERE asset = ?').run(by, id);
  q('UPDATE market_holdings SET units = CAST(units / ? AS INTEGER) WHERE asset = ?').run(by, id);
  const name = ASSETS[id].name;
  q('INSERT INTO market_news (asset, text, up, at) VALUES (?, ?, 1, ?)').run(id, by === 10
    ? `${name} merges its shares ten to one. Everyone holds the same value as before.`
    : `${name} splits each share into ten. Everyone holds the same value as before.`, a.at);
}

export function openMarket(now = Date.now()) {
  for (const [id, spec] of Object.entries(ASSETS)) {
    let row = q('SELECT * FROM market_assets WHERE id = ?').get(id);
    if (!row) {
      // A first week of history, so the charts are not empty on day one.
      const state = freshState(spec), start = Math.floor(now / MINUTE) * MINUTE - 7 * DAY;
      q('INSERT INTO market_assets VALUES (?, ?, ?, ?)').run(id, round(state), JSON.stringify(state), start);
      row = q('SELECT * FROM market_assets WHERE id = ?').get(id);
    }
    live.set(id, { price: row.price, state: JSON.parse(row.state), at: row.at });
  }
  catchUp(now);
  const wait = MINUTE - (Date.now() % MINUTE) + 50;
  const tick = () => { try { catchUp(); } catch (err) { console.error('Market:', err); } setTimeout(tick, MINUTE - (Date.now() % MINUTE) + 50).unref(); };
  setTimeout(tick, wait).unref();
}

// ----- what things are worth -----

const worth = (units, price) => Math.floor((units / MICRO) * (price / 100));
const feeOn = (chips) => Math.max(1, Math.ceil(chips * FEE));
const holdings = (userId) => q('SELECT asset, units, cost FROM market_holdings WHERE user_id = ? AND units > 0').all(userId);
const depositRow = (userId) => q('SELECT amount, since FROM deposits WHERE user_id = ?').get(userId);
const interest = (row, now) => (row?.amount ? Math.floor(row.amount * DEPOSIT_RATE * Math.max(0, now - row.since) / DAY) : 0);

const inShares = (userId) => holdings(userId).reduce((sum, r) => sum + worth(r.units, live.get(r.asset)?.price ?? 0), 0);
const onDeposit = (userId) => { const row = depositRow(userId); return row ? row.amount + interest(row, Date.now()) : 0; };
countAlso((userId) => inShares(userId) + onDeposit(userId));

// ----- trading. Every step is checked and written in one transaction. -----

function priced(asset, seen) {
  const a = live.get(asset);
  if (!Object.hasOwn(ASSETS, asset) || !a) throw new RuleError('That is not on the market.');
  // Nobody trades at a price they have not seen, and nobody can hold on to an old one.
  if (seen !== a.price) throw Object.assign(new RuleError('The price has just changed. Check it and try again.'), { status: 409 });
  return a.price;
}
const take = (userId, chips) => {
  const { changes } = q('UPDATE users SET wallet = wallet - ? WHERE id = ? AND wallet >= ?').run(chips, userId, chips);
  if (!changes) throw new RuleError('You do not have that many chips in your wallet.');
};
const give = (userId, chips) => q('UPDATE users SET wallet = wallet + ? WHERE id = ?').run(chips, userId);
const whole = (n) => { if (!Number.isSafeInteger(n) || n < 1) throw new RuleError('Enter a whole number of chips.'); return n; };

export function buy(userId, asset, chips, seen) {
  const price = priced(asset, seen);
  whole(chips);
  if (chips < LIMITS.smallest) throw new RuleError(`The smallest order is ${LIMITS.smallest} chips.`);
  transaction(() => {
    if (inShares(userId) + chips > LIMITS.invest) throw new RuleError(`You can have ${LIMITS.invest.toLocaleString('en-IN')} chips in shares at most.`);
    take(userId, chips);
    const fee = feeOn(chips);
    const units = Math.floor(((chips - fee) * 100 * MICRO) / price);
    q(`INSERT INTO market_holdings VALUES (?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET units = units + excluded.units, cost = cost + excluded.cost`).run(userId, asset, units, chips);
    q('INSERT INTO market_trades (user_id, asset, side, units, price, chips, fee, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(userId, asset, 'buy', units, price, chips, fee, Date.now());
    log(userId, `buy ${asset}`, -chips);
  });
}

// part is a share of the holding, from 1 to 100 percent.
export function sell(userId, asset, part, seen) {
  const price = priced(asset, seen);
  if (!Number.isInteger(part) || part < 1 || part > 100) throw new RuleError('Choose how much to sell.');
  return transaction(() => {
    const row = q('SELECT units, cost FROM market_holdings WHERE user_id = ? AND asset = ?').get(userId, asset);
    const units = part === 100 ? row?.units ?? 0 : Math.floor(((row?.units ?? 0) * part) / 100);
    if (!units) throw new RuleError('You do not have any of these.');
    const gross = worth(units, price), fee = Math.min(gross, feeOn(gross)), chips = gross - fee;
    const cost = part === 100 ? row.cost : Math.floor((row.cost * part) / 100);
    if (part === 100) q('DELETE FROM market_holdings WHERE user_id = ? AND asset = ?').run(userId, asset);
    else q('UPDATE market_holdings SET units = units - ?, cost = cost - ? WHERE user_id = ? AND asset = ?').run(units, cost, userId, asset);
    give(userId, chips);
    q('INSERT INTO market_trades (user_id, asset, side, units, price, chips, fee, gain, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(userId, asset, 'sell', units, price, chips, fee, chips - cost, Date.now());
    log(userId, `sell ${asset}`, chips);
    return { chips, gain: chips - cost };
  });
}

// Pays the interest so far into the deposit. Works in whole chips and keeps the
// time that has not earned a full chip yet, so small deposits lose nothing.
function settle(userId, now) {
  const row = depositRow(userId);
  if (!row) return 0;
  const earned = Math.min(interest(row, now), Math.max(0, LIMITS.deposit * 2 - row.amount));
  if (row.amount === 0) q('UPDATE deposits SET since = ? WHERE user_id = ?').run(now, userId);
  else if (earned > 0) {
    q('UPDATE deposits SET amount = amount + ?, since = since + ? WHERE user_id = ?').run(earned, Math.floor((earned / (row.amount * DEPOSIT_RATE)) * DAY), userId);
    // The interest goes through the wallet log as well: in and straight back out.
    log(userId, 'interest', earned);
    log(userId, 'deposit', -earned);
  }
  return row.amount + earned;
}
export function putAway(userId, chips, now = Date.now()) {
  whole(chips);
  transaction(() => {
    if (settle(userId, now) + chips > LIMITS.deposit) throw new RuleError(`A deposit holds ${LIMITS.deposit.toLocaleString('en-IN')} chips at most.`);
    take(userId, chips);
    const row = depositRow(userId);
    // New money must not earn interest for time before it came in.
    const waiting = row?.amount ? (now - row.since) * (row.amount / (row.amount + chips)) : 0;
    q('INSERT INTO deposits VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET amount = amount + ?, since = ?').run(userId, chips, now, chips, Math.round(now - waiting));
    log(userId, 'deposit', -chips);
  });
}
export function takeOut(userId, chips, now = Date.now()) {
  whole(chips);
  transaction(() => {
    if (settle(userId, now) < chips) throw new RuleError('There are not that many chips on deposit.');
    q('UPDATE deposits SET amount = amount - ? WHERE user_id = ?').run(chips, userId);
    give(userId, chips);
    log(userId, 'withdraw', chips);
  });
}

// ----- for the page -----

const priceAt = (id, when) => q("SELECT price FROM market_candles WHERE asset = ? AND span = 'm' AND at <= ? ORDER BY at DESC LIMIT 1").get(id, when)?.price;

export function overview(userId, now = Date.now()) {
  const mine = new Map(holdings(userId).map((r) => [r.asset, r]));
  const row = depositRow(userId);
  return {
    assets: Object.entries(ASSETS).map(([id, { name, about, risk }]) => {
      const a = live.get(id), r = mine.get(id);
      const spark = q("SELECT price FROM market_candles WHERE asset = ? AND span = 'm' AND at > ? AND (at / 60000) % 30 = 0 ORDER BY at").all(id, a.at - DAY).map((c) => c.price);
      return { id, name, about, risk, price: a.price, dayAgo: priceAt(id, a.at - DAY) ?? a.price, spark: [...spark, a.price], mine: r ? { units: r.units / MICRO, value: worth(r.units, a.price), cost: r.cost } : null };
    }),
    news: q('SELECT asset, text, up, at FROM market_news ORDER BY at DESC, id DESC LIMIT 6').all(),
    trades: q('SELECT asset, side, units, price, chips, fee, gain, at FROM market_trades WHERE user_id = ? ORDER BY id DESC LIMIT 15').all(userId),
    deposit: { amount: row?.amount ?? 0, interest: interest(row, now), rate: DEPOSIT_RATE },
    fee: FEE, limits: LIMITS, wallet: getUser(userId).wallet, nextIn: MINUTE - (now % MINUTE) + 400,
  };
}

const RANGES = { day: ['m', DAY, 5 * MINUTE], week: ['h', 7 * DAY, HOUR], month: ['h', 30 * DAY, 4 * HOUR], year: ['h', 365 * DAY, DAY] };
export function history(asset, range) {
  if (!Object.hasOwn(ASSETS, asset) || !Object.hasOwn(RANGES, range)) throw new RuleError('There is no such chart.');
  const [span, back, every] = RANGES[range], a = live.get(asset);
  const points = q('SELECT at, price FROM market_candles WHERE asset = ? AND span = ? AND at > ? AND at % ? = 0 ORDER BY at').all(asset, span, a.at - back, every);
  if (points.at(-1)?.at !== a.at) points.push({ at: a.at, price: a.price });
  return points.map((p) => [p.at, p.price]);
}
