import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

/** Password input with a show / hide toggle. */
const PasswordField = ({ label, name, value, onChange, autoComplete, required = true, className = 'mb-3' }) => {
  const [visible, setVisible] = useState(false);

  return (
    <div className={className}>
      <label className="form-label" htmlFor={name}>{label}</label>
      <div className="input-group">
        <input
          id={name}
          type={visible ? 'text' : 'password'}
          className="form-control"
          name={name}
          value={value}
          onChange={onChange}
          autoComplete={autoComplete}
          required={required}
        />
        <button
          type="button"
          className="btn btn-outline-secondary"
          onClick={() => setVisible((prev) => !prev)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          title={visible ? 'Hide password' : 'Show password'}
        >
          {visible ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>
    </div>
  );
};

export default PasswordField;
