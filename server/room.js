// A room is a table plus everything around it: who is connected, whose turn it
// is, the clock, the chat, and the automatic dealer that moves the game along.

import { randomInt } from 'node:crypto';
import { Table, RuleError } from './table.js';
import { cardToText, describePartial } from './cards.js';
import { config } from './config.js';
import * as store from './db.js';
import { BOT_NAMES, think } from './bots.js';

const PAUSE = {
  collect: 650,        // after the last action of a street
  runout: 1900,        // between cards when everyone is all in
  showdown: 700,
  foldWin: 2600,       // how long a result stays on the table
  result: 6000,
  perPlayerDeal: 130,
};

const n = (amount) => amount.toLocaleString('en-IN');
const STREET_NAMES = { flop: 'Flop', turn: 'Turn', river: 'River' };

export class Room {
  constructor(row, onEmpty) {
    this.code = row.code;
    this.name = row.name;
    this.hostId = row.host_id;
    this.hostName = store.getUser(row.host_id).name;
    this.turnTime = row.turn_time;
    this.pendingBlinds = null;
    this.table = new Table({ maxSeats: row.max_seats, smallBlind: row.small_blind, bigBlind: row.big_blind });
    this.table.handNo = row.hand_no;
    this.table.button = randomInt(row.max_seats);
    this.started = false;      // has the host asked the dealer to deal?
    this.clients = new Set();  // every open connection, seated or watching
    this.chat = [];
    this.log = [];
    this.lineId = 0;
    this.timer = null;
    this.deadline = 0;
    this.onEmpty = onEmpty;
    this.sweeper = setInterval(() => this.guard(() => this.sweep()), 10_000);
    this.sweeper.unref();
  }

  // ----- connections -----

  join(client) {
    this.clients.add(client);
    client.room = this;
    store.visitRoom(this.code, client.user.id);
    const p = this.playerOf(client.user.id);
    if (p) p.awaySince = null;
    client.send({ t: 'history', chat: this.chat, log: this.log });
    this.update();
  }

  leave(client) {
    if (!this.clients.delete(client)) return;
    client.room = null;
    const p = this.playerOf(client.user.id);
    if (p && !this.online(p.id)) p.awaySince = Date.now();
    this.update();
    this.closeIfEmpty();
  }

  online(userId) { if (this.playerOf(userId)?.bot) return true; for (const c of this.clients) if (c.user.id === userId) return true; return false; }
  people() { return this.table.seats.filter((p) => p && !p.bot); }
  // Bots only play when there is somebody to play against.
  canDeal() { const ready = this.table.ready(); return ready.length >= 2 && ready.some((p) => !p.bot); }
  playerOf(userId) { return this.table.seats.find((p) => p?.id === userId) ?? null; }
  closeIfEmpty() {
    if (this.clients.size || this.table.running || this.people().length) return;
    for (const p of this.table.seats) if (p) this.vacate(p, false); // only bots are left
    clearTimeout(this.timer);
    clearInterval(this.sweeper);
    this.onEmpty(this);
  }
  close(message) {
    clearTimeout(this.timer);
    clearInterval(this.sweeper);
    // A hand in progress is called off, so chips already bet go back too.
    const bet = (p) => (this.table.running ? p.total : 0);
    for (const p of this.table.seats) if (p) store.cashOut(p.id, this.code, p.stack + p.topUp + bet(p));
    this.table.seats.fill(null);
    for (const c of [...this.clients]) { c.send({ t: 'closed', message }); c.room = null; }
    this.clients.clear();
  }

  // ----- what players can ask for -----

  handle(client, msg) {
    const user = client.user;
    const p = this.playerOf(user.id);
    const isHost = user.id === this.hostId;
    const needHost = () => { if (!isHost) throw new RuleError('Only the host can do that.'); };
    const needSeat = () => { if (!p) throw new RuleError('Take a seat first.'); };

    switch (msg.t) {
      case 'sit': return this.sit(client, msg);
      case 'stand': needSeat(); return this.standUp(p);
      case 'act':
        needSeat();
        if (msg.turnId !== this.table.turnId) return; // a late click for a turn that has passed
        p.timeouts = 0;
        this.table.act(p.seat, String(msg.type), msg.amount);
        return this.proceed();
      case 'sitout':
        needSeat();
        p.sittingOut = !!msg.on;
        p.timeouts = 0;
        this.say(p.sittingOut ? `${p.name} is sitting out.` : `${p.name} is back.`);
        return this.proceedIfWaiting();
      case 'topup': needSeat(); return this.topUp(p, msg.amount);
      case 'show':
        needSeat();
        if (this.table.phase !== 'over' || !p.inHand || p.revealed) return;
        p.revealed = true;
        this.say(`${p.name} shows ${p.cards.map(cardToText).map(pretty).join(' ')}.`);
        return this.update();
      case 'start':
        // The host starts the game. If the host is away, any seated player can.
        if (!isHost && (this.online(this.hostId) || !p)) throw new RuleError('Only the host can start the game.');
        if (!this.canDeal()) throw new RuleError('At least two players with chips need to be seated, and one of them has to be a person.');
        if (this.started) return;
        this.started = true;
        this.say('The dealer is ready. Good luck.');
        return this.proceedIfWaiting();
      case 'pause':
        needHost();
        if (!this.started) return;
        this.started = false;
        this.say(this.table.running ? 'The host paused the game. It stops after this hand.' : 'The host paused the game.');
        return this.update();
      case 'settings': needHost(); return this.changeSettings(msg);
      case 'kick': {
        needHost();
        const other = this.playerOf(msg.userId);
        if (!other || other.id === user.id) return;
        if (!other.bot) this.say(`The host asked ${other.name} to leave the table.`);
        return this.standUp(other, !other.bot);
      }
      case 'addbot': needHost(); return this.addBots(msg.seat === undefined ? this.table.maxSeats : 1, msg.seat);
      case 'clearbots':
        needHost();
        for (const b of this.table.seats) if (b?.bot && !b.leaving) this.standUp(b);
        return;
      case 'chat': {
        const text = String(msg.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 240);
        if (!text) return;
        const line = { id: ++this.lineId, name: user.name, color: user.color, userId: user.id, text, at: Date.now() };
        this.chat.push(line);
        if (this.chat.length > 60) this.chat.shift();
        return this.sendAll({ t: 'chat', line });
      }
      case 'react':
        if (REACTIONS.includes(msg.emoji) && p) this.sendAll({ t: 'react', seat: p.seat, emoji: msg.emoji });
        return;
    }
  }

  limits() { return { min: config.minBuyIn * this.table.bigBlind, max: config.maxBuyIn * this.table.bigBlind }; }

  sit(client, msg) {
    const user = store.getUser(client.user.id);
    const { min, max } = this.limits();
    const seat = msg.seat, amount = msg.amount;
    if (this.playerOf(user.id)) throw new RuleError('You already have a seat.');
    if (!Number.isInteger(seat) || seat < 0 || seat >= this.table.maxSeats) throw new RuleError('There is no such seat.');
    if (this.table.seats[seat]) throw new RuleError('Someone just took that seat. Pick another one.');
    if (!Number.isSafeInteger(amount) || amount < min || amount > max) throw new RuleError(`Buy in with ${n(min)} to ${n(max)} chips.`);
    if (!store.buyIn(user.id, this.code, amount)) throw new RuleError('You do not have that many chips.');
    this.table.addPlayer(seat, { id: user.id, name: user.name, color: user.color, stack: amount, timeouts: 0, awaySince: null, topUp: 0 });
    this.say(`${user.name} sits down with ${n(amount)}.`);
    this.sendWallet(user.id);
    this.proceedIfWaiting();
  }

  // Seats up to `count` bots, in the given seat or wherever there is room.
  addBots(count, seat) {
    const t = this.table;
    const free = t.seats.flatMap((p, i) => (p ? [] : [i]));
    if (seat !== undefined && !free.includes(seat)) throw new RuleError('That seat is taken.');
    const names = BOT_NAMES.filter((name) => !t.seats.some((p) => p?.bot && p.name === name));
    if (!free.length) throw new RuleError('All seats are taken.');
    if (!names.length) throw new RuleError(`There are only ${BOT_NAMES.length} bots.`);
    for (const i of (seat === undefined ? free : [seat]).slice(0, count)) {
      if (!names.length) break;
      const [name] = names.splice(randomInt(names.length), 1);
      const user = store.botUser(name);
      const amount = config.botBuyIn * t.bigBlind;
      store.botBuyIn(user.id, this.code, amount);
      t.addPlayer(i, { id: user.id, name, color: BOT_NAMES.indexOf(name), stack: amount, timeouts: 0, awaySince: null, topUp: 0, bot: true });
      this.say(`${name}, a bot, sits down with ${n(amount)}.`);
    }
    this.proceedIfWaiting();
  }

  botTurn(p) {
    const t = this.table, turn = t.turnId, asked = Date.now();
    const watched = t.live().some((o) => !o.bot); // no need to act slowly once every person has folded
    think(t).then(({ type, amount }) => {
      const pause = !watched ? 350 : (t.street === 'preflop' ? 450 : 800) + randomInt(type === 'raise' || type === 'allin' ? 1500 : 900);
      setTimeout(() => this.guard(() => {
        if (t.turnId !== turn || t.phase !== 'betting' || t.seats[t.toAct] !== p || p.leaving) return;
        t.act(p.seat, type, amount);
        this.proceed();
      }), Math.max(0, pause - (Date.now() - asked)));
    });
  }

  topUp(p, amount) {
    const { max } = this.limits();
    if (!Number.isSafeInteger(amount) || amount < 1) throw new RuleError('Enter a whole number of chips.');
    const inHand = p.inHand && this.table.running;
    const has = p.stack + p.topUp;
    if (has + amount > max) throw new RuleError(`You can have ${n(max)} chips at this table at most.`);
    if (!store.buyIn(p.id, this.code, amount)) throw new RuleError('You do not have that many chips.');
    p.brokeSince = null;
    this.sendWallet(p.id);
    if (inHand) {
      p.topUp += amount; // chips cannot be added in the middle of a hand
      this.say(`${p.name} adds ${n(amount)} after this hand.`);
    } else {
      if (p.stack === 0) p.sittingOut = false;
      p.stack += amount;
      this.say(`${p.name} adds ${n(amount)}.`);
    }
    this.proceedIfWaiting();
  }

  standUp(p, kicked = false) {
    if (kicked) for (const c of this.clients) if (c.user.id === p.id) c.send({ t: 'notice', text: 'The host moved you off the table. Your chips are back in your wallet.' });
    if (p.inHand && this.table.running) {
      p.leaving = true;
      if (this.table.toAct === p.seat) { this.table.act(p.seat, 'fold'); return this.proceed(); }
      if (p.folded) return this.vacate(p, true);
      return this.update(); // folds when the turn comes round, keeps an all-in alive
    }
    this.vacate(p, true);
  }

  // Frees the seat and moves the chips back to the wallet.
  vacate(p, tellRoom) {
    if (this.table.running && p.inHand) { p.leaving = true; return this.update(); }
    store.cashOut(p.id, this.code, p.stack + p.topUp);
    this.table.removePlayer(p.seat);
    this.say(`${p.name} leaves with ${n(p.stack + p.topUp)}.`);
    this.sendWallet(p.id);
    if (tellRoom) this.proceedIfWaiting();
  }

  changeSettings({ blinds, turnTime }) {
    const next = {
      smallBlind: this.table.smallBlind, bigBlind: this.table.bigBlind, turnTime: this.turnTime,
    };
    if (config.blinds[blinds]) [next.smallBlind, next.bigBlind] = config.blinds[blinds];
    if (config.turnTimes.includes(turnTime)) next.turnTime = turnTime;
    this.turnTime = next.turnTime;
    this.pendingBlinds = [next.smallBlind, next.bigBlind];
    store.updateRoom(this.code, next);
    if (next.bigBlind !== this.table.bigBlind) {
      this.say(`Blinds change to ${n(next.smallBlind)} and ${n(next.bigBlind)}${this.table.running ? ' from the next hand' : ''}.`);
    }
    if (!this.table.running) this.applyBlinds();
    this.update();
  }
  applyBlinds() {
    if (!this.pendingBlinds) return;
    [this.table.smallBlind, this.table.bigBlind] = this.pendingBlinds;
    this.pendingBlinds = null;
  }

  // ----- the automatic dealer -----

  proceedIfWaiting() {
    if (this.table.phase === 'idle') this.proceed(); else this.update();
  }

  // Looks at where the hand is, tells everybody, and plans the next step.
  proceed() {
    const t = this.table;
    clearTimeout(this.timer);
    this.timer = null;
    this.deadline = 0;
    const events = t.events.splice(0);
    this.writeLog(events);

    if (t.phase === 'betting') {
      const p = t.seats[t.toAct];
      if (p.leaving) { this.update(events); return this.after(350, () => { t.act(p.seat, t.options(p.seat).canCheck ? 'check' : 'fold'); this.proceed(); }); }
      const dealing = events.some((e) => e.type === 'deal') ? t.inHand().length * 2 * PAUSE.perPlayerDeal : 0;
      const wait = this.turnTime * 1000 + dealing;
      this.deadline = Date.now() + wait;
      this.after(wait + 400, () => this.timeUp(p));
      if (p.bot) setTimeout(() => this.guard(() => { if (t.seats[t.toAct] === p && t.phase === 'betting') this.botTurn(p); }), dealing);
    } else if (t.phase === 'street-end') {
      const wait = t.allInShowdown ? PAUSE.runout : PAUSE.collect;
      this.after(wait, () => { t.nextStreet(); this.proceed(); });
    } else if (t.phase === 'showdown') {
      this.after(PAUSE.showdown, () => { t.settle(); this.proceed(); });
    } else if (t.phase === 'over') {
      this.guard(() => this.finishHand());
      const extra = Math.min(4, t.result.pots.length - 1) * 1200;
      this.after(t.result.showdown ? PAUSE.result + extra : PAUSE.foldWin, () => { this.clearHand(); this.proceed(); });
    } else {
      // idle: deal again if the game is on and there are enough players
      if (this.started && this.canDeal()) {
        this.after(900, () => {
          if (!this.started || !this.canDeal()) return this.update();
          this.applyBlinds();
          t.startHand();
          this.proceed();
        });
      }
    }
    this.update(events);
    if (t.phase === 'over') for (const p of t.inHand()) this.sendWallet(p.id);
  }

  timeUp(p) {
    const t = this.table;
    if (t.phase !== 'betting' || t.toAct !== p.seat) return;
    p.timeouts++;
    const check = t.options(p.seat).canCheck;
    t.act(p.seat, check ? 'check' : 'fold');
    this.say(`${p.name} ran out of time.`);
    // Sit out anyone who is gone, or who let the clock run out twice in a row.
    if (!p.bot && (!this.online(p.id) || p.timeouts >= 2)) { p.sittingOut = true; p.timeouts = 0; this.say(`${p.name} is sitting out.`); }
    this.proceed();
  }

  // Stores the result as soon as the hand ends, before anything else can happen.
  finishHand() {
    const { result, board, handNo } = this.table;
    store.saveHand({
      room: this,
      handNo,
      board: board.map(cardToText).join(' '),
      pot: result.total,
      players: result.players.map((r) => {
        const p = this.table.seats[r.seat];
        return { id: r.id, cards: r.cards.map(cardToText).join(' '), hand: r.hand, won: r.won, net: r.net, chips: p.stack + p.topUp };
      }),
    });
    for (const p of this.table.inHand()) { p.stack += p.topUp; p.topUp = 0; }
  }

  clearHand() {
    this.table.clear();
    for (const p of [...this.table.seats]) {
      if (!p) continue;
      if (p.leaving) this.vacate(p, false);
      else if (p.bot) {
        const full = config.botBuyIn * this.table.bigBlind;
        if (p.stack < full * 0.4 && store.botBuyIn(p.id, this.code, full - p.stack)) p.stack = full;
      }
      else if (p.stack === 0) { p.brokeSince ??= Date.now(); }
    }
  }

  sweep() {
    const now = Date.now();
    for (const p of [...this.table.seats]) {
      if (!p || p.leaving) continue;
      const gone = p.awaySince && now - p.awaySince > config.awayMinutes * 60_000;
      const broke = p.stack === 0 && !p.inHand && p.brokeSince && now - p.brokeSince > config.brokeMinutes * 60_000;
      if (gone || broke) this.standUp(p);
    }
    this.closeIfEmpty();
  }

  after(ms, fn) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.guard(fn), ms);
  }
  // A mistake in one room must never take the whole server down.
  guard(fn) {
    try { fn(); } catch (err) { console.error(`Room ${this.code}:`, err); }
  }

  // ----- talking to the browsers -----

  sendAll(msg) { const text = JSON.stringify(msg); for (const c of this.clients) c.sendText(text); }
  sendWallet(userId) {
    let wallet;
    for (const c of this.clients) {
      if (c.user.id !== userId) continue;
      wallet ??= store.getUser(userId).wallet;
      c.send({ t: 'wallet', wallet });
    }
  }

  say(text, kind = 'info') {
    const line = { id: ++this.lineId, text, kind };
    this.log.push(line);
    if (this.log.length > 120) this.log.shift();
    this.sendAll({ t: 'log', line });
  }

  writeLog(events) {
    const t = this.table;
    const name = (seat) => t.seats[seat]?.name ?? 'A player';
    for (const e of events) {
      if (e.type === 'start') this.say(`Hand ${n(e.handNo)}. ${name(e.button)} has the button.`, 'hand');
      else if (e.type === 'blind') this.say(`${name(e.seat)} posts the ${e.kind} blind, ${n(e.amount)}.`);
      else if (e.type === 'action') {
        const all = e.allIn ? ' and is all in' : '';
        const text = {
          fold: 'folds', check: 'checks', call: `calls ${n(e.amount ?? 0)}${all}`,
          bet: `bets ${n(e.to ?? 0)}${all}`, raise: `raises to ${n(e.to ?? 0)}${all}`,
        }[e.kind];
        this.say(`${name(e.seat)} ${text}.`);
      } else if (e.type === 'street') this.say(`${STREET_NAMES[e.street]}: ${e.cards.map(cardToText).map(pretty).join(' ')}`, 'street');
      else if (e.type === 'uncalled') this.say(`${n(e.amount)} goes back to ${name(e.seat)}.`);
      else if (e.type === 'result') {
        for (const [i, pot] of t.result.pots.entries()) {
          const label = t.result.pots.length === 1 ? '' : i === 0 ? ' from the main pot' : ` from side pot ${i}`;
          for (const w of pot.winners) this.say(`${name(w.seat)} wins ${n(w.share)}${label}${pot.hand && pot.contested ? ` (${lower(pot.hand)})` : ''}.`, 'win');
        }
      }
    }
  }

  update(events = []) {
    if (!this.clients.size) return;
    const shared = this.publicState(events);
    for (const c of this.clients) c.send({ ...shared, you: this.privateState(c.user.id) });
  }

  publicState(events) {
    const t = this.table;
    const over = t.phase === 'over';
    const watching = new Set();
    for (const c of this.clients) if (!this.playerOf(c.user.id)) watching.add(c.user.name);
    return {
      t: 'state',
      events,
      room: {
        code: this.code, name: this.name, hostId: this.hostId, hostName: this.hostName, hostOnline: this.online(this.hostId),
        smallBlind: t.smallBlind, bigBlind: t.bigBlind, turnTime: this.turnTime,
        maxSeats: t.maxSeats, started: this.started, watching: [...watching], ...this.limits(),
      },
      hand: {
        no: t.handNo, phase: t.phase, street: t.street, turnId: t.turnId,
        board: t.board.map(cardToText),
        button: t.button, toAct: t.toAct,
        timeLeft: this.deadline ? Math.max(0, this.deadline - Date.now()) : 0,
        pots: t.running ? t.pots(false) : over ? t.result.pots.map(({ amount }) => ({ amount })) : [],
        result: over ? {
          showdown: t.result.showdown,
          pots: t.result.pots.map((pot) => ({ ...pot, cards: pot.cards?.map(cardToText) })),
        } : null,
      },
      seats: t.seats.map((p) => p && {
        id: p.id, name: p.name, color: p.color, stack: p.stack, bet: p.bet,
        bot: !!p.bot, inHand: p.inHand, folded: p.folded, allIn: p.allIn, action: p.lastAction,
        sittingOut: p.sittingOut, leaving: p.leaving, online: this.online(p.id),
        // Face-up cards only once they are really shown. Otherwise browsers
        // just learn that the player has two cards.
        cards: p.revealed ? p.cards.map(cardToText) : null,
        handName: p.revealed && t.board.length >= 3 ? describePartial([...p.cards, ...t.board]) : null,
        hidden: !p.revealed && p.inHand && !p.folded ? p.cards.length : 0,
        equity: t.equity?.[p.seat] ?? null,
      }),
    };
  }

  privateState(userId) {
    const p = this.playerOf(userId);
    if (!p) return { seat: -1 };
    const t = this.table;
    return {
      seat: p.seat,
      cards: p.cards.map(cardToText),
      handName: p.cards.length ? describePartial([...p.cards, ...t.board]) : null,
      options: t.options(p.seat),
      topUp: p.topUp,
      canShow: t.phase === 'over' && p.inHand && !p.revealed,
    };
  }
}

export const REACTIONS = ['👏', '😂', '😮', '😭', '🔥', '🤡'];
const SUIT_SIGNS = { s: '♠', h: '♥', d: '♦', c: '♣' };
const pretty = (card) => card[0].replace('T', '10') + SUIT_SIGNS[card[1]];
const lower = (text) => text[0].toLowerCase() + text.slice(1);
