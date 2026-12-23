import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import api from '../../services/api';

/**
 * Drop-down employee picker with a search box inside (GET /api/employees/search).
 * Opening it lists every employee the user may pick (browse=1); typing
 * narrows the list. When nothing matches, the server's `hint` says why
 * (e.g. "On Behalf Of is only for CMD / Business Head", "not in your
 * Employee Master").
 *
 * Props:
 *   purpose      'onbehalf' | 'traveler' (see employeeProfileController.searchEmployees)
 *   onSelect     called with the picked employee
 *   excludeIds   ids hidden from the list (already picked elsewhere)
 *   selectedLabel text shown when an employee is already picked
 *   placeholder  text shown when nothing is picked
 *   emptyText    shown when the list has nobody at all
 */
const EmployeeSelect = ({
  purpose = 'onbehalf',
  onSelect,
  excludeIds = [],
  selectedLabel = '',
  placeholder = '— Select employee —',
  emptyText = 'No employees available.'
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState([]);
  const [hint, setHint] = useState('');
  const [loading, setLoading] = useState(false);
  const boxRef = useRef(null);
  const searchRef = useRef(null);

  // Close when clicking outside.
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => {
    if (open && searchRef.current) searchRef.current.focus();
  }, [open]);

  // Load / filter the list while open (1 letter: wait for the 2nd).
  useEffect(() => {
    if (!open) return undefined;
    const text = query.trim();
    if (text.length === 1) return undefined;
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(() => {
      api.get('/employees/search', { params: { q: text, purpose, browse: text ? undefined : 1 } })
        .then((res) => {
          if (cancelled) return;
          setRows(res.data.rows || []);
          setHint(res.data.hint || '');
        })
        .catch(() => { if (!cancelled) { setRows([]); setHint('Could not load employees. Please try again.'); } })
        .finally(() => { if (!cancelled) setLoading(false); });
    }, text ? 300 : 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [open, query, purpose]);

  const visible = rows.filter((emp) => !excludeIds.includes(emp.id));
  const typed = query.trim();

  const pick = (emp) => {
    onSelect(emp);
    setOpen(false);
    setQuery('');
  };

  let emptyMessage = null;
  if (!loading && visible.length === 0 && typed.length !== 1) {
    if (typed && hint) emptyMessage = <span className="text-danger">{hint}</span>;
    else if (typed && rows.length > 0) emptyMessage = 'This employee is already added.';
    else if (typed) emptyMessage = `No employee matches "${typed}".`;
    else emptyMessage = emptyText;
  }

  return (
    <div className="position-relative" ref={boxRef}>
      <button
        type="button"
        className="form-select text-start"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        style={{ backgroundImage: 'none' }}
      >
        <span className={`d-flex align-items-center justify-content-between ${selectedLabel ? '' : 'text-muted'}`}>
          <span className="text-truncate">{selectedLabel || placeholder}</span>
          <ChevronDown size={16} className="ms-2 flex-shrink-0" />
        </span>
      </button>

      {open && (
        <div className="position-absolute w-100 bg-white border rounded shadow-sm mt-1" style={{ zIndex: 20 }}>
          <div className="p-2 border-bottom">
            <div className="input-group input-group-sm">
              <span className="input-group-text"><Search size={14} /></span>
              <input
                ref={searchRef}
                className="form-control"
                placeholder="Search by name, code, or email..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setOpen(false);
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (visible.length === 1) pick(visible[0]);
                  }
                }}
              />
            </div>
          </div>
          <ul className="list-group list-group-flush" role="listbox" style={{ maxHeight: 260, overflowY: 'auto' }}>
            {loading && <li className="list-group-item text-muted small">Loading...</li>}
            {!loading && typed.length === 1 && <li className="list-group-item text-muted small">Type one more letter to search...</li>}
            {emptyMessage && <li className="list-group-item small">{emptyMessage}</li>}
            {!loading && typed.length !== 1 && visible.map((emp) => (
              <li
                key={emp.id}
                role="option"
                aria-selected="false"
                className="list-group-item list-group-item-action"
                style={{ cursor: 'pointer' }}
                onClick={() => pick(emp)}
              >
                <div className="fw-semibold">{emp.employee_name} ({emp.employee_code})</div>
                <div className="text-muted small">{[emp.designation, emp.department].filter(Boolean).join(' · ')}</div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export default EmployeeSelect;
