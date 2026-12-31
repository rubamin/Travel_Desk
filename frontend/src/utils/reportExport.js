import { formatDate, formatDateTime, todayIso } from './dateFormat';
import { modeText, routeText } from './requestRoute';
import { statusLabel } from './requestStatus';

// ==========================================================
// Excel / PDF download of the dashboard reports. The libraries are big,
// so they are loaded only when a download button is clicked.
//
// Column: { header, value(row), type?: 'date' | 'datetime' | 'number', width? (Excel, characters) }
// Dates are given as the API sends them, so Excel gets real dates.
// ==========================================================

export const REQUEST_COLUMNS = [
  { header: 'Req #', value: (r) => r.request_id, type: 'number', width: 8 },
  { header: 'Requester Code', value: (r) => r.requester_code, width: 15 },
  { header: 'Requester', value: (r) => r.requester_name, width: 26 },
  { header: 'Booking For', value: (r) => r.booking_for, width: 14 },
  { header: 'Route', value: (r) => routeText(r).replace('→', 'to'), width: 30 },
  { header: 'Mode', value: (r) => modeText(r), width: 20 },
  { header: 'Trip Start', value: (r) => r.trip_start_date || r.departure_datetime, type: 'date', width: 12 },
  { header: 'Trip End', value: (r) => r.trip_end_date, type: 'date', width: 12 },
  { header: 'Profit Center', value: (r) => r.profit_center, width: 14 },
  { header: 'Created On', value: (r) => r.created_at, type: 'datetime', width: 21 },
  { header: 'Status', value: (r) => r.status_display || statusLabel(r.status), width: 24 },
  { header: 'Policy', value: policyText, width: 24 }
];

export const USER_COLUMNS = [
  { header: 'Code', value: (r) => r.employee_code, width: 12 },
  { header: 'Name', value: (r) => r.employee_name, width: 28 },
  { header: 'Department', value: (r) => r.department, width: 34 },
  { header: 'Designation', value: (r) => r.designation, width: 34 },
  { header: 'Requests', value: (r) => r.total_requests, type: 'number', width: 10 },
  { header: 'This Month', value: (r) => r.this_month, type: 'number', width: 11 },
  { header: 'Pending', value: (r) => r.pending, type: 'number', width: 10 },
  { header: 'Last Request', value: (r) => r.last_request_at, type: 'datetime', width: 21 }
];

export const VENDOR_COLUMNS = [
  { header: 'Code', value: (r) => r.vendor_code, width: 14 },
  { header: 'Name', value: (r) => r.vendor_name, width: 32 },
  { header: 'Type(s)', value: (r) => (r.vendor_type_list || []).join(', '), width: 22 },
  { header: 'Contact', value: (r) => r.contact_person, width: 24 },
  { header: 'Email', value: (r) => r.email_id, width: 32 },
  { header: 'Mobile', value: (r) => r.mobile_number, width: 16 },
  { header: 'Status', value: (r) => (r.is_active ? 'Active' : 'Inactive'), width: 10 }
];

/** The same policy badges the request table shows, as text. */
function policyText(row) {
  return [
    row.policy_deviation ? 'Policy Deviation' : '',
    row.booking_deviation_status ? `Above Policy (${row.booking_deviation_status})` : ''
  ].filter(Boolean).join(', ');
}

const isBlank = (value) => value === null || value === undefined || value === '';

/** "Pending Approval" -> "Pending-Approval-2026-12-31.xlsx" */
const fileNameOf = (title, extension) => `${title.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${todayIso()}.${extension}`;

/** API moment -> Excel day number in India time (whole days for a date). */
function excelDate(value, type) {
  const days = (new Date(value).getTime() + 330 * 60000) / 86400000 + 25569;
  return type === 'date' ? Math.floor(days) : Math.round(days * 86400) / 86400;
}

function excelCell(column, row) {
  const value = column.value(row);
  if (isBlank(value)) return null;
  if (column.type === 'number') return { t: 'n', v: Number(value) };
  if (column.type) return { t: 'n', v: excelDate(value, column.type), z: column.type === 'date' ? 'dd/mm/yyyy' : 'dd/mm/yyyy hh:mm AM/PM' };
  return { t: 's', v: String(value) }; // always text: never read as a formula, keeps leading zeros
}

export async function downloadExcel({ title, columns, rows }) {
  const XLSX = await import('xlsx');
  const sheet = XLSX.utils.aoa_to_sheet([
    ['Sr. No', ...columns.map((c) => c.header)],
    ...rows.map((row, index) => [index + 1, ...columns.map((c) => excelCell(c, row))])
  ]);
  sheet['!cols'] = [{ wch: 7 }, ...columns.map((c) => ({ wch: c.width || 16 }))];
  sheet['!autofilter'] = { ref: sheet['!ref'] };
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, 'Report');
  XLSX.writeFile(workbook, fileNameOf(title, 'xlsx'));
}

function pdfText(column, row) {
  const value = column.value(row);
  if (isBlank(value)) return '-';
  if (column.type === 'date') return formatDate(value, '-');
  if (column.type === 'datetime') return formatDateTime(value, '-');
  return String(value).replace(/—/g, '-');
}

export async function downloadPdf({ title, subtitle, columns, rows }) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();

  doc.setFont('helvetica', 'bold').setFontSize(14).setTextColor(79, 70, 229);
  doc.text(title, 10, 13);
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(90);
  doc.text(subtitle, 10, 19);
  doc.text(`Rubamin Travel Desk | ${formatDateTime(new Date())}`, width - 10, 13, { align: 'right' });

  const numeric = columns.map((c, i) => (c.type === 'number' ? i + 1 : 0)).filter(Boolean);
  autoTable(doc, {
    startY: 23,
    margin: { left: 10, right: 10, top: 10, bottom: 12 },
    head: [['Sr.', ...columns.map((c) => c.header)]],
    body: rows.map((row, index) => [index + 1, ...columns.map((c) => pdfText(c, row))]),
    theme: 'grid',
    rowPageBreak: 'avoid',
    styles: { fontSize: 7.5, cellPadding: 1.5, overflow: 'linebreak' },
    headStyles: { fillColor: [79, 70, 229], textColor: 255 },
    alternateRowStyles: { fillColor: [246, 247, 252] },
    columnStyles: Object.fromEntries(numeric.map((i) => [i, { halign: 'right' }]))
  });

  const pages = doc.getNumberOfPages();
  doc.setFontSize(8).setTextColor(120);
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page);
    doc.text(`Page ${page} of ${pages}`, width - 10, height - 5, { align: 'right' });
  }
  doc.save(fileNameOf(title, 'pdf'));
}
