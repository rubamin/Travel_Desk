import React, { useEffect, useRef, useState } from 'react';
import api from '../../services/api';

/**
 * Debounced typeahead over GET /api/employees/search. Calls
 * onSelect(employee) when the user picks a result.
 *
 * Props:
 *   purpose       'onbehalf' (default) | 'traveler' | 'approver' | 'admin'
 *                 (Main Admin only: everyone, active and inactive) — which
 *                 employees the server returns (see
 *                 employeeProfileController.searchEmployees).
 *   excludeIds    ids to hide from the results (e.g. people already
 *                 added to a group, so they can't be picked twice).
 *   clearOnSelect empty the box after a pick instead of showing the
 *                 picked name (used for "add another traveler").
 *   initialLabel  text to show when an employee is already selected.
 */
const EmployeeTypeahead = ({
  onSelect,
  placeholder = 'Search by name, code, or email...',
  purpose = 'onbehalf',
  excludeIds = [],
  clearOnSelect = false,
  initialLabel = ''
}) => {
  const [query, setQuery] = useState(initialLabel);
  const [results, setResults] = useState([]);
  const [isOpen, setIsOpen] = useState(false);
  const debounceRef = useRef(null);
  const skipNextSearchRef = useRef(Boolean(initialLabel));

  useEffect(() => {
    if (skipNextSearchRef.current) {
      skipNextSearchRef.current = false;
      return undefined;
    }
    if (query.trim().length < 2) {
      setResults([]);
      setIsOpen(false);
      return undefined;
    }

    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      try {
        const response = await api.get('/employees/search', { params: { q: query, purpose } });
        setResults(response.data.rows);
        setIsOpen(true);
      } catch (err) {
        setResults([]);
      }
    }, 300);

    return () => clearTimeout(debounceRef.current);
  }, [query, purpose]);

  const visibleResults = results.filter((emp) => !excludeIds.includes(emp.id));

  const handleSelect = (employee) => {
    onSelect(employee);
    skipNextSearchRef.current = true;
    setQuery(clearOnSelect ? '' : `${employee.employee_name} (${employee.employee_code})`);
    setResults([]);
    setIsOpen(false);
  };

  return (
    <div className="position-relative">
      <input
        className="form-control"
        placeholder={placeholder}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onFocus={() => visibleResults.length > 0 && setIsOpen(true)}
        onBlur={() => setTimeout(() => setIsOpen(false), 150)}
      />
      {isOpen && query.trim().length >= 2 && (
        <ul className="list-group position-absolute w-100 shadow-sm" style={{ zIndex: 10, maxHeight: '220px', overflowY: 'auto' }}>
          {visibleResults.length === 0 ? (
            <li className="list-group-item text-muted small">No matching employees.</li>
          ) : visibleResults.map((emp) => (
            <li
              key={emp.id}
              className="list-group-item list-group-item-action"
              style={{ cursor: 'pointer' }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleSelect(emp)}
            >
              <div className="fw-semibold">
                {emp.employee_name} ({emp.employee_code})
                {emp.is_active !== undefined && emp.is_active !== null && (
                  <span className={`badge ms-2 ${emp.is_active ? 'bg-success' : 'bg-secondary'}`}>{emp.is_active ? 'Active' : 'Inactive'}</span>
                )}
              </div>
              <div className="text-muted small">{[emp.designation, emp.department, emp.official_email].filter(Boolean).join(' · ')}</div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export default EmployeeTypeahead;
