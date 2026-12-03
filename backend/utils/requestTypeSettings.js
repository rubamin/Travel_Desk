const { sql } = require('../config/db');

/**
 * Per request type settings (database/scripts/043: tbl_request_type_settings).
 *   quotations_enabled - the vendor quotation option (Send for Quotation /
 *                        Quotations) is shown and allowed. Off for Car and
 *                        Train: nobody (user, manager, Admin / HR) sees it.
 * Until 043 is run the defaults below apply.
 */
const DEFAULT_SETTINGS = Object.freeze({
  Car: { quotationsEnabled: false },
  Train: { quotationsEnabled: false },
  'Flight-Domestic': { quotationsEnabled: true },
  'Flight-International': { quotationsEnabled: true }
});

async function getRequestTypeSettings(pool) {
  const out = {};
  Object.entries(DEFAULT_SETTINGS).forEach(([type, value]) => { out[type] = { ...value }; });
  try {
    const rows = (await pool.request().query('SELECT request_type, quotations_enabled FROM tbl_request_type_settings')).recordset;
    rows.forEach((r) => { if (out[r.request_type]) out[r.request_type].quotationsEnabled = Boolean(r.quotations_enabled); });
  } catch (error) {
    if (error.number !== 208) throw error;
  }
  return out;
}

async function saveRequestTypeSetting(pool, requestType, { quotationsEnabled }, userId) {
  await pool.request()
    .input('type', sql.VarChar, requestType)
    .input('q', sql.Bit, quotationsEnabled ? 1 : 0)
    .input('uid', sql.Int, userId || null)
    .query(`
      MERGE tbl_request_type_settings AS t
      USING (SELECT @type AS request_type) AS s ON t.request_type = s.request_type
      WHEN MATCHED THEN UPDATE SET quotations_enabled = @q, updated_by = @uid, updated_at = GETUTCDATE()
      WHEN NOT MATCHED THEN INSERT (request_type, quotations_enabled, updated_by) VALUES (@type, @q, @uid);
    `);
}

/** 'Car' | 'Train' | 'Flight-Domestic' | 'Flight-International' for a tbl_travel_requests row. */
function requestTypeOfRow(row) {
  if (!row) return null;
  if (row.trip_mode === 'Flight') return row.flight_scope === 'International' ? 'Flight-International' : 'Flight-Domestic';
  return row.trip_mode;
}

/** Are vendor quotations allowed on this request? */
async function quotationsEnabledForRequest(pool, requestId) {
  const row = (await pool.request().input('id', sql.Int, requestId)
    .query('SELECT trip_mode, flight_scope FROM tbl_travel_requests WHERE request_id = @id')).recordset[0];
  if (!row) return true;
  const settings = await getRequestTypeSettings(pool);
  return settings[requestTypeOfRow(row)]?.quotationsEnabled !== false;
}

module.exports = {
  DEFAULT_SETTINGS, getRequestTypeSettings, saveRequestTypeSetting, requestTypeOfRow, quotationsEnabledForRequest
};
