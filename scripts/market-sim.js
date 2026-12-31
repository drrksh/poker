// Tries to make money from the market in simulated years, to check that nobody can.
//   node scripts/market-sim.js [paths] [days]
// Every plan trades 1,00,000 chips at a time and pays the real fees.

import { ASSETS, FEE, DEPOSIT_RATE, MINUTES, freshState, priceOf, step } from '../server/market-model.js';

const PATHS = Number(process.argv[2] ?? 200), DAYS = Number(process.argv[3] ?? 365), STAKE = 100_000;

// A fast, repeatable random source, good enough for a simulation.
function source(seed) {
  let a = seed >>> 0, b = 0x9E3779B9, c = 0x243F6A88, d = 1;
  return () => { const t = (a + b | 0) + d | 0; d = d + 1 | 0; a = b ^ b >>> 9; b = c + (c << 3) | 0; c = (c << 21 | c >>> 11) + t | 0; return (t >>> 0) / 4294967296; };
}

// Each plan looks at { m: minute, p: price, avg: last hour's average, ago: price an hour
// ago, news, off, held: minutes held } and says 1 to own shares, 0 to have none.
const PLANS = {
  'Buy once and hold': () => 1,
  'Swap in and out every day': (s) => Math.floor(s.m / MINUTES) % 2,
  'Buy dips, sell the bounce': (s) => (s.own ? s.p < s.avg : s.p < s.avg * 0.985),
  'Follow a rising price': (s) => (s.own ? s.held < 180 : s.p > s.ago * 1.015),
  'Bet against a rising price': (s) => (s.own ? s.held < 180 : s.p < s.ago * 0.985),
  'Buy after bad news': (s) => (s.own ? s.held < 120 : s.news < 0),
  'Buy after good news': (s) => (s.own ? s.held < 120 : s.news > 0),
  'Cheat: can see the hidden value': (s) => (s.own ? s.off < 0.004 : s.off < -0.0055),
};

console.log(`${PATHS} simulated runs of ${DAYS} days, ${STAKE.toLocaleString('en-IN')} chips per trade, ${FEE * 100}% fee each way.\n`);
const rows = [], ends = [];
for (const [id, spec] of Object.entries(ASSETS)) {
  const totals = Object.fromEntries(Object.keys(PLANS).map((k) => [k, []])), trades = Object.fromEntries(Object.keys(PLANS).map((k) => [k, 0])), finals = [];
  for (let path = 0; path < PATHS; path++) {
    const rnd = source(path * 7919 + id.charCodeAt(0) * 104729 + 1);
    for (let i = 0; i < 20; i++) rnd();
    const s = freshState(spec), first = priceOf(s), recent = new Float64Array(60).fill(first);
    let sum = first * 60;
    const books = Object.entries(PLANS).map(([name, plan]) => ({ name, plan, shares: 0, since: 0, profit: 0 }));
    for (let m = 0; m < DAYS * MINUTES; m++) {
      const news = step(s, spec, rnd), p = priceOf(s), ago = recent[m % 60];
      sum += p - ago; recent[m % 60] = p;
      const seen = { m, p, avg: sum / 60, ago, news, off: s.off, own: false, held: 0 };
      const last = m === DAYS * MINUTES - 1;
      for (const b of books) {
        seen.own = b.shares > 0; seen.held = m - b.since;
        const want = !last && b.plan(seen);
        if (want && !b.shares) { b.shares = (STAKE * (1 - FEE)) / p; b.profit -= STAKE; b.since = m; trades[b.name]++; }
        else if (!want && b.shares) { b.profit += b.shares * p * (1 - FEE); b.shares = 0; }
      }
    }
    for (const b of books) totals[b.name].push(b.profit);
    finals.push(priceOf(s) / first);
  }
  finals.sort((a, b) => a - b);
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  ends.push({ asset: id, 'planned growth a day': `${(spec.growth * 100).toFixed(2)}%`, 'average end': mean(finals).toFixed(2) + 'x', 'middle end': finals[PATHS >> 1].toFixed(2) + 'x', 'worst 10%': finals[Math.floor(PATHS * 0.1)].toFixed(2) + 'x', 'best 10%': finals[Math.floor(PATHS * 0.9)].toFixed(2) + 'x' });
  for (const [name, list] of Object.entries(totals)) {
    const m = mean(list), se = Math.sqrt(mean(list.map((x) => (x - m) ** 2)) / PATHS);
    rows.push({ asset: id, plan: name, 'trades a run': Math.round(trades[name] / PATHS), 'chips a day': Math.round(m / DAYS), 'give or take': Math.round((1.96 * se) / DAYS), 'runs in profit': `${Math.round((100 * list.filter((x) => x > 0).length) / PATHS)}%` });
  }
}
console.table(rows);
console.table(ends);
console.log(`Deposit: ${Math.round(STAKE * DEPOSIT_RATE)} chips a day on ${STAKE.toLocaleString('en-IN')}, always.`);
