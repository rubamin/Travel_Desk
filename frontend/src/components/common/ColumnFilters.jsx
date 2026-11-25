import React, { useEffect, useMemo, useState } from 'react';
import { FilterX } from 'lucide-react';

// Column filters: a row of small inputs under a table's headings.
//
//   const cf = useColumnFilters();
//   <thead>
//     <tr>...headings...</tr>
//     <FilterRow columns={[{ key: 'name' }, { key: 'status', options: ['Active', 'Inactive'] }, null]} {...cf.rowProps} />
//   </thead>
//
// Paged lists send cf.params ({ f_name: 'ravi', ... }) to the server
// (backend/utils/columnFilters.js), so the filter searches every page.
// Small lists filter in the browser: filterRows(rows, cf.debounced, getters).

const DEBOUNCE_MS = 350;

/** Filter state for one table. `debounced` changes 350 ms after typing stops. */
export function useColumnFilters() {
  const [filters, setFilters] = useState({});
  const [debounced, setDebounced] = useState({});

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(filters), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [filters]);

  const setFilter = (key, value) => setFilters((prev) => {
    const next = { ...prev };
    if (value === '' || value === null || value === undefined) delete next[key];
    else next[key] = value;
    return next;
  });
  const clear = () => { setFilters({}); setDebounced({}); };

  // Stable object for useEffect / useCallback dependencies.
  const params = useMemo(
    () => Object.fromEntries(Object.entries(debounced).map(([k, v]) => [`f_${k}`, v])),
    [debounced]
  );
  const key = JSON.stringify(debounced);

  return {
    filters,
    debounced,
    params,
    key,
    active: Object.keys(filters).length > 0,
    setFilter,
    clear,
    rowProps: { filters, onChange: setFilter, onClear: clear }
  };
}

const norm = (v) => String(v ?? '').toLowerCase();

/**
 * Browser-side filtering. `getters` = { key: (row) => text shown in that
 * column }. Select filters (exact) match the whole text; inputs match a part.
 */
export function filterRows(rows, filters, getters, exactKeys = []) {
  const entries = Object.entries(filters || {}).filter(([k, v]) => v !== '' && getters[k]);
  if (entries.length === 0) return rows || [];
  return (rows || []).filter((row) => entries.every(([k, v]) => {
    const text = norm(getters[k](row));
    return exactKeys.includes(k) ? text === norm(v) : text.includes(norm(v));
  }));
}

/**
 * One filter cell per column, in the same order as the headings.
 * columns[i]: null (no filter) | { key, placeholder? } (text) |
 *             { key, options: ['A', 'B'] or [{ value, label }] } (drop-down)
 * The last empty cell shows a "clear filters" button while any is set.
 */
export const FilterRow = ({ columns, filters, onChange, onClear }) => {
  const anyActive = Object.keys(filters || {}).length > 0;
  const lastEmpty = columns.length - 1 - [...columns].reverse().findIndex((c) => !c);
  const clearAt = columns[columns.length - 1] ? -1 : lastEmpty;

  return (
    <tr className="td-filter-row">
      {columns.map((col, index) => {
        if (!col) {
          return (
            // eslint-disable-next-line react/no-array-index-key
            <th key={`empty-${index}`} className="text-end">
              {index === clearAt && anyActive && (
                <button type="button" className="btn btn-sm btn-link text-danger p-0" onClick={onClear} title="Clear all filters">
                  <FilterX size={16} />
                </button>
              )}
            </th>
          );
        }
        const value = filters?.[col.key] ?? '';
        if (col.options) {
          return (
            <th key={col.key}>
              <select
                className={`form-select form-select-sm ${value ? 'td-filter-on' : ''}`}
                value={value}
                onChange={(e) => onChange(col.key, e.target.value)}
                aria-label={`Filter ${col.label || col.key}`}
              >
                <option value="">All</option>
                {col.options.map((o) => {
                  const opt = typeof o === 'object' ? o : { value: o, label: o };
                  return <option key={opt.value} value={opt.value}>{opt.label}</option>;
                })}
              </select>
            </th>
          );
        }
        return (
          <th key={col.key}>
            <input
              type="search"
              className={`form-control form-control-sm ${value ? 'td-filter-on' : ''}`}
              placeholder={col.placeholder || 'Filter…'}
              value={value}
              onChange={(e) => onChange(col.key, e.target.value)}
              aria-label={`Filter ${col.label || col.key}`}
            />
          </th>
        );
      })}
    </tr>
  );
};
