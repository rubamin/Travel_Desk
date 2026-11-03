import React, { useEffect, useRef, useState } from 'react';
import DateInput from './DateInput';

const splitValue = (value) => {
  const m = (value || '').match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  return m ? { date: m[1], time: m[2] } : { date: '', time: '' };
};

/**
 * Date and time as two separate fields — date as dd/mm/yyyy (see
 * DateInput), time with its own time picker.
 *
 * value / onChange use the same 'YYYY-MM-DDTHH:mm' string that
 * <input type="datetime-local"> used, so the booking payload sent to
 * the API is unchanged. onChange gets an input-like event so an
 * existing `handleChange(e)` keeps working. Until both date and time
 * are filled in, the value is ''.
 */
const DateTimeInput = ({
  name, value, onChange, required = false, disabled = false,
  dateLabel = 'Date', timeLabel = 'Time', showLabels = true
}) => {
  const [parts, setParts] = useState(() => splitValue(value));
  const lastEmitted = useRef(value || '');

  useEffect(() => {
    if ((value || '') !== lastEmitted.current) {
      lastEmitted.current = value || '';
      setParts(splitValue(value));
    }
  }, [value]);

  const update = (next) => {
    setParts(next);
    const combined = next.date && next.time ? `${next.date}T${next.time}` : '';
    if (combined !== lastEmitted.current) {
      lastEmitted.current = combined;
      onChange?.({ target: { name, value: combined, type: 'text' } });
    }
  };

  return (
    <div className="row g-2">
      <div className="col-7">
        {showLabels && <div className="form-text mt-0 mb-1">{dateLabel}</div>}
        <DateInput
          name={`${name}__date`}
          value={parts.date}
          onChange={(e) => update({ ...parts, date: e.target.value })}
          required={required}
          disabled={disabled}
        />
      </div>
      <div className="col-5">
        {showLabels && <div className="form-text mt-0 mb-1">{timeLabel}</div>}
        <input
          type="time"
          className="form-control"
          value={parts.time}
          onChange={(e) => update({ ...parts, time: e.target.value })}
          required={required}
          disabled={disabled}
        />
      </div>
    </div>
  );
};

export default DateTimeInput;
