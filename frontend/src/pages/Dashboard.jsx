import React, { useCallback, useEffect, useState } from 'react';
import { EXPENSE_MODULE_ENABLED } from '../utils/features';
import { Link, useNavigate } from 'react-router-dom';
import { Plane, Search } from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import RequestTable from '../components/requests/RequestTable';
import RoleDashboardWidgets from '../components/dashboard/RoleDashboardWidgets';
import { BarReport, CardRow, ICONS, STATUS_GROUPS, StatCard, statusRows, sumOf, totalOf } from '../components/dashboard/DashboardCards';
import { REQUEST_STATUSES } from '../utils/requestStatus';
import { formatDate } from '../utils/dateFormat';
import { APPROVER_ROLES, TEAM_VIEW_ROLES, canRaiseRequests, roleLabel } from '../utils/rbac';

const ADMIN_CARDS = [
  { title: 'Employee Master', path: '/admin/employees', description: 'Manage the employee directory.', roles: ['MainAdmin'] },
  { title: 'Vendor Master', path: '/admin/vendors', description: 'Manage vendor accounts.', roles: ['MainAdmin'] },
  EXPENSE_MODULE_ENABLED
    ? { title: 'Admin / HR & Finance Mapping', path: '/admin/hr-admin-mapping', description: 'Map Admin / HR users to services and Finance users to profit centers — several at once.', roles: ['MainAdmin'] }
    : { title: 'Admin / HR Mapping', path: '/admin/hr-admin-mapping', description: 'Map Admin / HR users to services and profit centers — several at once.', roles: ['MainAdmin'] },
  { title: 'Org Master', path: '/admin/org', description: 'Manage company / profit center reference data.', roles: ['MainAdmin'] },
  { title: 'Hotel Budget Policy', path: '/admin/hotel-budget-policy', description: 'Set max hotel spend by grade and city tier.', roles: ['MainAdmin'] }
];

// Roles that approve or book other people's requests.
const ACTION_ROLES = APPROVER_ROLES;
// Roles whose Requests page shows more than their own trips.
const ORG_ROLES = { MainAdmin: 'All Requests (Organisation)', HRAdmin: 'Requests Mapped to Me', BusinessHead: 'Requests I Can See' };
const MODE_LABELS = { Car: 'Car', Train: 'Train', 'Flight-Domestic': 'Flight (Domestic)', 'Flight-International': 'Flight (International)', Hotel: 'Hotel' };

const TABS = [
  ['pending', 'Waiting on Me', 'Nothing is waiting on you right now.'],
  ['mine', 'My Requests', "You haven't created any travel requests yet."],
  ['completed-mine', 'My Completed', 'None of your trips is completed yet.'],
  // Approvers (Reporting Manager, Business Head …): their users' completed trips.
  ['completed-team', "Completed Users' Requests", "No completed requests of your users yet.", TEAM_VIEW_ROLES]
];

const Dashboard = () => {
  const { user, role } = useAuth();
  const navigate = useNavigate();

  const [searchTerm, setSearchTerm] = useState('');
  const [tables, setTables] = useState({ mine: [], pending: [], 'completed-mine': [], 'completed-team': [] });
  // Main Admin has no trips of its own: open on what waits on it.
  const ownTrips = canRaiseRequests(role);
  const [tab, setTab] = useState(ownTrips ? 'mine' : 'pending');
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const loadWidgets = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [mineRes, pendingRes, completedMineRes, completedTeamRes, summaryRes] = await Promise.all([
        api.get('/requests', { params: { scope: 'mine', pageSize: 5 } }),
        api.get('/requests', { params: { scope: 'pending', pageSize: 5 } }),
        api.get('/requests', { params: { scope: 'completed-mine', pageSize: 5 } }),
        api.get('/requests', { params: { scope: 'completed-team', pageSize: 5 } }),
        api.get('/requests/summary').catch(() => ({ data: null }))
      ]);
      setTables({
        mine: mineRes.data.rows,
        pending: pendingRes.data.rows,
        'completed-mine': completedMineRes.data.rows,
        'completed-team': completedTeamRes.data.rows
      });
      setSummary(summaryRes.data);
      // Open on what needs action first.
      if (pendingRes.data.rows.length > 0) setTab('pending');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load your dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadWidgets(); }, [loadWidgets]);

  const handleSearch = (e) => {
    e.preventDefault();
    navigate(`/requests?search=${encodeURIComponent(searchTerm)}`);
  };

  const visibleAdminCards = ADMIN_CARDS.filter((card) => card.roles.includes(role));
  const mine = summary?.mine || {};
  const visible = summary?.visible || {};
  const pendingForMe = summary?.pendingForMe ?? null;
  const v = (n) => (summary ? n : null);
  const mineLink = (status) => `/requests?scope=mine${status ? `&status=${encodeURIComponent(status)}` : ''}`;
  const allLink = (status) => `/requests?scope=all${status ? `&status=${encodeURIComponent(status)}` : ''}`;
  const orgTitle = ORG_ROLES[role];

  return (
    <div className="p-4">
      {/* Header */}
      <div className="d-flex justify-content-between align-items-start flex-wrap gap-3 mb-4">
        <div>
          <h2 className="fw-bold mb-1">Dashboard</h2>
          <p className="text-muted mb-0">
            Welcome back, <span className="fw-semibold text-body">{user?.employeeName || user?.employeeId || 'there'}</span>
            <span className="badge rounded-pill bg-light text-dark border ms-2">{roleLabel(role)}</span>
            <span className="ms-2 small">{formatDate(new Date())}</span>
          </p>
        </div>
        <div className="d-flex flex-wrap gap-2 align-items-center">
          <form className="d-flex" onSubmit={handleSearch}>
            <div className="input-group">
              <span className="input-group-text bg-white"><Search size={16} /></span>
              <input
                className="form-control"
                style={{ minWidth: 260 }}
                placeholder="Request No, name or city..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
          </form>
          {ownTrips && (
            <Link to="/travel-request" className="btn btn-primary d-flex align-items-center">
              <Plane size={18} className="me-2" /> Book Travel
            </Link>
          )}
        </div>
      </div>

      {error && <div className="alert alert-danger">{error}</div>}
      {loading && !summary && <div className="text-muted small mb-3">Loading dashboard...</div>}

      {/* Count cards: own trips — every role except Main Admin */}
      {ownTrips && (
      <CardRow title="My Travel">
        {(ACTION_ROLES.includes(role) || (pendingForMe || 0) > 0) && (
          <StatCard icon={ICONS.Inbox} label="Waiting on Me" value={pendingForMe} hint="Needs your approval / action"
            to="/requests?scope=pending" tone={(pendingForMe || 0) > 0 ? 'warning' : 'neutral'} highlight={(pendingForMe || 0) > 0} />
        )}
        <StatCard icon={ICONS.ClipboardList} label="My Requests" value={v(totalOf(mine))} hint="All my requests" to={mineLink()} />
        <StatCard icon={ICONS.FilePen} label="Drafts" value={v(mine.Draft || 0)} hint="Saved, not submitted yet" to={mineLink('Draft')} tone="neutral" />
        <StatCard icon={ICONS.Hourglass} label="In Approval" value={v(sumOf(mine, STATUS_GROUPS.inApproval))} hint="With Manager / Admin / HR" to={mineLink('Pending Manager')} tone="warning" />
        <StatCard icon={ICONS.Ticket} label="Tickets Ready" value={v(sumOf(mine, [...STATUS_GROUPS.ticket, ...STATUS_GROUPS.booking]))} hint="Approved / booked" to={mineLink('Ticket Uploaded')} tone="info" />
        <StatCard icon={ICONS.CheckCircle2} label="My Completed" value={v(summary?.completedMine ?? sumOf(mine, STATUS_GROUPS.completed))} hint="My trips completed" to="/requests?scope=completed-mine" tone="success" />
        {TEAM_VIEW_ROLES.includes(role) && (
          <StatCard icon={ICONS.Users} label="Completed Users' Requests" value={v(summary?.completedTeam ?? 0)} hint="My users' trips completed" to="/requests?scope=completed-team" tone="success" />
        )}
        <StatCard icon={ICONS.XCircle} label="Rejected / Sent Back" value={v(sumOf(mine, [...STATUS_GROUPS.rejected, ...STATUS_GROUPS.sentBack]))} hint="Rejected or needs more info" to={mineLink('Rejected')} tone="danger" />
      </CardRow>
      )}

      {/* Count cards: what this role oversees */}
      {orgTitle && (
        <CardRow title={orgTitle}>
          <StatCard icon={ICONS.ClipboardList} label="Total Requests" value={v(totalOf(visible, ['Draft']))} hint="Excluding drafts" to={allLink()} />
          <StatCard icon={ICONS.CalendarDays} label="This Month" value={v(summary?.thisMonth)} hint="Raised this month" to={allLink()} tone="info" />
          <StatCard icon={ICONS.Clock} label="Pending Manager" value={v(visible['Pending Manager'] || 0)} hint="Waiting for approvers" to={allLink('Pending Manager')} tone="warning" />
          <StatCard icon={ICONS.Hourglass} label="Pending Admin / HR" value={v(visible['Pending HR'] || 0)} hint="Waiting for booking" to={allLink('Pending HR')} tone="warning" />
          <StatCard icon={ICONS.Ticket} label="Booking Confirmed" value={v(visible['Ticket Uploaded'] || 0)} hint="Booked, trip upcoming" to={allLink('Ticket Uploaded')} tone="info" />
          <StatCard icon={ICONS.CheckCircle2} label="Completed" value={v(sumOf(visible, STATUS_GROUPS.completed))} hint="Trips completed" to={allLink('Closed')} tone="success" />
          <StatCard icon={ICONS.XCircle} label="Rejected" value={v(visible.Rejected || 0)} to={allLink('Rejected')} tone="danger" />
          <StatCard icon={ICONS.AlertTriangle} label="Policy Deviations" value={v(summary?.deviations)} hint="Open, outside policy" to={allLink()} tone="danger" />
          {role === 'MainAdmin' && summary?.admin && (
            <>
              <StatCard icon={ICONS.Users} label="Active Employees" value={summary.admin.employees} to="/admin/employees" tone="neutral" />
              <StatCard icon={ICONS.Building2} label="Active Vendors" value={summary.admin.vendors} to="/admin/vendors" tone="neutral" />
            </>
          )}
        </CardRow>
      )}

      {/* Reports */}
      {summary && (
        <section className="mb-4">
          <h6 className="fw-semibold text-uppercase text-muted small mb-2" style={{ letterSpacing: '0.04em' }}>Reports</h6>
          <div className="row g-3">
            <div className="col-lg-6">
              <BarReport
                title={orgTitle ? 'Requests by Status' : 'My Requests by Status'}
                subtitle={orgTitle ? 'Every request you can see, by where it is now' : 'Where each of your requests is now'}
                rows={statusRows(orgTitle ? visible : mine, REQUEST_STATUSES)}
                emptyText="No requests yet."
                linkOf={(r) => (orgTitle ? allLink(r.status) : mineLink(r.status))}
              />
            </div>
            <div className="col-lg-6">
              <BarReport
                title="Requests by Travel Mode"
                subtitle={orgTitle ? 'Submitted requests you can see' : 'Your submitted requests'}
                rows={Object.entries(orgTitle ? summary.byMode : {}).length
                  ? Object.entries(summary.byMode).map(([m, c]) => ({ label: MODE_LABELS[m] || m, value: c }))
                  : []}
                emptyText={orgTitle ? 'No submitted requests yet.' : 'Shown for Admin / HR, Business Head and Main Admin.'}
              />
            </div>
          </div>
        </section>
      )}

      <RoleDashboardWidgets role={role} />

      {/* Recent requests */}
      <div className="card border-0 shadow-sm mb-4">
        <div className="card-header bg-white border-0 pt-3 d-flex flex-wrap align-items-center gap-2">
          <ul className="nav nav-pills">
            {TABS.filter(([key, , , roles]) => (!roles || roles.includes(role)) && (ownTrips || !['mine', 'completed-mine'].includes(key))).map(([key, label]) => (
              <li className="nav-item" key={key}>
                <button type="button" className={`nav-link py-1 ${tab === key ? 'active' : ''}`} onClick={() => setTab(key)}>
                  {label}
                  {tables[key].length > 0 && <span className={`badge ms-1 ${tab === key ? 'bg-light text-dark' : 'bg-secondary'}`}>{key === 'pending' && pendingForMe !== null ? pendingForMe
                    : key === 'completed-mine' && summary ? summary.completedMine
                      : key === 'completed-team' && summary ? summary.completedTeam
                        : tables[key].length}</span>}
                </button>
              </li>
            ))}
          </ul>
          <Link to={`/requests?scope=${tab}`} className="small ms-auto">View all</Link>
        </div>
        <div className="card-body pt-2">
          <RequestTable rows={tables[tab]} compact emptyMessage={TABS.find(([k]) => k === tab)[2]} />
        </div>
      </div>

      {visibleAdminCards.length > 0 && (
        <>
          <h6 className="fw-semibold text-uppercase text-muted small mb-2" style={{ letterSpacing: '0.04em' }}>Master Data</h6>
          <div className="row g-3">
            {visibleAdminCards.map((card) => (
              <div className="col-md-6 col-xl-4" key={card.title}>
                <Link to={card.path} className="text-decoration-none text-dark">
                  <div className="card shadow-sm h-100 border-0">
                    <div className="card-body">
                      <h6 className="card-title fw-semibold">{card.title}</h6>
                      <p className="card-text text-muted small mb-0">{card.description}</p>
                    </div>
                  </div>
                </Link>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};

export default Dashboard;
