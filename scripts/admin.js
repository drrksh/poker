// Small jobs for whoever runs the server:
//   npm run admin -- users
//   npm run admin -- password "Name" newpassword
//   npm run admin -- chips "Name" 5000
//   npm run admin -- audit             checks every wallet against its log

import { db, findUser, giveChips, setPassword } from '../server/db.js';

const [job, name, value] = process.argv.slice(2);
if (job === 'users') {
  console.table(db.prepare('SELECT name, wallet, winnings, hands, hands_won, biggest_pot, refills FROM users WHERE NOT is_bot ORDER BY winnings DESC').all());
} else if (job === 'password' && name && value?.length >= 6) {
  console.log(await setPassword(name, value) ? `${name} has a new password and was signed out everywhere.` : `There is no player called ${name}.`);
} else if (job === 'chips' && name && Number.isSafeInteger(Number(value))) {
  const user = findUser(name);
  if (!user) console.log(`There is no player called ${name}.`);
  else { giveChips(user.id, Number(value), 'admin'); console.log(`${user.name} now has ${findUser(name).wallet} chips in the wallet.`); }
} else if (job === 'audit') {
  // Every wallet should be exactly the sum of its log, and nobody may own less than nothing.
  const off = db.prepare(`SELECT u.name, u.wallet, COALESCE(SUM(l.amount), 0) AS log FROM users u LEFT JOIN wallet_log l ON l.user_id = u.id
    WHERE NOT u.is_bot GROUP BY u.id HAVING u.wallet <> log`).all();
  const has = (t) => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  const sums = db.prepare(`SELECT CASE WHEN reason LIKE 'shop %' THEN 'spent in the shop' WHEN reason LIKE 'buy %' OR reason LIKE 'sell %' THEN 'market, in and out'
    ELSE reason END AS what, COUNT(*) AS times, SUM(amount) AS chips FROM wallet_log l JOIN users u ON u.id = l.user_id WHERE NOT u.is_bot GROUP BY what ORDER BY ABS(SUM(amount)) DESC`).all();
  console.table(sums);
  if (has('house_days')) { console.log('Won from the bots, last 7 days (user 0 is everybody):'); console.table(db.prepare('SELECT day, big_blind, won FROM house_days WHERE user_id = 0 ORDER BY day DESC, big_blind LIMIT 20').all()); }
  if (off.length) { console.log('These wallets do not match their log:'); console.table(off); process.exitCode = 1; } else console.log('Every wallet matches its log.');
} else {
  console.log('Use one of these:\n  npm run admin -- users\n  npm run admin -- password "Name" newpassword   (6 characters or more)\n  npm run admin -- chips "Name" 5000\n  npm run admin -- audit');
}
