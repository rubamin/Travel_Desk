import React from 'react';
import { X } from 'lucide-react';
import DateTimeInput from '../common/DateTimeInput';
import CityPicker from '../common/CityPicker';
import CountryCityField from '../common/CountryCityField';
import CarCityField from '../common/CarCityField';

// "Select Car" options on a Car booking (backend CAR_TYPES in requestController.js).
export const CAR_TYPES = ['Sedan', 'SUV'];

// Car / Train / Domestic Flight: searchable list of every city in India.
const IndiaCityField = ({ label, name, value, onChange, required }) => (
  <div className="col-md-3">
    <label className="form-label">{label}{required && <> <span className="text-danger">*</span></>}</label>
    <CityPicker name={name} value={value} onChange={onChange} countryCode="IN" required={required} />
  </div>
);

/**
 * `requestType` is 'Car' | 'Train' | 'Flight-Domestic' | 'Flight-International'
 * — drives which fields are shown. Each instance is one journey (one
 * from → to hop) of the trip.
 */
const JourneyLegForm = ({ leg, requestType, legIndex, onChange, onRemove, canRemove, hideTravelerFields = false, ageLocked = false, autoRouted = false }) => {
  const isInternational = requestType === 'Flight-International';

  const handleChange = (e) => {
    const { name, value } = e.target;
    onChange(legIndex, { ...leg, [name]: value });
  };

  return (
    <div className="border rounded p-3 mb-3 position-relative">
      {canRemove && (
        <button
          type="button"
          className="btn btn-sm btn-link text-danger position-absolute top-0 end-0"
          onClick={() => onRemove(legIndex)}
        >
          <X size={16} />
        </button>
      )}
      {/* Car bookings: every "journey" is one car. */}
      <h6 className="fw-semibold mb-1">{requestType === 'Car' ? `Car ${legIndex + 1}` : `Journey ${legIndex + 1}`}</h6>
      <div className="form-text mt-0 mb-3">
        {autoRouted
          ? `${requestType === 'Car' ? 'Pickup / From' : 'From'} continues from the previous ${requestType === 'Car' ? 'car' : 'journey'}, ${requestType === 'Car' ? 'Drop / To' : 'To'} returns to where ${requestType === 'Car' ? 'Car' : 'Journey'} 1 started — change if needed.`
          : '\u00a0'}
      </div>

      <div className="row g-3">
        {isInternational ? (
          // International: country first, then a city of that country.
          <>
            <CountryCityField label="From" name="from_city" value={leg.from_city} onChange={handleChange} required />
            <CountryCityField label="To" name="to_city" value={leg.to_city} onChange={handleChange} required />
          </>
        ) : requestType === 'Car' ? (
          // Car: Vadodara / Halol / Nandesari quick picks, or search any other city.
          <>
            <div className="col-md-3">
              <label className="form-label">From City <span className="text-danger">*</span></label>
              <CarCityField name="from_city" value={leg.from_city} onChange={handleChange} required />
            </div>
            <div className="col-md-3">
              <label className="form-label">To City <span className="text-danger">*</span></label>
              <CarCityField name="to_city" value={leg.to_city} onChange={handleChange} required />
            </div>
          </>
        ) : (
          <>
            <IndiaCityField label="From City" name="from_city" value={leg.from_city} onChange={handleChange} required />
            <IndiaCityField label="To City" name="to_city" value={leg.to_city} onChange={handleChange} required />
          </>
        )}

        {requestType === 'Car' && (
          <>
            <div className="col-md-3">
              <label className="form-label">Select Car <span className="text-danger">*</span></label>
              <select className="form-select" name="car_type" value={leg.car_type || ''} onChange={handleChange} required>
                <option value="">— Select car —</option>
                {CAR_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
            <div className="col-md-6">
              <label className="form-label">Pickup Address <span className="text-danger">*</span></label>
              <input className="form-control" name="pickup_address" value={leg.pickup_address} onChange={handleChange} required />
            </div>
            <div className="col-md-6">
              <label className="form-label">Drop Address <span className="text-danger">*</span></label>
              <input className="form-control" name="drop_address" value={leg.drop_address} onChange={handleChange} required />
            </div>
          </>
        )}

        {/* Each journey / car carries its own start and end date-time —
            the trip dates are calculated from these. */}
        <div className="col-md-6">
          <label className="form-label">{requestType === 'Car' ? 'Start — Pickup Date & Time' : 'Start — Departure Date & Time'} <span className="text-danger">*</span></label>
          <DateTimeInput name="departure_datetime" value={leg.departure_datetime} onChange={handleChange} required />
        </div>

        <div className="col-md-6">
          <label className="form-label">{requestType === 'Car' ? 'End — Drop Date & Time' : 'End — Arrival Date & Time'} <span className="text-danger">*</span></label>
          <DateTimeInput name="arrival_datetime" value={leg.arrival_datetime} onChange={handleChange} required />
        </div>

        {/* Per-person fields (Frequent Flyer, Age, Name as per Aadhaar).
            Group bookings collect these for every traveler in one
            "Traveler Details" table instead, so they're hidden here. */}
        {!hideTravelerFields && (requestType === 'Flight-Domestic' || requestType === 'Flight-International') && (
          <div className="col-md-3">
            <label className="form-label">Frequent Flyer Number <span className="text-danger">*</span></label>
            <input className="form-control" name="frequent_flyer_number" value={leg.frequent_flyer_number} onChange={handleChange} required />
          </div>
        )}

        {!hideTravelerFields && requestType === 'Train' && (
          <>
            <div className="col-md-3">
              <label className="form-label">Age <span className="text-danger">*</span></label>
              <input
                type="number"
                className="form-control"
                name="age_years"
                value={leg.age_years}
                onChange={handleChange}
                readOnly={ageLocked}
                required
              />
              {ageLocked && <div className="form-text">From Date of Birth on record.</div>}
            </div>
            <div className="col-md-3">
              <label className="form-label">Booking Name (as per Aadhaar) <span className="text-danger">*</span></label>
              <input className="form-control" name="booking_name_aadhaar" value={leg.booking_name_aadhaar} onChange={handleChange} required />
              <div className="form-text">Auto-filled from My Profile → Name as per Aadhaar.</div>
            </div>
          </>
        )}

        <div className="col-12">
          <label className="form-label">Remarks</label>
          <input className="form-control" name="remarks" value={leg.remarks} onChange={handleChange} />
        </div>

        {leg.arrival_datetime && leg.departure_datetime && leg.arrival_datetime < leg.departure_datetime && (
          <div className="col-12">
            <div className="text-danger small">{requestType === 'Car' ? 'Drop (end) cannot be before pickup (start).' : 'Arrival cannot be before departure.'}</div>
          </div>
        )}
      </div>
    </div>
  );
};

export default JourneyLegForm;
