import React, { useMemo } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import RequestTable from '../../components/requests/RequestTable';
import ReportPage from '../../components/dashboard/ReportPage';
import useReportList from '../../hooks/useReportList';
import { reportCardInfo } from '../../utils/reportCards';
import { REQUEST_COLUMNS } from '../../utils/reportExport';

/**
 * /reports/requests/:card - the requests one dashboard card counts.
 * /reports/users/:code    - one user's requests (from All Users Requests).
 */
const RequestReport = () => {
  const { card, code } = useParams();
  const { role } = useAuth();
  const params = useMemo(() => (code ? { user: code } : undefined), [code]);
  const list = useReportList(`/reports/requests/${encodeURIComponent(card || 'all-users')}`, params);

  // All Users Requests opens the list of users, not one long request list.
  if (card === 'all-users') return <Navigate to="/reports/users" replace />;
  const info = code ? null : reportCardInfo(card, role);
  if (!code && !info) return <Navigate to="/" replace />;

  const person = list.data?.user;
  return (
    <ReportPage
      title={code ? `Requests of ${person ? `${person.employee_name} (${person.employee_code})` : code}` : info.title}
      subtitle={code ? 'Every request this user has raised, drafts excluded' : info.hint}
      count={list.data ? list.footer.unfilteredTotal : undefined}
      countLabel={list.footer.unfilteredTotal === 1 ? 'request' : 'requests'}
      list={list}
      columns={REQUEST_COLUMNS}
      searchPlaceholder="Search by request #, name, or city..."
      {...(code ? { backTo: '/reports/users', backLabel: 'All Users Requests' } : {})}
    >
      <RequestTable rows={list.rows} columnFilters={list.cf} srOffset={list.offset} />
    </ReportPage>
  );
};

export default RequestReport;
