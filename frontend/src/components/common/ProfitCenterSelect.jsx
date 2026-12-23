import React, { useEffect, useState } from 'react';
import api from '../../services/api';

// One request per page load, shared by every dropdown on the page.
let cachedRequest = null;
function loadProfitCenters() {
  if (!cachedRequest) {
    cachedRequest = api.get('/lookups/profit-centers')
      .then((res) => ({ list: res.data.profitCenters || [], names: res.data.names || {} }))
      .catch((err) => {
        cachedRequest = null; // allow a retry next time
        throw err;
      });
  }
  return cachedRequest;
}

/** Call after Org Master changes so the next dropdown re-fetches. */
export function refreshProfitCenters() {
  cachedRequest = null;
}

/** "1001 - Metal" (Profit Center Name from Org Master), or just the code. */
export const profitCenterLabel = (code, names) => (code && names && names[code] ? `${code} - ${names[code]}` : (code || ''));

/** { [code]: name } from Org Master, for showing a picked profit center with its name. */
export function useProfitCenterNames() {
  const [names, setNames] = useState({});
  useEffect(() => {
    let active = true;
    loadProfitCenters().then((data) => { if (active) setNames(data.names); }).catch(() => {});
    return () => { active = false; };
  }, []);
  return names;
}

/**
 * Profit Center dropdown fed from Org Master (GET /api/lookups/profit-centers),
 * each shown as "code - Profit Center Name"; the value stays the code.
 * onChange gets a normal <select> change event, so `handleChange(e)`
 * works as-is. includeAll adds the 'ALL' wildcard (Admin / HR mapping).
 * A saved value that's no longer in Org Master is still shown, flagged,
 * so editing an old record never silently blanks it.
 */
const ProfitCenterSelect = ({ name = 'profit_center', value, onChange, required = false, disabled = false, includeAll = false, id }) => {
  const [options, setOptions] = useState([]);
  const [names, setNames] = useState({});
  const [loadError, setLoadError] = useState('');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    loadProfitCenters()
      .then((data) => { if (active) { setOptions(data.list); setNames(data.names); setLoaded(true); } })
      .catch(() => { if (active) setLoadError('Could not load profit centers from Org Master.'); });
    return () => { active = false; };
  }, []);

  const isLegacy = value && value !== 'ALL' && options.length > 0 && !options.includes(value);

  return (
    <>
      <select
        id={id}
        className={`form-select ${isLegacy ? 'is-invalid' : ''}`}
        name={name}
        value={value || ''}
        onChange={onChange}
        required={required}
        disabled={disabled}
      >
        <option value="">Select profit center</option>
        {includeAll && <option value="ALL">ALL (any profit center)</option>}
        {isLegacy && <option value={value}>{value} (not in Org Master)</option>}
        {options.map((pc) => <option key={pc} value={pc}>{profitCenterLabel(pc, names)}</option>)}
      </select>
      {isLegacy && <div className="invalid-feedback d-block">This profit center isn't in Org Master any more. Pick one from the list.</div>}
      {loadError && <div className="text-danger small mt-1">{loadError}</div>}
      {loaded && options.length === 0 && (
        <div className="form-text">No profit centers yet. The Main Admin can add them in Org Master.</div>
      )}
    </>
  );
};

export default ProfitCenterSelect;
