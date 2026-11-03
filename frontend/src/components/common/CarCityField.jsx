import React, { useEffect, useState } from 'react';
import CityPicker from './CityPicker';
import { CAR_QUICK_CITIES } from '../../utils/carCities';

const OTHER = '__other__';

/**
 * Car bookings: From / To city. Vadodara, Halol and Nandesari are the
 * quick picks; "Other city..." opens the searchable India city list.
 *
 * value / onChange work with the plain city string, like CityPicker.
 */
const CarCityField = ({ name, value, onChange, required = false }) => {
  const isQuick = CAR_QUICK_CITIES.includes(value);
  const [other, setOther] = useState(Boolean(value) && !isQuick);

  // Follow values set from outside (route auto-fill, form reset).
  useEffect(() => {
    if (isQuick) setOther(false);
    else if (value) setOther(true);
  }, [value, isQuick]);

  const emit = (next) => onChange?.({ target: { name, value: next, type: 'text' } });

  const handleSelect = (e) => {
    if (e.target.value === OTHER) {
      setOther(true);
      emit('');
    } else {
      setOther(false);
      emit(e.target.value);
    }
  };

  return (
    <>
      <select className="form-select" value={other ? OTHER : (value || '')} onChange={handleSelect} required={required && !other}>
        <option value="">Select city</option>
        {CAR_QUICK_CITIES.map((city) => <option key={city} value={city}>{city}</option>)}
        <option value={OTHER}>Other city...</option>
      </select>
      {other && (
        <div className="mt-2">
          <CityPicker name={name} value={value} onChange={onChange} countryCode="IN" required={required} placeholder="Search other city" />
        </div>
      )}
    </>
  );
};

export default CarCityField;
