import React, { useMemo, useState } from 'react';

/**
 * Checkbox list with search + Select all / Clear, for picking several
 * values at once (services, profit centers). `options` is
 * [{ value, label }]; `value` is the array of selected values.
 */
const MultiCheckSelect = ({ idPrefix = 'msel', options, value, onChange, searchable = false, height = 220, disabled = false, emptyText = 'Nothing to select.' }) => {
  const [query, setQuery] = useState('');
  const selected = new Set(value || []);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
  }, [options, query]);

  const toggle = (v) => {
    const next = new Set(selected);
    if (next.has(v)) next.delete(v); else next.add(v);
    onChange(options.map((o) => o.value).filter((x) => next.has(x)));
  };
  const selectVisible = () => {
    const next = new Set(selected);
    visible.forEach((o) => next.add(o.value));
    onChange(options.map((o) => o.value).filter((x) => next.has(x)));
  };

  return (
    <div className={`border rounded ${disabled ? 'opacity-50' : ''}`}>
      <div className="d-flex gap-2 align-items-center p-2 border-bottom bg-light">
        {searchable && (
          <input
            className="form-control form-control-sm"
            placeholder="Search..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            disabled={disabled}
          />
        )}
        <button type="button" className="btn btn-sm btn-link text-nowrap p-0" onClick={selectVisible} disabled={disabled}>Select all</button>
        <button type="button" className="btn btn-sm btn-link text-nowrap p-0 text-danger" onClick={() => onChange([])} disabled={disabled}>Clear</button>
        <span className="small text-muted ms-auto text-nowrap">{selected.size} selected</span>
      </div>
      <div className="p-2" style={{ maxHeight: height, overflowY: 'auto' }}>
        {visible.length === 0 && <div className="small text-muted">{emptyText}</div>}
        {visible.map((o) => (
          <div className="form-check" key={o.value}>
            <input
              className="form-check-input"
              type="checkbox"
              id={`${idPrefix}-${o.value}`}
              checked={selected.has(o.value)}
              onChange={() => toggle(o.value)}
              disabled={disabled}
            />
            <label className="form-check-label small" htmlFor={`${idPrefix}-${o.value}`}>{o.label}</label>
          </div>
        ))}
      </div>
    </div>
  );
};

export default MultiCheckSelect;
