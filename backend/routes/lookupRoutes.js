const express = require('express');
const { listProfitCenters, profitCenterNames } = require('../utils/orgLookup');
const { getCities } = require('../utils/locations');
const { authenticate, authorize } = require('../middleware/authMiddleware');
const { LOGIN_ROLES } = require('../utils/rbac');
const { sql, connectDB } = require('../config/db');
const { getCityClass } = require('../utils/cityClass');
const { getHotelEntitlement } = require('../utils/policyCaps');

/**
 * Read-only reference lists any logged-in user may need for dropdowns
 * (Org Master's own CRUD stays MainAdmin-only under /api/admin/org).
 */
const router = express.Router();

router.use(authenticate, authorize(...LOGIN_ROLES));

// GET /api/lookups/profit-centers
//   -> { profitCenters: string[], names: { [code]: 'Profit Center Name' } }
router.get('/profit-centers', async (req, res) => {
  try {
    const [profitCenters, names] = await Promise.all([listProfitCenters(), profitCenterNames()]);
    return res.status(200).json({ profitCenters, names });
  } catch (error) {
    console.error('Failed to list profit centers:', error);
    return res.status(500).json({ message: 'Server error while loading profit centers.' });
  }
});

// GET /api/lookups/cities?country=IN -> { cities: [{ name, state }] }
router.get('/cities', (req, res) => {
  const country = String(req.query.country || 'IN').trim();
  if (!/^[A-Za-z]{2}$/.test(country)) {
    return res.status(400).json({ message: 'country must be a 2-letter ISO code, e.g. IN.' });
  }
  res.set('Cache-Control', 'private, max-age=86400');
  return res.status(200).json({ cities: getCities(country) });
});

// GET /api/lookups/hotel-entitlement?employeeId=12&city=Mumbai
// -> { entitlement: { policyGrade, cityClass, atActuals, withOvernightStay,
//      withoutOvernightStay, journeyAllowance, remarks } | null }
// Shown next to each hotel on the booking form (Annexure-HRM/23/5-A).
// The same lookup (utils/policyCaps.js) is now ENFORCED when HR
// finalizes a hotel quotation and when a hotel expense is claimed.
router.get('/hotel-entitlement', async (req, res) => {
  const employeeId = Number(req.query.employeeId);
  const cityClass = getCityClass(req.query.city);
  if (!employeeId || !cityClass) return res.status(200).json({ entitlement: null });

  try {
    const pool = await connectDB();
    const emp = (await pool.request().input('id', sql.Int, employeeId)
      .query('SELECT grade, designation FROM tbl_employees WHERE id = @id')).recordset[0];
    if (!emp) return res.status(200).json({ entitlement: null });

    const entitlement = await getHotelEntitlement(pool, emp, req.query.city);
    return res.status(200).json(entitlement ? { entitlement } : { entitlement: null, cityClass });
  } catch (error) {
    console.error('Failed to load hotel entitlement:', error);
    return res.status(200).json({ entitlement: null });
  }
});

module.exports = router;
