import React from 'react';

// Footer under a data table: record count on the left, pager on the right.
//
//   Server-paged list:
//     <TableFooter total={totalCount} unfilteredTotal={unfilteredCount} filtered={cf.active || !!search}
//                  page={page} pageSize={10} totalPages={totalPages} onPageChange={setPage} />
//   Browser-filtered list (all rows loaded):
//     <TableFooter total={visibleRows.length} unfilteredTotal={rows.length} filtered={cf.active} />
//
// `total` = rows matching the current filters, `unfilteredTotal` = rows with
// no filter (the paged endpoints return it as `unfilteredCount`).

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function footerText({ total, unfilteredTotal, filtered, page, pageSize }) {
  const all = unfilteredTotal ?? total;
  // A filter that leaves every row in place still reads as filtered, so the
  // user sees that the filter is on.
  const isFiltered = Boolean(filtered);
  const fromAll = isFiltered ? ` (filtered from ${all} total)` : '';
  const noun = isFiltered ? 'matching record' : 'record';

  if (!total) return isFiltered ? `0 matching records${fromAll}` : 'No records';

  if (page && pageSize) {
    const start = (page - 1) * pageSize + 1;
    const end = Math.min(page * pageSize, total);
    return `Showing ${start}–${end} of ${plural(total, noun)}${fromAll}`;
  }
  if (isFiltered) return `Showing ${plural(total, noun)}${fromAll}`;
  return total === 1 ? 'Showing 1 record' : `Showing all ${total} records`;
}

const TableFooter = ({
  total = 0,
  unfilteredTotal,
  filtered = false,
  page,
  pageSize,
  totalPages = 1,
  onPageChange,
  loading = false,
  className = ''
}) => {
  const showPager = onPageChange && totalPages > 1;
  // Default top gap, unless the caller passes its own mt-*.
  const gap = /mt-\d/.test(className) ? '' : 'mt-3';

  return (
    <div className={`d-flex justify-content-between align-items-center flex-wrap gap-2 ${gap} ${className}`}>
      <span className="text-muted small">
        {loading ? 'Loading…' : footerText({ total, unfilteredTotal, filtered, page, pageSize })}
      </span>
      {showPager && (
        <nav className="d-flex align-items-center gap-2" aria-label="Pagination">
          <span className="text-muted small">Page {page} of {totalPages}</span>
          <div className="btn-group">
            <button
              className="btn btn-outline-secondary btn-sm"
              disabled={page <= 1}
              onClick={() => onPageChange(page - 1)}
              type="button"
            >
              Previous
            </button>
            <button
              className="btn btn-outline-secondary btn-sm"
              disabled={page >= totalPages}
              onClick={() => onPageChange(page + 1)}
              type="button"
            >
              Next
            </button>
          </div>
        </nav>
      )}
    </div>
  );
};

export default TableFooter;
