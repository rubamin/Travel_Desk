// ==========================================================
// Lets the Main Admin set their own password from the server, e.g.
// before SMTP works and the emailed temporary password can't arrive.
// The password is typed twice (hidden) and must meet the normal rules.
//
// Usage (from the backend folder):
//   node scripts/setAdminPassword.js admin@company.com
// ==========================================================
const path = require('path');
const readline = require('readline');
const { Writable } = require('stream');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { closeDB } = require('../config/db');
const { ROLES } = require('../utils/rbac');
const { recordAudit } = require('../utils/auditLog');
const { withTransaction } = require('../utils/transaction');
const { AUTH_AUDIT_ACTIONS } = require('../utils/passwordConstants');
const {
  findAccountByEmail,
  findNewPasswordProblems,
  describePasswordProblems,
  replacePassword
} = require('../utils/passwordService');

const MAIN_ADMIN_ROLES = [ROLES.MAIN_ADMIN, 'Main Admin'];

function askHidden(question) {
  process.stdout.write(question);
  const silentOutput = new Writable({ write: (chunk, encoding, callback) => callback() });
  const prompt = readline.createInterface({ input: process.stdin, output: silentOutput, terminal: true });

  return new Promise((resolve) => {
    prompt.question('', (answer) => {
      prompt.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function findMainAdmin(email) {
  const account = await findAccountByEmail(email);
  if (!account || !account.is_active) {
    throw new Error(`No active employee with the email ${email}.`);
  }
  if (!MAIN_ADMIN_ROLES.includes(String(account.role).trim())) {
    throw new Error('This script is only for the Main Admin account. Other users get their password by email.');
  }
  return account;
}

async function readNewPassword(account) {
  const password = await askHidden('New password: ');
  const repeated = await askHidden('Repeat new password: ');
  if (password !== repeated) {
    throw new Error('The two passwords do not match. Nothing was changed.');
  }

  const problems = await findNewPasswordProblems(account, password);
  if (problems.length > 0) {
    throw new Error(`${describePasswordProblems(problems)} Nothing was changed.`);
  }
  return password;
}

async function main() {
  const email = process.argv[2];
  if (!email) {
    throw new Error('Usage: node scripts/setAdminPassword.js <official email>');
  }

  const account = await findMainAdmin(email);
  const password = await readNewPassword(account);

  await withTransaction(async (tx) => {
    await replacePassword(tx, { account, newPassword: password, mustChange: false });
    await recordAudit(null, account.id, AUTH_AUDIT_ACTIONS.PASSWORD_SET_BY_SCRIPT, null, null, tx);
  });

  console.log(`Password set for ${account.official_email}. Sign in with it now.`);
}

main()
  .then(() => 0, (error) => {
    console.error(error.message);
    return 1;
  })
  .then(async (exitCode) => {
    await closeDB();
    process.exit(exitCode);
  });
