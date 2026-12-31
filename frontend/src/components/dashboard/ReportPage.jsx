import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import TableFooter from '../common/TableFooter';
import DownloadButtons from './DownloadButtons';
import { useAuth } from '../../context/AuthContext';
import { canDownloadReports } from '../../utils/reportCards';

/**
 * Shared frame of the dashboard reports: title + count, PDF / Excel
 * download, back link, search box, table (children) and footer.
 * `list` = useReportList(); `columns` = download columns (utils/reportExport.js).
 */
const ReportPage = ({ title, subtitle, count, countLabel, list, columns, searchPlaceholder, backTo = '/', backLabel = 'Dashboard', children }) => {
  const { role } = useAuth();
  const [downloadError, setDownloadError] = useState('');
  return (
  <div className="p-4">
    <div className="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-3">
      <div>
        <h2 className="fw-bold mb-1">
          {title}
          {count !== undefined && <span className="badge bg-primary fs-6 ms-2 align-middle">{count} {countLabel}</span>}
        </h2>
        <p className="text-muted mb-0">{subtitle}</p>
      </div>
      <div className="d-flex flex-wrap gap-2">
        {canDownloadReports(role) && (
          <DownloadButtons title={title} subtitle={subtitle} columns={columns} list={list} onError={setDownloadError} />
        )}
        <Link to={backTo} className="btn btn-outline-secondary">Back to {backLabel}</Link>
      </div>
    </div>

    {downloadError && <div className="alert alert-danger">{downloadError}</div>}
    <div className="card border-0 shadow-sm">
      <div className="card-body">
        <div className="d-flex gap-2 mb-3 flex-wrap">
          <input
            className="form-control"
            style={{ maxWidth: '320px' }}
            placeholder={searchPlaceholder}
            value={list.search}
            onChange={(e) => list.setSearch(e.target.value)}
          />
          {list.loading && <span className="text-muted small align-self-center">Loading...</span>}
        </div>
        {list.error && <div className="alert alert-danger">{list.error}</div>}
        {list.data && (
          <>
            {children}
            <TableFooter {...list.footer} />
          </>
        )}
      </div>
    </div>
  </div>
  );
};

export default ReportPage;
