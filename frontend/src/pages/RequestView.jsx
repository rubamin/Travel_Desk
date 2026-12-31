import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import StatusBadge from '../components/requests/StatusBadge';
import Timeline from '../components/requests/Timeline';
import TicketList from '../components/tickets/TicketList';
import ApprovalDecisionPanel from '../components/requests/ApprovalDecisionPanel';
import VisaDocumentSection from '../components/requests/VisaDocumentSection';
import { formatDate, formatTime, formatDateTime as formatAppDateTime } from '../utils/dateFormat';
import RequestFilesPanel from '../components/requests/RequestFilesPanel';
import BookingDeviationList from '../components/requests/BookingDeviationList';
import HrBookingStepPanel from '../components/requests/HrBookingStepPanel';
import TravelOptionsPanel from '../components/requests/TravelOptionsPanel';
import AddedTravelList from '../components/requests/AddedTravelList';
import ServiceWorkflowCard from '../components/requests/ServiceWorkflowCard';
import { WORKFLOW_ROLE_LABELS } from '../utils/rbac';
import { EXPENSE_MODULE_ENABLED } from '../utils/features';
import { isApprovalComplete } from '../utils/requestStatus';
import useNoAccessRedirect from '../hooks/useNoAccessRedirect';

const formatDateTime = (value) => formatAppDateTime(value);

const DetailRow = ({ label, value }) => (
  <div className="col-md-4 mb-3">
    <div className="text-muted small">{label}</div>
    <div className="fw-semibold">{value ?? '—'}</div>
  </div>
);

const RequestView = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { role, user } = useAuth();
  const redirectIfNoAccess = useNoAccessRedirect();

  const [data, setData] = useState(null);
  const [tickets, setTickets] = useState([]);
  const [deviations, setDeviations] = useState([]);
  const [ticketsHidden, setTicketsHidden] = useState(false);
  const [claimId, setClaimId] = useState(null);
  const [error, setError] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [optionsInfo, setOptionsInfo] = useState(null);
  const [loadCount, setLoadCount] = useState(0);

  const load = useCallback(async () => {
    setError('');
    try {
      const [detailResponse, ticketsResponse] = await Promise.all([
        api.get(`/requests/${id}`),
        api.get(`/requests/${id}/tickets`)
      ]);
      setData(detailResponse.data);
      setLoadCount((n) => n + 1);
      setTickets(ticketsResponse.data.rows);
      setDeviations(ticketsResponse.data.deviations || []);
      setTicketsHidden(Boolean(ticketsResponse.data.ticketsHidden));
      // Travel Options step + whether vendor quotations are used for this type.
      api.get(`/requests/${id}/options`).then((r) => setOptionsInfo(r.data)).catch(() => setOptionsInfo(null));

      if (EXPENSE_MODULE_ENABLED) {
        try {
          const claimResponse = await api.get(`/requests/${id}/expense-claim`);
          setClaimId(claimResponse.data.claimId);
        } catch (err) {
          setClaimId(null); // no claim yet — not an error
        }
      }
    } catch (err) {
      if (redirectIfNoAccess(err)) return;
      setError(err.response?.data?.message || 'Failed to load this request.');
    }
  }, [id, redirectIfNoAccess]);

  useEffect(() => { load(); }, [load]);

  const handleSubmit = async () => {
    setBusy(true);
    setActionMessage('');
    try {
      const res = await api.post(`/requests/${id}/submit`);
      setActionMessage(res.data?.message || 'Request submitted for approval.');
      load();
    } catch (err) {
      setActionMessage(err.response?.data?.message || 'Failed to submit request.');
    } finally {
      setBusy(false);
    }
  };

  const handleMarkCompleted = async () => {
    setBusy(true);
    setActionMessage('');
    try {
      const response = await api.post(`/requests/${id}/mark-completed`);
      setActionMessage(response.data.message);
      load();
    } catch (err) {
      setActionMessage(err.response?.data?.message || 'Failed to mark request completed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!window.confirm('Delete this request? This cannot be undone.')) return;
    setBusy(true);
    try {
      await api.delete(`/requests/${id}`);
      navigate('/requests', { replace: true });
    } catch (err) {
      setActionMessage(err.response?.data?.message || 'Failed to delete request.');
      setBusy(false);
    }
  };

  if (error) {
    return <div className="p-4"><div className="alert alert-danger">{error}</div></div>;
  }

  if (!data) {
    return <div className="p-4 text-muted">Loading...</div>;
  }

  const { request, approvalLog, budgetCheck, canEdit, canAddTravel, canDelete, canSubmit, canContinueDraft } = data;
  // One workflow per service (backend database/scripts/047): Train, Hotel, Car ... each run their own.
  const tracks = data.tracks || [];
  const hasTracks = tracks.length > 0;
  const members = data.members || [];
  const legs = data.legs || [];
  const hotels = data.hotels || [];
  const cars = data.cars || [];
  const isGroup = request.booking_for === 'Group';
  const isTrainTrip = request.trip_mode === 'Train';
  const isFlightTrip = request.trip_mode === 'Flight';
  // Hotel request: hotel(s) only — no journeys, no trip type.
  const isHotelTrip = request.trip_mode === 'Hotel';
  const isInternationalTrip = isFlightTrip && request.flight_scope === 'International';
  // The requester's passport number is stored as a "Passport: …" note on
  // the justification (see requestController.createTravelRequest).
  const requesterPassport = (request.business_justification || '').match(/^Passport: (.+)$/m)?.[1] || null;
  const isTraveler = request.requester_code === user?.employeeId || request.target_employee_code === user?.employeeId;
  // HR sees only their own part of the request (the backend already
  // leaves the other services' bookings out): a hotel HR never sees the
  // train / flight / car bookings, and vice versa.
  const hrServices = data.hrScope && Array.isArray(data.hrScope.services) ? data.hrScope.services : null;
  const journeyService = data.hrScope?.journeyService;
  const seesJourneys = !hrServices || hrServices.includes(journeyService);
  const seesHotels = !hrServices || hrServices.includes('Hotel');
  const seesCars = !hrServices || hrServices.includes('Car');

  // Vendor quotations are switched off per request type (off for Car / Train).
  const quotationsEnabled = optionsInfo ? optionsInfo.quotationsEnabled !== false : !['Car', 'Train'].includes(request.trip_mode);
  const showManagerPanel = !hasTracks && request.status === 'Pending Manager' && (role === 'MainAdmin' || request.approver_user_id === user?.userId);
  // Admin / HR step: everyone sees where the booking stands; Admin / HR
  // books their part and then approves (HrBookingStepPanel).
  const hrStepOpen = !hasTracks && request.status === 'Pending HR' && (!request.current_approval_level || request.current_approval_level === 'HRAdmin');
  const showHrPanel = hrStepOpen && (role === 'HRAdmin' || role === 'MainAdmin');
  // Policy deviation: no separate Business Head panel any more — it is
  // decided inside the dynamic workflow (the Manager panel above shows
  // for whoever the current step waits on, deviation steps included).
  const deviationStepOpen = request.status === 'Pending Manager'
    && approvalLog.some((a) => a.workflow_stage === 'Deviation' && a.action === 'Pending');

  const timelineEntries = approvalLog.map((a) => ({
    source: 'approval',
    entry_id: a.log_id,
    occurred_at: a.acted_at,
    label: `${a.service_type && tracks.length > 1 ? `[${a.service_type}] ` : ''}${a.workflow_stage === 'Deviation' ? `${WORKFLOW_ROLE_LABELS[a.approval_level] || a.approval_level} (Policy Deviation)` : a.approval_level}`,
    action: a.action,
    detail: a.comment,
    is_claim: Boolean(a.claim_id),
    actor_name: a.approver_name,
    actor_code: a.approver_code
  }));

  return (
    <div className="p-4">
      <div className="d-flex justify-content-between align-items-start mb-3">
        <div>
          <div className="d-flex align-items-center gap-2 mb-1">
            <h2 className="fw-bold mb-0">Request #{request.request_id}</h2>
            <StatusBadge status={request.status} label={request.status_display} />
          </div>
          <p className="text-muted mb-0">
            {seesJourneys
              ? <>{request.from_city || '—'} → {request.to_city || '—'} · {request.trip_mode}{request.flight_scope ? ` (${request.flight_scope})` : ''}</>
              : <>{hrServices?.join(', ')} for this trip</>}
          </p>
          {request.parent_request_id && (
            <p className="small mb-0">Added to request <Link to={`/requests/${request.parent_request_id}`}>#{request.parent_request_id}</Link></p>
          )}
        </div>
        <div className="d-flex gap-2">
          <Link to={`/requests/${id}/history`} className="btn btn-outline-secondary">Full History</Link>
          {(role === 'HRAdmin' || role === 'MainAdmin') && (
            <>
              {quotationsEnabled && (
                <>
                  <Link to={`/hr/requests/${id}/send-to-vendors`} className="btn btn-outline-secondary">Send for Quotation</Link>
                  <Link to={`/hr/requests/${id}/quotations`} className="btn btn-outline-secondary">Quotations</Link>
                </>
              )}
              {request.status === 'Rejected' ? (
                <button type="button" className="btn btn-outline-secondary" disabled title="This request is Rejected — tickets can't be uploaded">Tickets / Documents</button>
              ) : (
                <Link to={`/hr/requests/${id}/upload-ticket`} className="btn btn-outline-secondary">Tickets / Documents</Link>
              )}
            </>
          )}
          {quotationsEnabled && role !== 'HRAdmin' && role !== 'MainAdmin' && request.approver_user_id === user?.userId && (
            <Link to={`/hr/requests/${id}/quotations`} className="btn btn-outline-secondary">Quotations (View Only)</Link>
          )}
          {canSubmit && <button className="btn btn-primary" onClick={handleSubmit} disabled={busy} type="button">Submit for Approval</button>}
          {isTraveler && request.status === 'Ticket Uploaded' && (
            <button className="btn btn-success" onClick={handleMarkCompleted} disabled={busy} type="button">Mark Trip Completed</button>
          )}
          {EXPENSE_MODULE_ENABLED && isTraveler && request.status === 'Expense Pending' && (
            <Link to={`/requests/${id}/expenses`} className="btn btn-success">Add Expenses / Upload Bills</Link>
          )}
          {EXPENSE_MODULE_ENABLED && claimId && (
            <Link to={`/expense-claims/${claimId}/review`} className="btn btn-outline-secondary">
              {isTraveler ? 'View Expense Claim' : 'Review Expense Claim'}
            </Link>
          )}
          {canContinueDraft && <Link to={`/travel-request?draft=${id}`} className="btn btn-primary">Continue Booking</Link>}
          {(canEdit || canAddTravel) && (
            <Link
              to={`/travel-request/${id}/edit`}
              className="btn btn-outline-primary"
              title={canEdit ? 'Change this request' : 'Approved details are locked — add travel you forgot'}
            >
              Edit
            </Link>
          )}
          {canDelete && <button className="btn btn-outline-danger" onClick={handleDelete} disabled={busy} type="button">Delete</button>}
        </div>
      </div>

      {actionMessage && <div className="alert alert-info">{actionMessage}</div>}

      {hrServices && (
        <div className="alert alert-light border">
          You are viewing <strong>your part</strong> of this request only: {hrServices.length ? hrServices.join(', ') : 'none'}.
          Other services on it are handled by their own Admin / HR.
        </div>
      )}

      {request.policy_deviation && !deviationStepOpen && isApprovalComplete(request.status) ? (
        <div className="alert alert-success">
          <span className="fw-semibold">Policy Deviation — Approved.</span>
          {' This trip was outside the traveler’s travel policy and has been approved through the Policy Deviation workflow.'}
        </div>
      ) : (request.policy_deviation || deviationStepOpen) && (
        <div className="alert alert-warning">
          <span className="fw-semibold">Policy Deviation</span>
          {' — this trip is outside the traveler\u2019s travel policy. It is approved through the Policy Deviation workflow set for this request type'}
          {deviationStepOpen && request.current_approval_level
            ? <> (now with: <strong>{WORKFLOW_ROLE_LABELS[request.current_approval_level] || request.current_approval_level}</strong>).</>
            : '.'}
        </div>
      )}

      <AddedTravelList rows={data.addedRequests} />

      {/* Bookings above the policy limit — the traveler and Admin / HR both see these. */}
      <BookingDeviationList deviations={deviations} />

  {showManagerPanel && (() => {
    // Escalated (by the Reporting Manager) / sent (by Admin / HR) to the Business Head: Approve Escalation or Reject only.
    const escalation = ['Escalation', 'HRReferral'].includes(request.open_step_stage);
    return (
      <>
        {escalation && (
          <div className="alert alert-info py-2">
            This request was escalated to the Business Head. Every later step waits for this decision —
            <strong> Approve Escalation</strong> sends it back to the step that escalated it; <strong>Reject</strong> stops the request.
          </div>
        )}
        <ApprovalDecisionPanel
          requestId={id}
          stage="Manager"
          title={escalation ? 'Business Head — Escalation Decision' : `${WORKFLOW_ROLE_LABELS[request.current_approval_level] || 'Reporting Manager'} Decision`}
          onDecided={load}
          budgetCheck={budgetCheck}
          budgetAmount={request.budget_amount}
          escalation={escalation}
          allowEscalate={!approvalLog.some((a) => !a.claim_id && a.workflow_stage === 'Escalation')
            && !['BusinessHead', 'CMD'].includes(role) && !['BusinessHead', 'CMD'].includes(request.current_approval_level)}
        />
      </>
    );
  })()}
      {hasTracks ? (
        <>
          {tracks.length > 1 && (
            <div className="alert alert-light border small">
              Each service of this request follows <strong>its own approval workflow</strong>, side by side.
              The tickets are shown to the traveler once every service is approved.
            </div>
          )}
          {tracks.map((t) => (
            <ServiceWorkflowCard
              key={t.service}
              requestId={id}
              track={t}
              approvalLog={approvalLog}
              role={role}
              refreshKey={loadCount}
              onChanged={load}
              budgetCheck={budgetCheck}
              budgetAmount={request.budget_amount}
            />
          ))}
        </>
      ) : (
        <TravelOptionsPanel requestId={id} info={optionsInfo} onChanged={load} />
      )}
  {hrStepOpen && (
        <HrBookingStepPanel
          requestId={id}
          refreshKey={tickets.length}
          showDecision={showHrPanel}
          showUploadLink={showHrPanel}
          onDecided={load}
          budgetCheck={budgetCheck}
          budgetAmount={request.budget_amount}
        />
      )}
      <div className="card border-0 shadow-sm mb-4">
        <div className="card-body">
          <h6 className="fw-semibold mb-3">Request Details</h6>
          <div className="row">
            <DetailRow label="Booking For" value={isGroup ? `Group Booking (${members.length + 1} travelers)` : request.booking_for} />
            {/* The open STEP's role (Manager / Business Head …), not the person's role: a Business Head who is someone's Reporting Manager approves as "Reporting Manager". */}
            {!hasTracks && (isGroup || request.status === 'Pending Manager') && (
              <DetailRow
                label="Pending With"
                value={request.approver_name
                  ? `${request.approver_name} (${WORKFLOW_ROLE_LABELS[request.current_approval_level] || request.current_approval_level || 'Approver'})`
                  : '—'}
              />
            )}
            <DetailRow label="Requester" value={`${request.requester_name || request.requester_code} (${request.requester_code})`} />
            {request.target_employee_code && <DetailRow label="On Behalf Of" value={`${request.target_employee_name || ''} (${request.target_employee_code})`} />}
            {request.visitor_name && <DetailRow label="Visitor" value={`${request.visitor_name} (${request.visitor_mobile || '—'})`} />}
            {!isHotelTrip && <DetailRow label="Trip Type" value={request.trip_type} />}
            <DetailRow label="Profit Center" value={request.profit_center} />
            {seesJourneys && !isHotelTrip && (
              <>
                <DetailRow label="Departure Date" value={formatDate(request.departure_datetime)} />
                <DetailRow label="Departure Time" value={formatTime(request.departure_datetime)} />
                <DetailRow label="Arrival Date" value={formatDate(request.arrival_datetime)} />
                <DetailRow label="Arrival Time" value={formatTime(request.arrival_datetime)} />
              </>
            )}
            <DetailRow label="Budget Amount" value={request.budget_amount ? `₹${Number(request.budget_amount).toLocaleString('en-IN')}` : '—'} />
            {seesHotels && !isHotelTrip && <DetailRow label="Hotel Required" value={request.hotel_required ? `Yes${hotels.length > 1 ? ` (${hotels.length} hotels)` : ''}` : 'No'} />}
            {request.trip_mode !== 'Car' && !isHotelTrip && seesCars && (
              <DetailRow label="Car Required" value={request.car_required ? `Yes (${cars.length} car${cars.length === 1 ? '' : 's'})` : 'No'} />
            )}
            {/* Visa / Advance / Passport / Gift only apply to international travel. */}
            {isInternationalTrip && (
              <>
                <DetailRow label="Visa Required" value={request.visa_required ? 'Yes' : 'No'} />
                <DetailRow label="Advance Required" value={request.advance_required ? 'Yes' : 'No'} />
                <DetailRow label="Passport Required" value={request.passport_required ? 'Yes' : 'No'} />
                <DetailRow label="Gift Required" value={request.gift_required ? 'Yes' : 'No'} />
              </>
            )}
            <DetailRow label="Special Requirement" value={request.special_requirement} />
            {/* Only international flights carry a Special Requirement Amount. */}
            {request.flight_scope === 'International' && (
              <DetailRow label="Special Requirement Amount" value={request.special_requirement_amount ? `₹${Number(request.special_requirement_amount).toLocaleString('en-IN')}` : null} />
            )}
            <DetailRow label="Created" value={formatDateTime(request.created_at)} />
          </div>

          <div className="mb-2">
            <div className="text-muted small">Reason &amp; Purpose of Travel</div>
            <div style={{ whiteSpace: 'pre-line' }}>{request.travel_purpose || '—'}</div>
          </div>

          <div className="mb-2">
            <div className="text-muted small">Business Justification</div>
            <div style={{ whiteSpace: 'pre-line' }}>{request.business_justification || '—'}</div>
          </div>

          {request.attachment_path && (
            <div>
              <div className="text-muted small">Attachment</div>
              <div>{request.attachment_path}</div>
            </div>
          )}
        </div>
      </div>

      {isGroup && (
        <div className="card border-0 shadow-sm mb-4">
          <div className="card-body">
            <h6 className="fw-semibold mb-3">Travelers</h6>
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0">
                <thead>
                  <tr>
                    <th>Sr. No</th>
                    <th>Name</th>
                    <th>Type</th>
                    <th>Employee Code</th>
                    <th>Mobile</th>
                    {isTrainTrip && seesJourneys && <th>Age</th>}
                    {isTrainTrip && seesJourneys && <th>Name as per Aadhaar</th>}
                    {isFlightTrip && seesJourneys && <th>Frequent Flyer No.</th>}
                    {isInternationalTrip && seesJourneys && <th>Passport No.</th>}
                    <th>Remarks</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>1</td>
                    <td className="fw-semibold">{request.requester_name || request.requester_code}</td>
                    <td>Requester</td>
                    <td>{request.requester_code}</td>
                    <td>—</td>
                    {isTrainTrip && seesJourneys && <td>{request.train_age ?? '—'}</td>}
                    {isTrainTrip && seesJourneys && <td>{request.booking_name_aadhaar || '—'}</td>}
                    {isFlightTrip && seesJourneys && <td>{request.frequent_flyer_number || '—'}</td>}
                    {isInternationalTrip && seesJourneys && <td>{requesterPassport || '—'}</td>}
                    <td>—</td>
                  </tr>
                  {members.map((m) => (
                    <tr key={m.member_id}>
                      <td>{m.member_number + 1}</td>
                      <td className="fw-semibold">{m.member_name}</td>
                      <td>{m.member_type}</td>
                      <td>{m.employee_code || '—'}</td>
                      <td>{m.mobile_number || '—'}</td>
                      {isTrainTrip && seesJourneys && <td>{m.age_years ?? '—'}</td>}
                      {isTrainTrip && seesJourneys && <td>{m.booking_name_aadhaar || '—'}</td>}
                      {isFlightTrip && seesJourneys && <td>{m.frequent_flyer_number || '—'}</td>}
                      {isInternationalTrip && seesJourneys && <td>{m.passport_number || '—'}</td>}
                      <td>{m.remarks || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {legs.length > 0 && (
        <div className="card border-0 shadow-sm mb-4">
          <div className="card-body">
            <h6 className="fw-semibold mb-3">{request.trip_mode === 'Car' ? `Cars (${legs.length})` : `Journeys (${legs.length})`}</h6>
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0">
                <thead>
                  <tr>
                    <th>Sr. No</th>
                    <th>From</th>
                    <th>To</th>
                    {request.trip_mode === 'Car' && <th>Car</th>}
                    {request.trip_mode === 'Car' && <th>Pickup Address</th>}
                    {request.trip_mode === 'Car' && <th>Drop Address</th>}
                    <th>{request.trip_mode === 'Car' ? 'Start (Pickup)' : 'Start (Departure)'}</th>
                    <th>{request.trip_mode === 'Car' ? 'End (Drop)' : 'End (Arrival)'}</th>
                    <th>Remarks</th>
                  </tr>
                </thead>
                <tbody>
                  {legs.map((leg) => (
                    <tr key={leg.journey_id}>
                      <td>{leg.leg_number}</td>
                      <td>{leg.from_city}</td>
                      <td>{leg.to_city}</td>
                      {request.trip_mode === 'Car' && <td>{leg.car_type || '—'}</td>}
                      {request.trip_mode === 'Car' && <td>{leg.pickup_address || '—'}</td>}
                      {request.trip_mode === 'Car' && <td>{leg.drop_address || '—'}</td>}
                      <td>{formatDateTime(leg.departure_datetime)}</td>
                      <td>{formatDateTime(leg.arrival_datetime)}</td>
                      <td>{leg.remarks || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {cars.length > 0 && (
        <div className="card border-0 shadow-sm mb-4">
          <div className="card-body">
            <h6 className="fw-semibold mb-3">Cars ({cars.length})</h6>
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0">
                <thead>
                  <tr><th>Sr. No</th><th>Car</th><th>City</th><th>Pickup Address</th><th>Drop Address</th><th>Start (Pickup)</th><th>End (Drop)</th><th>Remarks</th></tr>
                </thead>
                <tbody>
                  {cars.map((car) => (
                    <tr key={car.car_id}>
                      <td>{car.car_number}</td>
                      <td>{car.car_type || '—'}</td>
                      <td>{car.city || '—'}</td>
                      <td>{car.pickup_address}</td>
                      <td>{car.drop_address}</td>
                      <td>{formatDateTime(car.pickup_datetime)}</td>
                      <td>{formatDateTime(car.drop_datetime)}</td>
                      <td>{car.remarks || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {hotels.length > 0 && (
        <div className="card border-0 shadow-sm mb-4">
          <div className="card-body">
            <h6 className="fw-semibold mb-3">Hotels ({hotels.length})</h6>
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0">
                <thead>
                  <tr><th>Sr. No</th><th>City</th><th>Check-in</th><th>Check-out</th><th>Nights</th><th>Days</th><th>Remarks</th></tr>
                </thead>
                <tbody>
                  {hotels.map((hotel) => (
                    <tr key={hotel.hotel_id}>
                      <td>{hotel.hotel_number}</td>
                      <td>{hotel.city || '—'}</td>
                      <td>{formatDateTime(hotel.arrival_datetime)}</td>
                      <td>{formatDateTime(hotel.departure_datetime)}</td>
                      <td>{hotel.stay_nights ?? '—'}</td>
                      <td>{hotel.stay_days ?? '—'}</td>
                      <td>{hotel.remarks || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <div className="card border-0 shadow-sm mb-4">
        <div className="card-body">
          <h6 className="fw-semibold mb-3">Tickets / Documents (per booking)</h6>
          {ticketsHidden ? (
            <p className="text-muted mb-0">
              Your tickets / booking details will appear here once the approval workflow is complete.
            </p>
          ) : (
            <TicketList tickets={tickets} requestId={id} showPolicy />
          )}
        </div>
      </div>

      <RequestFilesPanel requestId={id} refreshKey={tickets.length} />

      {/* Visa Documents only apply to international travel. */}
      {isInternationalTrip && seesJourneys && (
        <VisaDocumentSection
          requestId={id}
          canRequest={role === 'HRAdmin' || role === 'MainAdmin'}
          canUpload={isTraveler || role === 'HRAdmin' || role === 'MainAdmin'}
        />
      )}

      <div className="card border-0 shadow-sm">
        <div className="card-body">
          <h6 className="fw-semibold mb-3">Approval Timeline</h6>
          <Timeline entries={timelineEntries} />
        </div>
      </div>
    </div>
  );
};

export default RequestView;