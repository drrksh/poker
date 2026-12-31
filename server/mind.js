// A bot's changing state: mood, tilt, confidence, what it remembers and how it
// feels about others. It only colours the chat. How a bot plays never changes.

import { q, db } from './db.js';
import { PERSONAS } from './personas.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS bot_minds (bot TEXT PRIMARY KEY, state TEXT NOT NULL, at INTEGER NOT NULL);
  -- Fingerprints of what bots said, never the words, so that lines are not repeated.
  CREATE TABLE IF NOT EXISTS bot_lines (id INTEGER PRIMARY KEY, bot TEXT NOT NULL, print BLOB NOT NULL, at INTEGER NOT NULL);
`);

const MIN = 60_000;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

export class Mind {
  constructor(name, now = Date.now()) {
    this.name = name;
    this.persona = PERSONAS[name];
    this.mood = 0;         // -1 gloomy to 1 delighted
    this.tilt = 0;         // 0 calm to 1 steaming
    this.confidence = 0.5; // 0 to 1
    this.run = 0;          // pots won (+) or lost (-) in a row
    this.feelings = {};    // name of a bot or id of a person -> -1 to 1, on top of the lasting ones
    this.memories = [];    // { at, kind, who, big } with the newest last, facts and never chat text
    this.recentIntents = [];
    this.at = now;
  }

  // Feelings of the moment wear off by themselves.
  settle(now = Date.now()) {
    const t = Math.max(0, now - this.at) / MIN;
    this.mood *= 0.5 ** (t / 25);
    this.tilt *= 0.5 ** (t / 9);
    this.confidence = 0.5 + (this.confidence - 0.5) * 0.5 ** (t / 40);
    for (const k of Object.keys(this.feelings)) {
      this.feelings[k] *= 0.5 ** (t / (60 * 24 * 7));
      if (Math.abs(this.feelings[k]) < 0.02) delete this.feelings[k];
    }
    this.at = now;
    return this;
  }

  lasting(who) { return this.persona.friends[who] ?? this.persona.grudges[who] ?? 0; }
  feeling(who) { return clamp(this.lasting(who) + (this.feelings[who] ?? 0), -1, 1); }
  shift(who, by) { this.feelings[who] = clamp((this.feelings[who] ?? 0) + by, -0.8, 0.8); }

  // net is what the bot won or lost, counted in big blinds. winner is who took the pot.
  afterHand({ net, winner, badBeat, now = Date.now() }) {
    this.settle(now);
    const size = clamp(Math.abs(net) / 60, 0, 1);
    if (net > 0) {
      this.mood = clamp(this.mood + 0.1 + 0.5 * size, -1, 1);
      this.confidence = clamp(this.confidence + 0.05 + 0.2 * size, 0, 1);
      this.tilt *= 1 - 0.4 * size;
      this.run = this.run > 0 ? this.run + 1 : 1;
    } else if (net < -1) {
      this.mood = clamp(this.mood - 0.05 - 0.45 * size, -1, 1);
      this.confidence = clamp(this.confidence - 0.15 * size, 0, 1);
      this.tilt = clamp(this.tilt + this.persona.temper * (0.5 * size + (badBeat ? 0.45 : 0)), 0, 1);
      this.run = this.run < 0 ? this.run - 1 : -1;
      if (winner !== undefined && size > 0.3) this.shift(winner, -0.12 * size * (0.5 + this.persona.temper));
    }
  }

  remember(kind, who, big = false, now = Date.now()) {
    this.memories.push({ at: now, kind, who, big });
    if (this.memories.length > 14) this.memories.splice(this.memories.findIndex((m) => !m.big) === -1 ? 0 : this.memories.findIndex((m) => !m.big), 1);
  }

  describe() {
    const words = [];
    if (this.tilt > 0.6) words.push('steaming'); else if (this.tilt > 0.3) words.push('irritated');
    if (this.mood > 0.5) words.push('delighted'); else if (this.mood > 0.15) words.push('cheerful');
    else if (this.mood < -0.5) words.push('gloomy'); else if (this.mood < -0.15) words.push('a bit down');
    if (this.confidence > 0.75) words.push('very sure of yourself'); else if (this.confidence < 0.3) words.push('doubting yourself');
    if (this.run >= 3) words.push(`on a run of ${this.run} pots won`); else if (this.run <= -4) words.push('without a pot for a while');
    return words.join(', ') || 'relaxed';
  }

  save() {
    const { mood, tilt, confidence, run, feelings, memories, at } = this;
    q('INSERT INTO bot_minds VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET state = excluded.state, at = excluded.at')
      .run(this.name, JSON.stringify({ mood, tilt, confidence, run, feelings, memories, at }), Date.now());
  }
  static load(name) {
    const mind = new Mind(name);
    const row = q('SELECT state FROM bot_minds WHERE bot = ?').get(name);
    if (row) try { Object.assign(mind, JSON.parse(row.state)); } catch { /* start fresh */ }
    return mind;
  }
}

const minds = new Map();
// The same character sits at every table, so all rooms share one mind per bot.
export function mindOf(name) {
  if (!minds.has(name)) minds.set(name, Mind.load(name));
  return minds.get(name);
}

// ----- fingerprints -----
// A line is cut into words and pairs of words, and boiled down to 64 numbers. Two
// lines that share most of their words share most of the numbers.

const SIZE = 64;
const simplify = (text) => text.toLowerCase().normalize('NFKD').replace(/['’]/g, '').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/(.)\1{2,}/gu, '$1$1').split(/\s+/).filter(Boolean);
export function pieces(text) {
  const words = simplify(text), out = new Set(words);
  for (let i = 1; i < words.length; i++) out.add(`${words[i - 1]} ${words[i]}`);
  return out;
}
function hash(text, seed) {
  let h = seed;
  for (let i = 0; i < text.length; i++) { h = Math.imul(h ^ text.charCodeAt(i), 0x01000193); h ^= h >>> 15; }
  return Math.imul(h ^ (h >>> 13), 0x5bd1e995) >>> 0;
}
export function fingerprint(text) {
  const out = new Uint32Array(SIZE).fill(0xffffffff);
  for (const piece of pieces(text)) for (let i = 0; i < SIZE; i++) out[i] = Math.min(out[i], hash(piece, 0x811c9dc5 ^ Math.imul(i + 1, 0x9e3779b1)));
  return out;
}
export const alike = (a, b) => { let same = 0; for (let i = 0; i < SIZE; i++) if (a[i] === b[i]) same++; return same / SIZE; };

export class Lines {
  constructor({ stored = true, keep = 3000 } = {}) {
    this.stored = stored; this.keep = keep; this.list = [];
    if (stored) this.list = q('SELECT bot, print FROM bot_lines ORDER BY id DESC LIMIT ?').all(keep).reverse()
      .map((r) => ({ bot: r.bot, print: new Uint32Array(new Uint8Array(r.print).buffer) }));
  }
  // Nobody may come close to a line that any bot said before.
  repeats(print) { return this.list.some((l) => l.print.length === SIZE && alike(l.print, print) >= 0.38); }
  add(bot, print) {
    this.list.push({ bot, print });
    if (this.list.length > this.keep) this.list.shift();
    if (!this.stored) return;
    q('INSERT INTO bot_lines (bot, print, at) VALUES (?, ?, ?)').run(bot, new Uint8Array(print.buffer), Date.now());
    if (Math.random() < 0.02) q('DELETE FROM bot_lines WHERE id <= (SELECT MAX(id) FROM bot_lines) - ?').run(this.keep);
  }
}
