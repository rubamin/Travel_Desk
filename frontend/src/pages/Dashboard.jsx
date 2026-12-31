import React from 'react';
import { useAuth } from '../context/AuthContext';
import RoleReportCards from '../components/dashboard/RoleReportCards';
import { formatDate } from '../utils/dateFormat';
import { roleLabel } from '../utils/rbac';

/** The role's 4 report cards (backend: utils/reportScope.js); everything else is in the menu. */
const Dashboard = () => {
  const { user, role } = useAuth();

  return (
    <div className="p-4">
      <div className="mb-4">
        <h2 className="fw-bold mb-1">Dashboard</h2>
        <p className="text-muted mb-0">
          Welcome back, <span className="fw-semibold text-body">{user?.employeeName || user?.employeeId || 'there'}</span>
          <span className="badge rounded-pill bg-light text-dark border ms-2">{roleLabel(role)}</span>
          <span className="ms-2 small">{formatDate(new Date())}</span>
        </p>
      </div>

      <RoleReportCards role={role} />
    </div>
  );
};

export default Dashboard;
