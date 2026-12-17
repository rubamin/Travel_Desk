import React, { useEffect, useState } from 'react';
import api from '../../services/api';
import { formatDateTime } from '../../utils/dateFormat';
import { RichPasteEditor, RichHtmlView, sanitizeHtml } from '../common/RichPaste';

/**
 * Admin / HR "Travel Options" step (workflow step HROptions), any travel mode.
 *   Admin / HR : share the options with the traveler in a rich text box —
 *                screenshots / PDFs are pasted right into the text (no
 *                separate upload) -> confirm the amount and complete the
 *                step; or send back / reject.
 *   Traveler   : reply in the same kind of box with the option they choose.
 *   Approvers  : see the conversation + confirmed amount, with a POLICY
 *                ALERT pop-up when it is above policy / not eligible.
 * `info` is GET /requests/:id/options (loaded by RequestView).
 */
const inr = (n) => (n === null || n === undefined || n === '' ? '—' : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);

/**
 * One workflow per service (backend database/scripts/047): `service` is the
 * service (Train / Flight / Car / Hotel) whose Travel Options step this is.
 * Without `info` the panel loads it itself.
 */
const TravelOptionsPanel = ({ requestId, info: infoProp, onChanged, service = null }) => {
  const [loaded, setLoaded] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    if (infoProp !== undefined) return undefined;
    let cancelled = false;
    api.get(`/requests/${requestId}/options`, { params: { service: service || undefined } })
      .then((r) => { if (!cancelled) setLoaded(r.data); })
      .catch(() => { if (!cancelled) setLoaded(null); });
    return () => { cancelled = true; };
  }, [requestId, service, infoProp, reloadKey]);
  const info = infoProp !== undefined ? infoProp : loaded;
  const [shareHtml, setShareHtml] = useState('');
  const [replyHtml, setReplyHtml] = useState('');
  const [resetKey, setResetKey] = useState(0);
  const [amount, setAmount] = useState('');
  const [comment, setComment] = useState('');
  const [check, setCheck] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [showAlert, setShowAlert] = useState(false);

  const messages = info?.messages || [];
  const policyAlert = info && (info.deviation || info.notEligible) && info.amount !== null;

  // Approver at their step + policy alert -> pop-up once.
  useEffect(() => {
    if (info?.isCurrentApprover && policyAlert) setShowAlert(true);
  }, [info?.isCurrentApprover, policyAlert]);

  // Live policy check of the amount Admin / HR is about to confirm.
  useEffect(() => {
    if (!info?.canManage || amount === '' || Number(amount) <= 0) { setCheck(null); return undefined; }
    const t = setTimeout(() => {
      api.get(`/requests/${requestId}/options/policy-check`, { params: { amount, service: service || undefined } })
        .then((r) => setCheck(r.data)).catch(() => setCheck(null));
    }, 400);
    return () => clearTimeout(t);
  }, [amount, info?.canManage, requestId, service]);

  if (!info) return null;
  const showPanel = info.stepOpen || messages.length > 0 || info.amount !== null;
  if (!showPanel) return null;

  const run = async (fn, after) => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fn();
      setMsg({ type: 'success', text: r.data?.message || 'Done.' });
      after?.();
      setReloadKey((k) => k + 1);
      onChanged?.();
    } catch (err) {
      setMsg({ type: 'danger', text: err.response?.data?.message || (err.response?.status === 413 ? 'Too large — paste smaller files.' : 'Something went wrong.') });
    } finally {
      setBusy(false);
    }
  };

  const clearEditors = () => { setShareHtml(''); setReplyHtml(''); setResetKey((k) => k + 1); };
  const hasContent = (html) => {
    const clean = sanitizeHtml(html);
    return /<img\b|<a\b/i.test(clean) || clean.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim().length > 0;
  };

  const svc = service || undefined;
  const share = () => run(() => api.post(`/requests/${requestId}/options/share`, { html: sanitizeHtml(shareHtml), service: svc }), clearEditors);
  const reply = () => run(() => api.post(`/requests/${requestId}/options/select`, { html: sanitizeHtml(replyHtml), service: svc }), clearEditors);
  const complete = () => run(() => api.post(`/requests/${requestId}/options/complete`, { amount, comment, service: svc }));
  const decide = (action) => {
    if (!comment.trim()) { setMsg({ type: 'danger', text: 'Write a comment first.' }); return; }
    run(() => api.post(`/requests/${requestId}/options/decision`, { action, comment, service: svc }));
  };

  return (
    <div className="card border-0 shadow-sm mb-4">
      <div className="card-body">
        <h6 className="fw-semibold mb-1">{info.serviceLabel ? `${info.serviceLabel} — ` : ''}Travel Options &amp; Amount</h6>
        <div className="small text-muted mb-3">
          {info.stepOpen
            ? (info.status === 'Shared' ? 'Options were shared with the traveler — waiting for their reply.'
              : info.status === 'Selected' ? 'The traveler replied with their choice — Admin / HR confirms the amount.'
                : 'Admin / HR may share travel options with the traveler, or confirm a tentative amount directly.')
            : 'Confirmed at the Admin / HR Travel Options step.'}
        </div>

        {msg && <div className={`alert alert-${msg.type} py-2`}>{msg.text}</div>}

        {policyAlert && (
          <div className="alert alert-danger py-2">
            <strong>Policy Alert:</strong>{' '}
            {info.notEligible
              ? <>the traveler is <strong>not eligible</strong> for this travel mode as per policy. Amount {inr(info.amount)}.</>
              : <>amount {inr(info.amount)} is <strong>above</strong> this traveler&apos;s policy max of {inr(info.policyCap)}.</>}
            {info.policyBasis && <div className="small">{info.policyBasis}</div>}
          </div>
        )}
        {!policyAlert && info.amount !== null && (
          <div className="alert alert-success py-2">
            Amount {inr(info.amount)} — within policy{info.policyCap !== null ? ` (max ${inr(info.policyCap)})` : ''}.
          </div>
        )}
        {info.budgetAmount !== null && info.currentLevel === 'CMD' && (
          <div className="small mb-2"><span className="text-muted">Budget amount (as per request):</span> <strong>{inr(info.budgetAmount)}</strong></div>
        )}

        {/* Conversation */}
        {messages.length > 0 && (
          <div className="mb-3">
            {messages.map((m) => (
              <div key={m.message_id} className={`border rounded p-2 mb-2 ${m.author_kind === 'HR' ? 'bg-light' : 'border-success'}`}>
                <div className="small text-muted mb-1">
                  <strong className={m.author_kind === 'HR' ? 'text-primary' : 'text-success'}>
                    {m.author_kind === 'HR' ? 'Admin / HR — options' : 'Traveler — chosen option'}
                  </strong>
                  {' · '}{m.author_name || ''}{' · '}{formatDateTime(m.created_at)}
                </div>
                <RichHtmlView html={m.body_html} />
              </div>
            ))}
          </div>
        )}

        {/* Traveler: reply with the chosen option */}
        {info.canSelect && (
          <div className="border rounded p-3 mb-3">
            <div className="fw-semibold mb-2">Reply with the option you choose</div>
            <RichPasteEditor onChange={setReplyHtml} resetKey={resetKey} minHeight={120}
              placeholder="e.g. I choose option 2 — 12951 Rajdhani, 3A. You can paste a screenshot or PDF here." />
            <button type="button" className="btn btn-primary btn-sm mt-2" disabled={busy || !hasContent(replyHtml)} onClick={reply}>
              Send to Admin / HR
            </button>
          </div>
        )}

        {/* Admin / HR */}
        {info.canManage && (
          <div className="row g-3">
            <div className="col-lg-7">
              <div className="border rounded p-3 h-100">
                <div className="fw-semibold mb-2">Share options with the traveler <span className="text-muted fw-normal small">(optional)</span></div>
                <RichPasteEditor onChange={setShareHtml} resetKey={resetKey}
                  placeholder="Type the options (train / flight, timing, class, fare). Paste screenshots or PDFs right here." />
                <button type="button" className="btn btn-outline-primary btn-sm mt-2" disabled={busy || !hasContent(shareHtml)} onClick={share}>
                  {messages.length ? 'Share Again' : 'Share with Traveler'}
                </button>
              </div>
            </div>
            <div className="col-lg-5">
              <div className="border rounded p-3 h-100">
                <div className="fw-semibold mb-2">Confirm amount &amp; complete this step</div>
                <label className="form-label small mb-1">{info.status === 'Selected' ? 'Chosen option amount' : 'Tentative amount'} (incl. GST, all travelers)</label>
                <input type="number" min="0" className="form-control form-control-sm mb-2" value={amount} onChange={(e) => setAmount(e.target.value)} />
                {check && (
                  <div className={`small mb-2 ${check.overPolicy ? 'text-danger fw-semibold' : 'text-success'}`}>
                    {check.notEligible ? 'Not eligible as per policy — ' : check.overPolicy ? `Above policy (max ${inr(check.cap)}) — ` : check.cap !== null ? `Within policy (max ${inr(check.cap)}). ` : ''}
                    {check.overPolicy ? 'it will go for policy deviation approval; write the reason below.' : ''}
                    <div className="text-muted fw-normal">{check.basis}</div>
                  </div>
                )}
                <textarea className="form-control form-control-sm mb-2" rows={2} placeholder="Comment (required if above policy, or to reject / send back)" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} />
                <div className="d-flex flex-wrap gap-2">
                  <button type="button" className="btn btn-success btn-sm" disabled={busy || info.status === 'Shared' || !amount} onClick={complete}>Confirm &amp; Send Forward</button>
                  <button type="button" className="btn btn-outline-warning btn-sm" disabled={busy} onClick={() => decide('NeedsMoreInfo')}>Send Back</button>
                  <button type="button" className="btn btn-outline-danger btn-sm" disabled={busy} onClick={() => decide('Rejected')}>Reject</button>
                </div>
                {info.status === 'Shared' && <div className="small text-muted mt-2">Waiting for the traveler&apos;s reply (you can share again instead).</div>}
              </div>
            </div>
          </div>
        )}
      </div>

      {showAlert && (
        <div className="modal d-block" tabIndex="-1" role="dialog" style={{ background: 'rgba(0,0,0,0.45)' }}>
          <div className="modal-dialog modal-dialog-centered" role="document">
            <div className="modal-content">
              <div className="modal-header bg-danger text-white">
                <h5 className="modal-title">Policy Deviation — Approval Needed</h5>
              </div>
              <div className="modal-body">
                {info.notEligible ? (
                  <p className="mb-2">This traveler is <strong>not eligible</strong> for this travel mode as per their travel policy. The amount is <strong>{inr(info.amount)}</strong>.</p>
                ) : (
                  <p className="mb-2">
                    This user&apos;s policy max amount is <strong>{inr(info.policyCap)}</strong>. The amount is <strong>{inr(info.amount)}</strong>,
                    which is above policy — kindly approve it only if justified.
                  </p>
                )}
                {info.policyBasis && <p className="small text-muted mb-0">{info.policyBasis}</p>}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-primary" onClick={() => setShowAlert(false)}>OK, I understand</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default TravelOptionsPanel;
