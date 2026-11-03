const { sql } = require('../config/db');
const { journeyServiceOf } = require('./hrAccess');
const { computeQuoteCap } = require('./policyCaps');

/**
 * Booking items of a request and the policy position of each service.
 * Shared by ticketsController.js (HR upload page) and hrBookingStep.js
 * (the Admin / HR step of the approval workflow).
 */

/** Ticket service_type (Flight-Domestic / Flight-International / ...) -> quotation service (Flight / ...). */
const quoteServiceOf = (serviceType) => (String(serviceType || '').startsWith('Flight') ? 'Flight' : serviceType);

/**
 * Every bookable item on a request: each journey (or car, for Car
 * requests), each hotel, each add-on car — with a short label used in
 * the UI and the history ("Journey 1: Vadodara → Mumbai").
 */
async function getBookingItems(pool, travelRequest) {
  const id = travelRequest.request_id;
  const journeyService = journeyServiceOf(travelRequest);
  const items = [];
  const legs = (await pool.request().input('id', sql.Int, id).query(`
    SELECT journey_id, leg_number, from_city, to_city FROM tbl_travel_request_journey WHERE request_id = @id ORDER BY leg_number
  `)).recordset;
  legs.forEach((l) => items.push({
    itemType: 'Journey',
    itemId: l.journey_id,
    serviceType: journeyService,
    label: `${travelRequest.trip_mode === 'Car' ? 'Car' : 'Journey'} ${l.leg_number}: ${l.from_city || '—'} → ${l.to_city || '—'}`
  }));
  try {
    const hotels = (await pool.request().input('id', sql.Int, id).query(`
      SELECT hotel_id, hotel_number, city FROM tbl_travel_request_hotel WHERE request_id = @id ORDER BY hotel_number, hotel_id
    `)).recordset;
    hotels.forEach((h, i) => items.push({ itemType: 'Hotel', itemId: h.hotel_id, serviceType: 'Hotel', label: `Hotel ${h.hotel_number || i + 1}: ${h.city || '—'}` }));
    const cars = (await pool.request().input('id', sql.Int, id).query(`
      SELECT car_id, car_number, city, pickup_address, drop_address FROM tbl_travel_request_cars WHERE request_id = @id ORDER BY car_number
    `)).recordset;
    cars.forEach((c) => items.push({ itemType: 'Car', itemId: c.car_id, serviceType: 'Car', label: `Car ${c.car_number}: ${c.pickup_address || c.city || '—'} → ${c.drop_address || '—'}` }));
  } catch (error) {
    if (error.number !== 207 && error.number !== 208) throw error;
  }
  return items;
}

/**
 * Latest amount entered on each booking of one service, keyed
 * "Journey:12" / "Hotel:4". Re-entering an amount for a booking
 * replaces its earlier one — it is never counted twice.
 */
async function latestItemAmounts(pool, requestId, quoteService) {
  const rows = (await pool.request().input('requestId', sql.Int, requestId).query(`
    SELECT item_type, item_id, service_type, amount FROM tbl_tickets
    WHERE request_id = @requestId AND amount IS NOT NULL AND item_type IS NOT NULL
    ORDER BY ticket_id DESC
  `)).recordset;
  const amounts = {};
  rows.forEach((r) => {
    const key = `${r.item_type}:${r.item_id}`;
    if (quoteServiceOf(r.service_type) === quoteService && !(key in amounts)) amounts[key] = Number(r.amount);
  });
  return amounts;
}

/**
 * Policy position of one service (Car / Train / Flight / Hotel) when
 * Admin / HR books it. A finalized vendor quotation was already checked
 * against the policy (hrVendorController.finalizeQuotation), so nothing
 * more is needed. Otherwise the amounts entered on its bookings are
 * added up and compared with the same limit a quotation would get.
 */
async function servicePolicyStatus(pool, requestId, quoteService) {
  const finalized = (await pool.request()
    .input('requestId', sql.Int, requestId)
    .input('service', sql.VarChar, quoteService)
    .query(`
      SELECT TOP 1 q.amount_gst_inclusive FROM tbl_quotations q
      INNER JOIN tbl_travel_requests r ON r.request_id = q.request_id
      WHERE q.request_id = @requestId AND q.quote_status = 'Finalized'
        AND COALESCE(q.service_type, q.travel_type, r.trip_mode) = @service
    `)).recordset[0];
  if (finalized) {
    return { service: quoteService, quoteFinalized: true, quoteAmount: Number(finalized.amount_gst_inclusive || 0), cap: null, amounts: {}, total: 0 };
  }
  const capCheck = await computeQuoteCap(pool, requestId, quoteService);
  const amounts = await latestItemAmounts(pool, requestId, quoteService);
  const total = Object.values(amounts).reduce((sum, n) => sum + n, 0);
  return {
    service: quoteService,
    quoteFinalized: false,
    cap: capCheck.cap,
    basis: capCheck.basis,
    notEligible: Boolean(capCheck.notEligible),
    amounts,
    total
  };
}

module.exports = { quoteServiceOf, getBookingItems, latestItemAmounts, servicePolicyStatus };
