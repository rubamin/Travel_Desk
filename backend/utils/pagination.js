const { readColumnFilters } = require('./columnFilters');

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

/**
 * Parses page/pageSize query params into safe integers plus a computed
 * OFFSET, for use with SQL Server's `OFFSET ... FETCH NEXT ...` paging.
 */
function parsePagination(query = {}) {
  let page = parseInt(query.page, 10);
  let pageSize = parseInt(query.pageSize, 10);

  if (!Number.isFinite(page) || page < 1) page = 1;
  if (!Number.isFinite(pageSize) || pageSize < 1) pageSize = DEFAULT_PAGE_SIZE;
  if (pageSize > MAX_PAGE_SIZE) pageSize = MAX_PAGE_SIZE;

  return { page, pageSize, offset: (page - 1) * pageSize };
}

/**
 * True when the list is narrowed by the search box, a status drop-down
 * (`extraKeys`) or any allowed column filter. Only then does an endpoint
 * need the extra "unfiltered" COUNT(*) for the table footer
 * ("12 matching records (filtered from 45 total)").
 */
function hasListFilters(query = {}, filterColumns = {}, extraKeys = ['search']) {
  const extraActive = extraKeys.some((key) => String(query[key] ?? '').trim() !== '');
  return extraActive || Object.keys(readColumnFilters(query, filterColumns)).length > 0;
}

/**
 * `unfilteredCount` (optional) = rows the user could see with no search /
 * status / column filter. Defaults to totalCount so every response has it.
 */
function buildPaginatedResponse({ page, pageSize, totalCount, rows, unfilteredCount }) {
  return {
    page,
    pageSize,
    totalCount,
    unfilteredCount: unfilteredCount ?? totalCount,
    totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
    rows
  };
}

module.exports = { parsePagination, buildPaginatedResponse, hasListFilters };
