// Small jobs for whoever runs the server:
//   npm run admin -- users
//   npm run admin -- password "Name" newpassword
//   npm run admin -- chips "Name" 5000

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
} else {
  console.log('Use one of these:\n  npm run admin -- users\n  npm run admin -- password "Name" newpassword   (6 characters or more)\n  npm run admin -- chips "Name" 5000');
}
