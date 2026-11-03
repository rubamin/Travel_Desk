// Mirrors backend/utils/vendorTypes.js — keep isQuotationMandatory in
// sync with that file. Per the BRD's section 9 "Quotation Rules":
// vendor quotation is mandatory only for International-flight
// requests. Car/Taxi never uses the quotation step at all (skip
// straight to ticket upload); Train and Domestic Flight make it
// optional (Admin / HR may send for quotation or skip straight to ticket
// upload).
export function isQuotationMandatory(tripMode, flightScope) {
  return tripMode === 'Flight' && flightScope === 'International';
}