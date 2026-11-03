/**
 * Base URL of the Travel Desk frontend, used to build every link that
 * goes out by email (vendor quotation links, password reset, "View
 * Request" buttons). Read from APP_URL (or the older FRONTEND_URL) in
 * backend/.env each time, trailing slash removed.
 *
 * IMPORTANT: a link only opens if the person clicking it can reach this
 * address. "http://localhost:5175" works ONLY on the computer running
 * Travel Desk — a vendor on their own computer needs the server's LAN
 * IP (e.g. http://192.168.1.25:5175) or a real domain.
 */
const DEFAULT_FRONTEND_URL = 'http://localhost:5175';

function getFrontendUrl() {
  return (process.env.APP_URL || process.env.FRONTEND_URL || DEFAULT_FRONTEND_URL).trim().replace(/\/+$/, '');
}

function buildFrontendLink(path) {
  return `${getFrontendUrl()}/${String(path || '').replace(/^\/+/, '')}`;
}

function warnIfLocalOnly() {
  const url = getFrontendUrl();
  if (/\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(url)) {
    console.warn(
      `[app-url] APP_URL is ${url}. Links in emails (vendor quotation, password reset) ` +
      'will only open on THIS computer. Set APP_URL in backend/.env to this server\'s ' +
      'LAN IP (e.g. http://192.168.1.25:5175) or domain so vendors and other employees can open them.'
    );
  }
}

module.exports = { getFrontendUrl, buildFrontendLink, warnIfLocalOnly };
