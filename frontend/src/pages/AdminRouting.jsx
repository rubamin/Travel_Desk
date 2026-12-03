import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import api from '../services/api';
import { formatDateTime } from '../utils/dateFormat';

/**
 * "Admin Routing" — used to be a placeholder stub with a static
 * paragraph and nothing behind it (backend/controllers/routingController.js
 * and backend/routes/routingRoutes.js were both completely empty,
 * unmounted files). This is the real page: a routing-health dashboard
 * surfacing the gaps that would otherwise silently break request
 * routing — employees with no Reporting Manager / Business Head assigned, ServiceTypes
 * with no HR Admin coverage, and requests stuck with no resolvable
 * approver.
 */
const AdminRouting = () => {
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/admin/routing/overview')
      .then((response) => setOverview(response.data))
      .catch((err) => setError(err.response?.data?.message || 'Failed to load the routing overview.'))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="p-4">
      <h2 className="fw-bold mb-1">Admin Routing</h2>
      <p className="text-muted mb-4">
        A health check for request routing — employees or service types with a gap here are the
        ones whose requests can silently end up with nobody to approve or handle them.
      </p>

      {error && <div className="alert alert-danger">{error}</div>}
      {loading && <p className="text-muted">Loading...</p>}

      {overview && (
        <div className="row g-4">
          <div className="col-lg-6">
            <div className="card border-0 shadow-sm h-100">
              <div className="card-body">
                <h6 className="fw-semibold mb-3">Employees With No Approver (no Reporting Manager and no Business Head)</h6>
                {overview.employeesMissingManager.length === 0 ? (
                  <p className="text-success small mb-0 d-flex align-items-center gap-2">
                    <CheckCircle2 size={16} /> Every active employee has a Reporting Manager or Business Head.
                  </p>
                ) : (
                  <>
                    <p className="text-muted small mb-2">
                      These employees' travel requests have nobody to approve them at the first
                      stage — set a Reporting Manager in Employee Master.
                    </p>
                    <ul className="list-unstyled small mb-0">
                      {overview.employeesMissingManager.map((e) => (
                        <li key={e.id} className="d-flex align-items-center gap-2 py-1 border-bottom">
                          <AlertTriangle size={14} className="text-warning flex-shrink-0" />
                          <span>{e.employee_name} ({e.employee_code}) — {e.department}, {e.profit_center}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="col-lg-6">
            <div className="card border-0 shadow-sm h-100">
              <div className="card-body">
                <h6 className="fw-semibold mb-3">Employees Missing a Business Head</h6>
                {overview.employeesMissingBusinessHead.length === 0 ? (
                  <p className="text-success small mb-0 d-flex align-items-center gap-2">
                    <CheckCircle2 size={16} /> Every active employee has a Business Head assigned.
                  </p>
                ) : (
                  <>
                    <p className="text-muted small mb-2">
                      Escalations and International-flight routing for these employees have
                      nowhere to go — assign a Business Head in Employee Master.
                    </p>
                    <ul className="list-unstyled small mb-0">
                      {overview.employeesMissingBusinessHead.map((e) => (
                        <li key={e.id} className="d-flex align-items-center gap-2 py-1 border-bottom">
                          <AlertTriangle size={14} className="text-warning flex-shrink-0" />
                          <span>{e.employee_name} ({e.employee_code}) — {e.department}, {e.profit_center}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="col-lg-6">
            <div className="card border-0 shadow-sm h-100">
              <div className="card-body">
                <h6 className="fw-semibold mb-3">Admin / HR Coverage by Service Type</h6>
                <p className="text-muted small mb-2">
                  A ServiceType with zero mappings, or no <code>ALL</code> wildcard fallback, can
                  leave a specific profit center's requests with no Admin / HR to route to.
                </p>
                <div className="table-responsive">
                  <table className="table table-sm mb-0">
                    <thead>
                      <tr>
                        <th>Sr. No</th>
                        <th>Service Type</th>
                        <th>Active Mappings</th>
                        <th>Wildcard Fallback</th>
                      </tr>
                    </thead>
                    <tbody>
                      {overview.serviceTypeCoverage.map((s, index) => (
                        <tr key={s.serviceType}>
                          <td className="text-muted">{index + 1}</td>
                          <td>{s.serviceType}</td>
                          <td>
                            {s.activeMappingCount === 0 ? (
                              <span className="badge bg-danger">None</span>
                            ) : (
                              s.activeMappingCount
                            )}
                          </td>
                          <td>
                            {s.hasWildcardFallback ? (
                              <span className="badge bg-success">Yes</span>
                            ) : (
                              <span className="badge bg-warning text-dark">No</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>

          <div className="col-lg-6">
            <div className="card border-0 shadow-sm h-100">
              <div className="card-body">
                <h6 className="fw-semibold mb-3">Requests Stuck With No Approver</h6>
                {overview.unresolvedPendingManager.length === 0 ? (
                  <p className="text-success small mb-0 d-flex align-items-center gap-2">
                    <CheckCircle2 size={16} /> No requests are currently stuck this way.
                  </p>
                ) : (
                  <>
                    <p className="text-muted small mb-2">
                      These are Pending Manager with no resolvable approver — almost always a symptom
                      of a missing-manager gap above catching a real request.
                    </p>
                    <ul className="list-unstyled small mb-0">
                      {overview.unresolvedPendingManager.map((r) => (
                        <li key={r.request_id} className="d-flex align-items-center gap-2 py-1 border-bottom">
                          <AlertTriangle size={14} className="text-danger flex-shrink-0" />
                          <span>Request #{r.request_id} — {r.requester_code}</span>
                          <span className="text-muted ms-auto text-nowrap">Created {formatDateTime(r.created_at)}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminRouting;
