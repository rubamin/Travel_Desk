// ==========================================================
// Column filters for the paged lists (the filter row under each table
// heading: frontend/src/components/common/ColumnFilters.jsx).
//
// The browser sends one query parameter per filled column:
//   ?f_employee_name=ravi&f_status=Active
// Each list endpoint passes the columns it allows, as
//   { key: 'SQL expression' }                      -> "contains" (LIKE %x%)
//   { key: { sql: 'SQL expression', exact: true } } -> "equals"
// Only listed keys are used and every value is a bound parameter, so
// nothing the user types ever becomes part of the SQL text.
// ==========================================================
const { sql } = require('../config/db');

const PREFIX = 'f_';
const MAX_LENGTH = 200;

/** The filled column filters in `query`, limited to the allowed keys. */
function readColumnFilters(query, columns) {
  const filters = {};
  Object.keys(columns).forEach((key) => {
    const raw = query?.[`${PREFIX}${key}`];
    const value = String(Array.isArray(raw) ? raw[0] : raw ?? '').trim().slice(0, MAX_LENGTH);
    if (value) filters[key] = value;
  });
  return filters;
}

// LIKE treats % _ [ as wildcards: make them literal.
const escapeLike = (value) => value.replace(/[[%_]/g, (c) => `[${c}]`);

/**
 * Binds the filters on `request` and returns the SQL to append to the
 * WHERE clause (" AND (...) AND (...)", or "" when nothing is filled).
 * Call it once per request object (count query and list query).
 */
function columnFilterSql(request, query, columns) {
  const filters = readColumnFilters(query, columns);
  return Object.entries(filters).map(([key, value], index) => {
    const def = typeof columns[key] === 'string' ? { sql: columns[key] } : columns[key];
    const name = `cf${index}`;
    if (def.exact) {
      request.input(name, sql.NVarChar(MAX_LENGTH), value);
      return ` AND (CAST(${def.sql} AS NVARCHAR(4000)) = @${name})`;
    }
    request.input(name, sql.NVarChar(MAX_LENGTH + 2), `%${escapeLike(value)}%`);
    return ` AND (CAST(${def.sql} AS NVARCHAR(4000)) LIKE @${name})`;
  }).join('');
}

module.exports = { columnFilterSql, readColumnFilters };
