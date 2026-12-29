// Changes a staff login's password in the live database:
//   npm run set-password            (add "-- --test" for the test database)
// The password is typed here and not shown, saved or logged.
const path = require('node:path');
const readline = require('node:readline');

const testDatabase = process.argv.includes('--test');
process.env.DB_NAME = testDatabase ? 'food_politics_dev' : 'postgres';
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });

const adminModel = require('../src/models/adminModel');
const { passwordProblem, setPassword } = require('../src/utils/staffPassword');

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true, historySize: 0 });
    rl.on('SIGINT', () => {
      console.log('\nStopped. Nothing was changed.');
      process.exit(1);
    });
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) console.log();
      resolve(answer);
    });
    if (hidden) rl._writeToOutput = () => {}; // set after the question is printed
  });
}

async function askNewPassword() {
  for (;;) {
    const password = await ask('New password (it stays hidden): ', { hidden: true });
    const problem = passwordProblem(password);
    if (problem) {
      console.log(problem);
      continue;
    }
    if ((await ask('Type it again: ', { hidden: true })) === password) return password;
    console.log("Those didn't match. Start again.");
  }
}

async function main() {
  const logins = await adminModel.listLogins();
  console.log(`\nStaff logins in the ${testDatabase ? 'TEST' : 'LIVE'} database:`);
  logins.forEach((l, i) => console.log(`  ${i + 1}. ${l.name}   ${l.email}`));
  const login = logins[Number(await ask(`\nWhich one? Type 1 to ${logins.length}, then press Enter: `)) - 1];
  if (!login) throw new Error('That is not in the list. Nothing was changed.');

  console.log(`\nChoosing a new password for ${login.name}. Use at least 10 characters.`);
  await setPassword(login, await askNewPassword());
  console.log(`\nDone. Log in with:\n  Email: ${login.email}\n  Password: the one you just typed`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
