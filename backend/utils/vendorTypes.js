const ALLOWED_VENDOR_TYPES = Object.freeze(['Flight', 'Train', 'Hotel', 'Car']);

/**
 * Parses a comma/semicolon-separated vendor_type string (or an array,
 * for JSON API calls) into a validated, de-duplicated array.
 * Throws with a descriptive message if any value isn't recognized.
 */
function parseVendorTypes(input) {
  const rawList = Array.isArray(input)
    ? input
    : String(input || '')
        .split(/[,;]/)
        .map((v) => v.trim())
        .filter(Boolean);

  const normalized = [...new Set(rawList.map((v) => v.trim()))];

  const invalid = normalized.filter((v) => !ALLOWED_VENDOR_TYPES.includes(v));
  if (invalid.length > 0) {
    throw new Error(
      `Invalid vendor type(s): ${invalid.join(', ')}. Allowed: ${ALLOWED_VENDOR_TYPES.join(', ')}.`
    );
  }

  if (normalized.length === 0) {
    throw new Error('At least one vendor type is required.');
  }

  return normalized;
}

function serializeVendorTypes(types) {
  return types.join(',');
}

/**
 * Per the BRD's section 9 "Quotation Rules": vendor quotation is
 * mandatory only for International-flight requests. Car/Taxi never
 * uses the quotation step at all (skips straight to ticket upload —
 * see uploadTicketByHR in ticketsController.js); Train and Domestic
 * Flight make it optional (HR may send it for quotation or skip
 * straight to ticket upload). This is the single source of truth for
 * that rule on the backend — mirrored (not re-implemented) in
 * frontend/src/utils/vendorTypes.js since the two codebases don't
 * share a module.
 */
function isQuotationMandatory(tripMode, flightScope) {
  return tripMode === 'Flight' && flightScope === 'International';
}

module.exports = { ALLOWED_VENDOR_TYPES, parseVendorTypes, serializeVendorTypes, isQuotationMandatory };