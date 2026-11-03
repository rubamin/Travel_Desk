/**
 * Plays a short, pleasant two-tone chime for new notifications, using the
 * Web Audio API — no audio file/asset needed, so there's nothing extra to
 * ship or fail to load. Browsers only allow audio after some user
 * interaction has happened on the page; if that hasn't happened yet, this
 * silently no-ops instead of throwing.
 */
let sharedAudioContext = null;

const MUTE_STORAGE_KEY = 'td_notifications_muted';

/**
 * Per-user mute toggle for notification sounds (see NotificationBell.jsx's
 * dropdown-header speaker icon), persisted in localStorage so it survives
 * a refresh/new tab.
 */
export function isNotificationSoundMuted() {
  try {
    return localStorage.getItem(MUTE_STORAGE_KEY) === 'true';
  } catch (err) {
    return false;
  }
}

export function setNotificationSoundMuted(muted) {
  try {
    localStorage.setItem(MUTE_STORAGE_KEY, muted ? 'true' : 'false');
  } catch (err) {
    // Storage can be unavailable (private browsing, quota) — muting is a
    // nice-to-have, never worth throwing over.
  }
}

export function toggleNotificationSoundMuted() {
  const next = !isNotificationSoundMuted();
  setNotificationSoundMuted(next);
  return next;
}

function getAudioContext() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  if (!sharedAudioContext) {
    sharedAudioContext = new AudioContextClass();
  }
  return sharedAudioContext;
}

export function playNotificationChime() {
  if (isNotificationSoundMuted()) return;

  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const notes = [
      { freq: 880, start: 0, duration: 0.14 },
      { freq: 1175, start: 0.12, duration: 0.18 }
    ];

    notes.forEach(({ freq, start, duration }) => {
      const oscillator = ctx.createOscillator();
      const gainNode = ctx.createGain();

      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(freq, now + start);

      gainNode.gain.setValueAtTime(0, now + start);
      gainNode.gain.linearRampToValueAtTime(0.18, now + start + 0.02);
      gainNode.gain.exponentialRampToValueAtTime(0.001, now + start + duration);

      oscillator.connect(gainNode);
      gainNode.connect(ctx.destination);

      oscillator.start(now + start);
      oscillator.stop(now + start + duration + 0.02);
    });
  } catch (err) {
    // Never let a sound-playback issue break the notification UI.
  }
}

export default playNotificationChime;