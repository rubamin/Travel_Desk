const { State, City } = require('country-state-city');

/**
 * City reference lists for the booking forms (every city of a
 * country, e.g. India for Car, Train and Domestic Flight).
 * Data comes from the `country-state-city` package (~150k cities,
 * ~4,200 for India), loaded once per country and cached in memory.
 */

// Common names travellers use that the dataset spells differently or
// lists under an older name — added so they can be found by either.
const EXTRA_INDIA_CITIES = [
  { name: 'Bangalore', state: 'Karnataka' },
  { name: 'Gurugram', state: 'Haryana' },
  { name: 'Prayagraj', state: 'Uttar Pradesh' },
  { name: 'Mysuru', state: 'Karnataka' },
  { name: 'Mangaluru', state: 'Karnataka' },
  { name: 'Belagavi', state: 'Karnataka' },
  { name: 'Kalaburagi', state: 'Karnataka' },
  { name: 'Thiruvananthapuram', state: 'Kerala' },
  { name: 'Kochi', state: 'Kerala' },
  { name: 'Puducherry', state: 'Puducherry' }
];

const citiesCache = new Map();

/**
 * @param {string} countryCode ISO-2, e.g. 'IN', 'AE'
 * @returns {{name: string, state: string}[]} sorted by name, unique per name+state
 */
function getCities(countryCode) {
  const code = String(countryCode || '').toUpperCase();
  if (!code) return [];
  if (citiesCache.has(code)) return citiesCache.get(code);

  const stateNames = new Map(State.getStatesOfCountry(code).map((s) => [s.isoCode, s.name]));
  const seen = new Set();
  const list = [];
  const add = (name, state) => {
    const key = `${name.toLowerCase()}|${(state || '').toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    list.push({ name, state: state || '' });
  };

  (City.getCitiesOfCountry(code) || []).forEach((c) => add(c.name, stateNames.get(c.stateCode)));
  if (code === 'IN') EXTRA_INDIA_CITIES.forEach((c) => add(c.name, c.state));

  // Countries with no city data (a few small territories): fall back
  // to the state/province list so the dropdown is never empty.
  if (list.length === 0) {
    stateNames.forEach((name) => add(name, ''));
  }

  list.sort((a, b) => a.name.localeCompare(b.name) || a.state.localeCompare(b.state));
  citiesCache.set(code, list);
  return list;
}

module.exports = { getCities };
