const crypto = require('crypto');
const {
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  BLOCKED_PASSWORD_WORDS,
  MIN_IDENTITY_TOKEN_LENGTH,
  TEMP_PASSWORD_LENGTH,
  TEMP_PASSWORD_SETS
} = require('./passwordConstants');

// Labels match the live checklist on the screen
// (frontend/src/utils/passwordRules.js) word for word.
const IDENTITY_RULE = 'Does not contain your name, email ID, employee code, mobile number or "Rubamin"';

const CHARACTER_RULES = [
  {
    label: `${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters`,
    test: (p) => p.length >= PASSWORD_MIN_LENGTH && p.length <= PASSWORD_MAX_LENGTH
  },
  { label: 'An upper-case letter', test: (p) => /[A-Z]/.test(p) },
  { label: 'A lower-case letter', test: (p) => /[a-z]/.test(p) },
  { label: 'A number', test: (p) => /[0-9]/.test(p) },
  { label: 'A special character', test: (p) => /[^A-Za-z0-9\s]/.test(p) },
  { label: 'No spaces', test: (p) => !/\s/.test(p) }
];

/**
 * Parts of the account identifier, lower-cased, that a password must not
 * contain: name parts (user name), the email ID (part before "@"), the
 * employee code (login ID), the mobile number, plus the blocked words
 * ("rubamin").
 */
function identityTokens({ name, email, employeeCode, mobile }) {
  const nameParts = String(name || '').toLowerCase().split(/[^\p{L}\p{N}]+/u);
  const emailId = String(email || '').toLowerCase().split('@')[0];
  const code = String(employeeCode || '').toLowerCase().trim();
  const mobileDigits = String(mobile || '').replace(/\D/g, '');
  return [...nameParts, emailId, code, mobileDigits]
    .filter((token) => token.length >= MIN_IDENTITY_TOKEN_LENGTH)
    .concat(BLOCKED_PASSWORD_WORDS);
}

/**
 * Returns the label of every rule the password breaks (empty = valid).
 * Reuse of the current / a recent password is checked separately in
 * passwordService.js because it needs the database.
 */
function findPasswordProblems(password, identity) {
  const value = String(password || '');
  const problems = CHARACTER_RULES.filter((rule) => !rule.test(value)).map((rule) => rule.label);
  const lowered = value.toLowerCase();
  if (identityTokens(identity || {}).some((token) => lowered.includes(token))) {
    problems.push(IDENTITY_RULE);
  }
  return problems;
}

function pickRandom(characters) {
  return characters[crypto.randomInt(characters.length)];
}

function shuffle(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/**
 * Random temporary password: TEMP_PASSWORD_LENGTH characters with at
 * least one upper-case letter, lower-case letter, number and special
 * character, and no look-alike characters.
 */
function generateTempPassword() {
  const sets = Object.values(TEMP_PASSWORD_SETS);
  const allCharacters = sets.join('');
  const characters = sets.map(pickRandom);
  while (characters.length < TEMP_PASSWORD_LENGTH) {
    characters.push(pickRandom(allCharacters));
  }
  return shuffle(characters).join('');
}

module.exports = { findPasswordProblems, generateTempPassword };
