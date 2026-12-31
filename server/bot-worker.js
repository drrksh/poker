// Runs in its own thread, so that a bot thinking hard never slows the tables.
// Loads the trained strategy and the solver, then answers one question at a time.

import { parentPort } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';

const file = (name) => readFileSync(new URL(`../bots/${name}`, import.meta.url));

const quiet = new Proxy({}, { get: () => () => 0 }); // the solver uses no files and prints nothing
const { instance } = await WebAssembly.instantiate(file('brain.wasm'), { env: { now: () => performance.now() }, wasi_snapshot_preview1: quiet });
const brain = instance.exports;
brain._initialize?.();
{
  const strategy = brotliDecompressSync(file('blueprint.bin.br'));
  const at = brain.alloc(strategy.length);
  new Uint8Array(brain.memory.buffer).set(strategy, at);
  brain.load(at, randomBytes(4).readUInt32LE() / 2 ** 32);
}

const INTS = 86, MAX_STEPS = 200;             // must match bots/src/wasm.c
const steps = brain.alloc((MAX_STEPS + 1) * INTS * 4);
const boardAt = brain.alloc(5);
const TYPES = { fold: 0, check: 1, call: 1, raise: 5 };

function writeState(out, at, s) {
  const seat = (n) => s.players.findIndex((p) => p.seat === n); // -1 when there is none
  const pot = s.players.reduce((sum, p) => sum + p.total, 0);
  out.set([s.players.length, s.street, seat(s.button), seat(s.sbSeat), seat(s.bbSeat), s.bigBlind, pot, s.currentBet,
    s.minRaise, s.raises, s.preflopRaises, seat(s.leader), seat(s.lastAggressor), seat(s.toAct)], at);
  s.players.forEach((p, i) => out.set([p.stack, p.bet, p.total, p.folded, p.allIn, p.acted, p.move], at + 14 + i * 7));
  out[at + 84] = TYPES[s.type] ?? 0;
  out[at + 85] = s.to ?? 0;
}

parentPort.on('message', ({ id, history, now, cards, board, ms, shoves }) => {
  try {
    const past = history.slice(-MAX_STEPS);
    const ints = new Int32Array(brain.memory.buffer, steps, (MAX_STEPS + 1) * INTS); // memory can grow, so look it up each time
    [...past, now].forEach((s, i) => writeState(ints, i * INTS, s));
    new Uint8Array(brain.memory.buffer, boardAt, 5).set(board);
    for (let i = 0; i < 10; i++) brain.set_shoves(i, shoves?.[i] ?? 0);
    const t = performance.now();
    const action = brain.decide(steps, past.length, cards[0], cards[1], boardAt, ms);
    parentPort.postMessage({ id, action, to: brain.raise_amount(), rounds: brain.rounds(), took: performance.now() - t });
  } catch (err) {
    parentPort.postMessage({ id, error: err.message });
  }
});
parentPort.postMessage({ ready: true });
