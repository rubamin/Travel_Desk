import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import api from '../services/api';
import BookTravel from './BookTravel';

/**
 * /travel-request/:id/edit — "Edit" of any travel request, in the same
 * Book Travel form used to add it:
 *   - until the first approval the whole request is edited; submitting
 *     replaces the same request (same ID) and restarts its approval;
 *   - after that its details are locked: they are shown read-only and the
 *     form adds new travel to it (a linked request with its own approval).
 */
const TravelRequestForm = () => {
  const { id } = useParams();
  const [loaded, setLoaded] = useState(null); // { id, data } | { id, error }

  useEffect(() => {
    let cancelled = false;
    api.get(`/requests/${id}`)
      .then((res) => { if (!cancelled) setLoaded({ id, data: res.data }); })
      .catch((err) => { if (!cancelled) setLoaded({ id, error: err.response?.data?.message || 'Failed to load this request.' }); });
    return () => { cancelled = true; };
  }, [id]);

  if (!loaded || loaded.id !== id) return <div className="p-4 text-muted">Loading request...</div>;
  if (loaded.error) return <div className="p-4"><div className="alert alert-danger">{loaded.error}</div></div>;
  if (loaded.data.canAddTravel) return <BookTravel key={`add-${id}`} addTo={loaded.data} />;
  if (loaded.data.canEdit || loaded.data.canContinueDraft) return <BookTravel key={id} editId={Number(id) || null} />;
  return <div className="p-4"><div className="alert alert-warning">Only the person who created this request can edit it.</div></div>;
};

export default TravelRequestForm;
