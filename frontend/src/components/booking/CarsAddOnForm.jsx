import React from 'react';
import { X } from 'lucide-react';
import DateTimeInput from '../common/DateTimeInput';
import CityPicker from '../common/CityPicker';
import { CAR_TYPES } from './JourneyLegForm';

export const emptyCar = () => ({ car_type: '', city: '', pickup_address: '', drop_address: '', pickup_datetime: '', drop_datetime: '', remarks: '' });

/**
 * Next car continues the route: it picks up where the previous car
 * dropped, and drops back at Car 1's pickup point (same city). Both
 * fields stay editable.
 */
export const nextCar = (list) => {
  const first = list[0] || {};
  const last = list[list.length - 1] || {};
  return { ...emptyCar(), car_type: last.car_type || '', city: last.city || '', pickup_address: last.drop_address || '', drop_address: first.pickup_address || '' };
};

/**
 * Cars added on top of a Train / Flight booking (airport / station
 * pickup-drop, local travel at the destination). Any number of cars,
 * each with its own pickup and drop.
 */
const CarsAddOnForm = ({ cars, onChange, showCity = true }) => {
  const list = cars && cars.length ? cars : [emptyCar()];
  const update = (index, patch) => onChange(list.map((c, i) => (i === index ? { ...c, ...patch } : c)));

  return (
    <div>
      {list.map((car, index) => {
        const handleChange = (e) => update(index, { [e.target.name]: e.target.value });
        const endBeforeStart = car.pickup_datetime && car.drop_datetime && car.drop_datetime < car.pickup_datetime;
        return (
          <div className="border rounded p-3 mb-3 bg-white position-relative" key={index}>
            {list.length > 1 && (
              <button type="button" className="btn btn-sm btn-link text-danger position-absolute top-0 end-0" onClick={() => onChange(list.filter((_, i) => i !== index))} aria-label={`Remove car ${index + 1}`}>
                <X size={16} />
              </button>
            )}
            <h6 className="fw-semibold mb-3">Car {index + 1}</h6>
            <div className="row g-3">
              <div className="col-md-4">
                <label className="form-label">Select Car <span className="text-danger">*</span></label>
                <select className="form-select" name="car_type" value={car.car_type || ''} onChange={handleChange} required>
                  <option value="">— Select car —</option>
                  {CAR_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div className="w-100 d-none d-md-block" />
              {showCity && (
                <div className="col-md-4">
                  <label className="form-label">City</label>
                  <CityPicker name="city" value={car.city} onChange={handleChange} countryCode="IN" />
                </div>
              )}
              <div className={showCity ? 'col-md-4' : 'col-md-6'}>
                <label className="form-label">Pickup Address <span className="text-danger">*</span></label>
                <input className="form-control" name="pickup_address" value={car.pickup_address} onChange={handleChange} required />
              </div>
              <div className={showCity ? 'col-md-4' : 'col-md-6'}>
                <label className="form-label">Drop Address <span className="text-danger">*</span></label>
                <input className="form-control" name="drop_address" value={car.drop_address} onChange={handleChange} required />
              </div>
              <div className="col-md-6">
                <label className="form-label">Start — Pickup Date & Time <span className="text-danger">*</span></label>
                <DateTimeInput name="pickup_datetime" value={car.pickup_datetime} onChange={handleChange} required />
              </div>
              <div className="col-md-6">
                <label className="form-label">End — Drop Date & Time <span className="text-danger">*</span></label>
                <DateTimeInput name="drop_datetime" value={car.drop_datetime} onChange={handleChange} required />
              </div>
              <div className="col-12">
                <label className="form-label">Remarks</label>
                <input className="form-control" name="remarks" value={car.remarks} onChange={handleChange} />
              </div>
              {endBeforeStart && (
                <div className="col-12">
                  <div className="text-danger small">Drop (end) cannot be before pickup (start).</div>
                </div>
              )}
            </div>
          </div>
        );
      })}
      {list.length < 10 && (
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => onChange([...list, nextCar(list)])}>
          + Add Car
        </button>
      )}
    </div>
  );
};

export default CarsAddOnForm;
