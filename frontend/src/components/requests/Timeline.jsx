import React from 'react';
import { formatDateTime as formatAppDateTime } from '../../utils/dateFormat';

const formatDateTime = (value) => formatAppDateTime(value, value || '');

const TONE_DOT = {
  success: 'bg-success',
  danger: 'bg-danger',
  warning: 'bg-warning',
  info: 'bg-primary',
  neutral: 'bg-secondary'
};

const ACTION_TONE = { Approved: 'success', Rejected: 'danger', NeedsMoreInfo: 'warning', Escalated: 'info', Submitted: 'info', Skipped: 'neutral' };
const LEVEL_NAMES = { BusinessHead: 'Business Head', HR: 'Admin / HR', HRAdmin: 'Admin / HR', Manager: 'Reporting Manager', Finance: 'Finance', TravelHead: 'Travel Head', SpecificUser: 'Specific Approver', Self: 'Self Approval', MainAdmin: 'Main Admin', HROptions: 'Admin / HR - Travel Options', CMD: 'CMD' };
const ACTION_TEXT = { Approved: 'approved', Rejected: 'rejected', NeedsMoreInfo: 'asked for more information', Escalated: 'escalated', Skipped: 'skipped', Pending: 'pending' };

/**
 * Travel history. `entries` come from GET /api/requests/:id/history
 * already in plain language ({ title, detail, tone, occurred_at,
 * actor_name }) — no internal ids. Raw approval-log rows (Request View)
 * are turned into the same shape here.
 * All times are India time (dateFormat.js).
 */
const normalize = (entry) => {
  if (entry.title) return entry;
  const level = LEVEL_NAMES[entry.label] || entry.label || '';
  return {
    ...entry,
    title: `${entry.is_claim ? 'Expense claim — ' : ''}${level} ${ACTION_TEXT[entry.action] || entry.action || ''}`.trim(),
    tone: ACTION_TONE[entry.action] || 'neutral'
  };
};

const Timeline = ({ entries }) => {
  const list = (entries || []).filter((e) => e.action !== 'Pending').map(normalize);
  if (list.length === 0) {
    return <p className="text-muted mb-0">No history recorded for this request yet.</p>;
  }

  return (
    <ol className="list-unstyled position-relative ms-2 mb-0">
      {list.map((entry, index) => (
        <li key={`${entry.source}-${entry.entry_id}-${index}`} className="d-flex mb-4 position-relative">
          <div className="d-flex flex-column align-items-center me-3">
            <span className={`rounded-circle ${TONE_DOT[entry.tone] || 'bg-secondary'}`} style={{ width: '12px', height: '12px', flexShrink: 0, marginTop: '5px' }} />
            {index < list.length - 1 && <div className="bg-light" style={{ width: '2px', flexGrow: 1, minHeight: '32px' }} />}
          </div>
          <div className="flex-grow-1 pb-1">
            <div className="d-flex justify-content-between align-items-start gap-3 flex-wrap">
              <span className="fw-semibold">{entry.title}</span>
              <small className="text-muted text-nowrap">{formatDateTime(entry.occurred_at)}</small>
            </div>
            <div className="text-muted small">
              {entry.actor_name ? `by ${entry.actor_name}` : 'by the system / vendor'}
            </div>
            {entry.detail && <div className="small mt-1" style={{ whiteSpace: 'pre-line' }}>{entry.detail}</div>}
          </div>
        </li>
      ))}
    </ol>
  );
};

export default Timeline;
