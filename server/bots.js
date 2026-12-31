// The bots' side of the server: their names, and the line to the thread that
// does their thinking.

import { Worker } from 'node:worker_threads';
import { config } from './config.js';

export const BOT_NAMES = ['River', 'Gutshot', 'Deuce', 'Kicker', 'Tilt', 'Paint', 'Muck', 'Boat', 'Ante'];

const ACTIONS = ['fold', 'call', 'raise', 'raise', 'raise', 'allin'];
let worker = null;
let nextId = 1;
let restarts = 0;
const waiting = new Map(); // question id -> function that takes the answer

function start() {
  const w = new Worker(new URL('./bot-worker.js', import.meta.url));
  worker = w;
  w.on('message', (msg) => { waiting.get(msg.id)?.(msg); });
  w.on('error', (err) => console.error('Bots:', err));
  w.on('exit', () => {
    if (worker === w) worker = null;
    for (const answer of [...waiting.values()]) answer({ error: 'stopped' });
    restarts++;
  });
  w.unref(); // the thread alone must not keep the program running
}

// Loads the strategy ahead of time, so the first hand does not have to wait.
export function warmUp() { if (!worker && restarts < 20) start(); }

// Picks an action for the player whose turn it is. The question holds the
// player's own two cards and what everybody can see, never anyone else's cards.
export function think(table, shoveShare = () => 0) {
  const p = table.seats[table.toAct];
  const o = table.options(p.seat);
  warmUp();
  // With several tables waiting, everyone gets a little less time.
  const ms = Math.max(120, config.botThinkMs / (1 + waiting.size));
  const now = table.snapshot();
  const shoves = now.players.map((o) => shoveShare(table.seats[o.seat])); // habits everyone at the table has seen
  const question = { id: nextId++, history: table.history, now, cards: p.cards, board: table.board, ms, shoves };
  return new Promise((resolve) => {
    const answer = (msg) => { clearTimeout(timer); waiting.delete(question.id); resolve(toMove(msg, o, table)); };
    const timer = setTimeout(answer, 9000, { error: 'too slow' });
    waiting.set(question.id, answer);
    if (worker) worker.postMessage(question); else answer({ error: 'no worker' });
  });
}

// Turns the answer into something the rules allow, whatever it says.
function toMove(msg, o, { smallBlind }) {
  const calm = o.canCheck ? 'check' : 'call';
  if (msg.error) return { type: o.canCheck ? 'check' : 'fold' };
  const type = ACTIONS[msg.action];
  if (type === 'fold') return { type: o.canCheck ? 'check' : 'fold' };
  if (type === 'call' || !o.canRaise) return { type: calm };
  if (type === 'allin') return { type: 'allin' };
  const neat = msg.to > smallBlind * 8 ? Math.round(msg.to / smallBlind) * smallBlind : msg.to; // people bet round numbers
  return { type: 'raise', amount: Math.max(o.minTo, Math.min(o.maxTo, neat)) };
}
