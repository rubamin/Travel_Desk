import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import api from '../services/api';
import Timeline from '../components/requests/Timeline';
import useNoAccessRedirect from '../hooks/useNoAccessRedirect';

const RequestHistory = () => {
  const { id } = useParams();
  const [timeline, setTimeline] = useState(null);
  const [error, setError] = useState('');
  const redirectIfNoAccess = useNoAccessRedirect();

  useEffect(() => {
    let isMounted = true;
    api
      .get(`/requests/${id}/history`)
      .then((response) => { if (isMounted) setTimeline(response.data.timeline); })
      .catch((err) => {
        if (!isMounted || redirectIfNoAccess(err)) return;
        setError(err.response?.data?.message || 'Failed to load history.');
      });
    return () => { isMounted = false; };
  }, [id, redirectIfNoAccess]);

  return (
    <div className="p-4">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div>
          <h2 className="fw-bold mb-1">Request #{id} — Full History</h2>
          <p className="text-muted mb-0">Everything that happened on this request, oldest first (India time).</p>
        </div>
        <Link to={`/requests/${id}`} className="btn btn-outline-secondary">Back to Request</Link>
      </div>

      {error && <div className="alert alert-danger">{error}</div>}

      <div className="card border-0 shadow-sm">
        <div className="card-body">
          {timeline ? <Timeline entries={timeline} /> : <p className="text-muted mb-0">Loading...</p>}
        </div>
      </div>
    </div>
  );
};

export default RequestHistory;
