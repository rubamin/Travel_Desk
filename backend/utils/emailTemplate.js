// ==========================================================
// Shared branded HTML email shell. Every system-generated email is
// rendered by utils/emailTemplates (the Main Admin's editable
// templates), which wraps the body in buildEmailHtml() below so every
// email shares one layout: logo + header, white content card, footer.
// The logo, header and footer come from the Email Templates screen
// (`layout`); without one, the built-in Travel Desk look is used.
// ==========================================================

const BRAND_NAME = 'Travel Desk';
const COMPANY_NAME = 'Rubamin';
const BRAND_COLOR = '#4f46e5';      // Deep Indigo — matches the app's primary colour
const TEXT_COLOR = '#1e293b';
const MUTED_COLOR = '#64748b';
const BORDER_COLOR = '#e5e7f0';
// Set on every cell, not only <body>: Outlook and Gmail ignore the body's
// font, and table text then falls back to Times New Roman.
const FONT_STACK = "'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
// Content-ID of the inline logo; mailer.js attaches backend/assets/logo-web.png under it.
const LOGO_CID = 'rubamin-logo';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Turns a plain-text message (as produced by notificationService.js's
 * notify() — a single sentence, occasionally with embedded newlines)
 * into safe HTML paragraphs.
 */
function textToHtmlParagraphs(text) {
  return String(text || '')
    .split(/\n{2,}/)
    .map((block) => `<p style="margin:0 0 12px;">${escapeHtml(block).replace(/\n/g, '<br/>')}</p>`)
    .join('');
}

/**
 * Wraps a block of already-safe HTML content in the branded email
 * shell: header with the Travel Desk mark, a white content card, an
 * optional call-to-action button, and a footer.
 *
 * @param {Object} params
 * @param {string} params.preheader - short hidden preview text (inbox summary line)
 * @param {string} params.heading - the H1 shown inside the card
 * @param {string} params.bodyHtml - safe HTML for the message body (use textToHtmlParagraphs for plain text)
 * @param {{label: string, url: string}} [params.cta] - optional button
 * @param {string} [params.footerNote] - optional extra line under the standard footer
 * @param {string} [params.accentColor] - optional colour for a line along the top of the card and the button
 * @param {Object} [params.layout] - from the Email Templates screen
 * @param {string|null} [params.layout.logoSrc] - logo image src (cid: or data:); null hides the logo
 * @param {string} [params.layout.headerHtml] - safe HTML shown right of the logo
 * @param {string} [params.layout.footerHtml] - safe HTML footer under the card
 */
/**
 * A simple button: solid colour, slightly rounded corners (3px), normal
 * height. The padding sits on the table cell (Outlook ignores padding on
 * links), so it looks the same in Outlook, Gmail and on phones. A plain
 * copy of the link follows for clients that block buttons.
 * @param {{label: string, url: string}} cta
 * @param {string} color - #rrggbb
 * @param {number} [marginTop] - space above the button (px)
 */
function buttonHtml(cta, colorIn, marginTop = 16) {
  // No / bad colour saved -> the brand colour (same as the line on top).
  const color = /^#[0-9a-f]{6}$/i.test(String(colorIn || '')) ? colorIn : BRAND_COLOR;
  const url = escapeHtml(cta.url);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:${marginTop}px 0 0; border-collapse:collapse;">
                  <tr>
                    <td align="center" bgcolor="${color}" style="background-color:${color}; border-radius:3px; padding:9px 20px;">
                      <a href="${url}" target="_blank" rel="noopener" style="color:#ffffff; font-family:${FONT_STACK}; font-size:14px; font-weight:600; line-height:18px; text-decoration:none;">${escapeHtml(cta.label)}</a>
                    </td>
                  </tr>
                </table>
                <div style="margin:8px 0 0; font-family:${FONT_STACK}; font-size:12px; line-height:1.5; color:${MUTED_COLOR};">If the button does not open, copy this link into your browser:<br/><a href="${url}" style="color:${color}; word-break:break-all;">${url}</a></div>`;
}

function buildEmailHtml({ preheader = '', heading, bodyHtml, cta, footerNote, accentColor, layout }) {
  const year = new Date().getFullYear();
  const logoSrc = layout ? layout.logoSrc : `cid:${LOGO_CID}`;
  const headerHtml = layout ? (layout.headerHtml || '') : escapeHtml(BRAND_NAME);
  const footerHtml = layout
    ? (layout.footerHtml || '')
    : `This is an automated message from ${escapeHtml(BRAND_NAME)} — please don't reply directly to this email.`
      + `<br/>&copy; ${year} ${escapeHtml(COMPANY_NAME)} ${escapeHtml(BRAND_NAME)}.`;
  const logoCell = logoSrc
    ? `<td style="vertical-align:middle; width:1%; white-space:nowrap; padding-right:16px;">
                      <img src="${logoSrc}" alt="${escapeHtml(COMPANY_NAME.toUpperCase())}" height="30" style="display:block; height:30px; width:auto; border:0; font-weight:700; font-size:18px; color:${TEXT_COLOR};" />
                    </td>`
    : '';
  const headerCellStyle = layout
    ? `vertical-align:middle; text-align:${logoSrc ? 'right' : 'left'}; font-family:${FONT_STACK}; font-size:13px; color:${TEXT_COLOR};`
    : `vertical-align:middle; text-align:right; font-family:${FONT_STACK}; font-weight:700; font-size:13px; letter-spacing:1.5px; text-transform:uppercase; color:${BRAND_COLOR};`;

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(BRAND_NAME)}</title>
  </head>
  <body style="margin:0; padding:0; background-color:#f1f5f9; font-family:${FONT_STACK};">
    ${preheader ? `<div style="display:none; max-height:0; overflow:hidden; opacity:0;">${escapeHtml(preheader)}</div>` : ''}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f1f5f9; padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
            <tr>
              <td style="padding:0 4px 16px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                  <tr>
                    ${logoCell}
                    <td style="${headerCellStyle}">${headerHtml}</td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="background-color:#ffffff; border:1px solid ${BORDER_COLOR};border-top:4px solid ${accentColor || BRAND_COLOR}; border-radius:4px; padding:28px; font-family:${FONT_STACK};">
                ${heading ? `<h1 style="margin:0 0 16px; font-family:${FONT_STACK}; font-size:19px; color:${BRAND_COLOR};">${escapeHtml(heading)}</h1>` : ''}
                <div style="font-family:${FONT_STACK}; font-size:14.5px; line-height:1.6; color:${TEXT_COLOR};">${bodyHtml}</div>
                ${cta ? buttonHtml(cta, accentColor || BRAND_COLOR, 24) : ''}
              </td>
            </tr>
            <tr>
              <td style="padding:20px 8px 0; text-align:center; font-family:${FONT_STACK}; font-size:12px; color:${MUTED_COLOR};">
                ${footerHtml}
                ${footerNote ? `<br/>${escapeHtml(footerNote)}` : ''}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

module.exports = { buildEmailHtml, buttonHtml, textToHtmlParagraphs, escapeHtml, LOGO_CID, BRAND_COLOR, FONT_STACK };
