import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import api from '../../services/api';
import PasswordField from '../../components/auth/PasswordField';
import PasswordChecklist from '../../components/auth/PasswordChecklist';
import AuthBrand from '../../components/auth/AuthBrand';

const RESEND_WAIT_SECONDS = 60;
const OTP_LENGTH = 6;

/**
 * Step 2 of "Forgot password": the emailed 6-digit code plus the new
 * password. The person then signs in with the new password.
 */
const ResetPassword = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const cameFromCodeRequest = Boolean(location.state?.email);

  const [form, setForm] = useState({
    official_email: location.state?.email || '',
    otp: '',
    new_password: '',
    confirm_password: ''
  });
  const [secondsLeft, setSecondsLeft] = useState(cameFromCodeRequest ? RESEND_WAIT_SECONDS : 0);
  const [notice, setNotice] = useState(location.state?.notice || '');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);

  useEffect(() => {
    if (secondsLeft <= 0) return undefined;
    const timer = setTimeout(() => setSecondsLeft((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [secondsLeft]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    const nextValue = name === 'otp' ? value.replace(/\D/g, '').slice(0, OTP_LENGTH) : value;
    setForm((prev) => ({ ...prev, [name]: nextValue }));
  };

  const handleResend = async () => {
    setError('');
    setNotice('');
    if (!form.official_email.trim()) {
      setError('Enter your official email first.');
      return;
    }
    setResending(true);
    try {
      const response = await api.post('/auth/forgot-password', { official_email: form.official_email.trim() });
      setNotice(response.data.message);
      setSecondsLeft(RESEND_WAIT_SECONDS);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not send a new code. Please try again.');
    } finally {
      setResending(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (form.new_password !== form.confirm_password) {
      setError('The new password and the repeated password do not match.');
      return;
    }

    setLoading(true);
    try {
      const response = await api.post('/auth/reset-password', { ...form, official_email: form.official_email.trim() });
      navigate('/login', { replace: true, state: { notice: response.data.message } });
    } catch (err) {
      setError(err.response?.data?.message || 'Could not reset your password. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-shell min-vh-100 d-flex align-items-center justify-content-center p-3">
      <div className="card auth-card shadow-lg border-0" style={{ width: '100%', maxWidth: '460px' }}>
        <div className="card-body p-4 p-md-5">
          <AuthBrand />
          <h2 className="fw-bold mb-2 text-center">Set a New Password</h2>
          <p className="text-muted text-center mb-4">Enter the 6-digit code from the email and choose a new password.</p>

          {notice && !error && <div className="alert alert-info">{notice}</div>}
          {error && <div className="alert alert-danger">{error}</div>}

          <form onSubmit={handleSubmit}>
            <div className="mb-3">
              <label className="form-label" htmlFor="official_email">Official Email</label>
              <input
                id="official_email"
                type="email"
                className="form-control"
                name="official_email"
                value={form.official_email}
                onChange={handleChange}
                autoComplete="username"
                required
              />
            </div>

            <div className="mb-3">
              <label className="form-label" htmlFor="otp">6-digit code</label>
              <div className="input-group">
                <input
                  id="otp"
                  className="form-control"
                  name="otp"
                  value={form.otp}
                  onChange={handleChange}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern={`\\d{${OTP_LENGTH}}`}
                  title={`The ${OTP_LENGTH}-digit code from the email`}
                  required
                />
                <button
                  type="button"
                  className="btn btn-outline-secondary"
                  onClick={handleResend}
                  disabled={secondsLeft > 0 || resending}
                >
                  {secondsLeft > 0 ? `Send a new code (${secondsLeft}s)` : 'Send a new code'}
                </button>
              </div>
            </div>

            <PasswordField
              label="New Password"
              name="new_password"
              value={form.new_password}
              onChange={handleChange}
              autoComplete="new-password"
              className="mb-2"
            />
            <PasswordChecklist password={form.new_password} email={form.official_email} />

            <PasswordField
              label="Repeat New Password"
              name="confirm_password"
              value={form.confirm_password}
              onChange={handleChange}
              autoComplete="new-password"
              className="mb-4"
            />

            <button className="btn btn-primary w-100" type="submit" disabled={loading}>
              {loading ? 'Saving...' : 'Set New Password'}
            </button>
          </form>

          <div className="text-center mt-4">
            <Link to="/login" className="small text-decoration-none">← Back to Login</Link>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ResetPassword;
