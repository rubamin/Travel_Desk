import axios from 'axios';

/**
 * Backend base URL. frontend/.env usually says http://localhost:5002/api,
 * which only works in a browser on the server PC itself. When Travel
 * Desk is opened from another computer (e.g. a vendor opening the
 * quotation link at http://192.168.1.25:5175), "localhost" would point
 * at THEIR computer — so swap in the host the page was loaded from.
 */
function resolveApiBaseUrl() {
  const configured = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5002/api';
  if (typeof window === 'undefined') return configured;
  try {
    const url = new URL(configured, window.location.origin);
    const isLocal = (host) => host === 'localhost' || host === '127.0.0.1';
    if (isLocal(url.hostname) && !isLocal(window.location.hostname)) {
      url.hostname = window.location.hostname;
    }
    return url.toString().replace(/\/+$/, '');
  } catch (err) {
    return configured;
  }
}

export const API_BASE_URL = resolveApiBaseUrl();

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json'
  }
});

// Attach the stored JWT (if any) to every outgoing request. Vendor pages
// use a *different* token (the vendor session token) which they attach
// themselves per-call, since it's scoped to a single request and isn't
// the "logged in employee" token this interceptor manages.
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('td_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Sign-in and password forms answer a wrong password or code with an
// error the page shows itself, so those calls never clear the session.
const AUTH_FORM_PATHS = [
  '/auth/login',
  '/auth/set-password',
  '/auth/change-password',
  '/auth/forgot-password',
  '/auth/reset-password'
];
const PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED';
const SET_PASSWORD_PATH = '/set-password';

function isAuthFormCall(config) {
  return AUTH_FORM_PATHS.includes(config?.url);
}

// A person who must set a new password first is sent to that page. If
// the backend ever says the token is invalid/expired, drop the stored
// session so the user isn't stuck in a broken "logged in" state.
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status;
    if (status === 403 && error.response.data?.code === PASSWORD_CHANGE_REQUIRED) {
      // Skipped once signed out (e.g. a logout clean-up call answering late).
      if (localStorage.getItem('td_token') && window.location.pathname !== SET_PASSWORD_PATH) {
        window.location.assign(SET_PASSWORD_PATH);
      }
    } else if (status === 401 && !isAuthFormCall(error.config)) {
      localStorage.removeItem('td_token');
      localStorage.removeItem('td_user');
    }
    return Promise.reject(error);
  }
);

export default api;
