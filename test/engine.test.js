import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, categoryOf, describe, bestFive, equities, shuffledDeck, textToCard, cardToText } from '../server/cards.js';
import { Table } from '../server/table.js';

const cards = (text) => text.split(' ').map(textToCard);
const score = (text) => evaluate(cards(text));

function table(stacks, { sb = 5, bb = 10, button = -1 } = {}) {
  const t = new Table({ maxSeats: 10, smallBlind: sb, bigBlind: bb });
  stacks.forEach((stack, i) => stack != null && t.addPlayer(i, { id: i + 1, name: 'P' + i, stack }));
  t.button = button;
  return t;
}
// Builds a deck that deals the given hands (in dealing order) and board.
function rig(t, hands, board) {
  const wanted = [];
  for (let r = 0; r < 2; r++) for (const h of hands) wanted.push(cards(h)[r]);
  const b = cards(board);
  const used = new Set([...wanted, ...b]);
  const burn = Array.from({ length: 52 }, (_, i) => i).filter((c) => !used.has(c));
  const order = [...wanted, burn.pop(), b[0], b[1], b[2], burn.pop(), b[3], burn.pop(), b[4], ...burn];
  return order.reverse();
}
const runOut = (t) => { while (t.phase === 'street-end') t.nextStreet(); if (t.phase === 'showdown') t.settle(); };
const stacks = (t) => t.seats.filter(Boolean).map((p) => p.stack);

test('every five-card hand falls in the right category', () => {
  const seen = Array(9).fill(0);
  for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) for (let c = b + 1; c < 52; c++)
    for (let d = c + 1; d < 52; d++) for (let e = d + 1; e < 52; e++) seen[categoryOf(evaluate([a, b, c, d, e]))]++;
  assert.deepEqual(seen, [1302540, 1098240, 123552, 54912, 10200, 5108, 3744, 624, 40]);
});

test('seven-card score equals the best of all 21 five-card hands', () => {
  for (let n = 0; n < 30000; n++) {
    const seven = shuffledDeck().slice(0, 7);
    let best = -1;
    for (let i = 0; i < 7; i++) for (let j = i + 1; j < 7; j++) best = Math.max(best, evaluate(seven.filter((_, k) => k !== i && k !== j)));
    assert.equal(evaluate(seven), best);
    assert.equal(evaluate(bestFive(seven)), best);
  }
});

test('hand comparisons and names', () => {
  assert.ok(score('As 2d 3c 4h 5s') < score('2s 3d 4c 5h 6s'), 'wheel is the lowest straight');
  assert.equal(score('As Kd Qc Jh 9s'), score('Ah Kc Qs Jd 9c'), 'suits never break ties');
  assert.ok(score('Ks Kd 7c 7h As') > score('Ks Kd 7c 7h Qs'), 'kicker decides');
  assert.equal(describe(score('Ts Js Qs Ks As')), 'Royal flush');
  assert.equal(describe(score('Ks Kd 7c 7h As')), 'Two pair, kings and sevens');
  assert.equal(describe(score('6s 6d 6c 7h 7s 7d 2c')), 'Full house, sevens full of sixes');
  assert.equal(cardToText(textToCard('Td')), 'Td');
});

test('equity: aces against kings is about 82 percent', () => {
  const [a, k] = equities([cards('As Ah'), cards('Ks Kh')], []);
  assert.ok(a > 77 && a < 87, String(a)); assert.ok(a + k >= 99 && a + k <= 101);
  assert.deepEqual(equities([cards('As Ah'), cards('Ks Kh')], cards('Kd Kc 2h 3h')), [0, 100]);
});

test('heads up: button posts the small blind and acts first, then last', () => {
  const t = table([1000, 1000]);
  t.startHand();
  assert.equal(t.button, 0); assert.equal(t.sbSeat, 0); assert.equal(t.bbSeat, 1); assert.equal(t.toAct, 0);
  t.act(0, 'call');
  assert.equal(t.toAct, 1, 'big blind keeps the option');
  assert.ok(t.options(1).canCheck && t.options(1).canRaise);
  t.act(1, 'check'); t.nextStreet();
  assert.equal(t.street, 'flop'); assert.equal(t.toAct, 1);
});

test('button and blinds move round the table', () => {
  const t = table([1000, null, 1000, 1000]);
  t.startHand(); assert.deepEqual([t.button, t.sbSeat, t.bbSeat, t.toAct], [0, 2, 3, 0]);
  t.act(0, 'fold'); t.act(2, 'fold');
  assert.equal(t.phase, 'over'); assert.deepEqual(stacks(t), [1000, 995, 1005]);
  t.startHand(); assert.deepEqual([t.button, t.sbSeat, t.bbSeat], [2, 3, 0]);
});

test('nobody posts the big blind twice when play becomes heads up', () => {
  const t = table([1000, 1000, 1000]);
  t.startHand(); assert.equal(t.bbSeat, 2);
  t.act(0, 'fold'); t.act(1, 'fold'); t.seats[0].stack = 0;
  t.startHand(); assert.equal(t.bbSeat, 1);
});

test('minimum raise follows the last full raise', () => {
  const t = table([1000, 1000, 1000]);
  t.startHand();
  assert.equal(t.options(0).minTo, 20);
  t.act(0, 'raise', 35);
  assert.equal(t.options(1).minTo, 60);
  assert.throws(() => t.act(1, 'raise', 59), /smallest raise is to 60/);
  assert.throws(() => t.act(1, 'raise', 2000), /do not have/);
  assert.throws(() => t.act(1, 'raise', 60.5), /whole chips/);
  assert.throws(() => t.act(1, 'check'), /cannot check/);
  assert.throws(() => t.act(2, 'fold'), /not your turn/);
});

test('a short all-in does not reopen the betting, two that add up do', () => {
  const t = table([1000, 1000, 130, 1000]);          // button 0, sb 1, bb 2, first to act 3
  t.startHand();
  t.act(3, 'raise', 100); t.act(0, 'call'); t.act(1, 'fold');
  t.act(2, 'allin');                                   // 130, raise of only 30
  assert.equal(t.toAct, 3);
  assert.equal(t.options(3).canRaise, false); assert.equal(t.options(3).call, 30);

  const u = table([130, 160, 1000, 1000]);             // short all-ins to 130, then 160
  u.startHand();
  u.act(3, 'raise', 60);                               // full raise of 50
  u.act(0, 'raise', 130);                              // full raise of 70 that is all in
  u.act(1, 'allin');                                   // 160, only 30 more
  u.act(2, 'fold');
  assert.equal(u.options(3).canRaise, false, 'everyone else is all in');

  const v = table([140, 170, 1000, 1000]);
  v.startHand();
  v.act(3, 'raise', 90);                               // full raise of 80
  v.act(0, 'allin');                                   // 140, short by 30
  v.act(1, 'allin');                                   // 170, short again, 80 in total
  v.act(2, 'call');
  assert.equal(v.options(3).canRaise, true);
});

test('side pots pay the right people', () => {
  const t = table([100, 300, 1000, 1000]);            // button 0
  const deck = rig(t, ['Ks Kh', 'Qs Qh', '7c 2d', 'As Ah'], '3s 8d 9c Jd 4h'); // seats 1 2 3 0
  t.startHand(deck);
  t.act(3, 'call'); t.act(0, 'allin'); t.act(1, 'allin'); t.act(2, 'allin'); t.act(3, 'fold');
  runOut(t);
  // Seat 0 (aces) wins 100x3+10, seat 1 (kings) wins the 200x2 side pot, seat 2 gets 700 back.
  assert.deepEqual(stacks(t), [310, 400, 700, 990]);
  assert.equal(t.result.pots.length, 2);
});

test('split pot gives the odd chip to the first winner left of the button', () => {
  const t = table([1000, 1000, 1000], { sb: 5, bb: 10 });
  const deck = rig(t, ['As Kd', 'Ah Kc', '2c 3d'], 'Qs Jd Th 4c 4d'); // seats 1 2 0
  t.startHand(deck);
  t.act(0, 'raise', 25); t.act(1, 'call'); t.act(2, 'call');
  t.nextStreet(); t.act(1, 'check'); t.act(2, 'check'); t.act(0, 'fold');
  t.nextStreet(); t.act(1, 'check'); t.act(2, 'check');
  t.nextStreet(); t.act(1, 'check'); t.act(2, 'check'); runOut(t);
  assert.deepEqual(stacks(t), [975, 1013, 1012]);
});

test('a beaten player keeps the cards hidden, all-in players do not', () => {
  const t = table([1000, 1000]);
  t.startHand(rig(t, ['Ks Kh', 'As Ah'].reverse(), '3s 8d 9c Jd 4h')); // dealt to 1 first (As Ah), then 0
  t.act(0, 'call'); t.act(1, 'check');
  for (let i = 0; i < 3; i++) { t.nextStreet(); t.act(1, 'check'); t.act(0, 'check'); }
  runOut(t);
  assert.equal(t.seats[1].revealed, true); assert.equal(t.seats[0].revealed, false);
});

test('short big blind heads up only has to be matched, not the full blind', () => {
  const t = table([1000, 7], { button: 1 }); // button moves to seat 0
  t.startHand();
  assert.equal(t.options(0).call, 2); assert.equal(t.options(0).canRaise, false);
  t.act(0, 'call'); runOut(t);
  assert.equal(stacks(t).reduce((a, b) => a + b), 1007);
});

test('100,000 random hands: chips never appear or vanish, nobody goes below zero', () => {
  const rnd = (n) => Math.floor(Math.random() * n);
  const seenPhases = { sidePots: 0, showdowns: 0, folds: 0 };
  let t, sum;
  for (let h = 0; h < 100000; h++) {
    if (h % 40 === 0) {
      const n = 2 + rnd(9);
      const s = Array.from({ length: n }, () => 1 + rnd(rnd(3) ? 1500 : 60));
      t = table(s); t.updateEquity = () => {}; sum = s.reduce((a, b) => a + b); t.button = rnd(10);
    }
    if (t.ready().length < 2) { for (const p of t.seats) if (p && !p.stack) { p.stack = 200; sum += 200; } }
    t.startHand();
    let steps = 0;
    while (t.phase !== 'over') {
      assert.ok(++steps < 400, 'hand never ends');
      if (t.phase === 'betting') {
        const o = t.options(t.toAct); assert.ok(o);
        const r = Math.random();
        if (o.canRaise && r < 0.25) t.act(t.toAct, 'raise', o.minTo + rnd(Math.min(o.maxTo - o.minTo, rnd(4) ? 100 : 5000) + 1));
        else if (r < 0.29) t.act(t.toAct, 'allin');
        else if (r < 0.45 && !o.canCheck) t.act(t.toAct, 'fold');
        else t.act(t.toAct, o.canCheck ? 'check' : 'call');
      } else if (t.phase === 'street-end') t.nextStreet();
      else t.settle();
      const now = t.seats.reduce((a, p) => a + (p ? p.stack : 0), 0) + (t.phase === 'over' ? 0 : t.inHand().reduce((a, p) => a + p.total, 0));
      assert.equal(now, sum);
      for (const p of t.seats) if (p) assert.ok(p.stack >= 0);
    }
    assert.equal(t.result.players.reduce((a, p) => a + p.net, 0), 0, 'winnings balance out');
    if (t.result.showdown) { seenPhases.showdowns++; assert.equal(t.board.length, 5); } else seenPhases.folds++;
    if (t.result.pots.length > 1) seenPhases.sidePots++;
    t.events.length = 0;
  }
  assert.ok(seenPhases.sidePots > 1000 && seenPhases.showdowns > 1000 && seenPhases.folds > 1000, JSON.stringify(seenPhases));
});
