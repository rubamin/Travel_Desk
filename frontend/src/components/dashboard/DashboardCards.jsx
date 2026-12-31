import React from 'react';
import { Link } from 'react-router-dom';
import { Building2, CalendarDays, ClipboardList, Clock, Hourglass, Users } from 'lucide-react';

const TONES = {
  primary: { bg: 'var(--td-primary-tint, #eef2ff)', fg: 'var(--td-primary, #4f46e5)' },
  warning: { bg: 'var(--td-warning-tint, #fffbeb)', fg: 'var(--td-warning, #d97706)' },
  success: { bg: 'var(--td-success-tint, #ecfdf5)', fg: 'var(--td-success, #059669)' },
  info: { bg: 'var(--td-info-tint, #f0f9ff)', fg: 'var(--td-info, #0284c7)' },
  neutral: { bg: '#f1f5f9', fg: '#475569' }
};

export const ICONS = { Building2, CalendarDays, ClipboardList, Clock, Hourglass, Users };

/** One count card: icon, big number, label, short hint; the whole card is a link. */
export const StatCard = ({ icon: Icon, label, value, hint, to, tone = 'primary' }) => {
  const t = TONES[tone] || TONES.primary;
  return (
    <Link to={to} className="text-decoration-none d-block h-100">
      <div className="card border-0 shadow-sm h-100 td-stat-card">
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
    </Link>
  );
};

export const CardRow = ({ children }) => (
  <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(215px, 1fr))', gap: '1rem' }}>{children}</section>
);
