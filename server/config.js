// Settings you may want to change. Restart the server afterwards.

import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dbFile = process.env.DB_FILE || path.join(root, 'data', 'poker.db');

// Optional settings such as the chat key can live in a file next to the
// database, called side-pot.env. Real environment variables win over the file.
try { process.loadEnvFile(path.join(path.dirname(dbFile), 'side-pot.env')); } catch { /* no such file, which is fine */ }

export const config = {
  host: process.env.HOST || '0.0.0.0',
  port: Number(process.env.PORT || 3000),
  dbFile,
  publicDir: path.join(root, 'public'),

  startingChips: 10_000,     // every new account gets this many chips
  refillBelow: 1_000,        // a player who owns less than this in total (wallet, tables, market)...
  refillTo: 2_000,           // ...can be brought back to this, once a day
  dayOffset: 330,            // minutes ahead of UTC at which a new day starts (330 is India)

  blinds: [[5, 10], [10, 20], [25, 50], [50, 100], [100, 200], [250, 500],
    [625, 1250], [1250, 2500], [2500, 5000]],
  turnTimes: [15, 30, 45, 60],  // seconds to act
  minBuyIn: 20,              // buy-in limits, counted in big blinds
  maxBuyIn: 200,

  botBuyIn: 100,             // big blinds a bot brings, and goes back to when it runs low
  botThinkMs: 1200,          // longest a bot thinks about one hard decision
  highStakes: 1250,          // tables with this big blind or more count as high stakes
  // How much the house lets its bots lose in a day at one size of blinds, counted
  // in big blinds: to one player, and to everybody together. After that the bots
  // go home until tomorrow.
  botLoss: { player: 500, house: 1500 },
  botLossHigh: { player: 250, house: 500 },

  awayMinutes: 5,            // stand a player up after being disconnected this long
  brokeMinutes: 5,           // or after sitting with no chips this long
  roomDays: 60,              // forget rooms nobody has opened for this long
  roomsPerUser: 20,
};
