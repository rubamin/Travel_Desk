import React from 'react';
import { X, UserPlus } from 'lucide-react';
import EmployeeSelect from './EmployeeSelect';
import { GROUP_MAX_COMPANIONS } from '../../utils/rbac';

/**
 * Group Booking — the people travelling WITH the requester on the same
 * trip. The requester is always Traveler 1 and is not part of `members`;
 * each entry here is either an Employee (picked from Employee Master)
 * or a Visitor (name + mobile typed in).
 *
 * Per-person booking fields (age, name as per Aadhaar, frequent flyer,
 * passport) are collected for every traveler by <GroupTravelerDetails />
 * on the Trip & Booking Details step, since the request type isn't
 * known yet on this step.
 */

export const emptyMember = (memberType = 'Employee') => ({
  member_type: memberType,
  employee_id: null,
  employee_code: '',
  member_name: '',
  mobile_number: '',
  designation: '',
  age_years: '',
  booking_name_aadhaar: '',
  frequent_flyer_number: '',
  passport_number: '',
  remarks: ''
});

export const isMemberComplete = (member) => {
  if (member.member_type === 'Employee') return Boolean(member.employee_id);
  return Boolean(member.member_name?.trim()) && /^\d{10}$/.test(member.mobile_number || '');
};

const GroupMembersForm = ({ requesterName, members, onChange }) => {
  const updateMember = (index, patch) => {
    onChange(members.map((m, i) => (i === index ? { ...m, ...patch } : m)));
  };
  const removeMember = (index) => onChange(members.filter((_, i) => i !== index));
  const addMember = () => onChange([...members, emptyMember()]);

  const pickedEmployeeIds = members.map((m) => m.employee_id).filter(Boolean);
  const canAddMore = members.length < GROUP_MAX_COMPANIONS;

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center mb-2">
        <label className="form-label mb-0">Travelers <span className="text-danger">*</span></label>
        <span className="small text-muted">{members.length + 1} travelling · up to {GROUP_MAX_COMPANIONS} people can join you</span>
      </div>

      <div className="border rounded p-3 mb-3 bg-light">
        <div className="fw-semibold">Traveler 1 — {requesterName || 'You'}</div>
        <div className="small text-muted">You, as the requester. Your own details are taken from your profile.</div>
      </div>

      {members.map((member, index) => (
        <div className="border rounded p-3 mb-3 position-relative" key={index}>
          <button
            type="button"
            className="btn btn-sm btn-link text-danger position-absolute top-0 end-0"
            onClick={() => removeMember(index)}
            aria-label={`Remove traveler ${index + 2}`}
          >
            <X size={16} />
          </button>

          <div className="d-flex flex-wrap align-items-center gap-4 mb-3">
            <h6 className="fw-semibold mb-0">Traveler {index + 2}</h6>
            {['Employee', 'Visitor'].map((type) => (
              <div className="form-check mb-0" key={type}>
                <input
                  className="form-check-input"
                  type="radio"
                  id={`member-${index}-${type}`}
                  name={`member-${index}-type`}
                  checked={member.member_type === type}
                  onChange={() => updateMember(index, { ...emptyMember(type), remarks: member.remarks })}
                />
                <label className="form-check-label" htmlFor={`member-${index}-${type}`}>{type}</label>
              </div>
            ))}
          </div>

          <div className="row g-3">
            {member.member_type === 'Employee' ? (
              member.employee_id ? (
                <div className="col-md-8">
                  <label className="form-label">Employee <span className="text-danger">*</span></label>
                  <div className="d-flex align-items-center gap-2">
                    <input
                      className="form-control"
                      value={`${member.member_name} (${member.employee_code})${member.designation ? ` — ${member.designation}` : ''}`}
                      disabled
                      readOnly
                    />
                    <button
                      type="button"
                      className="btn btn-outline-secondary btn-sm text-nowrap"
                      onClick={() => updateMember(index, { employee_id: null, employee_code: '', member_name: '', designation: '', mobile_number: '' })}
                    >
                      Change
                    </button>
                  </div>
                </div>
              ) : (
                <div className="col-md-8">
                  <label className="form-label">Employee <span className="text-danger">*</span></label>
                  <EmployeeSelect
                    purpose="traveler"
                    excludeIds={pickedEmployeeIds}
                    placeholder="— Select employee —"
                    emptyText="No employees found in your Employee Master."
                    onSelect={(emp) => updateMember(index, {
                      employee_id: emp.id,
                      employee_code: emp.employee_code,
                      member_name: emp.employee_name,
                      designation: emp.designation || '',
                      mobile_number: emp.mobile_number || '',
                      booking_name_aadhaar: member.booking_name_aadhaar || emp.name_as_per_aadhaar || emp.employee_name,
                      frequent_flyer_number: member.frequent_flyer_number || emp.frequent_flyer_number || '',
                      // Age from their Date of Birth (only the age is ever sent here).
                      age_years: emp.age_years === null || emp.age_years === undefined ? member.age_years : String(emp.age_years),
                      age_locked: emp.age_years !== null && emp.age_years !== undefined
                    })}
                  />
                </div>
              )
            ) : (
              <>
                <div className="col-md-4">
                  <label className="form-label">Visitor Name <span className="text-danger">*</span></label>
                  <input
                    className="form-control"
                    value={member.member_name}
                    onChange={(e) => updateMember(index, { member_name: e.target.value })}
                    required
                  />
                </div>
                <div className="col-md-4">
                  <label className="form-label">Mobile Number <span className="text-danger">*</span></label>
                  <input
                    className="form-control"
                    value={member.mobile_number}
                    onChange={(e) => updateMember(index, { mobile_number: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                    placeholder="10 digits"
                    inputMode="numeric"
                    required
                  />
                  {member.mobile_number && !/^\d{10}$/.test(member.mobile_number) && (
                    <div className="text-danger small">Must be exactly 10 digits.</div>
                  )}
                </div>
              </>
            )}

            <div className="col-md-4">
              <label className="form-label">Remarks</label>
              <input
                className="form-control"
                value={member.remarks}
                onChange={(e) => updateMember(index, { remarks: e.target.value })}
                placeholder="Optional"
              />
            </div>
          </div>
        </div>
      ))}

      <button type="button" className="btn btn-outline-primary btn-sm" onClick={addMember} disabled={!canAddMore}>
        <UserPlus size={16} className="me-1" />
        Add traveler
      </button>
      {!canAddMore && (
        <div className="form-text">You've reached the limit of {GROUP_MAX_COMPANIONS} people besides you.</div>
      )}
    </div>
  );
};

/**
 * Group Booking, Step 2 — per-person booking data for EVERY traveler
 * (requester included), in one table, instead of only the requester's
 * values on each journey. Columns follow the request type:
 *   Train                -> Age, Name as per Aadhaar (mandatory)
 *   Flight (Dom / Intl)  -> Frequent Flyer Number (mandatory for everyone)
 *   Flight-International -> Passport Number (mandatory for everyone)
 *   Car                  -> no per-person fields; just the traveler list
 *
 * `requester` = { name, code, age_years, booking_name_aadhaar,
 *                 frequent_flyer_number, passport_number }
 */
export const GroupTravelerDetails = ({ requestType, requester, onRequesterChange, members, onMembersChange }) => {
  const isTrain = requestType === 'Train';
  const isFlight = requestType === 'Flight-Domestic' || requestType === 'Flight-International';
  const isInternational = requestType === 'Flight-International';

  const updateMember = (index, patch) => onMembersChange(members.map((m, i) => (i === index ? { ...m, ...patch } : m)));

  const rows = [
    {
      key: 'requester',
      number: 1,
      name: requester.name || 'You',
      sub: requester.code ? `${requester.code} · you` : 'you',
      values: requester,
      onField: (field, value) => onRequesterChange({ [field]: value }),
      isRequester: true
    },
    ...members.map((m, index) => ({
      key: `member-${index}`,
      number: index + 2,
      name: m.member_name || '—',
      sub: m.member_type === 'Visitor' ? 'Visitor' : m.employee_code,
      values: m,
      onField: (field, value) => updateMember(index, { [field]: value }),
      isRequester: false
    }))
  ];

  const req = <span className="text-danger">*</span>;

  return (
    <div className="border rounded p-3">
      <h6 className="fw-semibold mb-1">Traveler Details</h6>
      <div className="small text-muted mb-3">
        {isTrain && 'Train tickets are booked per passenger — fill in every traveler.'}
        {isFlight && !isInternational && 'Flight details for every traveler in the group.'}
        {isInternational && 'Passport number is required for every traveler on an international flight.'}
        {!isTrain && !isFlight && 'Everyone travelling on this car booking.'}
      </div>

      <div className="table-responsive">
        <table className="table table-sm align-middle mb-0">
          <thead>
            <tr>
              <th style={{ width: '4rem' }}>Sr. No</th>
              <th style={{ minWidth: '11rem' }}>Traveler</th>
              {isTrain && <th style={{ width: '6rem' }}>Age {req}</th>}
              {isTrain && <th style={{ minWidth: '12rem' }}>Name as per Aadhaar {req}</th>}
              {isFlight && <th style={{ minWidth: '11rem' }}>Frequent Flyer No. {req}</th>}
              {isInternational && <th style={{ minWidth: '10rem' }}>Passport No. {req}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <td>{row.number}</td>
                <td>
                  <div className="fw-semibold">{row.name}</div>
                  {row.sub && <div className="small text-muted">{row.sub}</div>}
                </td>
                {isTrain && (
                  <td>
                    <input
                      type="number"
                      min="0"
                      className="form-control form-control-sm"
                      value={row.values.age_years || ''}
                      onChange={(e) => row.onField('age_years', e.target.value)}
                      aria-label={`Age of traveler ${row.number}`}
                      readOnly={Boolean(row.values.age_locked)}
                      title={row.values.age_locked ? 'From Date of Birth on record' : undefined}
                      required
                    />
                  </td>
                )}
                {isTrain && (
                  <td>
                    <input
                      className="form-control form-control-sm"
                      value={row.values.booking_name_aadhaar || ''}
                      onChange={(e) => row.onField('booking_name_aadhaar', e.target.value)}
                      aria-label={`Name as per Aadhaar of traveler ${row.number}`}
                      required
                    />
                  </td>
                )}
                {isFlight && (
                  <td>
                    <input
                      className="form-control form-control-sm"
                      value={row.values.frequent_flyer_number || ''}
                      onChange={(e) => row.onField('frequent_flyer_number', e.target.value)}
                      placeholder="Required"
                      aria-label={`Frequent flyer number of traveler ${row.number}`}
                      required
                    />
                  </td>
                )}
                {isInternational && (
                  <td>
                    <input
                      className="form-control form-control-sm"
                      value={row.values.passport_number || ''}
                      onChange={(e) => row.onField('passport_number', e.target.value.toUpperCase())}
                      placeholder={!row.isRequester && row.values.member_type === 'Employee' ? 'Blank = from their profile' : 'e.g. Z1234567'}
                      aria-label={`Passport number of traveler ${row.number}`}
                      required={row.isRequester || row.values.member_type !== 'Employee'}
                    />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/**
 * Returns the first problem in the group's traveler details for this
 * request type, or '' when everything required is filled in.
 */
export const groupTravelerDetailsError = (requestType, requester, members) => {
  const all = [{ ...requester, number: 1 }, ...members.map((m, i) => ({ ...m, number: i + 2 }))];
  for (const t of all) {
    // Employee companions: Age (from DOB) and passport (from profile) are
    // filled in by the server when left blank.
    const serverFills = t.number > 1 && t.member_type === 'Employee';
    if (requestType === 'Train') {
      if (!t.age_years && !serverFills) return `Traveler ${t.number}: Age is required for train bookings.`;
      if (!t.booking_name_aadhaar) return `Traveler ${t.number}: Name as per Aadhaar is required for train bookings.`;
    }
    if ((requestType === 'Flight-Domestic' || requestType === 'Flight-International') && !String(t.frequent_flyer_number || '').trim()) {
      return `Traveler ${t.number}: Frequent Flyer Number is required for flight bookings.`;
    }
    if (requestType === 'Flight-International' && !t.passport_number && !serverFills) {
      return `Traveler ${t.number}: Passport number is required for international flights.`;
    }
  }
  return '';
};

export default GroupMembersForm;
