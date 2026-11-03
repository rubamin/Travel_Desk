import React from 'react';
import { statusBadgeClass, statusLabel } from '../../utils/requestStatus';

const StatusBadge = ({ status }) => (
  <span className={`badge ${statusBadgeClass(status)}`}>{statusLabel(status)}</span>
);

export default StatusBadge;
