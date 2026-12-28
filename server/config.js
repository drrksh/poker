// Settings you may want to change. Restart the server afterwards.

import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export const config = {
  host: process.env.HOST || '0.0.0.0',
  port: Number(process.env.PORT || 3000),
  dbFile: process.env.DB_FILE || path.join(root, 'data', 'poker.db'),
  publicDir: path.join(root, 'public'),

  startingChips: 10_000,     // every new account gets this many chips
  refillBelow: 1_000,        // a player with fewer chips than this in total...
  refillTo: 5_000,           // ...can ask the house to bring them back to this

  blinds: [[5, 10], [10, 20], [25, 50], [50, 100], [100, 200], [250, 500]],
  turnTimes: [15, 30, 45, 60],  // seconds to act
  minBuyIn: 20,              // buy-in limits, counted in big blinds
  maxBuyIn: 200,

  botBuyIn: 100,             // big blinds a bot brings, and goes back to when it runs low
  botThinkMs: 1200,          // longest a bot thinks about one hard decision

  awayMinutes: 5,            // stand a player up after being disconnected this long
  brokeMinutes: 5,           // or after sitting with no chips this long
  roomDays: 60,              // forget rooms nobody has opened for this long
  roomsPerUser: 20,
};
