// ==========================================================
// Shared branded HTML email shell. Every system-generated email
// (approval/rejection notices, reminders, booking/vendor
// correspondence, password reset, etc.) should build its content via
// buildEmailHtml() below instead of hand-rolling inline HTML, so every
// email the app sends shares one consistent layout, header, and
// footer instead of a different ad hoc `<p>...</p>` string per call
// site.
// ==========================================================

const BRAND_NAME = 'Travel Desk';
const BRAND_COLOR = '#4f46e5';
const BRAND_COLOR_DARK = '#4338ca';
const TEXT_COLOR = '#1e293b';
const MUTED_COLOR = '#64748b';
const BORDER_COLOR = '#e5e7f0';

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
 */
function buildEmailHtml({ preheader = '', heading, bodyHtml, cta, footerNote, accentColor }) {
  const year = new Date().getFullYear();

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(BRAND_NAME)}</title>
  </head>
  <body style="margin:0; padding:0; background-color:#f1f5f9; font-family:Segoe UI, Roboto, Helvetica, Arial, sans-serif;">
    ${preheader ? `<div style="display:none; max-height:0; overflow:hidden; opacity:0;">${escapeHtml(preheader)}</div>` : ''}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f1f5f9; padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
            <tr>
              <td style="padding:0 4px 16px;">
                <table role="presentation" cellpadding="0" cellspacing="0">
                  <tr>
                    <td style="background:linear-gradient(135deg, ${BRAND_COLOR}, ${BRAND_COLOR_DARK}); border-radius:8px; width:36px; height:36px; text-align:center; vertical-align:middle;">
                      <span style="color:#ffffff; font-weight:700; font-size:15px; line-height:36px;">TD</span>
                    </td>
                    <td style="padding-left:10px; font-weight:700; font-size:17px; color:${TEXT_COLOR};">${escapeHtml(BRAND_NAME)}</td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="background-color:#ffffff; border:1px solid ${BORDER_COLOR};${accentColor ? ` border-top:4px solid ${accentColor};` : ''} border-radius:12px; padding:32px;">
                ${heading ? `<h1 style="margin:0 0 16px; font-size:19px; color:${TEXT_COLOR};">${escapeHtml(heading)}</h1>` : ''}
                <div style="font-size:14.5px; line-height:1.6; color:${TEXT_COLOR};">${bodyHtml}</div>
                ${cta ? `
                <table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:24px;">
                  <tr>
                    <td style="border-radius:8px; background-color:${accentColor || BRAND_COLOR};">
                      <a href="${escapeHtml(cta.url)}" style="display:inline-block; padding:11px 22px; font-size:14px; font-weight:600; color:#ffffff; text-decoration:none;">${escapeHtml(cta.label)}</a>
                    </td>
                  </tr>
                </table>` : ''}
              </td>
            </tr>
            <tr>
              <td style="padding:20px 8px 0; text-align:center; font-size:12px; color:${MUTED_COLOR};">
                This is an automated message from ${escapeHtml(BRAND_NAME)} — please don't reply directly to this email.
                ${footerNote ? `<br/>${escapeHtml(footerNote)}` : ''}
                <br/>&copy; ${year} ${escapeHtml(BRAND_NAME)}.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

module.exports = { buildEmailHtml, textToHtmlParagraphs, escapeHtml };
