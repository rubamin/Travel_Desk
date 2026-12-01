import React, { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../services/api';
import RichTextEditor from '../../components/admin/RichTextEditor';
import { formatDateTime } from '../../utils/dateFormat';
import { useColumnFilters, FilterRow, filterRows } from '../../components/common/ColumnFilters';
import TableFooter from '../../components/common/TableFooter';

// Main Admin > Email Templates.
// The list of e-mails is fixed by the system (no add / delete). The admin
// edits the subject, heading and body of each, and the logo, header and
// footer shared by all of them. The preview uses sample values.

const PREVIEW_DELAY_MS = 500;
// The layout preview shows the shared header/footer around this e-mail.
const LAYOUT_PREVIEW_KEY = 'workflow_notification';
// ...or this one, to see the account / password line colour.
const ACCOUNT_PREVIEW_KEY = 'password_changed';

const LINE_COLORS = [
  { key: 'accountLineColor', label: 'Account & password e-mails', hint: 'Line along the top (built-in: red).', previewKey: ACCOUNT_PREVIEW_KEY },
  { key: 'lineColor', label: 'All other e-mails', hint: 'Line along the top and the button (built-in: indigo).', previewKey: LAYOUT_PREVIEW_KEY }
];

const errorText = (err, fallback) => err.response?.data?.message || fallback;

function usePreview(key, payload) {
  const [preview, setPreview] = useState({ subject: '', html: '' });
  const [error, setError] = useState('');
  const payloadJson = JSON.stringify(payload);

  useEffect(() => {
    if (!key) return undefined;
    const timer = setTimeout(async () => {
      try {
        const response = await api.post(`/admin/email-templates/${key}/preview`, JSON.parse(payloadJson));
        setPreview(response.data);
        setError('');
      } catch (err) {
        setError(errorText(err, 'Could not build the preview.'));
      }
    }, PREVIEW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [key, payloadJson]);

  return { preview, error };
}

const PreviewPane = ({ preview, error }) => (
  <div className="card h-100">
    <div className="card-header bg-white">
      <div className="small text-muted">Preview (sample values)</div>
      <div className="fw-semibold text-truncate" title={preview.subject}>Subject: {preview.subject || '—'}</div>
    </div>
    <div className="card-body p-0">
      {error && <div className="alert alert-warning m-2 py-2 small">{error}</div>}
      {/* sandbox: the preview can never run scripts; links may open in a new tab */}
      <iframe title="E-mail preview" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={preview.html} style={{ width: '100%', height: 640, border: 0 }} />
    </div>
  </div>
);

const StatusBadge = ({ isCustomized, updatedAt, updatedByName }) => (isCustomized ? (
  <span className="badge bg-primary" title={`${updatedByName || 'Admin'} · ${formatDateTime(updatedAt)}`}>Edited</span>
) : (
  <span className="badge bg-secondary">Default</span>
));

/**
 * ON / STOPPED switch. Templates are never deleted; the e-mails needed to
 * sign in (new account, admin reset, forgot-password code) are always on.
 */
const SendSwitch = ({ template, onChanged, compact = false }) => {
  const [busy, setBusy] = useState(false);
  if (!template.canDisable) {
    return <span className="badge bg-success" title="Needed to sign in - cannot be stopped">Always on</span>;
  }
  const toggle = async () => {
    const stopping = template.isEnabled;
    if (stopping && !window.confirm(`Stop "${template.name}"?\n\nThe system will NOT send this e-mail until you start it again. The template is kept.`)) return;
    setBusy(true);
    try {
      const response = await api.put(`/admin/email-templates/${template.key}/enabled`, { enabled: !template.isEnabled });
      onChanged(response.data.message, 'success');
    } catch (err) {
      onChanged(errorText(err, 'Failed to change the e-mail on / off.'), 'danger');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`form-check form-switch mb-0 ${compact ? '' : 'd-inline-flex align-items-center gap-2'}`}>
      <input
        className="form-check-input"
        type="checkbox"
        role="switch"
        id={`send-${template.key}`}
        checked={template.isEnabled}
        disabled={busy}
        onChange={toggle}
      />
      <label
        className={`form-check-label small fw-semibold ${template.isEnabled ? 'text-success' : 'text-danger'}`}
        htmlFor={`send-${template.key}`}
        title={template.statusChangedAt ? `${template.statusChangedByName || 'Admin'} · ${formatDateTime(template.statusChangedAt)}` : undefined}
      >
        {template.isEnabled ? 'Sending' : 'Stopped'}
      </label>
    </div>
  );
};

// ---------------------------------------------------------------- list

const TemplateList = ({ templates: allTemplates, onEdit, onChanged }) => {
  const cf = useColumnFilters();
  const templates = filterRows(allTemplates, cf.debounced, {
    email: (t) => `${t.name} ${t.subject} ${t.group}`,
    trigger: (t) => t.trigger,
    recipient: (t) => t.recipient,
    send: (t) => (t.canDisable ? (t.isEnabled ? 'Sending' : 'Stopped') : 'Always on'),
    text: (t) => (t.isCustomized ? 'Edited' : 'Default')
  }, ['send', 'text']);
  const groups = [...new Set(templates.map((t) => t.group))];
  // Sr. No runs on across the group headings, in the order shown.
  const srByKey = new Map(groups.flatMap((g) => templates.filter((t) => t.group === g)).map((t, i) => [t.key, i + 1]));
  return (
    <div className="card">
      <div className="table-responsive">
        <table className="table table-hover align-middle mb-0">
          <thead className="table-light">
            <tr>
              <th>Sr. No</th>
              <th style={{ width: '21%' }}>E-mail</th>
              <th>When the system sends it</th>
              <th style={{ width: '15%' }}>Sent to</th>
              <th style={{ width: '11%' }}>Send</th>
              <th style={{ width: '11%' }}>Text</th>
              <th style={{ width: '7%' }} />
            </tr>
            <FilterRow columns={[null, { key: 'email', placeholder: 'Name / subject' }, { key: 'trigger' }, { key: 'recipient' }, { key: 'send', options: ['Sending', 'Stopped', 'Always on'] }, { key: 'text', options: ['Default', 'Edited'] }, null]} {...cf.rowProps} />
          </thead>
          <tbody>
            {groups.length === 0 && (
              <tr><td colSpan={7} className="text-center text-muted py-4">No e-mail matches the filters.</td></tr>
            )}
            {groups.map((group) => (
              <React.Fragment key={group}>
                <tr className="table-light">
                  <td colSpan={7} className="fw-semibold small text-uppercase text-muted">{group}</td>
                </tr>
                {templates.filter((t) => t.group === group).map((t) => (
                  <tr key={t.key} className={t.isEnabled ? '' : 'table-secondary'}>
                    <td className="text-muted">{srByKey.get(t.key)}</td>
                    <td>
                      <div className="fw-semibold">{t.name}</div>
                      <div className="small text-muted">{t.subject}</div>
                    </td>
                    <td className="small">{t.trigger}</td>
                    <td className="small">{t.recipient}</td>
                    <td><SendSwitch template={t} onChanged={onChanged} compact /></td>
                    <td>
                      <StatusBadge {...t} />
                      {t.isCustomized && (
                        <div className="small text-muted mt-1">{t.updatedByName || 'Admin'}<br />{formatDateTime(t.updatedAt)}</div>
                      )}
                    </td>
                    <td className="text-end">
                      <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => onEdit(t.key)}>Edit</button>
                    </td>
                  </tr>
                ))}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <TableFooter className="px-3 pb-3" total={templates.length} unfilteredTotal={(allTemplates || []).length} filtered={cf.active} />
    </div>
  );
};

// ---------------------------------------------------------------- one template

const TemplateEditor = ({ templateKey, onBack, onSaved }) => {
  const [template, setTemplate] = useState(null);
  const [form, setForm] = useState({ subject: '', heading: '', bodyHtml: '', buttonLabel: '', showButton: true });
  const [message, setMessage] = useState({ type: '', text: '' });
  const [busy, setBusy] = useState(false);
  const editorRef = useRef(null);
  const { preview, error: previewError } = usePreview(template ? templateKey : null, form);

  const load = useCallback(async () => {
    try {
      const response = await api.get(`/admin/email-templates/${templateKey}`);
      const t = response.data.template;
      setTemplate(t);
      setForm({ subject: t.subject, heading: t.heading || '', bodyHtml: t.bodyHtml, buttonLabel: t.buttonLabel || '', showButton: t.showButton !== false });
    } catch (err) {
      setMessage({ type: 'danger', text: errorText(err, 'Failed to load the e-mail template.') });
    }
  }, [templateKey]);

  useEffect(() => { load(); }, [load]);

  const setField = (name) => (e) => setForm((f) => ({ ...f, [name]: e.target.value }));
  const setBody = useCallback((bodyHtml) => setForm((f) => (f.bodyHtml === bodyHtml ? f : { ...f, bodyHtml })), []);

  const call = async (fn, fallback) => {
    setBusy(true);
    setMessage({ type: '', text: '' });
    try {
      const response = await fn();
      setMessage({ type: 'success', text: response.data.message });
      return true;
    } catch (err) {
      setMessage({ type: 'danger', text: errorText(err, fallback) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (await call(() => api.put(`/admin/email-templates/${templateKey}`, form), 'Failed to save.')) {
      await load();
      onSaved();
    }
  };

  const restoreDefault = async () => {
    if (!window.confirm('Replace this e-mail\'s subject, heading and body with the original default text?')) return;
    if (await call(() => api.post(`/admin/email-templates/${templateKey}/reset`), 'Failed to restore the default.')) {
      await load();
      onSaved();
    }
  };

  const sendTest = () => call(() => api.post(`/admin/email-templates/${templateKey}/test`, form), 'Failed to send the test e-mail.');

  if (!template) {
    return (
      <div>
        <button type="button" className="btn btn-link px-0 mb-2" onClick={onBack}>&larr; All e-mails</button>
        {message.text ? <div className={`alert alert-${message.type}`}>{message.text}</div> : <div className="text-muted">Loading...</div>}
      </div>
    );
  }

  return (
    <div>
      <button type="button" className="btn btn-link px-0 mb-2" onClick={onBack}>&larr; All e-mails</button>
      <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
        <div>
          <h4 className="fw-bold mb-1">{template.name} <StatusBadge {...template} /></h4>
          <div className="mb-1">
            <SendSwitch
              template={template}
              onChanged={async (text, type) => { setMessage({ type, text }); await load(); onSaved(); }}
            />
          </div>
          {!template.isEnabled && (
            <div className="alert alert-warning py-1 px-2 small mb-1">This e-mail is stopped: the system does not send it. You can still edit it.</div>
          )}
          <div className="small text-muted"><strong>When:</strong> {template.trigger}</div>
          <div className="small text-muted"><strong>Sent to:</strong> {template.recipient}</div>
        </div>
        <div className="d-flex flex-wrap gap-2">
          <button type="button" className="btn btn-outline-secondary" onClick={sendTest} disabled={busy}>Send test to me</button>
          <button type="button" className="btn btn-outline-danger" onClick={restoreDefault} disabled={busy || !template.isCustomized}>Restore default</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>{busy ? 'Please wait...' : 'Save'}</button>
        </div>
      </div>

      {message.text && <div className={`alert alert-${message.type}`}>{message.text}</div>}

      <div className="row g-3">
        <div className="col-12 col-xl-6">
          <div className="card">
            <div className="card-body">
              <div className="mb-3">
                <label className="form-label fw-semibold" htmlFor="tpl-subject">Subject</label>
                <input id="tpl-subject" className="form-control" maxLength={300} value={form.subject} onChange={setField('subject')} />
              </div>
              <div className="mb-3">
                <label className="form-label fw-semibold" htmlFor="tpl-heading">Heading <span className="text-muted fw-normal small">(title inside the e-mail; may be blank)</span></label>
                <input id="tpl-heading" className="form-control" maxLength={300} value={form.heading} onChange={setField('heading')} />
              </div>
              <div className="mb-2">
                <label className="form-label fw-semibold mb-1">Mail body</label>
                <div className="small text-muted mb-2">
                  Click a value to put it where the cursor is. It is replaced with the real value when the e-mail is sent.
                </div>
                <div className="d-flex flex-wrap gap-1 mb-2">
                  {template.hasButton && (
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-primary"
                      title="Puts the button here. Text written after it shows under the button."
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => editorRef.current?.insertText('{{button}}')}
                    >
                      {'{{button}}'} <span className="text-muted">· Button position</span>
                    </button>
                  )}
                  {template.placeholders.map((p) => (
                    <button
                      key={p.key}
                      type="button"
                      className="btn btn-sm btn-light border"
                      title={`${p.label} — e.g. ${p.sample}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => editorRef.current?.insertText(`{{${p.key}}}`)}
                    >
                      {`{{${p.key}}}`} <span className="text-muted">· {p.label}</span>
                    </button>
                  ))}
                </div>
                <RichTextEditor ref={editorRef} value={form.bodyHtml} onChange={setBody} minHeight={260} />
              </div>
              {template.hasButton && (
                <div className="border rounded p-2 mt-3 bg-light">
                  <div className="fw-semibold mb-2">Button</div>
                  <div className="row g-2 align-items-end">
                    <div className="col-sm-7">
                      <label className="form-label small mb-1" htmlFor="tpl-btn">Button text</label>
                      <input id="tpl-btn" className="form-control form-control-sm" maxLength={60} value={form.buttonLabel}
                        placeholder={template.defaultButtonLabel || 'Open'} disabled={!form.showButton}
                        onChange={(e) => setForm((f) => ({ ...f, buttonLabel: e.target.value }))} />
                    </div>
                    <div className="col-sm-5">
                      <div className="form-check form-switch mb-1">
                        <input id="tpl-btn-show" className="form-check-input" type="checkbox" checked={form.showButton}
                          onChange={(e) => setForm((f) => ({ ...f, showButton: e.target.checked }))} />
                        <label className="form-check-label small" htmlFor="tpl-btn-show">Show the button</label>
                      </div>
                    </div>
                  </div>
                  <div className="small text-muted mt-2">
                    The link is added by the system. Empty text = &quot;{template.defaultButtonLabel || 'Open'}&quot;.
                    To move the button, click <strong>{'{{button}}'}</strong> above to put it where the cursor is — text after it shows under the button.
                    Without {'{{button}}'} the button goes at the end of the body.
                  </div>
                </div>
              )}
              <div className="small text-muted mt-1">The logo, header and footer are shared by every e-mail: edit them on the &quot;Logo, header &amp; footer&quot; tab.</div>
            </div>
          </div>
        </div>
        <div className="col-12 col-xl-6">
          <PreviewPane preview={preview} error={previewError} />
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------- layout

const LayoutEditor = () => {
  const [layout, setLayout] = useState(null);
  const [form, setForm] = useState({ showLogo: true, headerHtml: '', footerHtml: '', accountLineColor: '', lineColor: '' });
  const [previewKey, setPreviewKey] = useState(LAYOUT_PREVIEW_KEY);
  const [message, setMessage] = useState({ type: '', text: '' });
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  // logoVersion forces a new preview after a logo upload (same form values).
  const [logoVersion, setLogoVersion] = useState(0);
  const { preview, error: previewError } = usePreview(layout ? previewKey : null, { layout: form, logoVersion });

  const apply = (data) => {
    setLayout(data);
    setForm({
      showLogo: data.showLogo,
      headerHtml: data.headerHtml || '',
      footerHtml: data.footerHtml || '',
      accountLineColor: data.accountLineColor || data.defaults?.accountLineColor || '',
      lineColor: data.lineColor || data.defaults?.lineColor || ''
    });
    setLogoVersion((v) => v + 1);
  };

  useEffect(() => {
    api.get('/admin/email-templates/layout')
      .then((response) => apply(response.data.layout))
      .catch((err) => setMessage({ type: 'danger', text: errorText(err, 'Failed to load the logo, header and footer.') }));
  }, []);

  const call = async (fn, fallback) => {
    setBusy(true);
    setMessage({ type: '', text: '' });
    try {
      const response = await fn();
      setMessage({ type: 'success', text: response.data.message });
      if (response.data.layout) apply(response.data.layout);
    } catch (err) {
      setMessage({ type: 'danger', text: errorText(err, fallback) });
    } finally {
      setBusy(false);
    }
  };

  const setHeader = useCallback((headerHtml) => setForm((f) => (f.headerHtml === headerHtml ? f : { ...f, headerHtml })), []);
  const setFooter = useCallback((footerHtml) => setForm((f) => (f.footerHtml === footerHtml ? f : { ...f, footerHtml })), []);

  const uploadLogo = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const data = new FormData();
    data.append('logo', file);
    call(() => api.post('/admin/email-templates/layout/logo', data, { headers: { 'Content-Type': 'multipart/form-data' } }), 'Failed to upload the logo.');
  };

  const save = () => call(() => api.put('/admin/email-templates/layout', form), 'Failed to save.');
  const removeLogo = () => call(() => api.delete('/admin/email-templates/layout/logo'), 'Failed to remove the logo.');
  const restoreDefaults = () => {
    if (!window.confirm('Put the logo, header, footer and line colours back to the original defaults?')) return;
    call(() => api.post('/admin/email-templates/layout/reset'), 'Failed to restore the defaults.');
  };

  if (!layout) {
    return message.text ? <div className={`alert alert-${message.type}`}>{message.text}</div> : <div className="text-muted">Loading...</div>;
  }

  return (
    <div>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div className="text-muted small">
          Used by <strong>every</strong> e-mail the system sends. {'{{year}}'} shows the current year.
          {layout.isCustomized && layout.updatedAt && <> Last changed by {layout.updatedByName || 'Admin'} on {formatDateTime(layout.updatedAt)}.</>}
        </div>
        <div className="d-flex gap-2">
          <button type="button" className="btn btn-outline-danger" onClick={restoreDefaults} disabled={busy || !layout.isCustomized}>Restore defaults</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>{busy ? 'Please wait...' : 'Save header, footer & colours'}</button>
        </div>
      </div>

      {message.text && <div className={`alert alert-${message.type}`}>{message.text}</div>}

      <div className="row g-3">
        <div className="col-12 col-xl-6">
          <div className="card mb-3">
            <div className="card-body">
              <h6 className="fw-bold">Logo</h6>
              <div className="d-flex flex-wrap align-items-center gap-3">
                <div className="border rounded p-2 bg-light" style={{ minWidth: 140, textAlign: 'center' }}>
                  {layout.logoUrl ? <img src={layout.logoUrl} alt="E-mail logo" style={{ height: 36, maxWidth: 220 }} /> : <span className="text-muted small">No logo</span>}
                  <div className="small text-muted mt-1">{layout.isDefaultLogo ? 'Default logo' : layout.logoName}</div>
                </div>
                <div className="d-flex flex-column gap-2">
                  <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif" className="d-none" onChange={uploadLogo} />
                  <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => fileRef.current?.click()} disabled={busy}>Upload new logo</button>
                  {!layout.isDefaultLogo && (
                    <button type="button" className="btn btn-sm btn-outline-secondary" onClick={removeLogo} disabled={busy}>Use default logo</button>
                  )}
                </div>
              </div>
              <div className="small text-muted mt-2">PNG, JPG or GIF, max 1 MB. Shown 30px high. Uploading saves straight away.</div>
              <div className="form-check mt-2">
                <input
                  id="show-logo"
                  className="form-check-input"
                  type="checkbox"
                  checked={form.showLogo}
                  onChange={(e) => setForm((f) => ({ ...f, showLogo: e.target.checked }))}
                />
                <label className="form-check-label" htmlFor="show-logo">Show the logo in e-mails</label>
              </div>
            </div>
          </div>

          <div className="card mb-3">
            <div className="card-body">
              <h6 className="fw-bold">Header <span className="text-muted fw-normal small">(next to the logo, above the message)</span></h6>
              <RichTextEditor value={form.headerHtml} onChange={setHeader} minHeight={70} />
            </div>
          </div>

          <div className="card mb-3">
            <div className="card-body">
              <h6 className="fw-bold">Line colours <span className="text-muted fw-normal small">(the coloured line on top of the message)</span></h6>
              {LINE_COLORS.map((c) => {
                const def = layout.defaults?.[c.key];
                return (
                  <div key={c.key} className="d-flex flex-wrap align-items-center gap-2 mb-2">
                    <input
                      type="color"
                      className="form-control form-control-color"
                      id={`color-${c.key}`}
                      value={form[c.key] || def || '#000000'}
                      onChange={(e) => { const v = e.target.value; setForm((f) => ({ ...f, [c.key]: v })); setPreviewKey(c.previewKey); }}
                      title={c.label}
                    />
                    <label htmlFor={`color-${c.key}`} className="mb-0" style={{ minWidth: 200 }}>
                      <span className="fw-semibold">{c.label}</span> <code className="small">{form[c.key]}</code>
                      <div className="small text-muted">{c.hint}</div>
                    </label>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-secondary"
                      onClick={() => { setForm((f) => ({ ...f, [c.key]: def })); setPreviewKey(c.previewKey); }}
                      disabled={!def || form[c.key] === def}
                    >
                      Use default
                    </button>
                  </div>
                );
              })}
              <div className="small text-muted">Click &quot;Save header, footer &amp; colours&quot; to use the new colours.</div>
            </div>
          </div>

          <div className="card">
            <div className="card-body">
              <h6 className="fw-bold">Footer <span className="text-muted fw-normal small">(under the message)</span></h6>
              <RichTextEditor value={form.footerHtml} onChange={setFooter} minHeight={90} />
            </div>
          </div>
        </div>
        <div className="col-12 col-xl-6">
          <div className="btn-group btn-group-sm mb-2" role="group" aria-label="Preview e-mail">
            {LINE_COLORS.map((c) => (
              <button key={c.previewKey} type="button" className={`btn ${previewKey === c.previewKey ? 'btn-secondary' : 'btn-outline-secondary'}`} onClick={() => setPreviewKey(c.previewKey)}>
                Preview: {c.label.toLowerCase()}
              </button>
            ))}
          </div>
          <PreviewPane preview={preview} error={previewError} />
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------- page

const EmailTemplates = () => {
  const [tab, setTab] = useState('mails');
  const [templates, setTemplates] = useState([]);
  const [editingKey, setEditingKey] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState({ type: '', text: '' });

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get('/admin/email-templates');
      setTemplates(response.data.templates || []);
      setError('');
    } catch (err) {
      setError(errorText(err, 'Failed to load the e-mail list.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadTemplates(); }, [loadTemplates]);

  return (
    <div className="p-4">
      <div className="mb-3">
        <h2 className="fw-bold mb-1">Email Templates</h2>
        <p className="text-muted mb-0">
          Every e-mail the system sends and when. Edit the text of any e-mail, stop the ones you don't want sent, and
          change the logo, header and footer they share. E-mails cannot be added or deleted.
        </p>
      </div>

      <ul className="nav nav-tabs mb-3">
        <li className="nav-item">
          <button type="button" className={`nav-link ${tab === 'mails' ? 'active' : ''}`} onClick={() => setTab('mails')}>
            E-mails ({templates.length})
          </button>
        </li>
        <li className="nav-item">
          <button type="button" className={`nav-link ${tab === 'layout' ? 'active' : ''}`} onClick={() => setTab('layout')}>
            Logo, header &amp; footer
          </button>
        </li>
      </ul>

      {tab === 'mails' && (
        <>
          {error && <div className="alert alert-danger">{error}</div>}
          {editingKey ? (
            <TemplateEditor templateKey={editingKey} onBack={() => setEditingKey(null)} onSaved={loadTemplates} />
          ) : (
            <>
              {notice.text && <div className={`alert alert-${notice.type}`}>{notice.text}</div>}
              {loading ? <div className="text-muted">Loading...</div> : (
                <TemplateList
                  templates={templates}
                  onEdit={(key) => { setNotice({ type: '', text: '' }); setEditingKey(key); }}
                  onChanged={(text, type) => { setNotice({ type, text }); loadTemplates(); }}
                />
              )}
            </>
          )}
        </>
      )}
      {tab === 'layout' && <LayoutEditor />}
    </div>
  );
};

export default EmailTemplates;
