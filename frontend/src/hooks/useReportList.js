import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../services/api';
import { useColumnFilters } from '../components/common/ColumnFilters';

export const REPORT_PAGE_SIZE = 10;
const EXPORT_PAGE_SIZE = 100; // the server's maximum

/**
 * A server-paged report table: rows + search + column filters + paging.
 * `params` (optional) must be a stable object (useMemo).
 * `footer` goes straight into <TableFooter />.
 */
export default function useReportList(url, params) {
  const cf = useColumnFilters();
  const [search, setSearchText] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const latest = useRef(0);

  useEffect(() => { setPage(1); }, [cf.key, url, params]);

  const load = useCallback(async () => {
    latest.current += 1;
    const call = latest.current;
    setLoading(true);
    try {
      const res = await api.get(url, { params: { page, pageSize: REPORT_PAGE_SIZE, search, ...cf.params, ...params } });
      if (call !== latest.current) return; // a newer search / page is on its way
      setData(res.data);
      setError('');
    } catch (err) {
      if (call !== latest.current) return;
      setData(null);
      setError(err.response?.data?.message || 'Failed to load this report.');
    } finally {
      if (call === latest.current) setLoading(false);
    }
  }, [url, params, page, search, cf.params]);

  useEffect(() => { load(); }, [load]);

  // Every row that matches the search and filters, for the downloads.
  // A request added meanwhile shifts the pages: a repeated row is kept once.
  const fetchAll = async () => {
    const rows = new Map();
    let pages = 1;
    for (let p = 1; p <= pages; p += 1) {
      const res = await api.get(url, { params: { search, ...cf.params, ...params, page: p, pageSize: EXPORT_PAGE_SIZE, export: 1 } });
      pages = res.data.totalPages;
      res.data.rows.forEach((row) => rows.set(row.request_id ?? row.id ?? row.employee_code, row));
    }
    return [...rows.values()];
  };

  return {
    cf,
    fetchAll,
    data,
    rows: data?.rows || [],
    loading,
    error,
    search,
    setSearch: (value) => { setPage(1); setSearchText(value); },
    offset: (page - 1) * REPORT_PAGE_SIZE,
    footer: {
      total: data?.totalCount || 0,
      unfilteredTotal: data?.unfilteredCount || 0,
      filtered: cf.active || search.trim() !== '',
      page,
      pageSize: REPORT_PAGE_SIZE,
      totalPages: data?.totalPages || 1,
      onPageChange: setPage
    }
  };
}
