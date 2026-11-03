/**
 * Car bookings (Request Type = Car) are almost always between the
 * Vadodara office and the Halol / Nandesari plants, so these three are
 * offered as quick picks. Any other city is searched from the full
 * India city list ("Other city..." in the dropdown).
 *
 * A new car booking starts as Vadodara -> Halol.
 */
export const CAR_QUICK_CITIES = ['Vadodara', 'Halol', 'Nandesari'];
export const CAR_DEFAULT_FROM = 'Vadodara';
export const CAR_DEFAULT_TO = 'Halol';
