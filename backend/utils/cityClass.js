/**
 * City classes from Annexure-HRM/23/5-A, note 3:
 * "Mumbai, Kolkata, Delhi, Chennai and Bangalore shall be treated as
 * 'A' Class city and rest shall be treated as 'B' Class."
 * Common alternative spellings are included so a city picked from the
 * city list ("Bengaluru", "New Delhi", "Bombay") still lands in A.
 */
const CLASS_A_CITIES = Object.freeze([
  'mumbai', 'bombay', 'navi mumbai',
  'kolkata', 'calcutta',
  'delhi', 'new delhi',
  'chennai', 'madras',
  'bangalore', 'bengaluru'
]);

/** "City 'A'", "class a", "A" -> "A"; "B"/"City B" -> "B"; anything else trimmed as-is. */
function normalizeCityClass(value) {
  const v = String(value ?? '').trim();
  const m = v.match(/^(?:city|class)?\s*['"]?\s*([AB])\s*['"]?\s*(?:class|city)?$/i);
  return m ? m[1].toUpperCase() : v;
}

/** City name (as stored on a hotel/journey) -> 'A' or 'B'. */
function getCityClass(city) {
  const name = String(city || '').split(',')[0].trim().toLowerCase();
  if (!name) return null;
  return CLASS_A_CITIES.includes(name) ? 'A' : 'B';
}

module.exports = { CLASS_A_CITIES, normalizeCityClass, getCityClass };
