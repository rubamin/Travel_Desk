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

function buildPaginatedResponse({ page, pageSize, totalCount, rows }) {
  return {
    page,
    pageSize,
    totalCount,
    totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
    rows
  };
}

module.exports = { parsePagination, buildPaginatedResponse };
