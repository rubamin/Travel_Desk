import React, { useEffect, useRef, useState } from 'react';

/** "Dubai, United Arab Emirates" -> { city: 'Dubai', country: 'United Arab Emirates' } (split on the last comma). */
function splitValue(value) {
  const text = value || '';
  const idx = text.lastIndexOf(', ');
  if (idx < 0) return { city: text, country: '' };
  return { city: text.slice(0, idx), country: text.slice(idx + 2) };
}

/**
 * International end-point: Country and City are plain text boxes (no
 * dropdown / list lookup). Renders two Bootstrap columns (Country, City).
 *
 * value / onChange use one combined string, "City, Country" (e.g.
 * "Dubai, United Arab Emirates"), saved into the existing from_city /
 * to_city / hotel city columns — no database change. Until both boxes
 * are filled the emitted value is ''.
 */
const CountryCityField = ({ name, value, onChange, label, required = false, colClass = 'col-md-3' }) => {
  const [country, setCountry] = useState('');
  const [city, setCity] = useState('');
  const lastEmitted = useRef(null);

  // Take over a value set from outside (editing a saved request, form
  // reset, route auto-fill) — but not the echo of our own last change.
  useEffect(() => {
    if ((value || '') === lastEmitted.current) return;
    const parsed = splitValue(value);
    setCountry(parsed.country);
    setCity(parsed.city);
    lastEmitted.current = value || '';
  }, [value]);

  const emit = (countryText, cityText) => {
    const c = countryText.trim();
    const t = cityText.trim();
    const combined = c && t ? `${t}, ${c}` : '';
    if (combined !== lastEmitted.current) {
      lastEmitted.current = combined;
      onChange?.({ target: { name, value: combined, type: 'text' } });
    }
  };

  return (
    <>
      <div className={colClass}>
        <label className="form-label">{label} Country{required && <> <span className="text-danger">*</span></>}</label>
        <input
          type="text"
          className="form-control"
          name={`${name}__country`}
          value={country}
          onChange={(e) => { setCountry(e.target.value); emit(e.target.value, city); }}
          placeholder="e.g. United Arab Emirates"
          required={required}
          autoComplete="off"
        />
      </div>
      <div className={colClass}>
        <label className="form-label">{label} City{required && <> <span className="text-danger">*</span></>}</label>
        <input
          type="text"
          className="form-control"
          name={`${name}__city`}
          value={city}
          onChange={(e) => { setCity(e.target.value); emit(country, e.target.value); }}
          placeholder="e.g. Dubai"
          required={required}
          autoComplete="off"
        />
      </div>
    </>
  );
};

export default CountryCityField;
