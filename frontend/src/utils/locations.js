import api from '../services/api';

/**
 * City lists for the booking forms, from
 * GET /api/lookups/cities?country=XX.
 * Each list is fetched once per page load and shared by every picker.
 */
const citiesPromises = new Map();

export function fetchCities(countryCode) {
  const code = (countryCode || '').toUpperCase();
  if (!code) return Promise.resolve([]);
  if (!citiesPromises.has(code)) {
    citiesPromises.set(code, api.get('/lookups/cities', { params: { country: code } })
      .then((res) => {
        const cities = res.data.cities || [];
        // When two cities share a name (e.g. Aurangabad in Bihar and in
        // Maharashtra) the state is added to the saved value so the
        // booking isn't ambiguous.
        const counts = new Map();
        cities.forEach((c) => counts.set(c.name, (counts.get(c.name) || 0) + 1));
        return cities.map((c) => ({
          ...c,
          value: counts.get(c.name) > 1 && c.state ? `${c.name} (${c.state})` : c.name
        }));
      })
      .catch((err) => { citiesPromises.delete(code); throw err; }));
  }
  return citiesPromises.get(code);
}

/** Lowercase, accents removed — "Sāvli" matches "savli". */
export function normalizeForSearch(text) {
  return (text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}
