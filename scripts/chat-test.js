// Lets the bots talk through many made-up hands and counts how often they repeat
// themselves.
//   node scripts/chat-test.js 1000            with a stand-in that repeats itself on purpose
//   node scripts/chat-test.js 100 --real      with the real service (needs a key, uses the
//                                             free allowance and waits when it runs out)
// Results of --real are kept in chat-test.json next to the database, so it can be
// stopped and continued another day.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// The key may be in side-pot.env next to the real database. Everything else happens in
// a scratch database, so this never touches the accounts.
const home = process.env.DB_FILE ? path.dirname(process.env.DB_FILE) : process.cwd();
try { process.loadEnvFile(path.join(home, 'side-pot.env')); } catch { /* no such file */ }
process.env.DB_FILE = path.join(tmpdir(), 'side-pot-chat-test', 'poker.db');
const { BotChat } = await import('../server/botchat.js');
const { Mind, Lines, pieces } = await import('../server/mind.js');
const { Writer } = await import('../server/llm.js');
const { PERSONAS } = await import('../server/personas.js');

const WANT = Number(process.argv[2] ?? 1000), REAL = process.argv.includes('--real'), FILE = path.join(home, 'chat-test.json');
const rnd = Math.random, pick = (a) => a[Math.floor(rnd() * a.length)];
const NAMES = Object.keys(PERSONAS);

// The stand-in makes up lines from a few hundred ordinary words, and four times out
// of ten it says one of its last lines again, half of the time with a word changed.
const WORDS = [...new Set(readFileSync(new URL('../public/guide.html', import.meta.url), 'utf8').replace(/<[^>]+>/g, ' ').toLowerCase().match(/[a-z]{3,}/g))];
const LINKS = ['the', 'my', 'and', 'that', 'is', 'you', 'a', 'of', 'for', 'was'];
const fresh = () => Array.from({ length: 4 + Math.floor(rnd() * 8) }, (_, i) => pick(i % 2 ? LINKS : WORDS)).join(' ');
const past = [];
let raw = 0, rawRepeats = 0;
const standIn = {
  on: true, left: () => 1, open: () => [1],
  async write() {
    let text;
    if (past.length && rnd() < 0.4) { text = pick(past.slice(-60)); if (rnd() < 0.5) text = text.replace(/\S+$/, pick(WORDS)); } else text = fresh();
    past.push(text);
    return text;
  },
};

// Judged by the words themselves, with a stricter ruler than the bots use.
const seen = [];
const overlap = (a, b) => { let n = 0; for (const x of a) if (b.has(x)) n++; return n / (a.size + b.size - n); };
const repeat = (text, list) => { const p = pieces(text); return list.some((q) => overlap(p, q) >= 0.5); };
const rawSeen = [];

const saved = REAL && existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : { said: [] };
for (const l of saved.said) seen.push(pieces(l.text));
let clock = Date.now();
const real = REAL ? new Writer() : null;
if (REAL && !real.on) { console.error('Set GROQ_API_KEY or GEMINI_API_KEY first.'); process.exit(1); }
const service = REAL ? real : standIn;
const counted = { get on() { return service.on; }, left: () => service.left(), open: (x) => service.open(x), lanes: service.lanes, async write(...args) {
  while (REAL && !real.open(args[2]?.hasPlayerText).length) await new Promise((r) => setTimeout(r, 5000));
  const text = await service.write(...args);
  if (text) { raw++; if (repeat(text, rawSeen)) rawRepeats++; rawSeen.push(pieces(text)); }
  return text;
} };

const minds = new Map(NAMES.map((n) => [n, new Mind(n, clock)])), lines = new Lines({ stored: false });
const people = [{ id: 1, name: 'Meera', key: 'u1' }, { id: 2, name: 'Sahil', key: 'u2' }];
let seated = NAMES.slice(0, 5), repeats = 0;
const said = saved.said, intents = {}, byBot = {};
const chat = new BotChat({
  bots: () => seated, people: () => people, alias: (id) => `P${id}`, typing() {},
  speak(name, text) {
    if (repeat(text, seen)) { repeats++; saved.repeats = (saved.repeats ?? 0) + 1; }
    seen.push(pieces(text)); said.push({ name, text }); byBot[name] = (byBot[name] ?? 0) + 1;
    if (REAL) { writeFileSync(FILE, JSON.stringify(saved, null, 1)); console.log(`${said.length}. ${name}: ${text}`); }
  },
}, { write: counted, lines, now: () => clock, rnd, wait: async (ms) => { clock += ms; }, mind: (n) => minds.get(n) });
const pickIntent = chat.intentFor.bind(chat);
chat.intentFor = (...a) => { const i = pickIntent(...a); if (i) intents[i] = (intents[i] ?? 0) + 1; return i; };

const KINDS = ['bad beat', 'bust', 'monster', 'big pot', 'big bluff', 'streak', 'steal', 'plain', 'plain', 'plain'];
const SAYS = ['nice one', 'how do you even call that', 'River are you awake', 'who wants chai after this', 'Tilt calm down', 'I need a better chair', 'what is your favourite film Paint', 'ugh', 'last hand for me', 'Deuce does the scooter work yet?'];
let hands = 0, chats = 0;
const talking = async () => { for (let i = 0; i < 40; i++) await null; while (chat.busy) await new Promise((r) => setTimeout(r, REAL ? 50 : 0)); for (let i = 0; i < 40; i++) await null; };
while (said.length < WANT) {
  clock += 20_000 + rnd() * 25_000; hands++;
  if (hands % 40 === 0) seated = [...NAMES].sort(() => rnd() - 0.5).slice(0, 5);
  const all = [...seated.map((n) => ({ name: n, key: n })), ...people], [w, l] = all.sort(() => rnd() - 0.5), kind = pick(KINDS), pot = Math.round(10 + rnd() * 150);
  const row = (p, net) => ({ name: p.name, key: p.key, net });
  chat.hand({ kind, players: [row(w, pot / 2), row(l, -pot / 2)], winners: [row(w, pot / 2)], losers: [row(l, -pot / 2)], facts: `${w.name} won a pot of about ${pot} big blinds. ${l.name} lost about ${pot / 2}. (${kind})` });
  await talking();
  if (rnd() < 0.3) { clock += 4000; chats++; chat.heard(pick(people), pick(SAYS)); await talking(); }
}
const pc = (a, b) => `${((100 * a) / Math.max(1, b)).toFixed(1)}%`;
console.log(`\n${said.length} messages over ${hands} hands and ${chats} lines from players.`);
console.log(`What the ${REAL ? 'model' : 'stand-in'} wrote: ${raw} lines, ${pc(rawRepeats, raw)} close to an earlier one.`);
console.log(`What the table saw: ${pc(REAL ? saved.repeats ?? 0 : repeats, said.length)} close to an earlier one. Turned down by the fingerprint check: ${chat.stats.repeats}.`);
console.log(`Moments the bots let pass in silence: ${chat.stats.silent}. Calls per message shown: ${(chat.stats.asked / Math.max(1, chat.stats.said)).toFixed(2)}.`);
console.log('Reasons to speak:', intents, '\nPer bot:', byBot);
process.exit();
