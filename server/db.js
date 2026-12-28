// Everything that has to survive a restart lives in one SQLite file:
// accounts, wallets, rooms, and the result of every hand for every player.

import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomInt, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

const scryptAsync = promisify(scrypt);
mkdirSync(path.dirname(config.dbFile), { recursive: true });
export const db = new DatabaseSync(config.dbFile);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS users (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
    pass_hash   TEXT NOT NULL,
    color       INTEGER NOT NULL DEFAULT 0,
    wallet      INTEGER NOT NULL CHECK (wallet >= 0),
    created_at  INTEGER NOT NULL,
    -- running totals, updated after every hand
    winnings    INTEGER NOT NULL DEFAULT 0,
    hands       INTEGER NOT NULL DEFAULT 0,
    hands_won   INTEGER NOT NULL DEFAULT 0,
    biggest_pot INTEGER NOT NULL DEFAULT 0,
    refills     INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS rooms (
    code        TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    host_id     INTEGER NOT NULL REFERENCES users(id),
    small_blind INTEGER NOT NULL,
    big_blind   INTEGER NOT NULL,
    max_seats   INTEGER NOT NULL,
    turn_time   INTEGER NOT NULL,
    hand_no     INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL,
    used_at     INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS room_visits (
    room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    user_id   INTEGER NOT NULL REFERENCES users(id),
    at        INTEGER NOT NULL,
    PRIMARY KEY (room_code, user_id)
  );
  -- Chips that are on a table right now. They go back to the wallet when the
  -- player stands up, or at the next start if the server was stopped.
  CREATE TABLE IF NOT EXISTS table_chips (
    room_code TEXT NOT NULL,
    user_id   INTEGER NOT NULL REFERENCES users(id),
    chips     INTEGER NOT NULL CHECK (chips >= 0),
    PRIMARY KEY (room_code, user_id)
  );
  CREATE TABLE IF NOT EXISTS hands (
    id        INTEGER PRIMARY KEY,
    room_code TEXT NOT NULL,
    room_name TEXT NOT NULL,
    hand_no   INTEGER NOT NULL,
    board     TEXT NOT NULL,
    pot       INTEGER NOT NULL,
    ended_at  INTEGER NOT NULL
  );
  -- One row per player per hand. net is what the player won or lost.
  CREATE TABLE IF NOT EXISTS hand_results (
    hand_id   INTEGER NOT NULL REFERENCES hands(id) ON DELETE CASCADE,
    user_id   INTEGER NOT NULL REFERENCES users(id),
    cards     TEXT NOT NULL,
    hand_name TEXT,
    won       INTEGER NOT NULL,
    net       INTEGER NOT NULL,
    PRIMARY KEY (hand_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS hand_results_user ON hand_results(user_id, hand_id DESC);
  -- Every change to a wallet, so a balance can always be explained.
  CREATE TABLE IF NOT EXISTS wallet_log (
    id        INTEGER PRIMARY KEY,
    user_id   INTEGER NOT NULL REFERENCES users(id),
    reason    TEXT NOT NULL,
    amount    INTEGER NOT NULL,
    room_code TEXT,
    at        INTEGER NOT NULL
  );
`);

// Databases made before bots existed do not have this column yet.
if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'is_bot')) {
  db.exec('ALTER TABLE users ADD COLUMN is_bot INTEGER NOT NULL DEFAULT 0');
}

const cache = new Map();
const q = (sql) => {
  if (!cache.has(sql)) cache.set(sql, db.prepare(sql));
  return cache.get(sql);
};

export function transaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// ----- passwords and sessions -----

async function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const key = await scryptAsync(password.normalize('NFKC'), salt, 32);
  return `${salt}:${key.toString('hex')}`;
}
const decoyHash = await hashPassword(randomBytes(12).toString('hex'));

export async function checkLogin(name, password) {
  const user = q('SELECT * FROM users WHERE name = ?').get(name);
  // Hash even when the name is unknown, so timing does not reveal which names exist.
  const stored = user ? user.pass_hash : decoyHash;
  const again = await hashPassword(password, stored.split(':')[0]);
  const same = timingSafeEqual(Buffer.from(again), Buffer.from(stored));
  return user && same ? user : null;
}

export async function createUser(name, password) {
  const hash = await hashPassword(password);
  return transaction(() => {
    if (q('SELECT 1 FROM users WHERE name = ?').get(name)) return null;
    const { lastInsertRowid: id } = q('INSERT INTO users (name, pass_hash, color, wallet, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(name, hash, randomInt(10), config.startingChips, Date.now());
    log(id, 'welcome', config.startingChips);
    return getUser(id);
  });
}

export async function setPassword(name, password) {
  const user = q('SELECT id FROM users WHERE name = ?').get(name);
  if (!user) return false;
  q('UPDATE users SET pass_hash = ? WHERE id = ?').run(await hashPassword(password), user.id);
  q('DELETE FROM sessions WHERE user_id = ?').run(user.id);
  return true;
}

const SESSION_MS = 60 * 24 * 3600 * 1000;
const hashToken = (token) => createHash('sha256').update(token).digest('hex');

export function createSession(userId) {
  const token = randomBytes(32).toString('base64url');
  q('INSERT INTO sessions VALUES (?, ?, ?)').run(hashToken(token), userId, Date.now() + SESSION_MS);
  return { token, maxAge: SESSION_MS / 1000 };
}
export function sessionUser(token) {
  if (!token) return null;
  return q(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = ? AND s.expires_at > ?`).get(hashToken(token), Date.now()) ?? null;
}
export const endSession = (token) => q('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));

// ----- users and wallets -----

export const getUser = (id) => q('SELECT * FROM users WHERE id = ?').get(id);
export const findUser = (name) => q('SELECT * FROM users WHERE name = ?').get(name);
export const setColor = (id, color) => q('UPDATE users SET color = ? WHERE id = ?').run(color, id);

function log(userId, reason, amount, room = null) {
  q('INSERT INTO wallet_log (user_id, reason, amount, room_code, at) VALUES (?, ?, ?, ?, ?)').run(userId, reason, amount, room, Date.now());
}
export const chipsOnTables = (id) => q('SELECT COALESCE(SUM(chips), 0) AS n FROM table_chips WHERE user_id = ?').get(id).n;

export function giveChips(id, amount, reason) {
  transaction(() => {
    q('UPDATE users SET wallet = MAX(0, wallet + ?) WHERE id = ?').run(amount, id);
    log(id, reason, amount);
  });
}

// Tops a broke player up again. Returns the number of chips given, or 0.
export function refill(id) {
  return transaction(() => {
    const total = getUser(id).wallet + chipsOnTables(id);
    if (total >= config.refillBelow) return 0;
    const amount = config.refillTo - total;
    q('UPDATE users SET wallet = wallet + ?, refills = refills + 1 WHERE id = ?').run(amount, id);
    log(id, 'refill', amount);
    return amount;
  });
}

// ----- chips moving between the wallet and a table -----

// Moves chips onto a table. Returns false when the wallet is too small.
export function buyIn(userId, room, amount) {
  return transaction(() => {
    const { changes } = q('UPDATE users SET wallet = wallet - ? WHERE id = ? AND wallet >= ?').run(amount, userId, amount);
    if (!changes) return false;
    q(`INSERT INTO table_chips VALUES (?, ?, ?)
       ON CONFLICT (room_code, user_id) DO UPDATE SET chips = chips + excluded.chips`).run(room, userId, amount);
    log(userId, 'buy-in', -amount, room);
    return true;
  });
}

// Bots have an account like everyone else, so their hands are recorded too. The
// name starts with a sign that people can not use, and no password ever matches.
export function botUser(name) {
  const key = `#${name}`;
  q('INSERT OR IGNORE INTO users (name, pass_hash, color, wallet, created_at, is_bot) VALUES (?, ?, 0, 0, ?, 1)').run(key, decoyHash, Date.now());
  return findUser(key);
}
// The house pays for its bots whenever their own wallet is short.
export function botBuyIn(id, room, amount) {
  const missing = amount - getUser(id).wallet;
  if (missing > 0) giveChips(id, missing, 'house');
  return buyIn(id, room, amount);
}

function cashOutInside(userId, room, chips) {
  q('DELETE FROM table_chips WHERE room_code = ? AND user_id = ?').run(room, userId);
  if (chips > 0) {
    q('UPDATE users SET wallet = wallet + ? WHERE id = ?').run(chips, userId);
    log(userId, 'cash-out', chips, room);
  }
}
export const cashOut = (userId, room, chips) => transaction(() => cashOutInside(userId, room, chips));

// Called once at start-up. If the server stopped in the middle of a hand, that
// hand does not count and everyone gets back what they had before it.
export function returnTableChips() {
  transaction(() => {
    for (const row of q('SELECT * FROM table_chips').all()) cashOutInside(row.user_id, row.room_code, row.chips);
    q('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
    q('DELETE FROM rooms WHERE used_at < ?').run(Date.now() - config.roomDays * 86400_000);
  });
}

// ----- results -----

export function saveHand({ room, handNo, board, pot, players }) {
  transaction(() => {
    const { lastInsertRowid: handId } = q('INSERT INTO hands (room_code, room_name, hand_no, board, pot, ended_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(room.code, room.name, handNo, board, pot, Date.now());
    for (const p of players) {
      q('INSERT INTO hand_results VALUES (?, ?, ?, ?, ?, ?)').run(handId, p.id, p.cards, p.hand, p.won, p.net);
      q(`UPDATE users SET winnings = winnings + ?, hands = hands + 1, hands_won = hands_won + ?,
         biggest_pot = MAX(biggest_pot, ?) WHERE id = ?`).run(p.net, p.won > 0 ? 1 : 0, p.won, p.id);
      q('UPDATE table_chips SET chips = ? WHERE room_code = ? AND user_id = ?').run(p.chips, room.code, p.id);
    }
    q('UPDATE rooms SET hand_no = ?, used_at = ? WHERE code = ?').run(handNo, Date.now(), room.code);
  });
}

export const leaderboard = () => q(`
  SELECT id, name, color, winnings, hands, hands_won AS handsWon, biggest_pot AS biggestPot, refills
  FROM users WHERE hands > 0 AND NOT is_bot ORDER BY winnings DESC, hands DESC LIMIT 100`).all();

export const recentHands = (userId, limit = 30) => q(`
  SELECT h.id, h.room_code AS code, h.room_name AS room, h.hand_no AS handNo, h.board, h.pot, h.ended_at AS at,
         r.cards, r.hand_name AS hand, r.won, r.net
  FROM hand_results r JOIN hands h ON h.id = r.hand_id
  WHERE r.user_id = ? ORDER BY h.id DESC LIMIT ?`).all(userId, limit);

// ----- rooms -----

const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no O/0, I/1/L mix-ups

export function createRoom(hostId, { name, smallBlind, bigBlind, maxSeats, turnTime }) {
  let code;
  do code = Array.from({ length: 6 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
  while (getRoom(code));
  const now = Date.now();
  q('INSERT INTO rooms (code, name, host_id, small_blind, big_blind, max_seats, turn_time, created_at, used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(code, name, hostId, smallBlind, bigBlind, maxSeats, turnTime, now, now);
  visitRoom(code, hostId);
  return getRoom(code);
}
export const getRoom = (code) => q('SELECT * FROM rooms WHERE code = ?').get(code) ?? null;
export const countRooms = (hostId) => q('SELECT COUNT(*) AS n FROM rooms WHERE host_id = ?').get(hostId).n;
export const deleteRoom = (code) => q('DELETE FROM rooms WHERE code = ?').run(code);
export const updateRoom = (code, r) => q('UPDATE rooms SET small_blind = ?, big_blind = ?, turn_time = ? WHERE code = ?')
  .run(r.smallBlind, r.bigBlind, r.turnTime, code);
export function visitRoom(code, userId) {
  const now = Date.now();
  q('INSERT INTO room_visits VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET at = excluded.at').run(code, userId, now);
  q('UPDATE rooms SET used_at = ? WHERE code = ?').run(now, code);
}
export const forgetRoom = (code, userId) => q('DELETE FROM room_visits WHERE room_code = ? AND user_id = ?').run(code, userId);
export const roomsFor = (userId) => q(`
  SELECT r.*, h.name AS host_name FROM room_visits v
  JOIN rooms r ON r.code = v.room_code JOIN users h ON h.id = r.host_id
  WHERE v.user_id = ? ORDER BY v.at DESC LIMIT 30`).all(userId);
