/**
 * Rich text for Travel Options messages (Admin / HR <-> traveler).
 * The editor (frontend RichPasteEditor.jsx) already keeps only safe tags;
 * this is the server-side safety net before the HTML is stored:
 *   - drops <script>, <style>, <iframe>, <object>, <embed>, <form>, <svg>, comments
 *   - drops every on*= event attribute and javascript: / vbscript: URLs
 *   - only data:image/* (img) and data:application/pdf (a) data URIs survive
 * The browser sanitizes again before showing it (RichHtmlView.jsx).
 */

const MAX_HTML_BYTES = 25 * 1024 * 1024; // pasted images / PDFs are inside the HTML

function sanitizeRichHtml(input) {
  let html = String(input || '');
  html = html.replace(/<!--[\s\S]*?-->/g, '');
  html = html.replace(/<\s*(script|style|iframe|object|embed|form|svg|math|link|meta|base|frame|frameset|template|noscript)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
  html = html.replace(/<\s*\/?\s*(script|style|iframe|object|embed|form|svg|math|link|meta|base|frame|frameset|template|noscript|input|button|textarea|select)\b[^>]*>/gi, '');
  // event handlers
  html = html.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  // dangerous URL schemes in href / src
  html = html.replace(/\s(href|src|xlink:href|action|formaction)\s*=\s*("|')\s*(javascript|vbscript):[^"']*\2/gi, '');
  html = html.replace(/\s(href|src)\s*=\s*("|')\s*data:(?!image\/(png|jpe?g|gif|webp|bmp)[;,]|application\/pdf[;,])[^"']*\2/gi, '');
  // style attributes may carry expression() / url(javascript:)
  html = html.replace(/\sstyle\s*=\s*("|')[^"']*(expression|javascript:|url\s*\()[^"']*\1/gi, '');
  return html.trim();
}

/** Visible text (to check the message is not empty). */
function richTextHasContent(html) {
  const s = String(html || '');
  if (/<img\b/i.test(s) || /data:application\/pdf/i.test(s)) return true;
  return s.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim().length > 0;
}

module.exports = { sanitizeRichHtml, richTextHasContent, MAX_HTML_BYTES };
