// The rules of no-limit Texas Hold'em, and nothing else.
// This file knows about seats, cards, bets and pots. It has no timers, no
// network code and no database, which makes it easy to test on its own.
//
// `phase` tells the room what should happen next:
//   idle        no hand is running
//   betting     waiting for the player in seat `toAct`
//   street-end  betting is finished, the dealer should deal the next card(s)
//   showdown    all cards are out, the dealer should settle the pots
//   over        the hand is finished and `result` holds the outcome

import { shuffledDeck, evaluate, describe, bestFive, equities } from './cards.js';

export class RuleError extends Error {}

const STREETS = ['preflop', 'flop', 'turn', 'river'];

export class Table {
  constructor({ maxSeats, smallBlind, bigBlind }) {
    this.maxSeats = maxSeats;
    this.smallBlind = smallBlind;
    this.bigBlind = bigBlind;
    this.seats = Array(maxSeats).fill(null);
    this.button = -1;
    this.lastBigBlind = -1;
    this.handNo = 0;
    this.events = [];
    this.clear();
  }

  clear() {
    this.phase = 'idle';
    this.street = null;
    this.board = [];
    this.deck = [];
    this.toAct = -1;
    this.currentBet = 0;
    this.minRaise = 0;
    this.lastAggressor = -1;
    this.history = [];      // what everyone saw before each action, for the bots
    this.raises = 0;        // raises on this street
    this.preflopRaises = 0;
    this.leader = -1;       // who raised last on an earlier street
    this.sbSeat = -1;
    this.bbSeat = -1;
    this.allInShowdown = false;
    this.equity = null;
    this.result = null;
    this.turnId = (this.turnId || 0) + 1;
    for (const p of this.seats) if (p) this.resetPlayer(p);
  }

  resetPlayer(p) {
    p.bet = 0;          // chips in front of the player on this street
    p.total = 0;        // chips put in over the whole hand
    p.cards = [];
    p.inHand = false;
    p.folded = false;
    p.allIn = false;
    p.actedAt = null;   // size of the bet when the player last acted this street
    p.lastAction = null;
    p.move = 0;         // on this street: 0 nothing yet, 1 called, 2 raised
    p.revealed = false;
  }

  addPlayer(seat, player) {
    if (this.seats[seat]) throw new RuleError('That seat is taken.');
    const p = { ...player, seat, sittingOut: false, leaving: false };
    this.resetPlayer(p);
    this.seats[seat] = p;
    return p;
  }

  removePlayer(seat) { this.seats[seat] = null; }

  // ----- helpers -----

  // Seats in clockwise order, starting with the one after `from`.
  after(from) {
    const out = [];
    for (let i = 1; i <= this.maxSeats; i++) out.push((from + i + this.maxSeats) % this.maxSeats);
    return out;
  }
  nextSeat(from, test) {
    return this.after(from).find((s) => this.seats[s] && test(this.seats[s])) ?? -1;
  }
  ready() { return this.seats.filter((p) => p && !p.sittingOut && !p.leaving && p.stack > 0); }
  inHand() { return this.seats.filter((p) => p && p.inHand); }
  live() { return this.seats.filter((p) => p && p.inHand && !p.folded); }
  canBet() { return this.live().filter((p) => !p.allIn); }
  get running() { return this.phase !== 'idle' && this.phase !== 'over'; }

  put(p, amount) {
    const paid = Math.min(amount, p.stack);
    p.stack -= paid;
    p.bet += paid;
    p.total += paid;
    if (p.stack === 0) p.allIn = true;
    return paid;
  }

  // ----- starting a hand -----

  startHand(deck = shuffledDeck()) {
    const players = this.ready();
    if (players.length < 2) throw new RuleError('At least two players with chips are needed.');
    this.clear();
    this.handNo++;
    this.deck = deck.slice();
    for (const p of players) { p.inHand = true; p.startStack = p.stack; }

    const dealtIn = (p) => p.inHand;
    this.button = this.nextSeat(this.button, dealtIn);
    if (players.length === 2) {
      // Heads up, the button posts the small blind. Nobody should post the big
      // blind twice in a row when a third player has just dropped out.
      if (this.nextSeat(this.button, dealtIn) === this.lastBigBlind) this.button = this.lastBigBlind;
      this.sbSeat = this.button;
    } else {
      this.sbSeat = this.nextSeat(this.button, dealtIn);
    }
    this.bbSeat = this.nextSeat(this.sbSeat, dealtIn);
    this.lastBigBlind = this.bbSeat;

    const sb = this.seats[this.sbSeat], bb = this.seats[this.bbSeat];
    const paidSb = this.put(sb, this.smallBlind);
    const paidBb = this.put(bb, this.bigBlind);
    sb.lastAction = 'Small blind';
    bb.lastAction = 'Big blind';
    this.currentBet = this.bigBlind;
    this.minRaise = this.bigBlind;
    this.street = 'preflop';

    const order = this.after(this.button).filter((s) => this.seats[s]?.inHand);
    for (let round = 0; round < 2; round++) for (const s of order) this.seats[s].cards.push(this.deck.pop());

    this.events.push({ type: 'start', handNo: this.handNo, button: this.button });
    this.events.push({ type: 'blind', seat: this.sbSeat, kind: 'small', amount: paidSb });
    this.events.push({ type: 'blind', seat: this.bbSeat, kind: 'big', amount: paidBb });
    this.events.push({ type: 'deal', order });

    this.moveOn(this.bbSeat);
  }

  // ----- betting -----

  needsToAct(p) {
    return p.inHand && !p.folded && !p.allIn && (p.actedAt === null || p.bet < this.currentBet);
  }

  bettingClosed() {
    const live = this.live(), able = this.canBet();
    if (able.length === 0) return true;
    if (able.length === 1) {
      const highest = Math.max(...live.filter((p) => p !== able[0]).map((p) => p.bet));
      if (able[0].bet >= highest) return true;
    }
    return !able.some((p) => this.needsToAct(p));
  }

  // Picks the next player, or ends the street or the hand.
  moveOn(from) {
    this.turnId++;
    this.toAct = -1;
    if (this.live().length === 1) return this.winByFold();
    if (this.bettingClosed()) { this.phase = 'street-end'; return; }
    this.toAct = this.nextSeat(from, (p) => this.needsToAct(p));
    this.phase = 'betting';
  }

  // What the player in this seat is allowed to do right now.
  options(seat) {
    const p = this.seats[seat];
    if (this.phase !== 'betting' || this.toAct !== seat || !p) return null;
    const others = this.live().filter((o) => o !== p);
    const someoneCanAnswer = others.some((o) => !o.allIn);
    // When everyone else is all in, there is no need to put in more than they did
    // (this matters when the big blind was too short to post in full).
    const target = someoneCanAnswer ? this.currentBet : Math.max(...others.map((o) => o.bet));
    const owed = Math.max(0, Math.min(this.currentBet, target) - p.bet);
    const call = Math.min(owed, p.stack);
    const maxTo = p.bet + p.stack;
    // A short all-in does not reopen the betting for someone who already acted.
    // Several short all-ins that add up to a full raise do.
    const reopened = p.actedAt === null || this.currentBet - p.actedAt >= this.minRaise;
    const canRaise = p.stack > owed && reopened && someoneCanAnswer;
    return {
      canCheck: owed === 0,
      call,
      canRaise,
      isBet: this.currentBet === 0,
      minTo: canRaise ? Math.min(this.currentBet + this.minRaise, maxTo) : 0,
      maxTo: canRaise ? maxTo : 0,
    };
  }

  // type is fold, check, call, raise or allin. For a raise, `amount` is the
  // total bet the player is raising to.
  act(seat, type, amount = 0) {
    const o = this.options(seat);
    if (!o) throw new RuleError('It is not your turn.');
    const p = this.seats[seat];
    const before = this.snapshot();

    if (type === 'allin') {
      if (o.canRaise) { type = 'raise'; amount = o.maxTo; }
      else type = o.canCheck ? 'check' : 'call';
    }

    if (type === 'fold') {
      p.folded = true;
      p.lastAction = 'Fold';
      this.events.push({ type: 'action', seat, kind: 'fold' });
    } else if (type === 'check') {
      if (!o.canCheck) throw new RuleError('You cannot check, there is a bet to call.');
      p.actedAt = this.currentBet;
      p.lastAction = 'Check';
      this.events.push({ type: 'action', seat, kind: 'check' });
    } else if (type === 'call') {
      if (o.canCheck) throw new RuleError('There is nothing to call.');
      const paid = this.put(p, o.call);
      p.actedAt = this.currentBet;
      p.lastAction = p.allIn ? 'All in' : 'Call';
      this.events.push({ type: 'action', seat, kind: 'call', amount: paid, allIn: p.allIn });
    } else if (type === 'raise') {
      if (!o.canRaise) throw new RuleError('You cannot raise here.');
      if (!Number.isSafeInteger(amount)) throw new RuleError('Bets must be whole chips.');
      if (amount > o.maxTo) throw new RuleError('You do not have that many chips.');
      if (amount < o.minTo) throw new RuleError(`The smallest raise is to ${o.minTo}.`);
      const by = amount - this.currentBet;
      this.put(p, amount - p.bet);
      if (by >= this.minRaise) this.minRaise = by;
      this.currentBet = amount;
      p.actedAt = amount;
      this.lastAggressor = seat;
      p.lastAction = p.allIn ? 'All in' : o.isBet ? 'Bet' : 'Raise';
      this.events.push({ type: 'action', seat, kind: o.isBet ? 'bet' : 'raise', to: amount, allIn: p.allIn });
    } else {
      throw new RuleError('Unknown action.');
    }
    if (type === 'raise') {
      p.move = 2;
      this.raises++;
      if (this.street === 'preflop') this.preflopRaises++;
    } else if (type === 'call' || (type === 'check' && this.street === 'preflop')) p.move = 1;
    this.history.push({ ...before, type, to: type === 'raise' ? amount : 0 });
    this.moveOn(seat);
  }

  // The hand as a bystander sees it: no cards, only chips and actions.
  snapshot() {
    return {
      street: STREETS.indexOf(this.street), button: this.button, sbSeat: this.sbSeat, bbSeat: this.bbSeat,
      bigBlind: this.bigBlind, currentBet: this.currentBet, minRaise: this.minRaise, raises: this.raises,
      preflopRaises: this.preflopRaises, leader: this.leader, lastAggressor: this.lastAggressor, toAct: this.toAct,
      players: this.inHand().map((p) => ({
        seat: p.seat, stack: p.stack, bet: p.bet, total: p.total, folded: p.folded, allIn: p.allIn,
        acted: p.actedAt !== null && p.bet >= this.currentBet, move: p.move,
      })),
    };
  }

  // ----- pots -----

  // Gives back the part of the largest bet that nobody matched.
  returnUncalled() {
    const bets = this.inHand().sort((a, b) => b.bet - a.bet);
    if (bets.length < 2) return;
    const extra = bets[0].bet - bets[1].bet;
    if (extra <= 0) return;
    const p = bets[0];
    p.bet -= extra;
    p.total -= extra;
    p.stack += extra;
    p.allIn = p.stack === 0;
    this.events.push({ type: 'uncalled', seat: p.seat, amount: extra });
  }

  // Splits the chips into a main pot and side pots. `withBets` includes the
  // chips that are still in front of the players on this street.
  pots(withBets = true) {
    const paid = (p) => p.total - (withBets ? 0 : p.bet);
    const everyone = this.inHand(), live = this.live();
    const levels = [...new Set(live.map(paid))].filter((n) => n > 0).sort((a, b) => a - b);
    const pots = [];
    let from = 0;
    for (const level of levels) {
      const amount = everyone.reduce((sum, p) => sum + Math.max(0, Math.min(paid(p), level) - from), 0);
      pots.push({ amount, seats: live.filter((p) => paid(p) >= level).map((p) => p.seat) });
      from = level;
    }
    const rest = everyone.reduce((sum, p) => sum + Math.max(0, paid(p) - from), 0);
    if (rest > 0) {
      if (pots.length) pots.at(-1).amount += rest;
      else pots.push({ amount: rest, seats: live.map((p) => p.seat) });
    }
    return pots;
  }

  // ----- dealing the next street -----

  nextStreet() {
    if (this.phase !== 'street-end') return;
    this.returnUncalled();
    if (this.inHand().some((p) => p.bet > 0)) this.events.push({ type: 'collect' });
    for (const p of this.inHand()) {
      p.bet = 0;
      p.actedAt = null;
      p.move = 0;
      if (!p.folded) p.lastAction = p.allIn ? 'All in' : null;
    }
    this.currentBet = 0;
    this.minRaise = this.bigBlind;

    const noMoreBetting = this.canBet().length <= 1;
    if (noMoreBetting && !this.allInShowdown) {
      // Betting is over for the whole hand, so the cards go face up now.
      this.allInShowdown = true;
      for (const p of this.live()) p.revealed = true;
      if (this.street !== 'river') {
        this.updateEquity();
        this.events.push({ type: 'tabled', seats: this.live().map((p) => p.seat) });
        return; // stay in street-end so players see the hands before the next card
      }
    }

    if (this.street === 'river') { this.phase = 'showdown'; return; }

    if (this.lastAggressor >= 0) this.leader = this.lastAggressor;
    this.lastAggressor = -1;
    this.raises = 0;
    this.deck.pop(); // burn card
    const fresh = [];
    for (let i = 0; i < (this.street === 'preflop' ? 3 : 1); i++) fresh.push(this.deck.pop());
    this.board.push(...fresh);
    this.street = STREETS[STREETS.indexOf(this.street) + 1];
    this.events.push({ type: 'street', street: this.street, cards: fresh });

    if (this.allInShowdown) { this.updateEquity(); this.turnId++; return; }
    this.moveOn(this.button);
  }

  updateEquity() {
    const live = this.live();
    const pct = equities(live.map((p) => p.cards), this.board);
    this.equity = Object.fromEntries(live.map((p, i) => [p.seat, pct[i]]));
  }

  // ----- finishing the hand -----

  winByFold() {
    this.returnUncalled();
    const winner = this.live()[0];
    const amount = this.inHand().reduce((sum, p) => sum + p.total, 0);
    winner.stack += amount;
    this.finish([{ amount, winners: [{ seat: winner.seat, share: amount }], hand: null }], false);
  }

  settle() {
    if (this.phase !== 'showdown') return;
    const live = this.live();
    const scores = new Map(live.map((p) => [p.seat, evaluate([...p.cards, ...this.board])]));
    const clockwise = this.after(this.button);

    const pots = this.pots().map((pot) => {
      const best = Math.max(...pot.seats.map((s) => scores.get(s)));
      const winners = clockwise.filter((s) => pot.seats.includes(s) && scores.get(s) === best);
      const each = Math.floor(pot.amount / winners.length);
      let odd = pot.amount - each * winners.length; // odd chips go left of the button first
      return {
        amount: pot.amount,
        contested: pot.seats.length > 1,
        hand: describe(best),
        cards: bestFive([...this.seats[winners[0]].cards, ...this.board]),
        winners: winners.map((seat) => {
          const share = each + (odd-- > 0 ? 1 : 0);
          this.seats[seat].stack += share;
          return { seat, share };
        }),
      };
    });

    // Players show in turn, starting with whoever made the last bet on the
    // river. A player who is already beaten keeps the cards face down.
    if (!this.allInShowdown) {
      const first = this.lastAggressor >= 0 && scores.has(this.lastAggressor)
        ? this.lastAggressor : clockwise.find((s) => scores.has(s));
      const order = [first, ...this.after(first).filter((s) => s !== first && scores.has(s))];
      const wonSomething = new Set(pots.flatMap((pot) => pot.winners.map((w) => w.seat)));
      let best = -1;
      for (const s of order) {
        if (scores.get(s) >= best || wonSomething.has(s)) {
          this.seats[s].revealed = true;
          best = Math.max(best, scores.get(s));
        }
      }
    }
    this.finish(pots, true, scores);
  }

  finish(pots, showdown, scores = null) {
    const won = new Map();
    for (const pot of pots) for (const w of pot.winners) won.set(w.seat, (won.get(w.seat) || 0) + w.share);
    const total = pots.reduce((sum, pot) => sum + pot.amount, 0);
    this.result = {
      pots, showdown, total,
      players: this.inHand().map((p) => ({
        seat: p.seat, id: p.id, name: p.name, cards: p.cards,
        won: won.get(p.seat) || 0,
        net: (won.get(p.seat) || 0) - p.total,
        hand: scores?.has(p.seat) ? describe(scores.get(p.seat)) : null,
      })),
    };
    for (const p of this.inHand()) { p.bet = 0; if (!p.folded) p.lastAction = null; }
    this.toAct = -1;
    this.turnId++;
    this.equity = null;
    this.phase = 'over';
    this.events.push({ type: 'result' });
  }
}
