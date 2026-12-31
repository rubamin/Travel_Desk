import React from 'react';
import { Link } from 'react-router-dom';
import StatusBadge from './StatusBadge';
import { formatDate } from '../../utils/dateFormat';
import { modeText, routeText } from '../../utils/requestRoute';

/** Travel added later to a request (`addedRequests` of GET /requests/:id): each has its own approval. */
const AddedTravelList = ({ rows }) => {
  if (!rows || rows.length === 0) return null;
  return (
    <div className="card border-0 shadow-sm mb-4">
      <div className="card-body">
        <h6 className="fw-semibold mb-1">Travel added later ({rows.length})</h6>
        <p className="text-muted small mb-3">Each one goes through its own approval.</p>
        <div className="table-responsive">
          <table className="table table-sm align-middle mb-0">
            <thead>
              <tr><th>Req #</th><th>Mode</th><th>Route</th><th>Trip Dates</th><th>Status</th><th /></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.request_id}>
                  <td>#{r.request_id}</td>
                  <td>{modeText(r)}</td>
                  <td>{routeText(r)}</td>
                  <td>{r.trip_start_date ? `${formatDate(r.trip_start_date)} – ${formatDate(r.trip_end_date)}` : '—'}</td>
                  <td><StatusBadge status={r.status} label={r.status_display} /></td>
                  <td className="text-end"><Link to={`/requests/${r.request_id}`} className="btn btn-sm btn-outline-primary">View</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default AddedTravelList;
