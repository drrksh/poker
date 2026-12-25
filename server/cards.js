// Cards, shuffling and hand ranking.
//
// A card is a number from 0 to 51.
//   rank = card >> 2   (0 is a two, 12 is an ace)
//   suit = card & 3    (0 spades, 1 hearts, 2 diamonds, 3 clubs)

import { randomInt } from 'node:crypto';

const RANKS = '23456789TJQKA';
const SUITS = 'shdc';

const ONE = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'jack', 'queen', 'king', 'ace'];
const MANY = ['twos', 'threes', 'fours', 'fives', 'sixes', 'sevens', 'eights', 'nines', 'tens', 'jacks', 'queens', 'kings', 'aces'];

export const cardToText = (card) => RANKS[card >> 2] + SUITS[card & 3];
export const textToCard = (text) => RANKS.indexOf(text[0]) * 4 + SUITS.indexOf(text[1]);

// Fisher-Yates shuffle driven by the operating system's secure random source.
export function shuffledDeck() {
  const deck = Array.from({ length: 52 }, (_, i) => i);
  for (let i = 51; i > 0; i--) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export const HIGH_CARD = 0, PAIR = 1, TWO_PAIR = 2, TRIPS = 3, STRAIGHT = 4,
  FLUSH = 5, FULL_HOUSE = 6, QUADS = 7, STRAIGHT_FLUSH = 8;

// Returns the rank of the top card of the best straight in a bitmask, or -1.
function straightTop(mask) {
  for (let top = 12; top >= 4; top--) {
    const need = 0b11111 << (top - 4);
    if ((mask & need) === need) return top;
  }
  const wheel = 0b1000000001111; // A 2 3 4 5
  return (mask & wheel) === wheel ? 3 : -1;
}

// Packs a category and up to five ranks into one number, so that a bigger
// number always means a better hand.
function pack(category, a = 0, b = 0, c = 0, d = 0, e = 0) {
  return (category << 20) | (a << 16) | (b << 12) | (c << 8) | (d << 4) | e;
}

// Scores the best five-card hand inside 5, 6 or 7 cards.
export function evaluate(cards) {
  const count = new Uint8Array(13);
  const suitCount = [0, 0, 0, 0];
  const suitMask = [0, 0, 0, 0];
  let mask = 0;

  for (const card of cards) {
    const rank = card >> 2, suit = card & 3;
    count[rank]++;
    suitCount[suit]++;
    suitMask[suit] |= 1 << rank;
    mask |= 1 << rank;
  }

  const flushSuit = suitCount.findIndex((n) => n >= 5);
  if (flushSuit >= 0) {
    const top = straightTop(suitMask[flushSuit]);
    if (top >= 0) return pack(STRAIGHT_FLUSH, top);
  }

  let quad = -1, trip = -1, trip2 = -1, pair = -1, pair2 = -1;
  for (let r = 12; r >= 0; r--) {
    if (count[r] === 4) { if (quad < 0) quad = r; }
    else if (count[r] === 3) { if (trip < 0) trip = r; else if (trip2 < 0) trip2 = r; }
    else if (count[r] === 2) { if (pair < 0) pair = r; else if (pair2 < 0) pair2 = r; }
  }

  // The highest `n` ranks in a mask, leaving out up to two ranks.
  const kickers = (from, n, skip1 = -1, skip2 = -1) => {
    const out = [];
    for (let r = 12; r >= 0 && out.length < n; r--) {
      if (r !== skip1 && r !== skip2 && (from >> r) & 1) out.push(r);
    }
    return out;
  };

  if (quad >= 0) return pack(QUADS, quad, ...kickers(mask, 1, quad));
  if (trip >= 0 && (trip2 >= 0 || pair >= 0)) return pack(FULL_HOUSE, trip, Math.max(trip2, pair));
  if (flushSuit >= 0) return pack(FLUSH, ...kickers(suitMask[flushSuit], 5));
  const top = straightTop(mask);
  if (top >= 0) return pack(STRAIGHT, top);
  if (trip >= 0) return pack(TRIPS, trip, ...kickers(mask, 2, trip));
  if (pair2 >= 0) return pack(TWO_PAIR, pair, pair2, ...kickers(mask, 1, pair, pair2));
  if (pair >= 0) return pack(PAIR, pair, ...kickers(mask, 3, pair));
  return pack(HIGH_CARD, ...kickers(mask, 5));
}

export const categoryOf = (score) => score >> 20;

// "Two pair, kings and sevens"
export function describe(score) {
  const a = (score >> 16) & 15, b = (score >> 12) & 15;
  switch (categoryOf(score)) {
    case STRAIGHT_FLUSH: return a === 12 ? 'Royal flush' : `Straight flush, ${ONE[a]} high`;
    case QUADS: return `Four of a kind, ${MANY[a]}`;
    case FULL_HOUSE: return `Full house, ${MANY[a]} full of ${MANY[b]}`;
    case FLUSH: return `Flush, ${ONE[a]} high`;
    case STRAIGHT: return `Straight, ${ONE[a]} high`;
    case TRIPS: return `Three of a kind, ${MANY[a]}`;
    case TWO_PAIR: return `Two pair, ${MANY[a]} and ${MANY[b]}`;
    case PAIR: return `Pair of ${MANY[a]}`;
    default: return `${ONE[a][0].toUpperCase()}${ONE[a].slice(1)} high`;
  }
}

// Describes whatever a player holds so far, even before the flop.
export function describePartial(cards) {
  if (cards.length >= 5) return describe(evaluate(cards));
  const [a, b] = cards.map((c) => c >> 2);
  if (a === b) return `Pair of ${MANY[a]}`;
  const high = ONE[Math.max(a, b)];
  return `${high[0].toUpperCase()}${high.slice(1)} high`;
}

// The five cards (out of seven) that make up the score, used to light up the
// winning hand. Leaves out every pair of cards in turn until the score matches.
export function bestFive(seven) {
  const target = evaluate(seven);
  for (let i = 0; i < 7; i++) {
    for (let j = i + 1; j < 7; j++) {
      const five = seven.filter((_, k) => k !== i && k !== j);
      if (evaluate(five) === target) return five;
    }
  }
  return seven.slice(0, 5);
}

// Chance of winning for each all-in hand (ties are shared), in percent.
export function equities(hands, board) {
  const used = new Set([...board, ...hands.flat()]);
  const rest = [];
  for (let c = 0; c < 52; c++) if (!used.has(c)) rest.push(c);

  const missing = 5 - board.length;
  const wins = hands.map(() => 0);
  let total = 0;

  const score = (extra) => {
    const full = [...board, ...extra];
    let best = -1, winners = [];
    hands.forEach((hand, i) => {
      const s = evaluate([...hand, ...full]);
      if (s > best) { best = s; winners = [i]; }
      else if (s === best) winners.push(i);
    });
    for (const i of winners) wins[i] += 1 / winners.length;
    total++;
  };

  if (missing === 0) score([]);
  else if (missing === 1) for (const c of rest) score([c]);
  else if (missing === 2) {
    for (let i = 0; i < rest.length; i++) for (let j = i + 1; j < rest.length; j++) score([rest[i], rest[j]]);
  } else {
    for (let t = 0; t < 4000; t++) {
      for (let i = 0; i < missing; i++) {
        const j = i + Math.floor(Math.random() * (rest.length - i));
        [rest[i], rest[j]] = [rest[j], rest[i]];
      }
      score(rest.slice(0, missing));
    }
  }
  return wins.map((w) => Math.round((w / total) * 100));
}
