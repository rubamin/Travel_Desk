import React, { useEffect, useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { displayDateToIso, isoDateToDisplay } from '../../utils/dateFormat';

/**
 * Date field that always shows and accepts dd/mm/yyyy, whatever the
 * browser's language is. The person can type the date (slashes are
 * added automatically) or pick it from the calendar button.
 *
 * value / onChange use 'YYYY-MM-DD' (same as <input type="date">), so it
 * drops in without changing what gets sent to the API. onChange is
 * called with an input-like event ({ target: { name, value } }) so an
 * existing `handleChange(e)` keeps working. While the typed text is
 * incomplete or not a real date, the value is ''.
 */
const DateInput = ({ name, value, onChange, required = false, disabled = false, min, max, className = '', id }) => {
  const [text, setText] = useState(isoDateToDisplay(value));
  const lastEmitted = useRef(value || '');
  const pickerRef = useRef(null);

  // Sync from the parent only when the value changed for a reason other
  // than our own typing (form reset, record loaded for editing, ...).
  useEffect(() => {
    if ((value || '') !== lastEmitted.current) {
      lastEmitted.current = value || '';
      setText(isoDateToDisplay(value));
    }
  }, [value]);

  const emit = (iso) => {
    if (iso === lastEmitted.current) return;
    lastEmitted.current = iso;
    onChange?.({ target: { name, value: iso, type: 'text' } });
  };

  const handleType = (e) => {
    const digits = e.target.value.replace(/\D/g, '').slice(0, 8);
    let masked = digits;
    if (digits.length > 4) masked = `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
    else if (digits.length > 2) masked = `${digits.slice(0, 2)}/${digits.slice(2)}`;
    setText(masked);
    emit(displayDateToIso(masked));
  };

  const handlePick = (e) => {
    const iso = e.target.value;
    setText(isoDateToDisplay(iso));
    emit(iso);
  };

  const openPicker = () => {
    const picker = pickerRef.current;
    if (!picker || disabled) return;
    if (typeof picker.showPicker === 'function') {
      try { picker.showPicker(); return; } catch (err) { /* fall through */ }
    }
    picker.focus();
    picker.click();
  };

  const isComplete = text.length === 10;
  const isInvalid = isComplete && !displayDateToIso(text);

  return (
    <div>
      <div className="input-group">
        <input
          id={id}
          type="text"
          inputMode="numeric"
          className={`form-control ${isInvalid ? 'is-invalid' : ''} ${className}`}
          placeholder="dd/mm/yyyy"
          value={text}
          onChange={handleType}
          maxLength={10}
          required={required}
          disabled={disabled}
          autoComplete="off"
        />
        <button
          type="button"
          className="btn btn-outline-secondary"
          onClick={openPicker}
          disabled={disabled}
          title="Pick from calendar"
          aria-label="Pick from calendar"
        >
          <CalendarDays size={16} />
        </button>
        {/* Hidden native picker that powers the calendar button. */}
        <input
          ref={pickerRef}
          type="date"
          tabIndex={-1}
          aria-hidden="true"
          value={value || ''}
          min={min}
          max={max}
          onChange={handlePick}
          style={{ position: 'absolute', right: 0, bottom: 0, width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
        />
      </div>
      {isInvalid && <div className="text-danger small mt-1">Enter a valid date as dd/mm/yyyy.</div>}
    </div>
  );
};

export default DateInput;
