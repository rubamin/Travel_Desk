const { sql } = require('../config/db');

/**
 * Request-derived details for a quotation (cities, dates & times, no. of
 * travelers, journeys, hotels, cars). These always come from
 * the traveler's request — the vendor (or Admin / HR entering a quote
 * on a vendor's behalf) can't type or change them. Used to show them
 * read-only on the quotation forms and to overwrite whatever was
 * posted for those fields when a quote is saved.
 *
 * Trip type, traveler name and class are deliberately NOT included —
 * the vendor only needs the no. of travelers and the dates / times of
 * the service they quote for (journeys for Train / Flight, stays for
 * Hotel, pickups for Car).
 */

const IST_OFFSET_MS = 330 * 60000;

/** A DATETIME (stored as UTC) -> its India calendar date 'YYYY-MM-DD'. */
function istDateOnly(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

async function loadQuoteRequestDetails(pool, requestId, service) {
  const head = await pool.request().input('requestId', sql.Int, requestId).query(`
    SELECT tr.request_id, tr.booking_for, tr.trip_mode, tr.flight_scope,
           tr.from_city, tr.to_city, tr.departure_datetime, tr.arrival_datetime
    FROM tbl_travel_requests tr
    WHERE tr.request_id = @requestId
  `);
  const tr = head.recordset[0];
  if (!tr) return null;

  const svc = service || tr.trip_mode;
  let memberCount = 0;
  if (tr.booking_for === 'Group') {
    try {
      const members = await pool.request().input('requestId', sql.Int, requestId)
        .query('SELECT COUNT(*) AS n FROM tbl_travel_request_members WHERE request_id = @requestId');
      memberCount = members.recordset[0]?.n || 0;
    } catch (e) {
      memberCount = 0;
    }
  }

  // Journeys: Train / Flight legs, or — for a Car request — one row per car.
  let journeys = [];
  let hotels = [];
  let cars = [];
  if (svc === tr.trip_mode && svc !== 'Hotel') {
    const legs = await pool.request().input('requestId', sql.Int, requestId).query(`
      SELECT leg_number, from_city, to_city, pickup_address, drop_address, car_type, departure_datetime, arrival_datetime
      FROM tbl_travel_request_journey WHERE request_id = @requestId ORDER BY leg_number
    `);
    journeys = legs.recordset.map((l) => ({
      number: l.leg_number,
      fromCity: l.from_city,
      toCity: l.to_city,
      pickupAddress: l.pickup_address,
      dropAddress: l.drop_address,
      carType: l.car_type || null,
      departure: l.departure_datetime,
      arrival: l.arrival_datetime
    }));
    if (journeys.length === 0) {
      journeys = [{ number: 1, fromCity: tr.from_city, toCity: tr.to_city, departure: tr.departure_datetime, arrival: tr.arrival_datetime }];
    }
  } else if (svc === 'Hotel') {
    let rows;
    try {
      rows = (await pool.request().input('requestId', sql.Int, requestId).query(`
        SELECT hotel_number, city, arrival_datetime, departure_datetime, stay_nights
        FROM tbl_travel_request_hotel WHERE request_id = @requestId ORDER BY hotel_number, hotel_id
      `)).recordset;
    } catch (lookupError) {
      // database/scripts/021 not applied yet — old single-hotel shape.
      if (lookupError.number !== 207 && lookupError.number !== 208) throw lookupError;
      rows = (await pool.request().input('requestId', sql.Int, requestId).query(`
        SELECT 1 AS hotel_number, NULL AS city, arrival_datetime, departure_datetime, stay_nights
        FROM tbl_travel_request_hotel WHERE request_id = @requestId
      `)).recordset;
    }
    hotels = rows.map((h) => ({
      number: h.hotel_number,
      city: h.city || tr.to_city,
      checkIn: h.arrival_datetime,
      checkOut: h.departure_datetime,
      nights: h.stay_nights
    }));
  } else if (svc === 'Car') {
    try {
      const rows = (await pool.request().input('requestId', sql.Int, requestId).query(`
        SELECT car_number, car_type, city, pickup_address, drop_address, pickup_datetime, drop_datetime
        FROM tbl_travel_request_cars WHERE request_id = @requestId ORDER BY car_number
      `)).recordset;
      cars = rows.map((c) => ({
        number: c.car_number,
        carType: c.car_type || null,
        city: c.city,
        pickupAddress: c.pickup_address,
        dropAddress: c.drop_address,
        pickup: c.pickup_datetime,
        drop: c.drop_datetime
      }));
    } catch (lookupError) {
      if (lookupError.number !== 207 && lookupError.number !== 208) throw lookupError;
    }
  }

  // The first date of the quoted service — stored on tbl_quotations.travel_date.
  const firstMoment = (journeys[0] && journeys[0].departure)
    || (hotels[0] && hotels[0].checkIn)
    || (cars[0] && cars[0].pickup)
    || tr.departure_datetime;

  return {
    requestId: tr.request_id,
    service: svc,
    requestType: tr.trip_mode,
    flightScope: tr.flight_scope,
    bookingFor: tr.booking_for,
    travelerCount: tr.booking_for === 'Group' ? memberCount + 1 : 1,
    fromLocation: tr.from_city,
    toLocation: tr.to_city,
    travelDate: istDateOnly(firstMoment),
    journeys,
    hotels,
    cars
  };
}

module.exports = { loadQuoteRequestDetails, istDateOnly };
