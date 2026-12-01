// ==========================================================
// Main Admin > Email Templates.
// Lists every e-mail the system sends (fixed list, see
// utils/emailTemplates/definitions.js) and lets the Main Admin edit the
// subject / heading / body of each, plus the logo, header and footer
// every e-mail shares. Templates cannot be created or deleted; "Restore
// default" brings back the built-in text.
// ==========================================================
const { sendMail } = require('../../utils/mailer');
const { recordAudit } = require('../../utils/auditLog');
const { findAccountById } = require('../../utils/passwordService');
const {
  DEFINITIONS,
  DEFAULT_LAYOUT,
  getDefinition,
  triggerText,
  setTemplateEnabled,
  getTemplate,
  getLayout,
  renderTemplate,
  sampleValues,
  saveTemplate,
  resetTemplate,
  saveLayout,
  saveLogo,
  resetLayout,
  logoDataUri,
  validColor
} = require('../../utils/emailTemplates');

const SUBJECT_MAX = 300;
const HEADING_MAX = 300;
const HTML_MAX = 200000;

const AUDIT = Object.freeze({
  TEMPLATE_UPDATED: 'EmailTemplateUpdated',
  TEMPLATE_RESET: 'EmailTemplateReset',
  TEMPLATE_STOPPED: 'EmailTemplateStopped',
  TEMPLATE_STARTED: 'EmailTemplateStarted',
  LAYOUT_UPDATED: 'EmailLayoutUpdated'
});

function describe(definition) {
  return {
    key: definition.key,
    name: definition.name,
    group: definition.group,
    trigger: triggerText(definition),
    recipient: definition.recipient
  };
}

function statusFields(current) {
  return {
    isEnabled: current.isEnabled,
    canDisable: current.canDisable,
    statusChangedAt: current.statusChangedAt,
    statusChangedByName: current.statusChangedByName
  };
}

function findDefinitionOr404(req, res) {
  const definition = getDefinition(req.params.key);
  if (!definition) res.status(404).json({ message: 'No such e-mail template.' });
  return definition;
}

/** Checks subject / heading / body from the request body; returns an error message or null. */
function templateInputError({ subject, heading, bodyHtml }) {
  if (!String(subject || '').trim()) return 'Subject is required.';
  if (String(subject).length > SUBJECT_MAX) return `Subject can be at most ${SUBJECT_MAX} characters.`;
  if (heading && String(heading).length > HEADING_MAX) return `Heading can be at most ${HEADING_MAX} characters.`;
  if (!String(bodyHtml || '').replace(/<[^>]*>/g, '').trim()) return 'The mail body cannot be empty.';
  if (String(bodyHtml).length > HTML_MAX) return 'The mail body is too long.';
  return null;
}

const BUTTON_LABEL_MAX = 60;
function buttonInputError({ buttonLabel }) {
  if (buttonLabel && buttonLabel.length > BUTTON_LABEL_MAX) return `Button text can be at most ${BUTTON_LABEL_MAX} characters.`;
  return null;
}

function templateInput(body) {
  return {
    subject: String(body?.subject || '').trim(),
    heading: String(body?.heading || '').trim(),
    bodyHtml: String(body?.bodyHtml || ''),
    // Button: own text ('' = built-in text) and shown or hidden.
    buttonLabel: body?.buttonLabel === undefined ? undefined : String(body.buttonLabel || '').trim(),
    showButton: body?.showButton === undefined ? undefined : body.showButton !== false
  };
}

function layoutInput(body) {
  return {
    showLogo: body?.showLogo !== false,
    headerHtml: String(body?.headerHtml ?? ''),
    footerHtml: String(body?.footerHtml ?? ''),
    // Not sent = keep the saved colour; '' = back to the built-in colour.
    accountLineColor: body?.accountLineColor === undefined ? undefined : String(body.accountLineColor || ''),
    lineColor: body?.lineColor === undefined ? undefined : String(body.lineColor || '')
  };
}

/** A colour that was sent but is not #rrggbb (empty = default is fine). */
function badColor(input) {
  return ['accountLineColor', 'lineColor'].some((k) => input[k] && !validColor(input[k]));
}

function sendServerError(res, error, what) {
  console.error(`Email templates: failed to ${what}:`, error);
  const tablesMissing = /Invalid object name 'tbl_email_(templates|layout)'/i.test(error?.message || '');
  const colorsMissing = /Invalid column name '(account_)?line_color'/i.test(error?.message || '');
  let message = `Server error while trying to ${what}.`;
  if (tablesMissing) message = 'E-mail templates are not set up in the database yet: run database/scripts/036_email_templates.sql.';
  else if (colorsMissing) message = 'Header and footer saved, but the line colours need database/scripts/038_email_line_colors.sql to be run first.';
  return res.status(500).json({
    message
  });
}

/** GET /api/admin/email-templates */
const listTemplates = async (req, res) => {
  try {
    const rows = await Promise.all(DEFINITIONS.map(async (definition) => {
      const current = await getTemplate(definition.key);
      return {
        ...describe(definition),
        subject: current.subject,
        isCustomized: current.isCustomized,
        updatedAt: current.updatedAt,
        updatedByName: current.updatedByName,
        ...statusFields(current)
      };
    }));
    return res.json({ templates: rows });
  } catch (error) {
    return sendServerError(res, error, 'load the e-mail templates');
  }
};

/** GET /api/admin/email-templates/:key */
const getTemplateDetails = async (req, res) => {
  const definition = findDefinitionOr404(req, res);
  if (!definition) return undefined;
  try {
    const current = await getTemplate(definition.key);
    return res.json({
      template: {
        ...describe(definition),
        placeholders: definition.placeholders,
        hasButton: Boolean(definition.cta),
        defaultButtonLabel: definition.cta ? (definition.cta({ ...sampleValues(definition.key), requestId: 1 })?.label || 'Open') : null,
        buttonLabel: current.buttonLabel || '',
        showButton: current.showButton,
        subject: current.subject,
        heading: current.heading,
        bodyHtml: current.bodyHtml,
        isCustomized: current.isCustomized,
        updatedAt: current.updatedAt,
        updatedByName: current.updatedByName,
        ...statusFields(current),
        defaults: definition.defaults
      }
    });
  } catch (error) {
    return sendServerError(res, error, 'load the e-mail template');
  }
};

/** PUT /api/admin/email-templates/:key  Body: { subject, heading, bodyHtml } */
const updateTemplate = async (req, res) => {
  const definition = findDefinitionOr404(req, res);
  if (!definition) return undefined;
  const input = templateInput(req.body);
  const inputError = templateInputError(input) || buttonInputError(input);
  if (inputError) return res.status(400).json({ message: inputError });

  try {
    await saveTemplate(definition.key, input, req.user.userId);
    await recordAudit(null, req.user.userId, AUDIT.TEMPLATE_UPDATED, null, definition.key);
    return res.json({ message: `"${definition.name}" saved. The next e-mail uses the new text.` });
  } catch (error) {
    return sendServerError(res, error, 'save the e-mail template');
  }
};

/** POST /api/admin/email-templates/:key/reset */
const restoreTemplateDefault = async (req, res) => {
  const definition = findDefinitionOr404(req, res);
  if (!definition) return undefined;
  try {
    await resetTemplate(definition.key);
    await recordAudit(null, req.user.userId, AUDIT.TEMPLATE_RESET, null, definition.key);
    return res.json({ message: `"${definition.name}" is back to the default text.` });
  } catch (error) {
    return sendServerError(res, error, 'restore the default text');
  }
};

/**
 * PUT /api/admin/email-templates/:key/enabled  Body: { enabled: true|false }
 * Stops / starts an e-mail. Templates are never deleted; the e-mails
 * needed to sign in cannot be stopped.
 */
const setEnabled = async (req, res) => {
  const definition = findDefinitionOr404(req, res);
  if (!definition) return undefined;
  const enabled = req.body?.enabled !== false;
  try {
    await setTemplateEnabled(definition.key, enabled, req.user.userId);
  } catch (error) {
    if (/cannot be stopped/.test(error.message)) return res.status(400).json({ message: error.message });
    const tablesMissing = /tbl_email_template_status/i.test(error.message || '');
    if (tablesMissing) {
      return res.status(500).json({ message: 'Run database/scripts/037_workflow_rules_email_status.sql first.' });
    }
    return sendServerError(res, error, 'change the e-mail on / off');
  }
  await recordAudit(null, req.user.userId, enabled ? AUDIT.TEMPLATE_STARTED : AUDIT.TEMPLATE_STOPPED, null, definition.key)
    .catch(() => {});
  return res.json({
    message: enabled
      ? `"${definition.name}" is ON again: the system sends it.`
      : `"${definition.name}" is STOPPED: the system will not send it until you start it again.`
  });
};

/**
 * POST /api/admin/email-templates/:key/preview
 * Body: { subject, heading, bodyHtml, layout? } (unsaved edits)
 * Renders with the sample values. The logo is inlined so the browser can show it.
 */
const previewTemplate = async (req, res) => {
  const definition = findDefinitionOr404(req, res);
  if (!definition) return undefined;
  try {
    const rendered = await renderTemplate(definition.key, sampleValues(definition.key), {
      template: req.body?.bodyHtml !== undefined ? templateInput(req.body) : undefined,
      layout: req.body?.layout ? layoutInput(req.body.layout) : undefined,
      forPreview: true
    });
    return res.json({ subject: rendered.subject, html: rendered.html });
  } catch (error) {
    return sendServerError(res, error, 'build the preview');
  }
};

/**
 * POST /api/admin/email-templates/:key/test
 * Body: { subject, heading, bodyHtml } (unsaved edits)
 * Sends the e-mail with sample values to the signed-in admin.
 */
const sendTestEmail = async (req, res) => {
  const definition = findDefinitionOr404(req, res);
  if (!definition) return undefined;
  const input = templateInput(req.body);
  const inputError = templateInputError(input);
  if (inputError) return res.status(400).json({ message: inputError });

  try {
    const to = (await findAccountById(req.user.userId))?.official_email;
    if (!to) return res.status(400).json({ message: 'Your account has no official e-mail to send the test to.' });

    const rendered = await renderTemplate(definition.key, sampleValues(definition.key), { template: input });
    await sendMail({ to, required: true, ...rendered, subject: `[TEST] ${rendered.subject}` });
    return res.json({ message: `Test e-mail sent to ${to} (with sample values).` });
  } catch (error) {
    console.error('Email templates: test e-mail failed:', error);
    return res.status(502).json({ message: `Test e-mail could not be sent: ${error.message}` });
  }
};

// ---- layout: logo / header / footer -------------------------------

async function layoutResponse() {
  const layout = await getLayout();
  return {
    showLogo: layout.showLogo,
    headerHtml: layout.headerHtml,
    footerHtml: layout.footerHtml,
    logoUrl: layout.logo ? logoDataUri(layout.logo) : null,
    logoName: layout.logo?.name || null,
    isDefaultLogo: !layout.logo || Boolean(layout.logo.isDefault),
    isCustomized: layout.isCustomized,
    updatedAt: layout.updatedAt,
    updatedByName: layout.updatedByName,
    accountLineColor: layout.accountLineColor,
    lineColor: layout.lineColor,
    defaults: {
      showLogo: DEFAULT_LAYOUT.showLogo,
      headerHtml: DEFAULT_LAYOUT.headerHtml,
      footerHtml: DEFAULT_LAYOUT.footerHtml,
      accountLineColor: DEFAULT_LAYOUT.accountLineColor,
      lineColor: DEFAULT_LAYOUT.lineColor
    }
  };
}

/** GET /api/admin/email-templates/layout */
const getLayoutSettings = async (req, res) => {
  try {
    return res.json({ layout: await layoutResponse() });
  } catch (error) {
    return sendServerError(res, error, 'load the e-mail layout');
  }
};

/** PUT /api/admin/email-templates/layout  Body: { showLogo, headerHtml, footerHtml } */
const updateLayout = async (req, res) => {
  const input = layoutInput(req.body);
  if (input.headerHtml.length > HTML_MAX || input.footerHtml.length > HTML_MAX) {
    return res.status(400).json({ message: 'The header or footer is too long.' });
  }
  if (badColor(input)) return res.status(400).json({ message: 'Choose the line colours with the colour picker (format #rrggbb).' });
  try {
    await saveLayout(input, req.user.userId);
    await recordAudit(null, req.user.userId, AUDIT.LAYOUT_UPDATED, null, 'header/footer/line colours');
    return res.json({ message: 'Header, footer and line colours saved. Every e-mail uses them from now on.', layout: await layoutResponse() });
  } catch (error) {
    return sendServerError(res, error, 'save the header and footer');
  }
};

/** POST /api/admin/email-templates/layout/logo  (multipart, field "logo") */
const uploadLogo = async (req, res) => {
  if (!req.file) return res.status(400).json({ message: 'Choose a logo image (PNG, JPG or GIF, max 1 MB).' });
  try {
    await saveLogo(req.file, req.user.userId);
    await recordAudit(null, req.user.userId, AUDIT.LAYOUT_UPDATED, null, `logo: ${req.file.originalname}`);
    return res.json({ message: 'Logo uploaded. Every e-mail uses it from now on.', layout: await layoutResponse() });
  } catch (error) {
    return sendServerError(res, error, 'save the logo');
  }
};

/** DELETE /api/admin/email-templates/layout/logo  (back to the built-in logo) */
const removeLogo = async (req, res) => {
  try {
    await saveLogo(null, req.user.userId);
    await recordAudit(null, req.user.userId, AUDIT.LAYOUT_UPDATED, null, 'logo: default');
    return res.json({ message: 'The built-in Rubamin logo is used again.', layout: await layoutResponse() });
  } catch (error) {
    return sendServerError(res, error, 'remove the logo');
  }
};

/** POST /api/admin/email-templates/layout/reset */
const restoreLayoutDefault = async (req, res) => {
  try {
    await resetLayout();
    await recordAudit(null, req.user.userId, AUDIT.LAYOUT_UPDATED, null, 'reset to default');
    return res.json({ message: 'Logo, header, footer and line colours are back to the defaults.', layout: await layoutResponse() });
  } catch (error) {
    return sendServerError(res, error, 'restore the default layout');
  }
};

module.exports = {
  listTemplates,
  getTemplateDetails,
  updateTemplate,
  restoreTemplateDefault,
  previewTemplate,
  sendTestEmail,
  setEnabled,
  getLayoutSettings,
  updateLayout,
  uploadLogo,
  removeLogo,
  restoreLayoutDefault
};
