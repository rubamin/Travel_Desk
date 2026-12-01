import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { canBookOnBehalf } from '../utils/rbac';
import FileDropzone from '../components/booking/FileDropzone';
import DateTimeInput from '../components/common/DateTimeInput';
import ProfitCenterSelect from '../components/common/ProfitCenterSelect';
import { toLocalDateTimeValue, formatDate } from '../utils/dateFormat';
import { dateOnly } from '../utils/tripDates';
import CityPicker from '../components/common/CityPicker';
import CountryCityField from '../components/common/CountryCityField';
import CarCityField from '../components/common/CarCityField';

const initialState = {
  booking_for: 'Self',
  target_employee_code: '',
  visitor_name: '',
  visitor_mobile: '',
  trip_mode: 'Flight',
  flight_scope: 'Domestic',
  trip_type: 'Round-trip',
  from_city: '',
  to_city: '',
  departure_datetime: '',
  arrival_datetime: '',
  trip_start_date: '',
  trip_end_date: '',
  profit_center: '',
  frequent_flyer_number: '',
  train_age: '',
  booking_name_aadhaar: '',
  budget_amount: '',
  visa_required: false,
  advance_required: false,
  passport_required: false,
  hotel_required: false,
  gift_required: false,
  business_justification: '',
  admin_routing_location: '',
  assigned_admin: ''
};

// The date/time fields keep "YYYY-MM-DDTHH:mm" (local time); the API
// returns full ISO timestamps — converted to local time here so the
// edit form shows the same time the request was booked for.
const toDateTimeLocal = (isoValue) => toLocalDateTimeValue(isoValue);

const TravelRequestForm = () => {
  const { user, role } = useAuth();
  const canUseOnBehalf = canBookOnBehalf(role);
  const navigate = useNavigate();
  const { id: editId } = useParams();
  const isEditMode = Boolean(editId);

  const [form, setForm] = useState(initialState);
  const isInternational = form.trip_mode === 'Flight' && form.flight_scope === 'International';
  const [files, setFiles] = useState([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [message, setMessage] = useState('');
  const [loadingExisting, setLoadingExisting] = useState(isEditMode);

  useEffect(() => {
    if (!canUseOnBehalf && form.booking_for === 'On Behalf Of') {
      setForm((prev) => ({ ...prev, booking_for: 'Self', target_employee_code: '' }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canUseOnBehalf]);

  useEffect(() => {
    if (!isEditMode) return;

    let isMounted = true;
    api
      .get(`/requests/${editId}`)
      .then((response) => {
        if (!isMounted) return;
        const r = response.data.request;

        // Drafts saved from Book Travel (any step) continue there.
        if (response.data.canContinueDraft) {
          navigate(`/travel-request?draft=${editId}`, { replace: true });
          return;
        }

        if (!response.data.canEdit) {
          setMessage('This request can no longer be edited (only Draft or Needs More Info requests can be).');
          return;
        }

        setForm({
          booking_for: r.booking_for,
          target_employee_code: r.target_employee_code || '',
          visitor_name: r.visitor_name || '',
          visitor_mobile: r.visitor_mobile || '',
          trip_mode: r.trip_mode,
          flight_scope: r.flight_scope || 'Domestic',
          trip_type: r.trip_type,
          from_city: r.from_city,
          to_city: r.to_city,
          departure_datetime: toDateTimeLocal(r.departure_datetime),
          arrival_datetime: toDateTimeLocal(r.arrival_datetime),
          trip_start_date: dateOnly(r.trip_start_date),
          trip_end_date: dateOnly(r.trip_end_date),
          profit_center: r.profit_center,
          frequent_flyer_number: r.frequent_flyer_number || '',
          train_age: r.train_age || '',
          booking_name_aadhaar: r.booking_name_aadhaar || '',
          budget_amount: r.budget_amount || '',
          visa_required: Boolean(r.visa_required),
          advance_required: Boolean(r.advance_required),
          passport_required: Boolean(r.passport_required),
          hotel_required: Boolean(r.hotel_required),
          gift_required: Boolean(r.gift_required),
          business_justification: r.business_justification || '',
          admin_routing_location: r.admin_routing_location || '',
          assigned_admin: r.assigned_admin || ''
        });
      })
      .catch((err) => setMessage(err.response?.data?.message || 'Failed to load this request.'))
      .finally(() => { if (isMounted) setLoadingExisting(false); });

    return () => { isMounted = false; };
  }, [editId, isEditMode]);

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    setForm((prev) => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value
    }));
  };

  const buildPayload = (isDraft) => ({
    ...form,
    // Seat / Meal / Class preferences are no longer collected.
    seat_preference: null,
    meal_preference: null,
    class_preference: null,
    flight_scope: form.trip_mode === 'Flight' ? form.flight_scope : null,
    hotel_required: form.trip_mode !== 'Car' && !isInternational && form.hotel_required,
    budget_amount: form.budget_amount ? Number(form.budget_amount) : null,
    train_age: form.train_age ? Number(form.train_age) : null,
    attachment_path: files[0] ? files[0].name : null,
    isDraft
  });

  const handleSubmit = async (e, isDraft = false) => {
    e.preventDefault();
    setIsSubmitting(true);
    setMessage('');

    try {
      const payload = buildPayload(isDraft);

      if (isEditMode) {
        const response = await api.put(`/requests/${editId}`, payload);
        setMessage(`Request updated. Status: ${response.data.status}.`);
        setTimeout(() => navigate(`/requests/${editId}`), 800);
      } else {
        const response = await api.post('/requests', payload);
        setMessage(
          isDraft
            ? `Saved as draft. Request ID: ${response.data.requestId}.`
            : `Travel request submitted successfully. Request ID: ${response.data.requestId}.`
        );
        setForm(initialState);
        setFiles([]);
      }
    } catch (error) {
      console.error(error);
      setMessage(error.response?.data?.message || 'Failed to save travel request.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loadingExisting) {
    return <div className="p-4 text-muted">Loading request...</div>;
  }

  return (
    <div className="p-4">
      <div className="d-flex justify-content-between align-items-center mb-4">
        <div>
          <h2 className="fw-bold mb-1">{isEditMode ? `Edit Request #${editId}` : 'Travel Request'}</h2>
          <p className="text-muted mb-0">
            {isEditMode ? 'Update the details below and save.' : 'Submit a new travel request for your trip, or save it as a draft.'}
          </p>
        </div>
      </div>

      {message && (
        <div className={`alert ${message.toLowerCase().includes('fail') ? 'alert-danger' : 'alert-info'}`} role="alert">
          {message}
        </div>
      )}

      <form className="card shadow-sm p-4" onSubmit={(e) => handleSubmit(e, false)}>
        <div className="row g-3">
          <div className="col-md-6">
            <label className="form-label">Booking For</label>
            {/* Group bookings keep their travelers/approver from the Book
                Travel page, so the type can't be switched here. */}
            <select className="form-select" name="booking_for" value={form.booking_for} onChange={handleChange} disabled={form.booking_for === 'Group'}>
              {form.booking_for === 'Group' && <option value="Group">Group Booking</option>}
              <option value="Self">Self</option>
              {/* Business rule: "On Behalf Of" is visible to every role;
                  the restriction is on who may be the TARGET employee —
                  only MD (MainAdmin) / Business Head — enforced by the
                  backend on submit and by the employee search endpoint. */}
              {canUseOnBehalf && <option value="On Behalf Of">On Behalf Of</option>}
              <option value="Visitor">Visitor</option>
            </select>
          </div>

          <div className="col-md-6">
            <label className="form-label">Requester</label>
            <input
              className="form-control"
              value={`${user?.employeeName || user?.employeeId || ''} (${role})`}
              disabled
              readOnly
            />
          </div>

          {form.booking_for === 'On Behalf Of' && (
            <div className="col-md-6">
              <label className="form-label">Target Employee Code</label>
              <input className="form-control" name="target_employee_code" value={form.target_employee_code} onChange={handleChange} required />
              <div className="form-text">Must be an employee with the role MD or Business Head.</div>
            </div>
          )}

          {form.booking_for === 'Visitor' && (
            <>
              <div className="col-md-6">
                <label className="form-label">Visitor Name</label>
                <input className="form-control" name="visitor_name" value={form.visitor_name} onChange={handleChange} required />
              </div>
              <div className="col-md-6">
                <label className="form-label">Visitor Mobile</label>
                <input className="form-control" name="visitor_mobile" value={form.visitor_mobile} onChange={handleChange} required />
              </div>
            </>
          )}

          <div className="col-md-6">
            <label className="form-label">Trip Mode</label>
            <select className="form-select" name="trip_mode" value={form.trip_mode} onChange={handleChange}>
              <option value="Flight">Flight</option>
              <option value="Train">Train</option>
              <option value="Car">Car</option>
            </select>
          </div>

          {form.trip_mode === 'Flight' && (
            <div className="col-md-6">
              <label className="form-label">Flight Scope</label>
              <select className="form-select" name="flight_scope" value={form.flight_scope} onChange={handleChange}>
                <option value="Domestic">Domestic</option>
                <option value="International">International</option>
              </select>
              <div className="form-text">International flights route to BusinessHead for pre-approval.</div>
            </div>
          )}

          <div className="col-md-6">
            <label className="form-label">Trip Type</label>
            <select className="form-select" name="trip_type" value={form.trip_type} onChange={handleChange}>
              <option value="One-way">One-way</option>
              <option value="Round-trip">Round-trip</option>
              <option value="Multi-city">Multi-city</option>
            </select>
          </div>

          {isInternational ? (
            // International: country first, then a city of that country.
            <>
              <CountryCityField label="From" name="from_city" value={form.from_city} onChange={handleChange} required />
              <CountryCityField label="To" name="to_city" value={form.to_city} onChange={handleChange} required />
            </>
          ) : form.trip_mode === 'Car' ? (
            // Car: Vadodara / Halol / Nandesari quick picks, or search any other city.
            <>
              <div className="col-md-6">
                <label className="form-label">From City</label>
                <CarCityField name="from_city" value={form.from_city} onChange={handleChange} required />
              </div>
              <div className="col-md-6">
                <label className="form-label">To City</label>
                <CarCityField name="to_city" value={form.to_city} onChange={handleChange} required />
              </div>
            </>
          ) : (
            <>
              <div className="col-md-6">
                <label className="form-label">From City</label>
                <CityPicker name="from_city" value={form.from_city} onChange={handleChange} countryCode="IN" required />
              </div>
              <div className="col-md-6">
                <label className="form-label">To City</label>
                <CityPicker name="to_city" value={form.to_city} onChange={handleChange} countryCode="IN" required />
              </div>
            </>
          )}

          <div className="col-md-6">
            <label className="form-label">Departure</label>
            <DateTimeInput name="departure_datetime" value={form.departure_datetime} onChange={handleChange} required />
          </div>

          <div className="col-md-6">
            <label className="form-label">Arrival</label>
            <DateTimeInput name="arrival_datetime" value={form.arrival_datetime} onChange={handleChange} required />
          </div>

          <div className="col-md-6">
            <label className="form-label">Profit Center <span className="text-danger">*</span></label>
            <ProfitCenterSelect name="profit_center" value={form.profit_center} onChange={handleChange} required />
            <div className="form-text">Admin / HR approval follows this profit center.</div>
          </div>

          <div className="col-md-6 d-flex align-items-end">
            <div className="form-text mb-2">
              Trip dates are calculated from the journey, hotel and car dates
              {form.trip_start_date ? ` (currently ${formatDate(form.trip_start_date)} – ${formatDate(form.trip_end_date)})` : ''}.
            </div>
          </div>

          <div className="col-md-6">
            <label className="form-label">Frequent Flyer Number</label>
            <input className="form-control" name="frequent_flyer_number" value={form.frequent_flyer_number} onChange={handleChange} />
          </div>

          <div className="col-md-6">
            <label className="form-label">Train Age</label>
            <input className="form-control" type="number" name="train_age" value={form.train_age} onChange={handleChange} />
          </div>

          <div className="col-md-6">
            <label className="form-label">Booking Name / Aadhaar</label>
            <input className="form-control" name="booking_name_aadhaar" value={form.booking_name_aadhaar} onChange={handleChange} />
          </div>

          {isInternational && (
            <div className="col-md-6">
              <label className="form-label">Budget Amount</label>
              <input className="form-control" type="number" name="budget_amount" value={form.budget_amount} onChange={handleChange} />
            </div>
          )}

          <div className="col-md-6">
            <label className="form-label">Admin Routing Location</label>
            <input className="form-control" name="admin_routing_location" value={form.admin_routing_location} onChange={handleChange} />
          </div>

          <div className="col-md-6">
            <label className="form-label">Assigned Admin</label>
            <input className="form-control" name="assigned_admin" value={form.assigned_admin} onChange={handleChange} />
          </div>

          <div className="col-12">
            <label className="form-label">Business Justification <span className="text-muted small">(optional)</span></label>
            <textarea className="form-control" name="business_justification" rows="4" value={form.business_justification} onChange={handleChange} />
          </div>

          <div className="col-12">
            <FileDropzone label="Upload Supporting Documents" multiple={false} files={files} onChange={setFiles} />
          </div>

          <div className="col-12">
            <div className="row g-2">
              {[
                // Hotel only for Train / Domestic Flight bookings.
                ...(form.trip_mode !== 'Car' && !isInternational ? [['hotel_required', 'Hotel Required']] : []),
                // Visa/Advance/Passport/Gift only apply to International
                // travel — hidden entirely for a domestic booking.
                ...(isInternational
                  ? [
                    ['visa_required', 'Visa Required'],
                    ['advance_required', 'Advance Required'],
                    ['passport_required', 'Passport Required'],
                    ['gift_required', 'Gift Required']
                  ]
                  : [])
              ].map(([name, label]) => (
                <div className="col-md-2 form-check" key={name}>
                  <input className="form-check-input" type="checkbox" name={name} checked={form[name]} onChange={handleChange} />
                  <label className="form-check-label">{label}</label>
                </div>
              ))}
            </div>
          </div>

          <div className="col-12 d-flex gap-2">
            <button className="btn btn-primary" type="submit" disabled={isSubmitting}>
              {isSubmitting ? 'Saving...' : isEditMode ? 'Save Changes' : 'Submit Request'}
            </button>
            {!isEditMode && (
              <button
                className="btn btn-outline-secondary"
                type="button"
                disabled={isSubmitting}
                onClick={(e) => handleSubmit(e, true)}
              >
                Save as Draft
              </button>
            )}
          </div>
        </div>
      </form>
    </div>
  );
};

export default TravelRequestForm;
