import React from 'react';
import { CheckCircle2, Circle } from 'lucide-react';
import { checkPasswordRules, PASSWORD_HISTORY_DEPTH, PASSWORD_EXPIRY_DAYS } from '../../utils/passwordRules';

/** Live list of the password rules, ticked off while typing. */
const PasswordChecklist = ({ password, name, email, employeeCode, mobile }) => (
  <div className="small mb-3">
    <ul className="list-unstyled mb-1">
      {checkPasswordRules(password, { name, email, employeeCode, mobile }).map((rule) => (
        <li key={rule.label} className={rule.met ? 'text-success' : 'text-muted'}>
          {rule.met ? <CheckCircle2 size={14} className="me-1" /> : <Circle size={14} className="me-1" />}
          {rule.label}
        </li>
      ))}
    </ul>
    <div className="text-muted">
      It also can&apos;t be your current password or one of your last {PASSWORD_HISTORY_DEPTH}.
      Passwords expire after {PASSWORD_EXPIRY_DAYS} days.
    </div>
  </div>
);

export default PasswordChecklist;
