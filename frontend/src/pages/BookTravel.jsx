import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api, { API_BASE_URL } from '../services/api';
import { useAuth } from '../context/AuthContext';
import EmployeeSelect from '../components/booking/EmployeeSelect';
import JourneyLegForm from '../components/booking/JourneyLegForm';
import HotelSubForm, { emptyHotel } from '../components/booking/HotelSubForm';
import CarsAddOnForm, { emptyCar } from '../components/booking/CarsAddOnForm';
import FileDropzone from '../components/booking/FileDropzone';
import ApprovalRoutePanel from '../components/booking/ApprovalRoutePanel';
import GroupMembersForm, { GroupTravelerDetails, groupTravelerDetailsError, emptyMember, isMemberComplete } from '../components/booking/GroupMembersForm';
import ProfitCenterSelect, { profitCenterLabel, useProfitCenterNames } from '../components/common/ProfitCenterSelect';
import { formatDate, formatTime, toLocalDateTimeValue } from '../utils/dateFormat';
import { WORKFLOW_ROLE_LABELS } from '../utils/rbac';
import { daysBetween, deriveTripDates } from '../utils/tripDates';
import { CAR_DEFAULT_FROM, CAR_DEFAULT_TO } from '../utils/carCities';
import { viewFile, requestFileUrl } from '../utils/fileAccess';
import LockedTravelSummary from '../components/booking/LockedTravelSummary';

/**
 * STEP STRUCTURE (redesigned — was a flat 5 steps for every booking type):
 *
 *   1. Booking For
 *   2. Trip & Booking Details — request type, trip type, journey legs,
 *      the optional local Car/Cab add-on (Train & Flight bookings only),
 *      hotel, budget, visa/advance/passport/gift toggles, business
 *      justification, and attachments — everything that used to be
 *      spread across the old "Request Type" / "Trip Details" /
 *      "Additional Info" steps, now in one step.
 *      International flights also show "International Flight Details"
 *      (passport number, one Visa Remarks field, mandatory Passport Copy)
 *      inside this step — there is no separate step for them any more.
 *   3. Review & Submit.
 */
const baseSteps = ['Booking For', 'Trip & Booking Details'];
const reviewStep = 'Review & Submit';

// `profile` (self or target) pre-fills the saved Frequent Flyer Number
// — still fully editable per request. (Seat / Meal / Class preferences
// are no longer collected.)
// Name as per Aadhaar (My Profile) pre-fills the train booking name.
const aadhaarNameOf = (profile) => profile?.name_as_per_aadhaar || '';

// Age comes from the traveler's Date of Birth (Main Admin keeps it; the
// DOB itself is never sent to this screen — only the age).
const ageOf = (profile) => (profile?.age_years === null || profile?.age_years === undefined ? '' : String(profile.age_years));

const emptyLeg = (profile) => ({
  from_city: '', to_city: '', pickup_address: '', drop_address: '', car_type: '',
  departure_datetime: '', arrival_datetime: '',
  frequent_flyer_number: profile?.frequent_flyer_number || '',
  age_years: ageOf(profile), booking_name_aadhaar: aadhaarNameOf(profile), remarks: ''
});

// A new car booking starts as Vadodara -> Halol (see utils/carCities.js).
const emptyCarLeg = (profile) => ({ ...emptyLeg(profile), from_city: CAR_DEFAULT_FROM, to_city: CAR_DEFAULT_TO });

// True once the user has entered something of their own — not just the
// starting values (Car, Vadodara -> Halol) and the profile pre-fills.
// Auto-save creates a draft only after this, so opening Travel Request
// and clicking around never leaves an empty "Car Vadodara -> Halol" draft.
const hasUserInput = (form, step) => {
  if (!form) return false;
  if (step > 1) return true;
  if (form.request_type !== 'Car') return true;
  // Added travel starts with the original request's traveler and purpose.
  const adding = Boolean(form.add_to_id);
  if (!adding && (form.booking_for !== 'Self' || (form.members || []).length > 0)) return true;
  const text = ['business_justification', 'budget_amount', ...(adding ? [] : ['remarks', 'travel_purpose', 'visitor_name', 'visitor_mobile'])];
  if (text.some((k) => String(form[k] ?? '').trim())) return true;
  const flags = ['hotel_required', 'car_required', 'visa_required', 'advance_required', 'passport_required', 'gift_required'];
  if (flags.some((k) => Boolean(form[k]))) return true;
  const legs = form.legs || [];
  if (legs.length > 1) return true;
  return legs.some((l) => (l.from_city && l.from_city !== CAR_DEFAULT_FROM)
    || (l.to_city && l.to_city !== CAR_DEFAULT_TO)
    || l.departure_datetime || l.arrival_datetime || l.pickup_address || l.drop_address
    || String(l.remarks || '').trim());
};

// Advance for international trips: how the traveler wants it. Saved in
// advance_remarks as "Cash Currency, Card — <remarks>".
const ADVANCE_MODES = [['advance_cash', 'Cash Currency'], ['advance_card', 'Card']];
const advanceRemarksText = (form) => {
  const modes = ADVANCE_MODES.filter(([key]) => form[key]).map(([, label]) => label).join(', ');
  return [modes, form.advance_remarks.trim()].filter(Boolean).join(' — ');
};

/**
 * Route auto-fill:
 *  - Round Trip: Journey 2 = Journey 1 reversed (From <-> To, and for
 *    cars Pickup <-> Drop), kept in step while Journey 1 is edited.
 *  - "+ Add Journey" (Round Trip / Multi-city) / "+ Add Car": the new
 *    one starts where the last one ended (From = previous To) and heads
 *    back to where Journey 1 started (To = Journey 1 From).
 *    When the last one already returns to the start (Round Trip
 *    A → B, B → A), the new one takes over the return: Journey 3 =
 *    Journey 2's From → Journey 1's From (B → A). Changing Journey 2's
 *    To (B → C) then carries into Journey 3's From (C → A).
 * Every auto-filled field stays editable; once the user changes it by
 * hand it is no longer overwritten.
 */
const continueFrom = (legs, profile) => {
  const first = legs[0] || {};
  const last = legs[legs.length - 1] || {};
  const returns = (endField, startField) => legs.length > 1 && last[endField] && last[endField] === first[startField];
  return {
    ...emptyLeg(profile),
    from_city: (returns('to_city', 'from_city') ? last.from_city : last.to_city) || '',
    to_city: first.from_city || '',
    pickup_address: (returns('drop_address', 'pickup_address') ? last.pickup_address : last.drop_address) || '',
    drop_address: first.pickup_address || '',
    // Next car: same car type as the previous one (can be changed).
    car_type: last.car_type || ''
  };
};

const ROUTE_LINKS = [
  // [field on the later leg, field on the earlier leg it follows, same field on the earlier leg]
  ['from_city', 'to_city', 'from_city'],
  ['pickup_address', 'drop_address', 'pickup_address']
];

/** After leg `index` changed from `oldLeg` to `newLeg`, carry the change into linked legs. */
function propagateRoute(legs, index, oldLeg, newLeg) {
  const next = legs.map((l) => ({ ...l }));
  const follows = (value, oldSource) => !value || value === oldSource;
  // The leg right after this one starts where this one ends (or still
  // holds the copy continueFrom gave it when this one was the return).
  if (next[index + 1]) {
    ROUTE_LINKS.forEach(([laterField, earlierField, sameField]) => {
      const value = next[index + 1][laterField];
      if (oldLeg[earlierField] !== newLeg[earlierField]
        && (follows(value, oldLeg[earlierField]) || value === oldLeg[sameField])) {
        next[index + 1][laterField] = newLeg[earlierField];
      }
    });
  }
  // Round Trip / the last leg of a route: ends where Journey 1 started.
  if (index === 0 && next.length > 1) {
    const lastIdx = next.length - 1;
    [['to_city', 'from_city'], ['drop_address', 'pickup_address']].forEach(([laterField, firstField]) => {
      if (oldLeg[firstField] !== newLeg[firstField] && follows(next[lastIdx][laterField], oldLeg[firstField])) {
        next[lastIdx][laterField] = newLeg[firstField];
      }
    });
  }
  return next;
}

// Aadhaar copy is only needed for flights (mirrors the backend rule).
const AADHAAR_REQUIRED_TYPES = ['Flight-Domestic', 'Flight-International'];


// Files already saved with the draft (on the server): name, View, Remove.
const DraftFileList = ({ files, requestId, onRemove, note }) => {
  if (!files || files.length === 0) return null;
  return (
    <div className="border rounded p-2 mt-2 bg-light small">
      <div className="text-muted mb-1">{note || 'Saved with this draft:'}</div>
      {files.map((f) => (
        <div key={f.attachment_id} className="d-flex align-items-center gap-2 py-1">
          <span className="text-truncate me-auto" title={f.original_name}>{f.original_name || 'File'}</span>
          <button type="button" className="btn btn-sm btn-link p-0" onClick={() => viewFile(requestFileUrl(requestId, 'attachment', f.attachment_id))}>View</button>
          <button type="button" className="btn btn-sm btn-link text-danger p-0" onClick={() => onRemove(f)}>Remove</button>
        </div>
      ))}
    </div>
  );
};

const initialFormState = {
  booking_for: 'Self',
  target_employee_id: null,
  visitor_name: '',
  visitor_mobile: '',
  remarks: '',
  // Group Booking: companions travelling with the requester (max 10).
  // The approver is resolved by the backend from all travelers (senior-
  // most Reporting Manager, up to the Business Head) — except when a
  // Business Head travels: then the requester picks the approving
  // Business Head (selected_business_head_id).
  members: [],
  selected_business_head_id: null,
  // Group Booking: the requester's own per-person data (Traveler 1 in
  // the Traveler Details table). Copied onto every journey on submit;
  // the requester's passport number lives in passport_remarks as for
  // any other international booking.
  requester_traveler: { age_years: '', booking_name_aadhaar: '', frequent_flyer_number: '' },
  profit_center: '',
  request_type: 'Car',
  trip_type: 'One-way',
  legs: [emptyCarLeg()],
  // No separate Trip Start / End Date any more — every journey, car and
  // hotel has its own start + end, and the trip dates are calculated
  // from them (see deriveTripDates in utils/tripDates.js).
  // Cars on top of a Train / Flight booking — as many as needed
  // (saved to tbl_travel_request_cars). Car bookings add cars as
  // journeys instead.
  car_required: false,
  cars: [emptyCar()],
  // One or more hotels (several allowed on Round Trip / Multi-city).
  hotel_required: false,
  hotels: [emptyHotel()],
  budget_amount: '',
  visa_required: false,
  visa_remarks: '',
  advance_required: false,
  advance_cash: false,
  advance_card: false,
  advance_remarks: '',
  passport_required: false,
  passport_remarks: '',
  gift_required: false,
  gift_remarks: '',
  special_requirement: '',
  special_requirement_amount: '',
  business_justification: '',
  // Reason & Purpose of Travel — mandatory on submit for every booking
  // type (a draft may be saved without it).
  travel_purpose: ''
};

const TRAVEL_PURPOSE_MAX = 1000;

const BOOKING_FOR_OPTIONS = ['Self', 'On Behalf Of', 'Visitor', 'Group'];

// Edit: the server folds the Visa / Advance / Passport / Gift remarks into
// business_justification as a last block of "Visa: ..." lines — split
// them back out into their own fields.
const NOTE_RE = /^(Visa|Advance|Passport|Gift): (.*)$/;
function splitJustification(text) {
  const notes = {};
  const parts = String(text || '').split('\n\n');
  const lastLines = (parts[parts.length - 1] || '').split('\n');
  if (parts.length && lastLines.length && lastLines.every((l) => NOTE_RE.test(l))) {
    parts.pop();
    lastLines.forEach((l) => { const [, key, value] = l.match(NOTE_RE); notes[key] = value; });
  }
  return { justification: parts.join('\n\n'), notes };
}

const str = (v) => (v === null || v === undefined ? '' : String(v));
const dt = (v) => (v ? toLocalDateTimeValue(v) : '');

/** GET /requests/:id reply -> the Book Travel form (edit a request before its first approval). */
function formFromRequest({ request: r, legs = [], hotels = [], cars = [], members = [] }) {
  const requestType = r.trip_mode === 'Flight'
    ? (r.flight_scope === 'International' ? 'Flight-International' : 'Flight-Domestic')
    : r.trip_mode;
  const { justification, notes } = splitJustification(r.business_justification);
  // "Cash Currency, Card — remarks"
  let advanceCash = false;
  let advanceCard = false;
  let advanceRemarks = notes.Advance || '';
  if (advanceRemarks) {
    const [head, ...rest] = advanceRemarks.split(' — ');
    const modes = head.split(', ');
    if (modes.every((m) => ADVANCE_MODES.some(([, label]) => label === m))) {
      advanceCash = modes.includes('Cash Currency');
      advanceCard = modes.includes('Card');
      advanceRemarks = rest.join(' — ');
    }
  }
  const formLegs = legs.map((l) => ({
    from_city: str(l.from_city),
    to_city: str(l.to_city),
    pickup_address: str(l.pickup_address),
    drop_address: str(l.drop_address),
    car_type: str(l.car_type),
    departure_datetime: dt(l.departure_datetime),
    arrival_datetime: dt(l.arrival_datetime),
    frequent_flyer_number: str(l.frequent_flyer_number),
    age_years: str(l.age_years),
    booking_name_aadhaar: str(l.booking_name_aadhaar),
    remarks: str(l.remarks)
  }));
  const first = formLegs[0] || {};
  return {
    ...initialFormState,
    booking_for: r.booking_for,
    target_employee_id: r.target_employee_id || null,
    visitor_name: str(r.visitor_name),
    visitor_mobile: str(r.visitor_mobile),
    remarks: str(r.remarks),
    members: members.map((m) => ({
      ...emptyMember(m.member_type || 'Employee'),
      member_type: m.member_type || 'Employee',
      employee_id: m.employee_id || null,
      employee_code: str(m.employee_code),
      member_name: str(m.member_name),
      mobile_number: str(m.mobile_number),
      age_years: str(m.age_years),
      booking_name_aadhaar: str(m.booking_name_aadhaar),
      frequent_flyer_number: str(m.frequent_flyer_number),
      passport_number: str(m.passport_number),
      remarks: str(m.remarks)
    })),
    selected_business_head_id: r.selected_business_head_id || null,
    requester_traveler: {
      age_years: str(first.age_years),
      booking_name_aadhaar: str(first.booking_name_aadhaar),
      frequent_flyer_number: str(first.frequent_flyer_number)
    },
    profit_center: str(r.profit_center),
    request_type: requestType,
    trip_type: requestType === 'Car' ? 'One-way' : (r.trip_type || 'One-way'),
    // Hotel request: no journeys — the hotels are the booking.
    legs: requestType === 'Hotel' ? [] : (formLegs.length ? formLegs : [requestType === 'Car' ? emptyCarLeg() : emptyLeg()]),
    car_required: Boolean(r.car_required) && cars.length > 0,
    cars: cars.length
      ? cars.map((c) => ({
        car_type: str(c.car_type),
        city: str(c.city),
        pickup_address: str(c.pickup_address),
        drop_address: str(c.drop_address),
        pickup_datetime: dt(c.pickup_datetime),
        drop_datetime: dt(c.drop_datetime),
        remarks: str(c.remarks)
      }))
      : [emptyCar()],
    hotel_required: requestType === 'Hotel' || (Boolean(r.hotel_required) && hotels.length > 0),
    hotels: hotels.length
      ? hotels.map((h) => ({
        city: str(h.city),
        arrival_datetime: dt(h.arrival_datetime),
        departure_datetime: dt(h.departure_datetime),
        stay_days: str(h.stay_days),
        stay_nights: str(h.stay_nights),
        remarks: str(h.remarks)
      }))
      : [emptyHotel()],
    budget_amount: str(r.budget_amount),
    visa_required: Boolean(r.visa_required),
    visa_remarks: notes.Visa || '',
    advance_required: Boolean(r.advance_required),
    advance_cash: advanceCash,
    advance_card: advanceCard,
    advance_remarks: advanceRemarks,
    passport_required: Boolean(r.passport_required),
    passport_remarks: notes.Passport || '',
    gift_required: Boolean(r.gift_required),
    gift_remarks: notes.Gift || '',
    special_requirement: str(r.special_requirement),
    special_requirement_amount: str(r.special_requirement_amount),
    business_justification: justification,
    travel_purpose: str(r.travel_purpose)
  };
}

/**
 * Starting form for travel added to an already approved request: the same
 * traveler(s), profit center and purpose; the travel itself is new.
 */
function additionForm(data) {
  const from = formFromRequest(data);
  return {
    ...initialFormState,
    add_to_id: data.request.request_id,
    booking_for: from.booking_for,
    target_employee_id: from.target_employee_id,
    visitor_name: from.visitor_name,
    visitor_mobile: from.visitor_mobile,
    remarks: from.remarks,
    members: from.members,
    selected_business_head_id: from.selected_business_head_id,
    requester_traveler: from.requester_traveler,
    profit_center: from.profit_center,
    travel_purpose: from.travel_purpose
  };
}

/**
 * Both from /travel-request/:id/edit (TravelRequestForm.jsx):
 * `editId`: edit that request (no approval yet) in this same form. Nothing
 *   is auto-saved as a draft meanwhile; Submit replaces the same request.
 * `addTo` (GET /requests/:id reply): that request is approved and locked —
 *   the form books NEW travel linked to it (form.add_to_id), like any new
 *   request: own drafts, own approval.
 */
const BookTravel = ({ editId = null, addTo = null }) => {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [step, setStep] = useState(1);
  const [form, setForm] = useState(initialFormState);
  // The approved request this travel is added to (null = a normal booking).
  const addToId = form.add_to_id || null;
  // The edited request already was an international flight: it has its passport copy.
  const [editHasPassport, setEditHasPassport] = useState(false);
  const [selfProfile, setSelfProfile] = useState(null);
  const [targetProfile, setTargetProfile] = useState(null);
  const [aadhaarFiles, setAadhaarFiles] = useState([]);
  const [extraFiles, setExtraFiles] = useState([]);
  const [passportFiles, setPassportFiles] = useState([]);
  // Files already saved with the draft on the server (kind: aadhaar /
  // passport / extra). Picked files are uploaded to the draft by the
  // auto-save, then listed here — so they are still there when the draft
  // is continued, and are part of the request when it is submitted.
  const [draftFiles, setDraftFiles] = useState([]);
  const uploadingRef = useRef(false);
  const draftAadhaar = draftFiles.find((f) => f.kind === 'aadhaar') || null;
  const draftPassports = draftFiles.filter((f) => f.kind === 'passport');
  const draftExtras = draftFiles.filter((f) => f.kind === 'extra');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState(null);
  // Group: a Business Head is among the travelers (from the route preview).
  const [groupRoute, setGroupRoute] = useState({ businessHeadTravelling: false, businessHeadPicked: false });

  const isInternational = form.request_type === 'Flight-International';
  const isGroup = form.booking_for === 'Group';
  const isFlightRequest = form.request_type === 'Flight-Domestic' || isInternational;
  const aadhaarRequired = AADHAAR_REQUIRED_TYPES.includes(form.request_type);
  const tripDates = useMemo(() => deriveTripDates(form), [form]);
  // Car add-on and Hotel are offered for Train and Domestic Flight only —
  // not for Car bookings or International flights.
  const needsCarAddOnOption = form.request_type === 'Train' || form.request_type === 'Flight-Domestic';
  const showHotelOption = needsCarAddOnOption;
  // Hotel request type: hotel(s) only, no journeys.
  const isHotelRequest = form.request_type === 'Hotel';
  const hotelsIncluded = isHotelRequest || (showHotelOption && form.hotel_required);

  // International flight details (passport, visa) are part of step 2 —
  // no extra step any more.
  const stepLabels = useMemo(() => [...baseSteps, reviewStep], []);
  const totalSteps = stepLabels.length;

  // International flight: passport number + passport copy are mandatory.
  // A request being edited may already carry its passport copy.
  const internationalError = () => {
    if (!isInternational) return '';
    if (!isGroup && !String(form.passport_remarks || '').trim()) return 'Passport Number is mandatory for international flight bookings.';
    if (passportFiles.length === 0 && draftPassports.length === 0 && !editHasPassport) return 'Passport Copy is mandatory for international flight bookings — attach it.';
    return '';
  };

  // If the request type changes such that the current step no longer
  // exists (e.g. switching away from Flight-International while sitting
  // on the now-removed "International Flight Details" step / Review),
  // pull the step back in range instead of showing a blank page.
  useEffect(() => {
    setStep((prev) => Math.min(prev, totalSteps));
  }, [totalSteps]);

  // Load the logged-in user's own profile once, for Self/Visitor auto-fill.
  useEffect(() => {
    if (!user?.userId) return;
    api.get(`/employees/${user.userId}/profile`).then((response) => {
      setSelfProfile(response.data.profile);
      setForm((prev) => (prev.booking_for === 'Self' || prev.booking_for === 'Group' ? { ...prev, profit_center: prev.profit_center || response.data.profile.profit_center || '' } : prev));
    }).catch(() => {});
  }, [user]);

  const activeProfile = form.booking_for === 'On Behalf Of' ? targetProfile : selfProfile;
  // Whose personal details (age, Aadhaar name, FF no., passport) pre-fill
  // the journeys: the traveler — never the booker's own for a Visitor.
  const travelerProfile = form.booking_for === 'Visitor' ? null : activeProfile;
  const ageLocked = Boolean(travelerProfile && ageOf(travelerProfile) !== '');
  // Auto-fetched from My Profile > Saved Travel Preferences (see
  // MyProfile.jsx) instead of requiring the file be re-uploaded on
  // every booking — whichever profile governs this trip (self or the
  // on-behalf target) is whose saved copy applies.
  const savedAadhaar = activeProfile?.savedDocuments?.find((d) => d.document_type === 'Aadhaar') || null;
  const [useSavedAadhaar, setUseSavedAadhaar] = useState(true);

  // Backfill the saved Frequent Flyer Number into any legs that don't have it yet
  // (covers the profile arriving slightly after the first empty leg was
  // created) — never overwrites something the user already typed.
  useEffect(() => {
    if (!travelerProfile) return;
    const age = ageOf(travelerProfile);
    setForm((prev) => ({
      ...prev,
      legs: prev.legs.map((leg) => ({
        ...leg,
        frequent_flyer_number: leg.frequent_flyer_number || travelerProfile.frequent_flyer_number || '',
        booking_name_aadhaar: leg.booking_name_aadhaar || aadhaarNameOf(travelerProfile),
        // Age from the Date of Birth always wins (it can't be typed over).
        age_years: age || leg.age_years
      })),
      requester_traveler: {
        ...prev.requester_traveler,
        age_years: ageOf(selfProfile) || prev.requester_traveler.age_years,
        booking_name_aadhaar: prev.requester_traveler.booking_name_aadhaar || aadhaarNameOf(selfProfile) || selfProfile?.employee_name || ''
      },
      // Passport number from the traveler's My Profile.
      passport_remarks: prev.passport_remarks || travelerProfile.passport_number || ''
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [travelerProfile]);

  const updateField = (name, value) => setForm((prev) => ({ ...prev, [name]: value }));
  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    updateField(name, type === 'checkbox' ? checked : value);
  };

  // Profit Center: Self -> own Employee Master value, On Behalf Of ->
  // the selected employee's value (both display-only; the server uses
  // the same values regardless of what's sent), Visitor -> picked from
  // the Org Master dropdown.
  const handleBookingForChange = (value) => {
    setForm((prev) => ({
      ...prev,
      booking_for: value,
      target_employee_id: null,
      visitor_name: '',
      visitor_mobile: '',
      members: value === 'Group' ? [emptyMember()] : [],
      requester_traveler: {
        age_years: ageOf(selfProfile),
        booking_name_aadhaar: aadhaarNameOf(selfProfile) || selfProfile?.employee_name || '',
        frequent_flyer_number: selfProfile?.frequent_flyer_number || ''
      },
      // Traveler changed -> drop the previous traveler's personal details;
      // the new traveler's profile fills them in again.
      legs: prev.legs.map((leg) => ({
        ...leg,
        age_years: value === 'Self' || value === 'Group' ? ageOf(selfProfile) : '',
        booking_name_aadhaar: value === 'Self' || value === 'Group' ? aadhaarNameOf(selfProfile) : '',
        frequent_flyer_number: value === 'Self' || value === 'Group' ? (selfProfile?.frequent_flyer_number || '') : ''
      })),
      passport_remarks: value === 'Self' || value === 'Group' ? (selfProfile?.passport_number || '') : '',
      // Pre-filled with the requester's own profit center; can be changed
      // from the Org Master dropdown for every booking type.
      profit_center: value === 'On Behalf Of' ? '' : (selfProfile?.profit_center || prev.profit_center || '')
    }));
    setTargetProfile(null);
    setEditTargetLabel('');
  };

  const handleEmployeeSelect = (employee) => {
    setEditTargetLabel(`${employee.employee_name} (${employee.employee_code})`);
    setForm((prev) => ({ ...prev, target_employee_id: employee.id }));
    api.get(`/employees/${employee.id}/profile`).then((response) => {
      setTargetProfile(response.data.profile);
      setForm((prev) => ({
        ...prev,
        profit_center: response.data.profile.profit_center || '',
        legs: prev.legs.map((leg) => ({ ...leg, age_years: '', booking_name_aadhaar: '', frequent_flyer_number: '' })),
        passport_remarks: ''
      }));
    });
  };

  const handleRequestTypeChange = (value) => {
    setForm((prev) => ({
      ...prev,
      request_type: value,
      trip_type: value === 'Car' || value === 'Hotel' ? 'One-way' : prev.trip_type,
      legs: value === 'Hotel'
        ? []
        : value === 'Car'
        ? [emptyCarLeg(travelerProfile)]
        : prev.trip_type === 'One-way' || prev.request_type === 'Hotel'
          ? [emptyLeg(travelerProfile)]
          : Array.from({ length: prev.legs.length || 1 }, () => emptyLeg(travelerProfile)),
      passport_remarks: value === 'Flight-International' ? (prev.passport_remarks || travelerProfile?.passport_number || '') : prev.passport_remarks,
      // Car add-on and Hotel only for Train / Domestic Flight bookings.
      car_required: value === 'Train' || value === 'Flight-Domestic' ? prev.car_required : false,
      hotel_required: value === 'Hotel' ? true : (value === 'Train' || value === 'Flight-Domestic') && prev.request_type !== 'Hotel' ? prev.hotel_required : false,
      hotels: value === 'Hotel' && !(prev.hotels || []).length ? [emptyHotel()] : prev.hotels,
      // No Special Requirement on Car bookings.
      special_requirement: value === 'Car' ? '' : prev.special_requirement,
      // International flights always require visa + passport info.
      visa_required: value === 'Flight-International' ? true : prev.visa_required,
      passport_required: value === 'Flight-International' ? true : prev.passport_required,
      special_requirement_amount: value === 'Flight-International' ? prev.special_requirement_amount : ''
    }));
  };

  const handleTripTypeChange = (value) => {
    let legCount = 1;
    if (value === 'Round-trip') legCount = 2;
    if (value === 'Multi-city') legCount = 2;
    setForm((prev) => {
      // Keep what's already typed in Journey 1; Journey 2 follows it
      // (Round Trip: reversed; Multi-city: starts where Journey 1 ends).
      const first = prev.legs[0] || emptyLeg(travelerProfile);
      const legs = [first];
      while (legs.length < legCount) legs.push(continueFrom(legs, travelerProfile));
      if (value === 'Multi-city' && legs[1]) legs[1].to_city = '';
      return {
      ...prev,
      trip_type: value,
      legs,
      // Several hotels only on Round Trip / Multi-city.
      hotels: value === 'One-way' ? prev.hotels.slice(0, 1) : prev.hotels
      };
    });
  };

  const updateLeg = (index, updatedLeg) => {
    setForm((prev) => {
      const replaced = prev.legs.map((leg, i) => (i === index ? updatedLeg : leg));
      return { ...prev, legs: propagateRoute(replaced, index, prev.legs[index], updatedLeg) };
    });
  };
  const addLeg = () => setForm((prev) => ({ ...prev, legs: [...prev.legs, continueFrom(prev.legs, travelerProfile)] }));
  const removeLeg = (index) => setForm((prev) => ({ ...prev, legs: prev.legs.filter((_, i) => i !== index) }));

  const canGoNextFromStep1 = useMemo(() => {
    // Profit Center is picked for every booking type — HR approval is routed by it.
    if (!form.profit_center) return false;
    if (!String(form.travel_purpose || '').trim()) return false;
    if (form.booking_for === 'On Behalf Of') return Boolean(form.target_employee_id) && Boolean(form.remarks);
    if (form.booking_for === 'Visitor') return Boolean(form.visitor_name) && /^\d{10}$/.test(form.visitor_mobile) && Boolean(form.remarks);
    if (form.booking_for === 'Group') {
      return form.members.length > 0 && form.members.every(isMemberComplete)
        && (!groupRoute.businessHeadTravelling || groupRoute.businessHeadPicked);
    }
    return true;
  }, [form.booking_for, form.target_employee_id, form.visitor_name, form.visitor_mobile, form.remarks, form.profit_center, form.travel_purpose, form.members, groupRoute]);

  // Shown under the disabled Next button so it's clear what's missing.
  const step1Hint = useMemo(() => {
    if (!form.profit_center) return 'Select a Profit Center.';
    if (!String(form.travel_purpose || '').trim()) return 'Enter the Reason & Purpose of Travel.';
    if (form.booking_for !== 'Group') return '';
    if (form.members.length === 0) return 'Add at least one more traveler.';
    const incomplete = form.members.findIndex((m) => !isMemberComplete(m));
    if (incomplete >= 0) return `Complete Traveler ${incomplete + 2}'s details.`;
    if (groupRoute.businessHeadTravelling && !groupRoute.businessHeadPicked) return 'A Business Head is travelling — select the Business Head who will approve.';
    return '';
  }, [form.booking_for, form.members, form.profit_center, form.travel_purpose, groupRoute]);

  const groupMemberEmployeeIds = form.members.map((m) => m.employee_id).filter(Boolean);

  // Step 2 checks that are easy to get wrong — the server re-checks all of these.
  // Every service has its own start and end; the end can't be before the start.
  const step2Error = () => {
    const isCar = form.request_type === 'Car';
    const legLabel = (i) => (isCar ? `Car ${i + 1}` : `Journey ${i + 1}`);
    for (let i = 0; i < form.legs.length; i += 1) {
      const leg = form.legs[i];
      if (isCar && !leg.car_type) return `${legLabel(i)}: select the car (Sedan / SUV).`;
      if (!leg.departure_datetime || !leg.arrival_datetime) {
        return isCar ? `${legLabel(i)}: enter pickup (start) and drop (end) date/time.` : `${legLabel(i)}: enter departure (start) and arrival (end) date/time.`;
      }
      if (leg.arrival_datetime < leg.departure_datetime) {
        return isCar ? `${legLabel(i)}: drop (end) cannot be before pickup (start).` : `${legLabel(i)}: arrival cannot be before departure.`;
      }
    }
    if (isHotelRequest && !(form.hotels || []).length) return 'Add at least one hotel.';
    if (hotelsIncluded) {
      for (let i = 0; i < form.hotels.length; i += 1) {
        const h = form.hotels[i];
        const label = form.hotels.length > 1 ? `Hotel ${i + 1}` : 'Hotel';
        if (isHotelRequest && !String(h.city || '').trim()) return `${label}: select the hotel city.`;
        if (!h.arrival_datetime || !h.departure_datetime) return `${label}: enter check-in (start) and check-out (end).`;
        if (h.departure_datetime <= h.arrival_datetime) return `${label}: check-out must be after check-in.`;
        const maxNights = daysBetween(h.arrival_datetime, h.departure_datetime);
        if (h.stay_nights !== '' && Number(h.stay_nights) > maxNights) return `${label}: Stay Nights can't be more than ${maxNights}.`;
        if (h.stay_days !== '' && Number(h.stay_days) > maxNights + 1) return `${label}: Stay Days can't be more than ${maxNights + 1}.`;
      }
    }
    if (form.car_required) {
      for (let i = 0; i < form.cars.length; i += 1) {
        const c = form.cars[i];
        if (!c.car_type) return `Car ${i + 1}: select the car (Sedan / SUV).`;
        if (!c.pickup_address || !c.drop_address || !c.pickup_datetime || !c.drop_datetime) {
          return `Car ${i + 1}: enter pickup address, drop address, pickup (start) and drop (end) date/time.`;
        }
        if (c.drop_datetime < c.pickup_datetime) return `Car ${i + 1}: drop (end) cannot be before pickup (start).`;
      }
    }
    if (isInternational && form.advance_required && !form.advance_cash && !form.advance_card) {
      return 'Advance Required: tick Cash Currency and/or Card.';
    }
    return '';
  };

  // Next / Back and the step tabs at the top all land here. Moving
  // forward checks every step passed on the way; the page scrolls back
  // to the top so the new step is seen from its start.
  const goToStep = (target) => {
    setError('');
    let next = Math.max(1, Math.min(target, totalSteps));
    if (next > step) {
      if (step <= 1 && !canGoNextFromStep1) {
        next = 1;
        setError(step1Hint || 'Complete the Booking For details first.');
      } else if (step <= 2 && next > 2) {
        const problem = step2Error() || internationalError();
        if (problem) { next = 2; setError(problem); }
      }
    }
    setStep(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const goNext = () => goToStep(step + 1);
  const goBack = () => goToStep(step - 1);

  const buildRequestData = (isDraft) => {
    return {
      booking_for: form.booking_for,
      target_employee_id: form.target_employee_id,
      visitor_name: form.visitor_name || null,
      visitor_mobile: form.visitor_mobile || null,
      remarks: form.remarks || null,
      profit_center: form.profit_center,
      selected_business_head_id: isGroup && groupRoute.businessHeadTravelling ? form.selected_business_head_id : null,
      members: isGroup
        ? form.members.map((m) => ({
          member_type: m.member_type,
          employee_id: m.member_type === 'Employee' ? m.employee_id : null,
          member_name: m.member_type === 'Visitor' ? m.member_name.trim() : m.member_name,
          mobile_number: m.member_type === 'Visitor' ? m.mobile_number : null,
          age_years: form.request_type === 'Train' ? (m.age_years || null) : null,
          booking_name_aadhaar: form.request_type === 'Train' ? (m.booking_name_aadhaar || null) : null,
          frequent_flyer_number: isFlightRequest ? (m.frequent_flyer_number || null) : null,
          passport_number: isInternational ? (m.passport_number || null) : null,
          remarks: m.remarks || null
        }))
        : [],
      request_type: form.request_type,
      trip_type: form.trip_type,
      // Group: the per-person fields on each journey are the requester's
      // values from the Traveler Details table (everyone else's are on
      // `members`).
      legs: isHotelRequest ? [] : isGroup
        ? form.legs.map((leg) => ({
          ...leg,
          age_years: form.request_type === 'Train' ? form.requester_traveler.age_years : '',
          booking_name_aadhaar: form.request_type === 'Train' ? form.requester_traveler.booking_name_aadhaar : '',
          frequent_flyer_number: isFlightRequest ? form.requester_traveler.frequent_flyer_number : ''
        }))
        : form.legs,
      // Informational only — the server calculates these itself.
      trip_start_date: tripDates.start || null,
      trip_end_date: tripDates.end || null,
      hotel_required: hotelsIncluded,
      hotels: hotelsIncluded ? form.hotels : [],
      car_required: needsCarAddOnOption && form.car_required,
      cars: needsCarAddOnOption && form.car_required ? form.cars : [],
      budget_amount: form.budget_amount || null,
      visa_required: isInternational ? true : form.visa_required,
      visa_remarks: form.visa_remarks || null,
      advance_required: form.advance_required,
      advance_remarks: form.advance_required ? (advanceRemarksText(form) || null) : null,
      passport_required: isInternational ? true : form.passport_required,
      passport_remarks: form.passport_remarks || null,
      gift_required: form.gift_required,
      gift_remarks: form.gift_remarks || null,
      special_requirement: form.request_type === 'Car' ? null : (form.special_requirement || null),
      // Only international flights carry a Special Requirement Amount.
      special_requirement_amount: isInternational ? (form.special_requirement_amount || null) : null,
      business_justification: form.business_justification || null,
      travel_purpose: String(form.travel_purpose || '').trim() || null,
      use_saved_aadhaar: Boolean(aadhaarRequired && savedAadhaar && useSavedAadhaar && aadhaarFiles.length === 0 && !draftAadhaar),
      // Submitting a saved draft fills in that same request (same ID).
      draft_id: editId ? null : (draftId || null),
      // Edit: replace this same request (until its first approval).
      edit_id: editId || null,
      // Travel added to an approved request.
      add_to_id: editId ? null : addToId,
      isDraft
    };
  };

  // ------------------------------------------------------------------
  // Drafts: "Save as Draft" works on every step, even with details still
  // missing — the whole form (and the step) is saved and comes back
  // exactly as it was. While typing, the form is also kept in this
  // browser (instant restore after a refresh) and auto-saved as a Draft
  // on the server a few seconds after a change and whenever the user
  // leaves the page (Back, another menu, refresh, closing the tab).
  // Files picked here can't be kept in a draft — they are attached again.
  // ------------------------------------------------------------------
  const [searchParams, setSearchParams] = useSearchParams();
  const [draftId, setDraftId] = useState(null);
  const [draftSavedAt, setDraftSavedAt] = useState(null);
  const [draftNotice, setDraftNotice] = useState(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftReady, setDraftReady] = useState(false);
  const dirtyRef = useRef(false);
  // True only once the restored / fresh form is on screen: nothing is
  // auto-saved before that (it would save the empty starting form).
  const readyRef = useRef(false);
  const lastSavedRef = useRef('');
  const latestRef = useRef({});
  const localKey = user?.userId ? `td_book_draft_${user.userId}${addTo ? `_add_${addTo.request.request_id}` : ''}` : null;

  const snapshot = (f, st) => JSON.stringify({ step: st, form: f });
  latestRef.current = { form, step, draftId, localKey, result, submitting, editId, aadhaarFiles, extraFiles, passportFiles };

  const clearLocalDraft = useCallback(() => {
    dirtyRef.current = false;
    lastSavedRef.current = '';
    try { if (localKey) localStorage.removeItem(localKey); } catch (e) { /* storage blocked */ }
  }, [localKey]);

  const newClientKey = () => (window.crypto?.randomUUID ? window.crypto.randomUUID() : `k${Date.now()}${Math.random().toString(36).slice(2, 10)}`);

  const startNewBooking = () => {
    clearLocalDraft();
    setDraftId(null);
    setDraftFiles([]);
    setDraftSavedAt(null);
    setDraftNotice(null);
    setForm({ ...initialFormState, client_key: newClientKey(), profit_center: selfProfile?.profit_center || '' });
    setStep(1);
    setAadhaarFiles([]);
    setExtraFiles([]);
    setPassportFiles([]);
    setError('');
    if (searchParams.get('draft')) setSearchParams({}, { replace: true });
  };

  // Edit: load the request into the form. draftReady stays false, so
  // nothing is kept in the browser or auto-saved as a new draft.
  const [editLoading, setEditLoading] = useState(Boolean(editId));
  const [editAadhaarOnFile, setEditAadhaarOnFile] = useState(false);
  const [editTargetLabel, setEditTargetLabel] = useState('');
  const profitCenterNames = useProfitCenterNames();
  useEffect(() => {
    if (!editId) return undefined;
    let cancelled = false;
    api.get(`/requests/${editId}`)
      .then((res) => {
        if (cancelled) return;
        // Drafts saved from Book Travel (any step) continue as drafts.
        if (res.data.canContinueDraft) {
          navigate(`/travel-request?draft=${editId}`, { replace: true });
          return;
        }
        if (!res.data.canEdit) {
          setError('This request has been approved meanwhile, so it can no longer be changed. Open Edit again to add new travel to it.');
          return;
        }
        const r = res.data.request;
        setForm(formFromRequest(res.data));
        setEditAadhaarOnFile(Boolean(res.data.aadhaarOnFile));
        setEditHasPassport(r.flight_scope === 'International');
        if (r.booking_for === 'On Behalf Of' && r.target_employee_id) {
          setEditTargetLabel(`${r.target_employee_name || ''} (${r.target_employee_code})`);
          api.get(`/employees/${r.target_employee_id}/profile`)
            .then((p) => { if (!cancelled) setTargetProfile(p.data.profile); })
            .catch(() => {});
        }
      })
      .catch((err) => { if (!cancelled) setError(err.response?.data?.message || 'Failed to load this request.'); })
      .finally(() => { if (!cancelled) setEditLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId]);

  // Restore: ?draft=<id> (Continue Booking) from the server; otherwise
  // the unfinished form kept in this browser.
  useEffect(() => {
    if (!localKey || editId) return undefined;
    let cancelled = false;
    const emptyForm = (prev) => (addTo ? additionForm(addTo) : prev);
    if (addTo?.request.target_employee_id) {
      setEditTargetLabel(`${addTo.request.target_employee_name || ''} (${addTo.request.target_employee_code})`);
      api.get(`/employees/${addTo.request.target_employee_id}/profile`)
        .then((p) => { if (!cancelled) setTargetProfile(p.data.profile); })
        .catch(() => {});
    }
    const apply = (saved, id, savedAt, note) => {
      if (cancelled) return;
      setForm({ ...initialFormState, ...saved.form, client_key: saved.form?.client_key || newClientKey() });
      setStep(Number(saved.step) || 1);
      setDraftId(id || null);
      setDraftSavedAt(savedAt || null);
      setDraftNotice(note);
      lastSavedRef.current = id ? snapshot(saved.form, Number(saved.step) || 1) : '';
    };
    const fromServer = (id, note) => api.get(`/requests/${id}/draft-form`).then((r) => {
      apply({ form: r.data.form, step: r.data.step }, r.data.requestId, r.data.savedAt, note);
      if (!cancelled) setDraftFiles(r.data.files || []);
    });

    (async () => {
      const urlDraft = Number(searchParams.get('draft')) || null;
      let local = null;
      try { local = JSON.parse(localStorage.getItem(localKey) || 'null'); } catch (e) { local = null; }
      try {
        if (urlDraft) {
          await fromServer(urlDraft, `Continuing draft #${urlDraft}.`);
        } else if (local?.form) {
          if (local.draftId) {
            await fromServer(local.draftId, `Your unfinished booking (draft #${local.draftId}) was restored.`);
          } else {
            apply(local, null, local.savedAt, 'Your unfinished booking was restored.');
            if (!cancelled) dirtyRef.current = true; // not on the server yet — save it
          }
        } else {
          setForm((prev) => ({ ...emptyForm(prev), client_key: prev.client_key || newClientKey() }));
        }
      } catch (e) {
        // Draft deleted / submitted meanwhile: start clean.
        try { localStorage.removeItem(localKey); } catch (err) { /* ignore */ }
        if (urlDraft) setError(e.response?.data?.message || 'Could not open that draft.');
        setForm((prev) => ({ ...emptyForm(prev), client_key: prev.client_key || newClientKey() }));
      } finally {
        if (!cancelled) setDraftReady(true);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localKey]);

  useEffect(() => { readyRef.current = draftReady; }, [draftReady]);

  // Keep the unfinished form in this browser on every change.
  useEffect(() => {
    if (!draftReady || !localKey || !dirtyRef.current || result) return;
    try {
      localStorage.setItem(localKey, JSON.stringify({ form, step, draftId, savedAt: new Date().toISOString() }));
    } catch (e) { /* storage full / blocked */ }
  }, [form, step, draftId, draftReady, localKey, result]);

  // Uploads the files picked on the form to the draft, then lists them
  // as saved with the draft (and takes them off the "to upload" lists).
  const uploadPendingFiles = async (requestId, cur) => {
    const aadhaar = cur.aadhaarFiles.slice(0, 1);
    const extra = cur.extraFiles;
    const passport = cur.passportFiles;
    if (aadhaar.length + extra.length + passport.length === 0 || uploadingRef.current) return;
    uploadingRef.current = true;
    try {
      const fd = new FormData();
      aadhaar.forEach((f) => fd.append('aadhaar', f));
      extra.forEach((f) => fd.append('attachments', f));
      passport.forEach((f) => fd.append('passport', f));
      const res = await api.post(`/requests/${requestId}/draft-files`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setDraftFiles(res.data.files || []);
      setAadhaarFiles((prev) => prev.filter((f) => !aadhaar.includes(f)));
      setExtraFiles((prev) => prev.filter((f) => !extra.includes(f)));
      setPassportFiles((prev) => prev.filter((f) => !passport.includes(f)));
    } finally {
      uploadingRef.current = false;
    }
  };

  const saveDraft = useCallback(async ({ silent = false } = {}) => {
    const cur = latestRef.current;
    const snap = snapshot(cur.form, cur.step);
    // Files picked but not yet saved with the draft (never while editing a submitted request).
    const hasPendingFiles = !cur.editId && (cur.aadhaarFiles.length + cur.extraFiles.length + cur.passportFiles.length) > 0;
    if (silent && (!readyRef.current || !cur.form?.client_key || cur.result || cur.submitting)) return;
    if (silent && !hasPendingFiles && (!dirtyRef.current || snap === lastSavedRef.current)) return;
    // Nothing entered yet: don't create a draft (an existing one keeps saving).
    if (silent && !cur.draftId && !hasPendingFiles && !hasUserInput(cur.form, cur.step)) return;
    if (!silent) { setError(''); setSavingDraft(true); }
    try {
      const r = await api.put('/requests/draft-form', { draftId: cur.draftId, step: cur.step, form: cur.form });
      lastSavedRef.current = snap;
      if (hasPendingFiles) {
        try {
          await uploadPendingFiles(r.data.requestId, cur);
        } catch (fileErr) {
          if (!silent) throw fileErr;
        }
      }
      setDraftId(r.data.requestId);
      setDraftSavedAt(r.data.savedAt);
      try { if (cur.localKey) localStorage.setItem(cur.localKey, JSON.stringify({ form: cur.form, step: cur.step, draftId: r.data.requestId, savedAt: r.data.savedAt })); } catch (e) { /* ignore */ }
      if (!silent) {
        setDraftNotice(`Saved as draft #${r.data.requestId}. You can continue it any time from My Requests → open the request → Continue Booking.`);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } catch (err) {
      if (!silent) setError(err.response?.data?.message || 'Could not save the draft.');
      // Draft deleted / submitted somewhere else: next save makes a new one.
      if ([403, 404, 409].includes(err.response?.status)) { setDraftId(null); setDraftFiles([]); }
    } finally {
      if (!silent) setSavingDraft(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A file picked on the form is saved with the draft shortly after.
  useEffect(() => {
    if (!draftReady || editId || result) return undefined;
    if (aadhaarFiles.length + extraFiles.length + passportFiles.length === 0) return undefined;
    const t = setTimeout(() => saveDraft({ silent: true }), 1500);
    return () => clearTimeout(t);
  }, [aadhaarFiles, extraFiles, passportFiles, draftReady, editId, result, saveDraft]);

  const removeDraftFile = async (file) => {
    // eslint-disable-next-line no-alert
    if (!draftId || !window.confirm(`Remove "${file.original_name || 'this file'}" from the draft?`)) return;
    try {
      const res = await api.delete(`/requests/${draftId}/draft-files/${file.attachment_id}`);
      setDraftFiles(res.data.files || []);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not remove the file.');
    }
  };

  // Auto-save on the server 5 seconds after the last change.
  useEffect(() => {
    if (!draftReady || !dirtyRef.current || result) return undefined;
    const t = setTimeout(() => saveDraft({ silent: true }), 5000);
    return () => clearTimeout(t);
  }, [form, step, draftReady, result, saveDraft]);

  // Leaving the page: refresh / close tab (keepalive request survives the
  // page going away) and moving to another screen inside the app.
  useEffect(() => {
    const flushOnUnload = () => {
      const cur = latestRef.current;
      const snap = snapshot(cur.form, cur.step);
      if (!readyRef.current || !cur.form?.client_key || !dirtyRef.current || snap === lastSavedRef.current || cur.result || cur.submitting) return;
      if (!cur.draftId && !hasUserInput(cur.form, cur.step)) return;
      const token = localStorage.getItem('td_token');
      if (!token) return;
      try {
        fetch(`${API_BASE_URL}/requests/draft-form`, {
          method: 'PUT',
          keepalive: true,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ draftId: cur.draftId, step: cur.step, form: cur.form })
        }).catch(() => {});
        lastSavedRef.current = snap;
      } catch (e) { /* page is closing */ }
    };
    window.addEventListener('pagehide', flushOnUnload);
    window.addEventListener('beforeunload', flushOnUnload);
    return () => {
      window.removeEventListener('pagehide', flushOnUnload);
      window.removeEventListener('beforeunload', flushOnUnload);
      saveDraft({ silent: true }); // unmount = navigated away inside the app
      readyRef.current = false;
    };
  }, [saveDraft]);

  // Any typing / clicking inside the form marks it as changed.
  const markDirty = () => { if (draftReady) dirtyRef.current = true; };

  const handleSubmit = async (isDraft = false) => {
    setError('');

    if (uploadingRef.current) {
      setError('Your files are still being saved with the draft — try again in a moment.');
      return;
    }
    if (!isDraft && aadhaarRequired && aadhaarFiles.length === 0 && !draftAadhaar && !(savedAadhaar && useSavedAadhaar) && !(editId && editAadhaarOnFile)) {
      setError('Aadhaar Card copy is mandatory for flight bookings (Trip & Booking Details).');
      return;
    }
    if (!isDraft && !String(form.travel_purpose || '').trim()) {
      setError('Reason & Purpose of Travel is required (Booking For step).');
      return;
    }
    if (!isDraft && internationalError()) {
      setError(`${internationalError()} (Trip & Booking Details)`);
      return;
    }
    if (!form.profit_center) {
      setError('Select a Profit Center (Booking For step).');
      return;
    }
    const tripProblem = step2Error();
    if (tripProblem) {
      setError(`${tripProblem} (Trip & Booking Details)`);
      return;
    }
    if (!isDraft && isGroup) {
      const travelerError = groupTravelerDetailsError(
        form.request_type,
        { ...form.requester_traveler, passport_number: form.passport_remarks },
        form.members
      );
      if (travelerError) {
        setError(`${travelerError} (Trip & Booking Details → Traveler Details)`);
        return;
      }
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('requestData', JSON.stringify(buildRequestData(isDraft)));
      if (aadhaarRequired && aadhaarFiles[0]) formData.append('aadhaar', aadhaarFiles[0]);
      extraFiles.forEach((file) => formData.append('attachments', file));
      if (isInternational) passportFiles.forEach((file) => formData.append('passport', file));

      const response = await api.post('/requests', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      clearLocalDraft();
      setResult(response.data);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to submit travel request.');
    } finally {
      setSubmitting(false);
    }
  };

  if (result) {
    return (
      <div className="p-4">
        {result.policyDeviation && (
          <div className="alert alert-warning">
            <span className="fw-semibold">Policy Deviation</span> — this trip is outside your travel policy.
            It is approved through the Policy Deviation workflow set for this request type.
          </div>
        )}
        <div className="alert alert-success">
          {result.message} Request ID: #{result.requestId}.
          {result.approver && <div>Routed to {result.approver.name} ({WORKFLOW_ROLE_LABELS[result.approver.level] || result.approver.level}) for approval.</div>}
        </div>
        <button className="btn btn-primary" onClick={() => navigate(`/requests/${result.requestId}`)} type="button">
          View Request
        </button>
        {addToId && (
          <button className="btn btn-outline-secondary ms-2" onClick={() => navigate(`/requests/${addToId}`)} type="button">
            Back to Request #{addToId}
          </button>
        )}
        {!editId && !addToId && (
          <button
            className="btn btn-outline-secondary ms-2"
            onClick={() => { setResult(null); startNewBooking(); }}
            type="button"
          >
            Book Another
          </button>
        )}
      </div>
    );
  }

  if (editLoading) {
    return <div className="p-4 text-muted">Loading request...</div>;
  }

  return (
    <div className="p-4">
      {editId ? (
        <>
          <h2 className="fw-bold mb-1">Edit Request #{editId}</h2>
          <p className="text-muted mb-4">Change the details below and submit — the request goes for approval again from the first step.</p>
        </>
      ) : addToId ? (
        <>
          <h2 className="fw-bold mb-1">Edit Request #{addToId} — Add Travel</h2>
          <p className="text-muted mb-4">
            This request is already approved or being processed, so its details can&apos;t be changed.
            Add the travel you forgot below — it is sent for approval like a new request.
          </p>
          {addTo && <LockedTravelSummary data={addTo} />}
        </>
      ) : (
        <>
          <h2 className="fw-bold mb-1">Book Travel</h2>
          <p className="text-muted mb-4">Car, Train, Domestic, and International Flight bookings — for yourself, on behalf of someone, a visitor, or a group.</p>
        </>
      )}

      <ul className="nav nav-pills mb-4">
        {stepLabels.map((label, index) => (
          <li className="nav-item" key={label}>
            <button type="button" className={`nav-link ${step === index + 1 ? 'active' : ''}`} onClick={() => goToStep(index + 1)}>
              {index + 1}. {label}
            </button>
          </li>
        ))}
      </ul>

      {draftNotice && (
        <div className="alert alert-info d-flex flex-wrap align-items-center gap-2">
          <span className="me-auto">
            {draftNotice}
            {draftFiles.length > 0 && ` ${draftFiles.length} attached file${draftFiles.length === 1 ? ' is' : 's are'} saved with it.`}
          </span>
          {!addToId && <button type="button" className="btn btn-sm btn-outline-secondary" onClick={startNewBooking}>Start a new booking instead</button>}
          <button type="button" className="btn-close" aria-label="Close" onClick={() => setDraftNotice(null)} />
        </div>
      )}

      {error && <div className="alert alert-danger">{error}</div>}

      <div className="card shadow-sm border-0 p-4" onChangeCapture={markDirty} onClickCapture={markDirty}>
        {/* Step 1 — Booking For */}
        {step === 1 && (
          <div className="row g-3">
            <div className="col-12">
              <label className="form-label d-block">Booking For <span className="text-danger">*</span></label>
              <div className="d-flex gap-4">
                {BOOKING_FOR_OPTIONS.map((option) => (
                  <div className="form-check" key={option}>
                    <input
                      className="form-check-input"
                      type="radio"
                      name="booking_for"
                      id={`bf-${option}`}
                      checked={form.booking_for === option}
                      disabled={Boolean(addToId)}
                      onChange={() => handleBookingForChange(option)}
                    />
                    <label className="form-check-label" htmlFor={`bf-${option}`}>{option === 'Group' ? 'Group Booking' : option}</label>
                  </div>
                ))}
              </div>
            </div>

            {form.booking_for === 'Self' && selfProfile && (
              <div className="col-12">
                <div className="row g-3">
                  <div className="col-md-4"><label className="form-label">Employee ID</label><input className="form-control" value={selfProfile.employee_code} disabled /></div>
                  <div className="col-md-4"><label className="form-label">Name</label><input className="form-control" value={selfProfile.employee_name} disabled /></div>
                  <div className="col-md-4"><label className="form-label">Designation</label><input className="form-control" value={selfProfile.designation} disabled /></div>
                  <div className="col-md-4"><label className="form-label">Business Head</label><input className="form-control" value={selfProfile.business_head_name || '—'} disabled /></div>
                  <div className="col-md-4"><label className="form-label">Email</label><input className="form-control" value={selfProfile.official_email} disabled /></div>
                  <div className="col-md-4"><label className="form-label">Mobile</label><input className="form-control" value={selfProfile.mobile_number || '—'} disabled /></div>
                  <div className="col-md-4"><label className="form-label">Manager</label><input className="form-control" value={selfProfile.reporting_manager_name || '—'} disabled /></div>
                  <div className="col-md-4">
                    <label className="form-label">Profit Center <span className="text-danger">*</span></label>
                    <ProfitCenterSelect name="profit_center" value={form.profit_center} onChange={handleChange} required />
                    <div className="form-text">Pre-filled from your Employee Master record — change it if this trip is charged elsewhere. Admin / HR approval follows this profit center.</div>
                  </div>
                </div>
              </div>
            )}

            {form.booking_for === 'On Behalf Of' && (
              <div className="col-12">
                <label className="form-label">Select Employee <span className="text-danger">*</span></label>
                <div className="form-text mb-2">Only employees with the role CMD / MD or Business Head can be selected as the traveler for an on-behalf booking.</div>
                {/* Added travel is always for the original request's traveler. */}
                {addToId ? (
                  <input className="form-control" value={editTargetLabel || 'Same traveler as the original request'} disabled />
                ) : (
                  <EmployeeSelect
                    purpose="onbehalf"
                    onSelect={handleEmployeeSelect}
                    selectedLabel={form.target_employee_id ? editTargetLabel : ''}
                    placeholder="— Select CMD / Business Head —"
                    emptyText="No CMD / Business Head is set up in Employee Master."
                  />
                )}
                {targetProfile && (
                  <div className="row g-3 mt-2">
                    <div className="col-md-4"><label className="form-label">Designation</label><input className="form-control" value={targetProfile.designation} disabled /></div>
                    <div className="col-md-4"><label className="form-label">Business Head</label><input className="form-control" value={targetProfile.business_head_name || '—'} disabled /></div>
                    <div className="col-md-4"><label className="form-label">Manager</label><input className="form-control" value={targetProfile.reporting_manager_name || '—'} disabled /></div>
                  </div>
                )}
                <div className="row g-3 mt-1">
                  <div className="col-md-4">
                    <label className="form-label">Profit Center <span className="text-danger">*</span></label>
                    <ProfitCenterSelect name="profit_center" value={form.profit_center} onChange={handleChange} required />
                    <div className="form-text">Pre-filled from the selected employee's record. Admin / HR approval follows this profit center.</div>
                  </div>
                </div>
                <div className="mt-2">
                  <label className="form-label">Remarks <span className="text-danger">*</span></label>
                  <input className="form-control" name="remarks" value={form.remarks} onChange={handleChange} required />
                </div>
              </div>
            )}

            {form.booking_for === 'Group' && (
              <div className="col-12">
                <div className="alert alert-info small mb-3">
                  Book one trip for you and up to 10 others — colleagues or visitors — travelling together on the same journey.
                  The approver is decided automatically from everyone travelling — the senior-most Reporting Manager among the travelers (up to the Business Head).
                </div>

                <fieldset disabled={Boolean(addToId)}>
                  <GroupMembersForm
                    requesterName={selfProfile ? `${selfProfile.employee_name} (${selfProfile.employee_code})` : ''}
                    members={form.members}
                    onChange={(members) => updateField('members', members)}
                  />
                </fieldset>

                <hr />

                <div className="row g-3">
                  <div className="col-md-8">
                    <ApprovalRoutePanel
                      profile={selfProfile}
                      requestType={form.request_type || 'Car'}
                      isGroup
                      memberEmployeeIds={groupMemberEmployeeIds}
                      businessHeadId={form.selected_business_head_id}
                      onBusinessHeadChange={(id) => updateField('selected_business_head_id', id)}
                      onPreview={setGroupRoute}
                    />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label">Profit Center <span className="text-danger">*</span></label>
                    <ProfitCenterSelect name="profit_center" value={form.profit_center} onChange={handleChange} required />
                    <div className="form-text">Admin / HR approval follows this profit center.</div>
                  </div>
                  <div className="col-12">
                    <label className="form-label">Remarks</label>
                    <input className="form-control" name="remarks" value={form.remarks} onChange={handleChange} placeholder="Optional — e.g. purpose of the group visit" />
                  </div>
                </div>
              </div>
            )}

            {form.booking_for === 'Visitor' && (
              <div className="col-12">
                <div className="row g-3">
                  <div className="col-md-4">
                    <label className="form-label">Visitor Name <span className="text-danger">*</span></label>
                    <input className="form-control" name="visitor_name" value={form.visitor_name} onChange={handleChange} disabled={Boolean(addToId)} required />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label">Mobile Number <span className="text-danger">*</span></label>
                    <input className="form-control" name="visitor_mobile" value={form.visitor_mobile} onChange={handleChange} placeholder="10 digits" disabled={Boolean(addToId)} required />
                    {form.visitor_mobile && !/^\d{10}$/.test(form.visitor_mobile) && (
                      <div className="text-danger small">Must be exactly 10 digits.</div>
                    )}
                  </div>
                  <div className="col-md-4">
                    <label className="form-label">Profit Center <span className="text-danger">*</span></label>
                    <ProfitCenterSelect name="profit_center" value={form.profit_center} onChange={handleChange} required />
                    <div className="form-text">Admin / HR approval follows this profit center.</div>
                  </div>
                  <div className="col-12">
                    <label className="form-label">Remarks <span className="text-danger">*</span></label>
                    <input className="form-control" name="remarks" value={form.remarks} onChange={handleChange} required />
                  </div>
                </div>
              </div>
            )}

            {/* Reason & Purpose of Travel — mandatory for every booking type. */}
            <div className="col-12">
              <label className="form-label" htmlFor="travel_purpose">Reason &amp; Purpose of Travel <span className="text-danger">*</span></label>
              <textarea
                id="travel_purpose"
                className="form-control"
                rows="3"
                name="travel_purpose"
                value={form.travel_purpose || ''}
                onChange={handleChange}
                maxLength={TRAVEL_PURPOSE_MAX}
                placeholder="Why is this trip needed? e.g. client meeting, site visit, training"
                required
              />
              <div className="form-text">{String(form.travel_purpose || '').length}/{TRAVEL_PURPOSE_MAX} characters</div>
            </div>
          </div>
        )}

        {/* Step 2 — Trip & Booking Details (request type, trip type, legs,
            car/cab add-on, hotel, budget, compliance toggles, justification,
            attachments) — everything a non-international booking needs. */}
        {step === 2 && (
          <div className="row g-3">
            <div className="col-md-6">
              <label className="form-label">Request Type <span className="text-danger">*</span></label>
              <select className="form-select" value={form.request_type} onChange={(e) => handleRequestTypeChange(e.target.value)}>
                <option value="Car">Car</option>
                <option value="Train">Train</option>
                <option value="Flight-Domestic">Flight (Domestic)</option>
                <option value="Flight-International">Flight (International)</option>
                <option value="Hotel">Hotel</option>
              </select>
              {isInternational && (
                <div className="form-text text-primary fw-semibold">
                  Fill in the International Flight Details (passport &amp; visa) further down this page.
                </div>
              )}
            </div>

            {form.request_type !== 'Car' && !isHotelRequest && (
              <div className="col-md-6">
                <label className="form-label">Trip Type <span className="text-danger">*</span></label>
                <select className="form-select" value={form.trip_type} onChange={(e) => handleTripTypeChange(e.target.value)}>
                  <option value="One-way">One-way</option>
                  <option value="Round-trip">Round Trip</option>
                  <option value="Multi-city">Multi-city</option>
                </select>
              </div>
            )}

            <div className="col-12">
              <hr />
              <h6 className="fw-semibold mb-3">{isHotelRequest ? 'Hotel Details' : 'Journey Details'}</h6>
            </div>

            <div className="col-12">
              <div className="alert alert-light border small py-2 mb-0">
                Every {isHotelRequest ? 'hotel' : showHotelOption ? 'journey, hotel and car' : form.request_type === 'Car' ? 'car' : 'journey'} below has its own <strong>start</strong> and <strong>end</strong> date.
                Trip dates are calculated from them:{' '}
                <strong>{tripDates.start ? `${formatDate(tripDates.start)} – ${formatDate(tripDates.end)}` : 'enter the dates below'}</strong>
              </div>
            </div>

            {form.legs.map((leg, index) => (
              <div className="col-12" key={index}>
                <JourneyLegForm
                  leg={leg}
                  legIndex={index}
                  requestType={form.request_type}
                  onChange={updateLeg}
                  onRemove={removeLeg}
                  canRemove={form.request_type === 'Car' ? form.legs.length > 1 : (form.trip_type !== 'One-way' && form.legs.length > 2)}
                  hideTravelerFields={isGroup}
                  ageLocked={ageLocked}
                  autoRouted={index > 0}
                />
              </div>
            ))}
            {form.request_type === 'Car' && form.legs.length < 10 && (
              <div className="col-12">
                <button type="button" className="btn btn-outline-secondary btn-sm mb-2" onClick={addLeg}>+ Add Car</button>
              </div>
            )}
            {form.request_type !== 'Car' && !isHotelRequest && form.trip_type !== 'One-way' && form.legs.length < 10 && (
              <div className="col-12">
                <button type="button" className="btn btn-outline-secondary btn-sm mb-2" onClick={addLeg}>+ Add Journey</button>
              </div>
            )}

            {/* Hotel only: every hotel (one or more), city mandatory. */}
            {isHotelRequest && (
              <div className="col-12">
                <HotelSubForm
                  hotels={form.hotels}
                  onChange={(hotels) => updateField('hotels', hotels)}
                  allowMultiple
                  isInternational={false}
                  employeeId={form.booking_for === 'Visitor' ? null : activeProfile?.id}
                />
              </div>
            )}

            {isGroup && !isHotelRequest && (
              <div className="col-12">
                <GroupTravelerDetails
                  requestType={form.request_type}
                  requester={{
                    name: selfProfile?.employee_name,
                    code: selfProfile?.employee_code,
                    ...form.requester_traveler,
                    age_locked: ageOf(selfProfile) !== '',
                    passport_number: form.passport_remarks
                  }}
                  onRequesterChange={(patch) => setForm((prev) => {
                    const { passport_number: passport, ...rest } = patch;
                    return {
                      ...prev,
                      requester_traveler: { ...prev.requester_traveler, ...rest },
                      ...(passport !== undefined ? { passport_remarks: passport } : {})
                    };
                  })}
                  members={form.members}
                  onMembersChange={(members) => updateField('members', members)}
                />
              </div>
            )}

            {/* Cars on top of a Train / Flight booking — any number. */}
            {needsCarAddOnOption && (
              <div className="col-12">
                <div className="border rounded p-3 bg-light">
                  <div className="form-check mb-2">
                    <input
                      className="form-check-input"
                      type="checkbox"
                      id="car_required"
                      name="car_required"
                      checked={form.car_required}
                      onChange={handleChange}
                    />
                    <label className="form-check-label fw-semibold" htmlFor="car_required">
                      Car Required (pickup-drop to the {form.request_type === 'Train' ? 'station' : 'airport'}, local travel)
                    </label>
                  </div>
                  {form.car_required && (
                    <CarsAddOnForm
                      cars={form.cars}
                      onChange={(cars) => updateField('cars', cars)}
                    />
                  )}
                </div>
              </div>
            )}

            {/* Hotel — Train / Domestic Flight only. */}
            {showHotelOption && (
              <div className="col-12 form-check mt-2">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id="hotel_required"
                  name="hotel_required"
                  checked={form.hotel_required}
                  onChange={handleChange}
                />
                <label className="form-check-label" htmlFor="hotel_required">Hotel Required</label>
              </div>
            )}
            {showHotelOption && form.hotel_required && (
              <div className="col-12">
                <HotelSubForm
                  hotels={form.hotels}
                  onChange={(hotels) => updateField('hotels', hotels)}
                  allowMultiple={form.trip_type === 'Round-trip' || form.trip_type === 'Multi-city'}
                  isInternational={isInternational}
                  employeeId={form.booking_for === 'Visitor' ? null : activeProfile?.id}
                />
              </div>
            )}

            <div className="col-12">
              <hr />
              <h6 className="fw-semibold mb-3">Additional Info</h6>
            </div>

            {/* Budget Amount + the Visa/Advance/Passport/Gift toggles are
                only relevant for international travel — domestic bookings
                never need them, so the whole block is hidden unless
                "Flight (International)" is the selected Request Type. */}
            {isInternational && (
              <>
                <div className="col-md-6">
                  <label className="form-label">Budget Amount</label>
                  <input type="number" className="form-control" name="budget_amount" value={form.budget_amount} onChange={handleChange} />
                </div>

                {/* International Flight Details — passport + visa (was a
                    separate step 3). Visa and passport are always required
                    for international flights, so they have no tick box:
                    one Visa Remarks field, and the Passport Number /
                    Passport Copy are mandatory. */}
                <div className="col-12">
                  <div className="border rounded p-3 bg-light">
                    <h6 className="fw-semibold mb-1">International Flight Details</h6>
                    <div className="small text-muted mb-3">Valid passport &amp; visa details are required for international flights.</div>
                    <div className="row g-3">
                      <div className="col-md-6">
                        {isGroup ? (
                          <>
                            <label className="form-label">Passport Numbers</label>
                            <div className="form-control-plaintext small text-muted">
                              Entered for every traveler in Traveler Details above.
                            </div>
                          </>
                        ) : (
                          <>
                            <label className="form-label">Passport Number <span className="text-danger">*</span></label>
                            <input className="form-control" name="passport_remarks" value={form.passport_remarks} onChange={handleChange} placeholder="e.g. Z1234567" required />
                            {travelerProfile?.passport_number && form.passport_remarks === travelerProfile.passport_number && (
                              <div className="form-text">From the traveler's My Profile.</div>
                            )}
                          </>
                        )}
                      </div>
                      <div className="col-md-6">
                        <label className="form-label">Visa Remarks</label>
                        <input className="form-control" name="visa_remarks" value={form.visa_remarks} onChange={handleChange} placeholder="e.g. Visa already valid until ..., or Visa on Arrival" />
                      </div>
                      <div className="col-12">
                        <FileDropzone
                          label={isGroup ? 'Passport Copy of every traveler (required)' : 'Passport Copy (required)'}
                          multiple={isGroup}
                          files={passportFiles}
                          onChange={setPassportFiles}
                          required={!editHasPassport && draftPassports.length === 0}
                        />
                        <DraftFileList files={draftPassports} requestId={draftId} onRemove={removeDraftFile} />
                        {editHasPassport && passportFiles.length === 0 && (
                          <div className="form-text">Attach a new passport copy only if you want to add / replace it.</div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {[
                  ['advance_required', 'advance_remarks', 'Advance Required'],
                  ['gift_required', 'gift_remarks', 'Gift Required']
                ].map(([checkboxName, remarksName, label]) => (
                  <div className="col-12" key={checkboxName}>
                    <div className="form-check">
                      <input className="form-check-input" type="checkbox" id={checkboxName} name={checkboxName} checked={form[checkboxName]} onChange={handleChange} />
                      <label className="form-check-label" htmlFor={checkboxName}>{label}</label>
                    </div>
                    {form[checkboxName] && checkboxName === 'advance_required' && (
                      <div className="d-flex gap-4 ms-4 mt-1">
                        {ADVANCE_MODES.map(([modeName, modeLabel]) => (
                          <div className="form-check" key={modeName}>
                            <input className="form-check-input" type="checkbox" id={modeName} name={modeName} checked={form[modeName]} onChange={handleChange} />
                            <label className="form-check-label" htmlFor={modeName}>{modeLabel}</label>
                          </div>
                        ))}
                      </div>
                    )}
                    {form[checkboxName] && (
                      <input className="form-control mt-1" placeholder={`${label} — remarks`} name={remarksName} value={form[remarksName]} onChange={handleChange} />
                    )}
                  </div>
                ))}
              </>
            )}

            {/* No Special Requirement on Car bookings. */}
            {form.request_type !== 'Car' && (
              <div className={isInternational ? 'col-md-8' : 'col-12'}>
                <label className="form-label">Special Requirement</label>
                <input className="form-control" name="special_requirement" value={form.special_requirement} onChange={handleChange} placeholder="e.g. wheelchair assistance, extra baggage" />
              </div>
            )}
            {/* Amount only applies to international flights. */}
            {isInternational && (
              <div className="col-md-4">
                <label className="form-label">Special Requirement Amount</label>
                <input type="number" className="form-control" name="special_requirement_amount" value={form.special_requirement_amount} onChange={handleChange} />
              </div>
            )}

            <div className="col-12">
              <label className="form-label">Business Justification <span className="text-muted small">(optional)</span></label>
              <textarea className="form-control" rows="4" name="business_justification" value={form.business_justification} onChange={handleChange} />
            </div>

            {aadhaarRequired && (
            <div className="col-md-6">
              {draftAadhaar && aadhaarFiles.length === 0 ? (
                <>
                  <label className="form-label d-block mb-1">Aadhaar Card <span className="text-danger">*</span></label>
                  <DraftFileList files={[draftAadhaar]} requestId={draftId} onRemove={removeDraftFile} />
                  <div className="form-text">To replace it, remove it and attach another one.</div>
                </>
              ) : savedAadhaar && useSavedAadhaar ? (
                <div className="border rounded p-2 bg-light">
                  <label className="form-label d-block mb-1">Aadhaar Card <span className="text-danger">*</span></label>
                  <div className="d-flex justify-content-between align-items-center">
                    <div className="small text-muted">
                      Using saved document: <strong>{savedAadhaar.original_name || 'Aadhaar Card on file'}</strong>
                    </div>
                    <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setUseSavedAadhaar(false)}>
                      Replace
                    </button>
                  </div>
                  <div className="form-text mb-0">Auto-fetched from your saved travel preferences — no need to re-upload.</div>
                </div>
              ) : (
                <>
                  <FileDropzone label="Aadhaar Card (required for flights)" multiple={false} files={aadhaarFiles} onChange={setAadhaarFiles} required={!(editId && editAadhaarOnFile)} />
                  {editId && editAadhaarOnFile && aadhaarFiles.length === 0 && (
                    <div className="form-text">An Aadhaar copy is already attached to this request — upload only to replace it.</div>
                  )}
                  {savedAadhaar && (
                    <button type="button" className="btn btn-sm btn-link p-0 mt-1" onClick={() => { setUseSavedAadhaar(true); setAadhaarFiles([]); }}>
                      Use saved document instead
                    </button>
                  )}
                </>
              )}
            </div>
            )}
            <div className="col-md-6">
              <FileDropzone label="Additional Attachments" multiple files={extraFiles} onChange={setExtraFiles} />
              <DraftFileList files={draftExtras} requestId={draftId} onRemove={removeDraftFile} />
            </div>
          </div>
        )}

        {/* Final step — Review & Submit */}
        {step === totalSteps && (
          <div>
                        <ApprovalRoutePanel profile={activeProfile} requestType={form.request_type} isGroup={isGroup} memberEmployeeIds={groupMemberEmployeeIds} businessHeadId={form.selected_business_head_id} hotelRequired={showHotelOption && form.hotel_required} carRequired={needsCarAddOnOption && form.car_required} />

            <div className="mt-4">
              <h6 className="fw-semibold">Summary</h6>
              <ul className="list-unstyled small">
                <li><strong>Reason &amp; Purpose of Travel:</strong> <span style={{ whiteSpace: 'pre-line' }}>{form.travel_purpose || '—'}</span></li>
                <li><strong>Booking For:</strong> {isGroup ? `Group Booking (${form.members.length + 1} travelers)` : form.booking_for}</li>
                {isGroup && (
                  <li>
                    <strong>Travelers:</strong>{' '}
                    {[
                      `${selfProfile?.employee_name || 'You'} (you)`,
                      ...form.members.map((m) => `${m.member_name || '—'}${m.member_type === 'Visitor' ? ' (Visitor)' : m.employee_code ? ` (${m.employee_code})` : ''}`)
                    ].join(', ')}
                  </li>
                )}
                <li><strong>Trip Dates (calculated):</strong> {tripDates.start ? `${formatDate(tripDates.start)} – ${formatDate(tripDates.end)}` : '—'}</li>
                <li><strong>Request Type:</strong> {form.request_type}{isHotelRequest ? ` · ${form.hotels.length} hotel(s)` : form.request_type === 'Car' ? ` · ${form.legs.length} car(s)` : ` · ${form.trip_type}`}</li>
                {!isHotelRequest && <li><strong>{form.request_type === 'Car' ? 'Cars' : form.legs.length > 1 ? 'Journeys' : 'Journey'}:</strong> {form.legs.map((l) => `${form.request_type === 'Car' && l.car_type ? `${l.car_type}: ` : ''}${l.from_city} → ${l.to_city} (${formatDate(l.departure_datetime)} ${formatTime(l.departure_datetime)} – ${formatDate(l.arrival_datetime)} ${formatTime(l.arrival_datetime)})`).join(', ')}</li>}
                {needsCarAddOnOption && form.car_required && (
                  <li><strong>Cars:</strong> {form.cars.map((c) => `${c.car_type ? `${c.car_type}: ` : ''}${c.pickup_address || '—'} → ${c.drop_address || '—'} (${formatDate(c.pickup_datetime)} ${formatTime(c.pickup_datetime)} – ${formatDate(c.drop_datetime)} ${formatTime(c.drop_datetime)})`).join('; ')}</li>
                )}
                {(showHotelOption || isHotelRequest) && (
                  <li>
                    <strong>Hotel:</strong>{' '}
                    {hotelsIncluded
                      ? form.hotels.map((h) => `${h.city || 'Hotel'} ${formatDate(h.arrival_datetime)} – ${formatDate(h.departure_datetime)} (${h.stay_nights || 0}N/${h.stay_days || 0}D)`).join('; ')
                      : 'Not required'}
                  </li>
                )}
                {isInternational && form.advance_required && (
                  <li><strong>Advance:</strong> {advanceRemarksText(form) || '—'}</li>
                )}
                {isInternational && !isGroup && <li><strong>Passport Number:</strong> {form.passport_remarks || '—'}</li>}
                <li><strong>Aadhaar Copy:</strong> {aadhaarRequired ? (aadhaarFiles[0]?.name || (draftAadhaar ? `${draftAadhaar.original_name || 'Aadhaar'} (saved with draft)` : null) || (savedAadhaar && useSavedAadhaar ? 'Saved document' : editId && editAadhaarOnFile ? 'Already attached' : 'Missing')) : 'Not required for this booking type'}</li>
                <li><strong>Profit Center:</strong> {profitCenterLabel(form.profit_center, profitCenterNames) || '—'}</li>
                {isInternational && form.special_requirement_amount && (
                  <li><strong>Special Requirement Amount:</strong> ₹{Number(form.special_requirement_amount).toLocaleString('en-IN')}</li>
                )}
              </ul>
            </div>
          </div>
        )}

        <div className="d-flex justify-content-between align-items-start mt-4 pt-3 border-top">
          <div>
            <button className="btn btn-outline-secondary" type="button" onClick={goBack} disabled={step === 1}>Back</button>
            {draftId && (
              <div className="small text-muted mt-1">
                Draft #{draftId}{draftSavedAt ? ` · saved ${formatTime(draftSavedAt)}` : ''}
              </div>
            )}
          </div>
          <div className="d-flex gap-2 align-items-start">
            {!editId && (
              <button className="btn btn-outline-secondary" type="button" disabled={submitting || savingDraft} onClick={() => saveDraft()}
                title="Save what you have entered so far — missing details can be filled in later">
                {savingDraft ? 'Saving...' : 'Save as Draft'}
              </button>
            )}
            {step < totalSteps ? (
              <div className="text-end">
                <button className="btn btn-primary" type="button" onClick={goNext} disabled={step === 1 && !canGoNextFromStep1}>Next</button>
                {step === 1 && !canGoNextFromStep1 && step1Hint && <div className="small text-muted mt-1">{step1Hint}</div>}
              </div>
            ) : (
              <button className="btn btn-primary" type="button" disabled={submitting} onClick={() => handleSubmit(false)}>
                {submitting ? 'Submitting...' : editId ? 'Save & Resubmit' : addToId ? 'Add Travel & Submit' : 'Submit Request'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default BookTravel;
