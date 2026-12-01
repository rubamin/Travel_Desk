import React from 'react';
import { statusBadgeClass, statusLabel } from '../../utils/requestStatus';

// `label` (optional): the server's status_display, e.g. "Pending CMD" while
// a 'Pending Manager' request waits on the Chairman / CMD.
const StatusBadge = ({ status, label }) => (
  <span className={`badge ${statusBadgeClass(status)}`}>{label || statusLabel(status)}</span>
);

export default StatusBadge;
