import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchCities, normalizeForSearch } from '../../utils/locations';

const MAX_RESULTS = 50;

/**
 * Searchable city field. Type a few letters and pick from the matching
 * cities of `countryCode` (every city in that country — ~4,200 for
 * India). If a small town isn't in the list, the typed name is kept as
 * is, with a note.
 *
 * value / onChange work with the plain city string; onChange receives
 * an input-like event ({ target: { name, value } }).
 */
const CityPicker = ({ name, value, onChange, countryCode = 'IN', required = false, disabled = false, placeholder = 'Type to search city' }) => {
  const [cities, setCities] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const wrapperRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    let active = true;
    setCities([]);
    setLoadError('');
    if (!countryCode) return undefined;
    setLoading(true);
    fetchCities(countryCode)
      .then((list) => { if (active) setCities(list); })
      .catch(() => { if (active) setLoadError('Could not load the city list. You can still type the city name.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [countryCode]);

  useEffect(() => {
    const onClickOutside = (e) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  const matches = useMemo(() => {
    const q = normalizeForSearch(value);
    if (!q) return cities.slice(0, MAX_RESULTS);
    const starts = [];
    const wordStarts = [];
    const contains = [];
    for (const c of cities) {
      const n = normalizeForSearch(c.value);
      if (n.startsWith(q)) starts.push(c);
      else if (n.includes(` ${q}`) || n.includes(`(${q}`)) wordStarts.push(c);
      else if (n.includes(q)) contains.push(c);
      if (starts.length >= MAX_RESULTS) break;
    }
    return [...starts, ...wordStarts, ...contains].slice(0, MAX_RESULTS);
  }, [cities, value]);

  const isKnown = useMemo(() => {
    const q = normalizeForSearch(value);
    return !q || cities.some((c) => normalizeForSearch(c.value) === q);
  }, [cities, value]);

  const emit = (next) => onChange?.({ target: { name, value: next, type: 'text' } });

  const choose = (city) => {
    emit(city.value);
    setOpen(false);
  };

  useEffect(() => {
    // keep the highlighted row visible while arrowing through the list
    const el = listRef.current?.children[highlight];
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [highlight]);

  const handleKeyDown = (e) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { setOpen(true); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); setHighlight((h) => Math.min(h + 1, matches.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlight((h) => Math.max(h - 1, 0)); }
    else if (e.key === 'Enter' && open && matches[highlight]) { e.preventDefault(); choose(matches[highlight]); }
    else if (e.key === 'Escape' || e.key === 'Tab') setOpen(false);
  };

  return (
    <div className="position-relative" ref={wrapperRef}>
      <input
        type="text"
        className="form-control"
        name={name}
        value={value || ''}
        onChange={(e) => { emit(e.target.value); setOpen(true); setHighlight(0); }}
        onFocus={() => setOpen(true)}
        onKeyDown={handleKeyDown}
        placeholder={loading ? 'Loading cities...' : placeholder}
        required={required}
        disabled={disabled || !countryCode}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
      />
      {open && !disabled && matches.length > 0 && (
        <ul
          ref={listRef}
          className="dropdown-menu show w-100 shadow-sm"
          style={{ maxHeight: 260, overflowY: 'auto', zIndex: 1050 }}
          role="listbox"
        >
          {matches.map((c, i) => (
            <li key={`${c.name}|${c.state}`}>
              <button
                type="button"
                className={`dropdown-item d-flex justify-content-between gap-2 ${i === highlight ? 'active' : ''}`}
                onMouseDown={(e) => { e.preventDefault(); choose(c); }}
                onMouseEnter={() => setHighlight(i)}
                role="option"
                aria-selected={i === highlight}
              >
                <span className="text-truncate">{c.name}</span>
                {c.state && <small className={i === highlight ? '' : 'text-muted'}>{c.state}</small>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {!loading && !loadError && value && !isKnown && !open && (
        <div className="form-text">Not in the city list. It will be saved as typed.</div>
      )}
      {loadError && <div className="text-danger small mt-1">{loadError}</div>}
    </div>
  );
};

export default CityPicker;
