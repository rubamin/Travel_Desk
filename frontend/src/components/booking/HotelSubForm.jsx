import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import api from '../../services/api';
import DateTimeInput from '../common/DateTimeInput';
import CityPicker from '../common/CityPicker';
import CountryCityField from '../common/CountryCityField';
import { formatDate } from '../../utils/dateFormat';
import { stayLimits } from '../../utils/tripDates';

export const emptyHotel = () => ({ city: '', arrival_datetime: '', departure_datetime: '', stay_days: '', stay_nights: '', remarks: '' });

/**
 * Hotel entitlement (Annexure-HRM/23/5-A) for the traveler + city.
 * Shown here as guidance; it is ENFORCED later — a hotel quotation above
 * it needs Business Head approval, and a hotel expense claim above it is
 * flagged as a policy deviation.
 */
const Entitlement = ({ employeeId, city }) => {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    let active = true;
    setInfo(null);
    if (!employeeId || !city) return undefined;
    api.get('/lookups/hotel-entitlement', { params: { employeeId, city } })
      .then((res) => { if (active) setInfo(res.data.entitlement || null); })
      .catch(() => {});
    return () => { active = false; };
  }, [employeeId, city]);

  if (!info) return null;
  const rupees = (n) => (n === null || n === undefined ? '—' : `₹${Number(n).toLocaleString('en-IN')}`);
  return (
    <div className="col-12">
      <div className="small text-muted border-start border-3 border-info ps-2">
        Policy entitlement ({info.policyGrade}, City {info.cityClass}):{' '}
        {info.atActuals
          ? 'at actuals.'
          : `${rupees(info.withOvernightStay)}/day with overnight stay · ${rupees(info.withoutOvernightStay)}/day without · journey allowance ${rupees(info.journeyAllowance)}. A hotel above this needs Business Head approval.`}
      </div>
    </div>
  );
};

/**
 * One hotel stay. Stay Nights / Stay Days are filled in from the
 * check-in / check-out dates and can't go above what those dates allow
 * (10 Oct -> 13 Oct: max 3 nights, 4 days).
 */
const HotelCard = ({ hotel, index, total, onChange, onRemove, isInternational, employeeId }) => {
  const limits = stayLimits(hotel.arrival_datetime, hotel.departure_datetime);
  const [notice, setNotice] = useState('');

  const update = (patch) => {
    const next = { ...hotel, ...patch };
    const nextLimits = stayLimits(next.arrival_datetime, next.departure_datetime);
    // Dates changed: (re)fill nights/days, never leaving them above the new maximum.
    if (('arrival_datetime' in patch || 'departure_datetime' in patch) && nextLimits) {
      next.stay_nights = next.stay_nights === '' || Number(next.stay_nights) > nextLimits.nights ? String(nextLimits.nights) : next.stay_nights;
      next.stay_days = next.stay_days === '' || Number(next.stay_days) > nextLimits.days ? String(nextLimits.days) : next.stay_days;
    }
    onChange(index, next);
  };

  const handleChange = (e) => update({ [e.target.name]: e.target.value });

  const handleStayChange = (e) => {
    const { name, value } = e.target;
    const cleaned = value.replace(/\D/g, '');
    const max = name === 'stay_nights' ? limits?.nights : limits?.days;
    if (cleaned !== '' && max !== undefined && Number(cleaned) > max) {
      setNotice(`${name === 'stay_nights' ? 'Stay Nights' : 'Stay Days'} can't be more than ${max} for the selected dates.`);
      update({ [name]: String(max) });
      return;
    }
    setNotice('');
    update({ [name]: cleaned });
  };

  const checkOutBeforeCheckIn = hotel.arrival_datetime && hotel.departure_datetime && hotel.departure_datetime <= hotel.arrival_datetime;

  return (
    <div className="border rounded p-3 bg-light mb-3 position-relative">
      {total > 1 && (
        <button type="button" className="btn btn-sm btn-link text-danger position-absolute top-0 end-0" onClick={() => onRemove(index)} aria-label={`Remove hotel ${index + 1}`}>
          <X size={16} />
        </button>
      )}
      <h6 className="fw-semibold mb-3">{total > 1 ? `Hotel ${index + 1}` : 'Hotel Details'}</h6>
      <div className="row g-3">
        {isInternational ? (
          <CountryCityField label="Hotel City" name="city" value={hotel.city} onChange={handleChange} colClass="col-md-6" />
        ) : (
          <div className="col-md-6">
            <label className="form-label">Hotel City</label>
            <CityPicker name="city" value={hotel.city} onChange={handleChange} countryCode="IN" />
          </div>
        )}
        <div className="col-md-6">
          <label className="form-label">Remarks</label>
          <input className="form-control" name="remarks" value={hotel.remarks} onChange={handleChange} placeholder="e.g. near the plant, preferred hotel" />
        </div>
        <div className="col-md-6">
          <label className="form-label">Start — Check-in <span className="text-danger">*</span></label>
          <DateTimeInput name="arrival_datetime" value={hotel.arrival_datetime} onChange={handleChange} required />
        </div>
        <div className="col-md-6">
          <label className="form-label">End — Check-out <span className="text-danger">*</span></label>
          <DateTimeInput name="departure_datetime" value={hotel.departure_datetime} onChange={handleChange} required />
        </div>
        <div className="col-md-3">
          <label className="form-label">Stay Nights</label>
          <input type="number" min="0" max={limits?.nights} className="form-control" name="stay_nights" value={hotel.stay_nights} onChange={handleStayChange} disabled={!limits} />
        </div>
        <div className="col-md-3">
          <label className="form-label">Stay Days</label>
          <input type="number" min="0" max={limits?.days} className="form-control" name="stay_days" value={hotel.stay_days} onChange={handleStayChange} disabled={!limits} />
        </div>
        <div className="col-md-6 d-flex align-items-end">
          <div className="form-text mb-2">
            {limits
              ? `${formatDate(hotel.arrival_datetime)} → ${formatDate(hotel.departure_datetime)}: up to ${limits.nights} night(s), ${limits.days} day(s).`
              : 'Pick check-in and check-out first.'}
          </div>
        </div>
        {notice && <div className="col-12"><div className="text-warning small">{notice}</div></div>}
        {checkOutBeforeCheckIn && <div className="col-12"><div className="text-danger small">Check-out must be after check-in.</div></div>}
        {!isInternational && <Entitlement employeeId={employeeId} city={hotel.city} />}
      </div>
    </div>
  );
};

/**
 * Hotel list. `allowMultiple` (Round Trip / Multi-city) shows "+ Add
 * Hotel"; otherwise exactly one stay.
 */
const HotelSubForm = ({ hotels, onChange, allowMultiple = false, isInternational = false, employeeId }) => {
  const list = hotels && hotels.length ? hotels : [emptyHotel()];
  const updateHotel = (index, next) => onChange(list.map((h, i) => (i === index ? next : h)));
  const removeHotel = (index) => onChange(list.filter((_, i) => i !== index));

  return (
    <div>
      {list.map((hotel, index) => (
        <HotelCard
          key={index}
          hotel={hotel}
          index={index}
          total={list.length}
          onChange={updateHotel}
          onRemove={removeHotel}
          isInternational={isInternational}
          employeeId={employeeId}
        />
      ))}
      {allowMultiple && list.length < 10 && (
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => onChange([...list, emptyHotel()])}>
          + Add Hotel
        </button>
      )}
      {!allowMultiple && (
        <div className="form-text">Several hotels can be added on Round Trip and Multi-city trips.</div>
      )}
    </div>
  );
};

export default HotelSubForm;
