// The bots: legal moves in every situation, no peeking, and sensible play.

import test from 'node:test';
import assert from 'node:assert/strict';
import { Table } from '../server/table.js';
import { think, BOT_NAMES } from '../server/bots.js';
import { config } from '../server/config.js';
import { shuffledDeck, textToCard } from '../server/cards.js';

test('bots finish hundreds of hands with odd stacks and wild opponents', { timeout: 120000 }, async () => {
  config.botThinkMs = 60;
  const rnd = (n) => Math.floor(Math.random() * n);
  const moves = {};
  for (let h = 0; h < 250; h++) {
    const n = 2 + rnd(9);
    const t = new Table({ maxSeats: 10, smallBlind: 5, bigBlind: 10 });
    for (let i = 0; i < n; i++) t.addPlayer(i, { id: i, name: 'P' + i, stack: 1 + rnd(rnd(3) ? 2500 : 60) });
    t.updateEquity = () => {};
    const sum = t.seats.reduce((a, p) => a + (p?.stack ?? 0), 0);
    if (t.ready().length < 2) continue;
    t.button = rnd(10);
    t.startHand();
    while (t.phase !== 'over') {
      if (t.phase === 'street-end') { t.nextStreet(); continue; }
      if (t.phase === 'showdown') { t.settle(); continue; }
      const o = t.options(t.toAct);
      if (t.toAct % 3 === 2) { // a person who plays at random
        if (o.canRaise && rnd(3) === 0) t.act(t.toAct, 'raise', o.minTo + rnd(o.maxTo - o.minTo + 1));
        else t.act(t.toAct, o.canCheck ? 'check' : rnd(3) ? 'call' : 'fold');
        continue;
      }
      const m = await think(t);
      moves[m.type] = (moves[m.type] ?? 0) + 1;
      t.act(t.toAct, m.type, m.amount); // throws if the move is against the rules
    }
    assert.equal(t.seats.reduce((a, p) => a + (p?.stack ?? 0), 0), sum);
  }
  assert.ok(moves.fold > 50 && moves.call > 50 && moves.raise > 50 && moves.check > 25, JSON.stringify(moves));
});

test('the question sent to a bot holds nobody else\'s cards', async () => {
  const t = new Table({ maxSeats: 3, smallBlind: 5, bigBlind: 10 });
  for (let i = 0; i < 3; i++) t.addPlayer(i, { id: i, name: 'P' + i, stack: 1000 });
  t.startHand();
  t.act(t.toAct, 'call');
  const text = JSON.stringify([t.history, t.snapshot()]);
  assert.ok(!/cards|deck|name/.test(text), text);
});

async function ask(hole, board, setup) {
  const count = { fold: 0, check: 0, call: 0, raise: 0, allin: 0 };
  for (let i = 0; i < 20; i++) {
    const t = new Table({ maxSeats: 2, smallBlind: 5, bigBlind: 10 });
    for (let s = 0; s < 2; s++) t.addPlayer(s, { id: s, name: 'P' + s, stack: 1000 });
    t.updateEquity = () => {};
    const want = (text) => text.split(' ').map(textToCard);
    const mine = want(hole), b = want(board);
    const rest = shuffledDeck().filter((c) => !mine.includes(c) && !b.includes(c));
    // Heads up: button is seat 0 and the first card goes to seat 1. The bot sits in seat 0.
    const order = [rest.pop(), mine[0], rest.pop(), mine[1], rest.pop(), b[0], b[1], b[2], rest.pop(), b[3], rest.pop(), b[4]];
    t.startHand([...rest, ...order.reverse()]);
    setup(t);
    count[(await think(t)).type]++;
  }
  return count;
}
const checkDown = (t) => { while (t.street !== 'river' || t.phase !== 'betting') t.phase === 'street-end' ? t.nextStreet() : t.act(t.toAct, t.options(t.toAct).canCheck ? 'check' : 'call'); };

test('folds rubbish to a big river bet and never folds the best hand', { timeout: 60000 }, async () => {
  config.botThinkMs = 200;
  const bet = (t) => { checkDown(t); t.act(1, 'raise', 60); };
  const bad = await ask('2h 3c', 'Ks Qs 9d 8c 6s', bet);
  assert.ok(bad.fold >= 14, JSON.stringify(bad));
  const nuts = await ask('As Js', 'Ks Qs Ts 8c 2d', bet);
  assert.equal(nuts.fold, 0); assert.ok(nuts.raise + nuts.allin >= 16, JSON.stringify(nuts));
  assert.equal(new Set(BOT_NAMES).size, BOT_NAMES.length);
});

test('bots call a shove more often once they know the player shoves all the time', { timeout: 60000 }, async () => {
  const calls = async (share) => {
    let n = 0;
    for (let i = 0; i < 160; i++) {
      const t = new Table({ maxSeats: 2, smallBlind: 5, bigBlind: 10 });
      t.addPlayer(0, { id: 0, name: 'Shover', stack: 300 }); t.addPlayer(1, { id: 1, name: 'River', bot: true, stack: 300 });
      t.updateEquity = () => {};
      t.button = 1; t.startHand();
      if (t.toAct === 1) t.act(1, 'call');
      t.act(0, 'allin');
      if ((await think(t, (p) => (p.id === 0 ? share : 0))).type !== 'fold') n++;
    }
    return n / 160;
  };
  const stranger = await calls(0), known = await calls(0.9);
  assert.ok(known > stranger + 0.1, `${stranger} then ${known}`);
});
