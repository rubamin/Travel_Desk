import React from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, Building2, CalendarDays, CheckCircle2, ClipboardList, Clock, FilePen, Hourglass,
  Inbox, Plane, Ticket, Users, XCircle
} from 'lucide-react';
import { statusLabel } from '../../utils/requestStatus';

// Which request statuses each card counts.
export const STATUS_GROUPS = {
  inApproval: ['Pending Manager', 'Manager Approved', 'Pending HR'],
  booking: ['HR Approved', 'Vendor Quotation Pending'],
  ticket: ['Ticket Uploaded'],
  completed: ['Closed', 'Settled', 'Expense Pending', 'Finance Approved'],
  rejected: ['Rejected'],
  sentBack: ['Needs More Info']
};

export const sumOf = (map, statuses) => statuses.reduce((n, s) => n + (map?.[s] || 0), 0);
export const totalOf = (map, skip = []) => Object.entries(map || {}).reduce((n, [s, c]) => (skip.includes(s) ? n : n + c), 0);

const TONES = {
  primary: { bg: 'var(--td-primary-tint, #eef2ff)', fg: 'var(--td-primary, #4f46e5)' },
  warning: { bg: 'var(--td-warning-tint, #fffbeb)', fg: 'var(--td-warning, #d97706)' },
  success: { bg: 'var(--td-success-tint, #ecfdf5)', fg: 'var(--td-success, #059669)' },
  danger: { bg: 'var(--td-danger-tint, #fef2f2)', fg: 'var(--td-danger, #dc2626)' },
  info: { bg: 'var(--td-info-tint, #f0f9ff)', fg: 'var(--td-info, #0284c7)' },
  neutral: { bg: '#f1f5f9', fg: '#475569' }
};

export const ICONS = { AlertTriangle, Building2, CalendarDays, CheckCircle2, ClipboardList, Clock, FilePen, Hourglass, Inbox, Plane, Ticket, Users, XCircle };

/** One count card: icon, big number, label, short hint; whole card is a link. */
export const StatCard = ({ icon: Icon, label, value, hint, to, tone = 'primary', highlight = false }) => {
  const t = TONES[tone] || TONES.primary;
  const body = (
    <div className={`card border-0 shadow-sm h-100 td-stat-card${highlight ? ' td-stat-card-highlight' : ''}`}
      style={highlight ? { borderLeft: `4px solid ${t.fg}` } : undefined}>
      <div className="card-body d-flex align-items-center gap-3 py-3">
        <div className="rounded-3 d-flex align-items-center justify-content-center flex-shrink-0"
          style={{ width: 46, height: 46, background: t.bg, color: t.fg }}>
          {Icon && <Icon size={22} />}
        </div>
        <div className="min-w-0">
          <div className="fs-3 fw-bold lh-1 text-body">{value ?? '—'}</div>
          <div className="small fw-semibold text-body mt-1">{label}</div>
          {hint && <div className="small text-muted" style={{ lineHeight: 1.3 }}>{hint}</div>}
        </div>
      </div>
    </div>
  );
  return to ? <Link to={to} className="text-decoration-none d-block h-100">{body}</Link> : <div className="h-100">{body}</div>;
};

export const CardRow = ({ title, children }) => (
  <section className="mb-4">
    {title && <h6 className="fw-semibold text-uppercase text-muted small mb-2" style={{ letterSpacing: '0.04em' }}>{title}</h6>}
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(215px, 1fr))', gap: '1rem' }}>{children}</div>
  </section>
);

/**
 * Report: one series as horizontal bars (magnitude = one hue). Value is
 * printed at the end of each bar; hovering a row shows the exact value.
 */
export const BarReport = ({ title, subtitle, rows, suffix = '', emptyText = 'No data yet.', linkOf }) => {
  const max = Math.max(...rows.map((r) => r.value || 0), 1);
  return (
    <div className="card border-0 shadow-sm h-100">
      <div className="card-body">
        <h6 className="fw-semibold mb-0">{title}</h6>
        {subtitle && <div className="small text-muted mb-3">{subtitle}</div>}
        {rows.length === 0 ? (
          <p className="text-muted small mb-0 mt-3">{emptyText}</p>
        ) : (
          <div className="mt-2">
            {rows.map((r) => {
              const content = (
                <div className="td-bar-row py-1 px-1 rounded" title={`${r.label}: ${r.value}${suffix}`}>
                  <div className="d-flex justify-content-between small mb-1">
                    <span className="text-body">{r.label}</span>
                    <span className="fw-semibold text-body">{r.value}{suffix}</span>
                  </div>
                  <div style={{ height: 10, background: '#eef0f4', borderRadius: 4 }}>
                    <div style={{
                      width: `${Math.max((r.value / max) * 100, r.value ? 2 : 0)}%`,
                      height: '100%',
                      background: 'var(--td-primary, #4f46e5)',
                      borderRadius: 4
                    }}
                    />
                  </div>
                </div>
              );
              const to = linkOf ? linkOf(r) : null;
              return (
                <div key={r.label} className="mb-1">
                  {to ? <Link to={to} className="text-decoration-none d-block">{content}</Link> : content}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

/** Status map -> bar rows in the normal workflow order, empty statuses left out. */
export const statusRows = (map, order) => order
  .filter((s) => map?.[s])
  .map((s) => ({ label: statusLabel(s), value: map[s], status: s }));
