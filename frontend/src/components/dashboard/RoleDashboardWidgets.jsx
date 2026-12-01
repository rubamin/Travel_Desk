import React, { useEffect, useState } from 'react';
import api from '../../services/api';
import { BarReport, CardRow, ICONS, StatCard } from './DashboardCards';
import { WORKFLOW_ROLE_LABELS } from '../../utils/rbac';

const stageLabel = (level) => WORKFLOW_ROLE_LABELS[level] || level;
import { EXPENSE_MODULE_ENABLED } from '../../utils/features';

const minutesText = (m) => {
  const v = Math.round(m || 0);
  if (v < 60) return `${v} min`;
  if (v < 60 * 24) return `${Math.round((v / 60) * 10) / 10} h`;
  return `${Math.round((v / 1440) * 10) / 10} days`;
};

const TurnaroundWidget = () => {
  const [rows, setRows] = useState([]);
  useEffect(() => {
    api.get('/reports/turnaround-time').then((res) => setRows(res.data.rows || [])).catch(() => {});
  }, []);
  return (
    <div className="row g-3 mb-4">
      <div className="col-lg-6">
        <BarReport
          title="Average Turnaround by Stage"
          subtitle="Average minutes from submission to each approval stage"
          rows={rows.map((t) => ({ label: `${stageLabel(t.approval_level)} (${t.sample_size} requests)`, value: Math.round(t.avg_minutes_to_stage || 0) }))}
          suffix=" min"
          emptyText="No approval data yet."
        />
      </div>
      <div className="col-lg-6">
        <div className="card border-0 shadow-sm h-100">
          <div className="card-body">
            <h6 className="fw-semibold mb-3">Turnaround — readable</h6>
            {rows.length === 0 ? <p className="text-muted small mb-0">No approval data yet.</p> : (
              <table className="table table-sm small mb-0">
                <thead className="table-light"><tr><th>Sr. No</th><th>Stage</th><th className="text-end">Requests</th><th className="text-end">Average</th></tr></thead>
                <tbody>{rows.map((t, index) => <tr key={t.approval_level}><td className="text-muted">{index + 1}</td><td>{stageLabel(t.approval_level)}</td><td className="text-end">{t.sample_size}</td><td className="text-end fw-semibold">{minutesText(t.avg_minutes_to_stage)}</td></tr>)}</tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

const HRAdminWidget = () => {
  const [rows, setRows] = useState([]);
  useEffect(() => {
    api.get('/reports/pending-by-service-type').then((res) => setRows(res.data.rows || [])).catch(() => {});
  }, []);
  return (
    <div className="row g-3 mb-4">
      <div className="col-lg-6">
        <BarReport
          title="Pending Admin / HR Action — by Service"
          subtitle="Requests waiting for booking, per service"
          rows={rows.map((r) => ({ label: r.service_type, value: r.count }))}
          emptyText="Nothing pending right now."
        />
      </div>
    </div>
  );
};

const MainAdminWidget = () => {
  const [vendorPerf, setVendorPerf] = useState([]);
  useEffect(() => {
    api.get('/reports/vendor-performance').then((res) => setVendorPerf(res.data.rows || [])).catch(() => {});
  }, []);
  return (
    <div className="row g-3 mb-4">
      <div className="col-lg-6">
        <BarReport
          title="Vendor Performance — Average Response Time"
          subtitle="Minutes from quotation request to vendor reply (lower is better)"
          rows={vendorPerf.slice(0, 8).map((x) => ({ label: `${x.vendor_name} (${x.total_finalized}/${x.total_sent} finalized)`, value: x.avg_response_minutes ? Math.round(x.avg_response_minutes) : 0 }))}
          suffix=" min"
          emptyText="No vendor quotations yet."
        />
      </div>
      <div className="col-lg-6">
        <TurnaroundInline />
      </div>
    </div>
  );
};

const TurnaroundInline = () => {
  const [rows, setRows] = useState([]);
  useEffect(() => {
    api.get('/reports/turnaround-time').then((res) => setRows(res.data.rows || [])).catch(() => {});
  }, []);
  return (
    <BarReport
      title="Average Turnaround by Stage"
      subtitle="Average minutes from submission to each approval stage"
      rows={rows.map((t) => ({ label: `${stageLabel(t.approval_level)} (${t.sample_size} requests)`, value: Math.round(t.avg_minutes_to_stage || 0) }))}
      suffix=" min"
      emptyText="No approval data yet."
    />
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
    <CardRow title="Finance">
      <StatCard icon={ICONS.ClipboardList} label="Claims to Verify" value={counts.verify} hint="Manager-approved, waiting for Finance" to="/finance/claims" tone="warning" highlight={(counts.verify || 0) > 0} />
      <StatCard icon={ICONS.CheckCircle2} label="Claims to Pay" value={counts.pay} hint="Verified, payment not recorded" to="/finance/claims" tone="info" />
    </CardRow>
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
