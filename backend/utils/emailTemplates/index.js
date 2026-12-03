// ==========================================================
// Editable e-mail templates: loading, rendering and sending.
//
// Every system e-mail goes through sendTemplatedEmail(key, ...) (or
// renderTemplate for the preview). The text comes from the Main
// Admin's saved version in tbl_email_templates when there is one,
// otherwise from the built-in default in definitions.js. The logo,
// header, footer and line colours come from tbl_email_layout (or the
// defaults).
//
// The Main Admin can also STOP an e-mail (tbl_email_template_status,
// database/scripts/037): a stopped e-mail is simply not sent. Templates
// are never deleted, and the e-mails needed to sign in can't be stopped.
//
// Saved templates are cached for CACHE_MS and the cache is cleared
// whenever the admin saves, so a change is used by the next e-mail.
// If the tables don't exist yet (036_email_templates.sql not run) the
// built-in text is used and e-mails keep working.
// ==========================================================
const fs = require('fs');
const path = require('path');
const { sql, connectDB } = require('../../config/db');
const { sendMail } = require('../mailer');
const { buildEmailHtml, buttonHtml, escapeHtml, LOGO_CID, FONT_STACK } = require('../emailTemplate');
const { getFrontendUrl } = require('../appUrl');
const { DEFINITIONS, GROUPS, DEFAULT_LAYOUT, getDefinition, triggerText, canDisable } = require('./definitions');

const CACHE_MS = 60 * 1000;
const DEFAULT_LOGO_PATH = path.join(__dirname, '..', '..', 'assets', 'logo-web.png');
const DEFAULT_LOGO_MIME = 'image/png';
const PREHEADER_LENGTH = 110;

let cache = null; // { at, overrides: Map<key, row>, statuses: Map<key, row>, layout }
let warnedMissingTables = false;

/** Thrown for a template key that is not in definitions.js. */
class UnknownTemplateError extends Error {}

function invalidateCache() {
  cache = null;
}

function readDefaultLogo() {
  try {
    return { data: fs.readFileSync(DEFAULT_LOGO_PATH), mime: DEFAULT_LOGO_MIME, name: 'logo-web.png', isDefault: true };
  } catch (error) {
    return null;
  }
}

async function loadFromDb() {
  const pool = await connectDB();
  const [templates, layout] = await Promise.all([
    pool.request().query(`
      SELECT t.template_key, t.subject, t.heading, t.body_html, t.updated_at, e.employee_name AS updated_by_name
      FROM tbl_email_templates t
      LEFT JOIN tbl_employees e ON e.id = t.updated_by
    `),
    pool.request().query(`
      SELECT TOP 1 l.show_logo, l.header_html, l.footer_html, l.logo_data, l.logo_mime, l.logo_name,
        l.updated_at, e.employee_name AS updated_by_name
      FROM tbl_email_layout l
      LEFT JOIN tbl_employees e ON e.id = l.updated_by
      WHERE l.id = 1
    `)
  ]);
  // Stop / start switches (037). Missing table = every e-mail is on.
  let statuses = [];
  try {
    statuses = (await pool.request().query(`
      SELECT s.template_key, s.is_enabled, s.updated_at, e.employee_name AS updated_by_name
      FROM tbl_email_template_status s
      LEFT JOIN tbl_employees e ON e.id = s.updated_by
    `)).recordset;
  } catch (error) {
    if (!warnedMissingTables) console.warn('[email templates] Stop / start not available yet (run database/scripts/037):', error.message);
  }
  // Button text / show-hide per template (041). Missing columns = built-in button.
  let buttons = [];
  try {
    buttons = (await pool.request().query('SELECT template_key, button_label, show_button FROM tbl_email_templates')).recordset;
  } catch (error) {
    if (!warnedMissingTables) console.warn('[email templates] Button options not available yet (run database/scripts/041):', error.message);
  }
  // Line colours (038). Missing columns = the built-in colours.
  let colors = null;
  try {
    colors = (await pool.request().query('SELECT account_line_color, line_color FROM tbl_email_layout WHERE id = 1')).recordset[0] || null;
  } catch (error) {
    if (!warnedMissingTables) console.warn('[email templates] Line colours not available yet (run database/scripts/038):', error.message);
  }
  const buttonByKey = new Map(buttons.map((b) => [b.template_key, b]));
  return {
    colors,
    overrides: new Map(templates.recordset.map((row) => [row.template_key, { ...row, ...(buttonByKey.get(row.template_key) || {}) }])),
    statuses: new Map(statuses.map((row) => [row.template_key, row])),
    layoutRow: layout.recordset[0] || null
  };
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
/** A #rrggbb colour, or null (anything else could break the e-mail's style). */
function validColor(value) {
  const text = String(value || '').trim();
  return HEX_COLOR.test(text) ? text.toLowerCase() : null;
}

function buildLayout(row, colors) {
  const uploadedLogo = row?.logo_data
    ? { data: row.logo_data, mime: row.logo_mime || DEFAULT_LOGO_MIME, name: row.logo_name || 'logo', isDefault: false }
    : null;
  return {
    showLogo: row ? Boolean(row.show_logo) : DEFAULT_LAYOUT.showLogo,
    headerHtml: row?.header_html ?? DEFAULT_LAYOUT.headerHtml,
    footerHtml: row?.footer_html ?? DEFAULT_LAYOUT.footerHtml,
    logo: uploadedLogo || readDefaultLogo(),
    accountLineColor: validColor(colors?.account_line_color) || DEFAULT_LAYOUT.accountLineColor,
    lineColor: validColor(colors?.line_color) || DEFAULT_LAYOUT.lineColor,
    isCustomized: Boolean(row),
    updatedAt: row?.updated_at || null,
    updatedByName: row?.updated_by_name || null
  };
}

async function loadCache() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache;

  let loaded = { overrides: new Map(), statuses: new Map(), layoutRow: null, colors: null };
  try {
    loaded = await loadFromDb();
  } catch (error) {
    if (!warnedMissingTables) {
      console.warn('[email templates] Using built-in e-mail text (run database/scripts/036_email_templates.sql):', error.message);
      warnedMissingTables = true;
    }
  }
  cache = { at: Date.now(), overrides: loaded.overrides, statuses: loaded.statuses, layout: buildLayout(loaded.layoutRow, loaded.colors) };
  return cache;
}

function requireDefinition(key) {
  const definition = getDefinition(key);
  if (!definition) throw new UnknownTemplateError(`Unknown e-mail template: ${key}`);
  return definition;
}

/** The template as it is now: the admin's saved text, or the default. */
async function getTemplate(key) {
  const definition = requireDefinition(key);
  const { overrides, statuses } = await loadCache();
  const saved = overrides.get(key);
  const status = statuses.get(key);
  const stoppable = canDisable(definition);
  return {
    // Sign-in e-mails are always on, whatever is stored.
    isEnabled: !stoppable || !status || Boolean(status.is_enabled),
    canDisable: stoppable,
    statusChangedAt: status?.updated_at || null,
    statusChangedByName: status?.updated_by_name || null,
    subject: saved?.subject ?? definition.defaults.subject,
    heading: saved?.heading ?? definition.defaults.heading,
    bodyHtml: saved?.body_html ?? definition.defaults.bodyHtml,
    // Button: own text (null = built-in) and shown or not.
    buttonLabel: saved?.button_label || null,
    showButton: saved?.show_button === undefined || saved?.show_button === null ? true : Boolean(saved.show_button),
    isCustomized: Boolean(saved),
    updatedAt: saved?.updated_at || null,
    updatedByName: saved?.updated_by_name || null
  };
}

async function getLayout() {
  return (await loadCache()).layout;
}

// ---- rendering helpers ------------------------------------------------

/** Replaces {{key}} with the value; unknown placeholders stay as typed. */
function fillPlaceholders(template, values, escape) {
  return String(template || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (match, key) => {
    if (!Object.prototype.hasOwnProperty.call(values, key)) return match;
    const value = values[key] === null || values[key] === undefined ? '' : String(values[key]);
    // Line breaks in a value (e.g. a multi-line notification) show as <br/>.
    return escape ? escapeHtml(value).replace(/\r?\n/g, '<br/>') : value;
  });
}

/**
 * Light clean-up of admin-written HTML: e-mail bodies never need
 * scripts, frames, forms or event handlers.
 */
function sanitizeHtml(html) {
  return String(html || '')
    .replace(/<\s*(script|iframe|object|embed|form|style)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*\/?\s*(script|iframe|object|embed|form|style|meta|link|base)\b[^>]*>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["']?)\s*javascript:[^"'\s>]*\2/gi, '$1="#"');
}

// Bare <p>, <ul>, <ol> get inline spacing and the e-mail font: many mail
// clients ignore <style> and the font set on outer elements.
function addInlineSpacing(html) {
  return html
    .replace(/<p>/gi, `<p style="margin:0 0 12px; font-family:${FONT_STACK};">`)
    .replace(/<(ul|ol)>/gi, `<$1 style="margin:0 0 12px; padding-left:22px; font-family:${FONT_STACK};">`);
}

/**
 * Text typed or pasted into the editor often carries the screen's own
 * font (e.g. <span style="font-family: system-ui; font-size: 16px">),
 * which made sent e-mails look different from the preview. Drops font
 * family / size / background from the body so the e-mail font is used.
 * Monospace (the login-details box) is kept on purpose.
 */
function stripEditorFonts(html) {
  return String(html || '')
    .replace(/\sstyle\s*=\s*(["'])([\s\S]*?)\1/gi, (m, q, cssIn) => {
      // Browsers write quotes inside style as &quot; - its ";" is not a separator.
      const css = cssIn.replace(/&quot;|&#39;/g, "'");
      const mono = /monospace|consolas|menlo|courier/i.test(css);
      const kept = css.split(';').map((d) => d.trim()).filter((d) => {
        if (!d) return false;
        const name = d.split(':')[0].trim().toLowerCase();
        if (name === 'font-family' || name === 'font-size') return mono;
        return !['background-color', 'background', 'font', 'line-height', 'white-space'].includes(name);
      });
      return kept.length ? ` style=${q}${kept.join('; ')};${q}` : '';
    })
    .replace(/(<font\b[^>]*?)\s(?:face|size)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '$1')
    .replace(/(<font\b[^>]*?)\s(?:face|size)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '$1')
    .replace(/<span>([\s\S]*?)<\/span>/gi, '$1');
}

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ', '&copy;': '(c)' };

/** Plain-text version of an HTML body (for mail clients without HTML). */
function htmlToText(html) {
  return String(html || '')
    .replace(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (m, href, label) => {
      const text = label.replace(/<[^>]+>/g, '').trim();
      return text && text !== href ? `${text} (${href})` : href;
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '- ')
    .replace(/<\/(p|div|h[1-6]|ul|ol|table)>/gi, '\n\n')
    .replace(/<\/(li|tr)>/gi, '\n')
    .replace(/<\/td>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp|copy);/g, (m) => ENTITIES[m])
    .split('\n').map((line) => line.replace(/[ \t]+/g, ' ').trim()).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function logoDataUri(logo) {
  return logo ? `data:${logo.mime};base64,${Buffer.from(logo.data).toString('base64')}` : '';
}

/**
 * Renders one e-mail.
 * @param {string} key - template key from definitions.js
 * @param {Object} vars - placeholder values
 * @param {Object} [options]
 * @param {Object} [options.template] - unsaved subject/heading/bodyHtml (preview)
 * @param {Object} [options.layout] - unsaved showLogo/headerHtml/footerHtml/line colours (preview)
 * @param {boolean} [options.forPreview] - logo as a data: URI instead of an attachment
 * @returns {Promise<{subject, html, text, attachments}>}
 */
async function renderTemplate(key, vars = {}, options = {}) {
  const definition = requireDefinition(key);
  const savedTemplate = await getTemplate(key);
  // Unsaved edits (preview / test); a field not sent keeps the saved value.
  const edits = Object.fromEntries(Object.entries(options.template || {}).filter(([, v]) => v !== undefined));
  const template = { ...savedTemplate, ...edits };
  const saved = { ...(await getLayout()) };
  const unsaved = { ...(options.layout || {}) };
  // Only a valid colour may replace the saved one.
  ['accountLineColor', 'lineColor'].forEach((k) => { if (!validColor(unsaved[k])) delete unsaved[k]; });
  const layout = { ...saved, ...unsaved };

  const values = { year: new Date().getFullYear(), ...vars };
  const heading = fillPlaceholders(template.heading, values, false);
  const subject = fillPlaceholders(template.subject, values, false).replace(/\s+/g, ' ').trim();
  const cta = definition.cta ? definition.cta(values) : null;
  const label = String(template.buttonLabel || '').trim();
  const validCta = cta && cta.url && template.showButton !== false
    ? { ...cta, label: label || cta.label }
    : null;
  const accentColor = definition.group === GROUPS.ACCOUNT ? layout.accountLineColor : layout.lineColor;

  // {{button}} in the body = put the button exactly there (text may follow
  // it); no {{button}} = the button goes under the body as before.
  const BUTTON_MARK = '%%TD_BUTTON%%';
  const rawBody = String(template.bodyHtml || '')
    // A paragraph holding only {{button}} becomes the button itself.
    .replace(/<p[^>]*>\s*\{\{\s*button\s*\}\}\s*<\/p>/gi, BUTTON_MARK)
    .replace(/\{\{\s*button\s*\}\}/gi, BUTTON_MARK);
  const placedInBody = rawBody.includes(BUTTON_MARK);
  const bodyHtml = addInlineSpacing(stripEditorFonts(sanitizeHtml(fillPlaceholders(rawBody, values, true))))
    .split(BUTTON_MARK).join(validCta ? `${buttonHtml(validCta, accentColor, 4)}<div style="height:12px; line-height:12px;">&nbsp;</div>` : '');

  const showLogo = Boolean(layout.showLogo && layout.logo);
  const bodyText = htmlToText(bodyHtml);
  const html = buildEmailHtml({
    preheader: bodyText.replace(/\s+/g, ' ').slice(0, PREHEADER_LENGTH),
    heading,
    bodyHtml,
    cta: placedInBody ? null : validCta,
    accentColor,
    layout: {
      logoSrc: showLogo ? (options.forPreview ? logoDataUri(layout.logo) : `cid:${LOGO_CID}`) : null,
      headerHtml: addInlineSpacing(sanitizeHtml(fillPlaceholders(layout.headerHtml, values, true))),
      footerHtml: addInlineSpacing(sanitizeHtml(fillPlaceholders(layout.footerHtml, values, true)))
    }
  });

  const text = [bodyText, validCta && !placedInBody ? `${validCta.label}: ${validCta.url}` : null].filter(Boolean).join('\n\n');
  const attachments = showLogo && !options.forPreview
    ? [{ filename: layout.logo.name || 'logo.png', content: Buffer.from(layout.logo.data), contentType: layout.logo.mime, cid: LOGO_CID }]
    : [];

  // Preview: links open in a new browser tab, not inside the preview box.
  const finalHtml = options.forPreview ? html.replace('<head>', '<head>\n    <base target="_blank" />') : html;

  return { subject, html: finalHtml, text, attachments };
}

const SAMPLE_SITE = 'https://traveldesk.example.com';

/**
 * Sample values from the definition, for the preview and test e-mails.
 * Sample links point at this Travel Desk (APP_URL), not the made-up
 * example address, so the button in a preview / test e-mail opens the app.
 */
function sampleValues(key) {
  const definition = requireDefinition(key);
  const site = getFrontendUrl();
  return Object.fromEntries(definition.placeholders.map((p) => [
    p.key,
    typeof p.sample === 'string' ? p.sample.split(SAMPLE_SITE).join(site) : p.sample
  ]));
}

/**
 * Renders and sends a template. Same rules as mailer.sendMail:
 * `required: true` throws when the e-mail can't be sent.
 * A template the Main Admin stopped is not sent ({ stopped: true }).
 */
async function sendTemplatedEmail(key, { to, cc, vars, required = false }) {
  const current = await getTemplate(key);
  if (!current.isEnabled) {
    console.log(`[email templates] "${key}" is stopped by the Main Admin - not sent to ${to}.`);
    return { delivered: false, simulated: false, stopped: true };
  }
  const rendered = await renderTemplate(key, vars);
  return sendMail({ to, cc, required, ...rendered });
}

/** Stop / start an e-mail. Throws for the sign-in e-mails, which can't be stopped. */
async function setTemplateEnabled(key, enabled, userId) {
  const definition = requireDefinition(key);
  if (!enabled && !canDisable(definition)) {
    throw new Error(`"${definition.name}" is needed to sign in and cannot be stopped.`);
  }
  const request = (await connectDB()).request();
  request.input('key', sql.VarChar(60), key);
  request.input('enabled', sql.Bit, Boolean(enabled));
  request.input('userId', sql.Int, userId);
  await request.query(`
    MERGE tbl_email_template_status AS t
    USING (SELECT @key AS template_key) AS s ON t.template_key = s.template_key
    WHEN MATCHED THEN UPDATE SET is_enabled = @enabled, updated_by = @userId, updated_at = SYSUTCDATETIME()
    WHEN NOT MATCHED THEN INSERT (template_key, is_enabled, updated_by) VALUES (@key, @enabled, @userId);
  `);
  invalidateCache();
}

// ---- saving (Main Admin) --------------------------------------------

async function saveTemplate(key, { subject, heading, bodyHtml, buttonLabel, showButton }, userId) {
  requireDefinition(key);
  const request = (await connectDB()).request();
  request.input('key', sql.VarChar(60), key);
  request.input('subject', sql.NVarChar(300), subject);
  request.input('heading', sql.NVarChar(300), heading || null);
  request.input('body', sql.NVarChar(sql.MAX), sanitizeHtml(bodyHtml));
  request.input('userId', sql.Int, userId);
  await request.query(`
    MERGE tbl_email_templates AS t
    USING (SELECT @key AS template_key) AS s ON t.template_key = s.template_key
    WHEN MATCHED THEN UPDATE SET subject = @subject, heading = @heading, body_html = @body,
      updated_by = @userId, updated_at = SYSUTCDATETIME()
    WHEN NOT MATCHED THEN INSERT (template_key, subject, heading, body_html, updated_by)
      VALUES (@key, @subject, @heading, @body, @userId);
  `);
  if (buttonLabel !== undefined || showButton !== undefined) {
    const b = (await connectDB()).request();
    b.input('key', sql.VarChar(60), key);
    b.input('label', sql.NVarChar(60), String(buttonLabel || '').trim() || null);
    b.input('show', sql.Bit, showButton === false ? 0 : 1);
    try {
      await b.query('UPDATE tbl_email_templates SET button_label = @label, show_button = @show WHERE template_key = @key');
    } catch (error) {
      if (/Invalid column name '(button_label|show_button)'/i.test(error.message || '')) {
        invalidateCache();
        throw new Error('Text saved, but the button options need database/scripts/041_email_button_options.sql to be run first.');
      }
      throw error;
    }
  }
  invalidateCache();
}

async function resetTemplate(key) {
  requireDefinition(key);
  const request = (await connectDB()).request();
  request.input('key', sql.VarChar(60), key);
  await request.query('DELETE FROM tbl_email_templates WHERE template_key = @key');
  invalidateCache();
}

// Makes sure the single layout row exists (with the defaults) before an update.
const ENSURE_LAYOUT_ROW_SQL = `
  IF NOT EXISTS (SELECT 1 FROM tbl_email_layout WHERE id = 1)
    INSERT INTO tbl_email_layout (id, show_logo, header_html, footer_html) VALUES (1, @defShowLogo, @defHeader, @defFooter);
`;

function layoutRequest(pool, userId) {
  const request = pool.request();
  request.input('userId', sql.Int, userId);
  request.input('defShowLogo', sql.Bit, DEFAULT_LAYOUT.showLogo);
  request.input('defHeader', sql.NVarChar(sql.MAX), DEFAULT_LAYOUT.headerHtml);
  request.input('defFooter', sql.NVarChar(sql.MAX), DEFAULT_LAYOUT.footerHtml);
  return request;
}

async function saveLayout({ showLogo, headerHtml, footerHtml, accountLineColor, lineColor }, userId) {
  const request = layoutRequest(await connectDB(), userId);
  request.input('showLogo', sql.Bit, Boolean(showLogo));
  request.input('header', sql.NVarChar(sql.MAX), sanitizeHtml(headerHtml));
  request.input('footer', sql.NVarChar(sql.MAX), sanitizeHtml(footerHtml));
  await request.query(`${ENSURE_LAYOUT_ROW_SQL}
    UPDATE tbl_email_layout SET show_logo = @showLogo, header_html = @header, footer_html = @footer,
      updated_by = @userId, updated_at = SYSUTCDATETIME()
    WHERE id = 1;
  `);
  invalidateCache();
  if (accountLineColor !== undefined || lineColor !== undefined) {
    // Separate query: fails with "Invalid column name" until 038 is run.
    const colors = (await connectDB()).request();
    colors.input('accountLine', sql.VarChar(7), validColor(accountLineColor));
    colors.input('line', sql.VarChar(7), validColor(lineColor));
    await colors.query('UPDATE tbl_email_layout SET account_line_color = @accountLine, line_color = @line WHERE id = 1');
    invalidateCache();
  }
}

/** Uploaded logo; pass null to go back to the built-in logo. */
async function saveLogo(file, userId) {
  const request = layoutRequest(await connectDB(), userId);
  request.input('data', sql.VarBinary(sql.MAX), file ? file.buffer : null);
  request.input('mime', sql.VarChar(50), file ? file.mimetype : null);
  request.input('name', sql.NVarChar(200), file ? file.originalname : null);
  await request.query(`${ENSURE_LAYOUT_ROW_SQL}
    UPDATE tbl_email_layout SET logo_data = @data, logo_mime = @mime, logo_name = @name,
      updated_by = @userId, updated_at = SYSUTCDATETIME()
    WHERE id = 1;
  `);
  invalidateCache();
}

/** Header, footer, logo, line colours and "show logo" back to the built-in defaults. */
async function resetLayout() {
  await (await connectDB()).request().query('DELETE FROM tbl_email_layout WHERE id = 1');
  invalidateCache();
}

module.exports = {
  DEFINITIONS,
  DEFAULT_LAYOUT,
  UnknownTemplateError,
  getDefinition,
  triggerText,
  setTemplateEnabled,
  getTemplate,
  getLayout,
  renderTemplate,
  sampleValues,
  sendTemplatedEmail,
  saveTemplate,
  resetTemplate,
  saveLayout,
  saveLogo,
  resetLayout,
  logoDataUri,
  validColor
};
