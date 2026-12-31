import React, { useCallback, useEffect, useState } from 'react';
import api from '../../services/api';
import { useSocket } from '../../context/SocketContext';
import { CardRow, ICONS, StatCard } from './DashboardCards';
import { reportCardInfo } from '../../utils/reportCards';

const REFRESH_MS = 60000;

/**
 * The logged-in role's 4 cards; each opens the report it counts. Counts
 * refresh on every new notification, when the tab is opened again, and
 * once a minute.
 */
const RoleReportCards = ({ role }) => {
  const socket = useSocket();
  const [cards, setCards] = useState([]);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get('/reports/dashboard-cards');
      setCards(res.data.cards || []);
      setError('');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load the report cards.');
    }
  }, []);

  useEffect(() => {
    load();
    const refresh = () => { if (!document.hidden) load(); };
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [load]);

  useEffect(() => {
    if (!socket) return undefined;
    socket.on('notification:new', load);
    return () => socket.off('notification:new', load);
  }, [socket, load]);

  if (cards.length === 0) return error ? <div className="alert alert-warning py-2 small">{error}</div> : null;
  return (
    <CardRow>
      {cards.map(({ key, count }) => {
        const info = reportCardInfo(key, role);
        return <StatCard key={key} icon={ICONS[info.icon]} label={info.title} value={count} hint={info.hint} to={info.path} tone={info.tone} />;
      })}
    </CardRow>
  );
};

export default RoleReportCards;
