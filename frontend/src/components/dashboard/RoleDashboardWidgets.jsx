import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../services/api';
import { statusLabel } from '../../utils/requestStatus';
import { EXPENSE_MODULE_ENABLED } from '../../utils/features';

const BarRow = ({ label, value, max, suffix = '' }) => (
  <div className="mb-2">
    <div className="d-flex justify-content-between small mb-1">
      <span>{label}</span>
      <span className="text-muted">{value}{suffix}</span>
    </div>
    <div className="progress" style={{ height: '8px' }}>
      <div className="progress-bar" style={{ width: `${max ? (value / max) * 100 : 0}%` }} />
    </div>
  </div>
);

const TurnaroundWidget = () => {
  const [turnaround, setTurnaround] = useState([]);

  useEffect(() => {
    api.get('/reports/turnaround-time').then((res) => setTurnaround(res.data.rows)).catch(() => {});
  }, []);

  const maxMinutes = Math.max(...turnaround.map((t) => t.avg_minutes_to_stage || 0), 1);

  return (
    <div className="card border-0 shadow-sm mb-4">
      <div className="card-body">
        <h6 className="fw-semibold mb-3">Org Average Turnaround by Stage</h6>
        {turnaround.length === 0 ? (
          <p className="text-muted small mb-0">No approval data yet.</p>
        ) : (
          turnaround.map((t) => (
            <BarRow
              key={t.approval_level}
              label={`${t.approval_level} (n=${t.sample_size})`}
              value={Math.round(t.avg_minutes_to_stage)}
              max={maxMinutes}
              suffix=" min"
            />
          ))
        )}
      </div>
    </div>
  );
};

const HRAdminWidget = () => {
  const [pendingByType, setPendingByType] = useState([]);

  useEffect(() => {
    api.get('/reports/pending-by-service-type').then((res) => setPendingByType(res.data.rows)).catch(() => {});
  }, []);

  const maxCount = Math.max(...pendingByType.map((r) => r.count), 1);

  return (
    <div className="card border-0 shadow-sm mb-4">
      <div className="card-body">
        <h6 className="fw-semibold mb-3">Pending Admin / HR Action — by Service Type</h6>
        {pendingByType.length === 0 ? (
          <p className="text-muted small mb-0">Nothing pending right now.</p>
        ) : (
          pendingByType.map((r) => (
            <BarRow key={r.service_type} label={r.service_type} value={r.count} max={maxCount} />
          ))
        )}
      </div>
    </div>
  );
};

const MainAdminWidget = () => {
  const [byStatus, setByStatus] = useState([]);
  const [vendorPerf, setVendorPerf] = useState([]);

  useEffect(() => {
    api.get('/reports/requests-by-status').then((res) => setByStatus(res.data.rows)).catch(() => {});
    api.get('/reports/vendor-performance').then((res) => setVendorPerf(res.data.rows)).catch(() => {});
  }, []);

  const maxStatusCount = Math.max(...byStatus.map((r) => r.count), 1);
  const maxResponseMinutes = Math.max(...vendorPerf.map((v) => v.avg_response_minutes || 0), 1);

  return (
    <div className="row g-4 mb-4">
      <div className="col-lg-6">
        <div className="card border-0 shadow-sm h-100">
          <div className="card-body">
            <h6 className="fw-semibold mb-3">Requests by Status (Org-wide)</h6>
            {byStatus.length === 0 ? (
              <p className="text-muted small mb-0">No requests yet.</p>
            ) : (
              byStatus.map((r) => <BarRow key={r.status} label={statusLabel(r.status)} value={r.count} max={maxStatusCount} />)
            )}
          </div>
        </div>
      </div>
      <div className="col-lg-6">
        <div className="card border-0 shadow-sm h-100">
          <div className="card-body">
            <h6 className="fw-semibold mb-3">Vendor Performance — Avg Response Time</h6>
            {vendorPerf.length === 0 ? (
              <p className="text-muted small mb-0">No vendor quotations yet.</p>
            ) : (
              vendorPerf.slice(0, 6).map((v) => (
                <BarRow
                  key={v.vendor_code}
                  label={`${v.vendor_name} (${v.total_finalized}/${v.total_sent} finalized)`}
                  value={v.avg_response_minutes ? Math.round(v.avg_response_minutes) : 0}
                  max={maxResponseMinutes}
                  suffix=" min"
                />
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

const FinanceWidget = () => {
  const [counts, setCounts] = useState({ verify: null, pay: null });

  useEffect(() => {
    Promise.all([
      api.get('/expense-claims/finance/queue', { params: { status: 'Pending Finance', pageSize: 1 } }),
      api.get('/expense-claims/finance/queue', { params: { status: 'Finance Approved', pageSize: 1 } })
    ])
      .then(([verify, pay]) => setCounts({ verify: verify.data.totalCount, pay: pay.data.totalCount }))
      .catch(() => {});
  }, []);

  return (
    <div className="row g-4 mb-4">
      {[
        ['Claims to verify', counts.verify, 'Manager-approved, waiting for Finance'],
        ['Claims to pay', counts.pay, 'Verified, payment not recorded yet']
      ].map(([title, value, hint]) => (
        <div className="col-md-6" key={title}>
          <div className="card border-0 shadow-sm h-100">
            <div className="card-body d-flex justify-content-between align-items-center">
              <div>
                <h6 className="fw-semibold mb-1">{title}</h6>
                <div className="small text-muted">{hint}</div>
              </div>
              <div className="display-6 fw-bold">{value ?? '—'}</div>
            </div>
          </div>
        </div>
      ))}
      <div className="col-12">
        <Link to="/finance/claims" className="btn btn-primary">Open Finance Claims</Link>
      </div>
    </div>
  );
};

/**
 * Renders the widget appropriate to the current role. Employee gets
 * nothing extra here — their view is just the request widgets already
 * on the dashboard.
 */
const RoleDashboardWidgets = ({ role }) => {
  if (role === 'BusinessHead') return <TurnaroundWidget />;
  if (role === 'HRAdmin') return <HRAdminWidget />;
  if (role === 'MainAdmin') return <MainAdminWidget />;
  if (role === 'Finance' && EXPENSE_MODULE_ENABLED) return <FinanceWidget />;
  return null;
};

export default RoleDashboardWidgets;
