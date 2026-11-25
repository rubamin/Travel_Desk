import React, { useCallback, useEffect, useState } from 'react';
import { EXPENSE_MODULE_ENABLED } from '../utils/features';
import { Link, useNavigate } from 'react-router-dom';
import { Plane } from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import RequestTable from '../components/requests/RequestTable';
import RoleDashboardWidgets from '../components/dashboard/RoleDashboardWidgets';

const ADMIN_CARDS = [
  { title: 'Employee Master', path: '/admin/employees', description: 'Manage the employee directory.', roles: ['MainAdmin'] },
  { title: 'Vendor Master', path: '/admin/vendors', description: 'Manage vendor accounts.', roles: ['MainAdmin'] },
  EXPENSE_MODULE_ENABLED
    ? { title: 'Admin / HR & Finance Mapping', path: '/admin/hr-admin-mapping', description: 'Map Admin / HR users to services and Finance users to profit centers — several at once.', roles: ['MainAdmin'] }
    : { title: 'Admin / HR Mapping', path: '/admin/hr-admin-mapping', description: 'Map Admin / HR users to services and profit centers — several at once.', roles: ['MainAdmin'] },
  { title: 'Org Master', path: '/admin/org', description: 'Manage company / profit center reference data.', roles: ['MainAdmin'] },
  { title: 'Hotel Budget Policy', path: '/admin/hotel-budget-policy', description: 'Set max hotel spend by grade and city tier.', roles: ['MainAdmin'] }
];

const Dashboard = () => {
  const { user, role } = useAuth();
  const navigate = useNavigate();

  const [searchTerm, setSearchTerm] = useState('');
  const [myRequests, setMyRequests] = useState([]);
  const [pendingRequests, setPendingRequests] = useState([]);
  const [completedRequests, setCompletedRequests] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const loadWidgets = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [mineRes, pendingRes, completedRes] = await Promise.all([
        api.get('/requests', { params: { scope: 'mine', pageSize: 5 } }),
        api.get('/requests', { params: { scope: 'pending', pageSize: 5 } }),
        api.get('/requests', { params: { scope: 'completed', pageSize: 5 } })
      ]);
      setMyRequests(mineRes.data.rows);
      setPendingRequests(pendingRes.data.rows);
      setCompletedRequests(completedRes.data.rows);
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

  return (
    <div className="p-4">
      <div className="d-flex justify-content-between align-items-start flex-wrap gap-3 mb-4">
        <div>
          <h2 className="fw-bold mb-1">Dashboard</h2>
          <p className="text-muted mb-0">
            Welcome back, {user?.employeeName || user?.employeeId || 'there'} ({role}).
          </p>
        </div>
        <Link to="/travel-request" className="btn btn-primary btn-lg d-flex align-items-center">
          <Plane size={18} className="me-2" /> Book Travel
        </Link>
      </div>

      <form className="d-flex mb-4" onSubmit={handleSearch}>
        <input
          className="form-control"
          style={{ maxWidth: '420px' }}
          placeholder="Search by Request No, Name, or From/To City..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
        <button className="btn btn-outline-primary ms-2" type="submit">Search</button>
      </form>

      {error && <div className="alert alert-danger">{error}</div>}
      {loading && <div className="text-muted small mb-3">Loading dashboard...</div>}

      <div className="card border-0 shadow-sm mb-4">
        <div className="card-body">
          <div className="d-flex justify-content-between align-items-center mb-2">
            <h6 className="fw-semibold mb-0">My Requests</h6>
            <Link to="/requests?scope=mine" className="small">View all</Link>
          </div>
          <RequestTable rows={myRequests} compact emptyMessage="You haven't created any travel requests yet." />
        </div>
      </div>

      <div className="card border-0 shadow-sm mb-4">
        <div className="card-body">
          <div className="d-flex justify-content-between align-items-center mb-2">
            <h6 className="fw-semibold mb-0">Pending Requests <span className="text-muted small">— awaiting your action</span></h6>
            <Link to="/requests?scope=pending" className="small">View all</Link>
          </div>
          <RequestTable rows={pendingRequests} compact emptyMessage="Nothing is waiting on you right now." />
        </div>
      </div>

      <div className="card border-0 shadow-sm mb-4">
        <div className="card-body">
          <div className="d-flex justify-content-between align-items-center mb-2">
            <h6 className="fw-semibold mb-0">Completed Requests</h6>
            <Link to="/requests?scope=completed" className="small">View all</Link>
          </div>
          <RequestTable rows={completedRequests} compact emptyMessage="No completed requests yet." />
        </div>
      </div>

      <RoleDashboardWidgets role={role} />

      {visibleAdminCards.length > 0 && (
        <>
          <h6 className="fw-semibold text-uppercase text-muted small mb-2">Master Data</h6>
          <div className="row g-4">
            {visibleAdminCards.map((card) => (
              <div className="col-md-6 col-xl-4" key={card.title}>
                <Link to={card.path} className="text-decoration-none text-dark">
                  <div className="card shadow-sm h-100 border-0">
                    <div className="card-body">
                      <h5 className="card-title fw-semibold">{card.title}</h5>
                      <p className="card-text text-muted">{card.description}</p>
                      <span className="btn btn-outline-primary btn-sm">Open</span>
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
