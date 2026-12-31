import React, { useState } from 'react';
import { FileSpreadsheet, FileText } from 'lucide-react';
import { downloadExcel, downloadPdf } from '../../utils/reportExport';

const FORMATS = [
  { key: 'pdf', label: 'Download PDF', icon: FileText, save: downloadPdf, className: 'btn-outline-danger' },
  { key: 'excel', label: 'Download Excel', icon: FileSpreadsheet, save: downloadExcel, className: 'btn-outline-success' }
];

/**
 * Downloads every row of the report - all pages, with the search and
 * column filters now on screen. `list` = useReportList().
 */
const DownloadButtons = ({ title, subtitle, columns, list, onError }) => {
  const [busy, setBusy] = useState('');
  const total = list.footer.total;

  const download = async ({ key, save }) => {
    setBusy(key);
    onError('');
    try {
      const rows = await list.fetchAll();
      const note = list.footer.filtered ? ` | Filtered: ${rows.length} of ${list.footer.unfilteredTotal} rows` : ` | ${rows.length} rows`;
      await save({ title, subtitle: `${subtitle}${note}`, columns, rows });
    } catch (err) {
      console.error('Report download failed:', err);
      onError(err.response?.data?.message || 'The report could not be downloaded. Please try again.');
    } finally {
      setBusy('');
    }
  };

  return FORMATS.map(({ key, label, icon: Icon, save, className }) => (
    <button
      key={key}
      type="button"
      className={`btn ${className} d-flex align-items-center`}
      disabled={busy !== '' || list.loading || total === 0}
      onClick={() => download({ key, save })}
    >
      <Icon size={16} className="me-2" />{busy === key ? 'Preparing...' : label}
    </button>
  ));
};

export default DownloadButtons;
