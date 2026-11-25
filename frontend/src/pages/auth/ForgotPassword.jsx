import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api from '../../services/api';
import AuthBrand from '../../components/auth/AuthBrand';

/**
 * Step 1 of "Forgot password": emails a 6-digit code, then moves on to
 * the code + new password page (ResetPassword.jsx).
 */
const ForgotPassword = () => {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const response = await api.post('/auth/forgot-password', { official_email: email.trim() });
      navigate('/reset-password', { state: { email: email.trim(), notice: response.data.message } });
    } catch (err) {
      setError(err.response?.data?.message || 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-shell min-vh-100 d-flex align-items-center justify-content-center p-3">
      <div className="card auth-card shadow-lg border-0" style={{ width: '100%', maxWidth: '440px' }}>
        <div className="card-body p-4 p-md-5">
          <AuthBrand />
          <h2 className="fw-bold mb-2 text-center">Forgot Password</h2>
          <p className="text-muted text-center mb-4">Enter your official email and we&apos;ll send you a 6-digit code to set a new password.</p>

          {error && <div className="alert alert-danger">{error}</div>}

          <form onSubmit={handleSubmit}>
            <div className="mb-3">
              <label className="form-label">Official Email</label>
              <input
                type="email"
                className="form-control"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="username"
                required
              />
            </div>
            <button className="btn btn-primary w-100" type="submit" disabled={loading}>
              {loading ? 'Sending code...' : 'Send Code'}
            </button>
          </form>

          <div className="text-center mt-4">
            <Link to="/reset-password" className="small text-decoration-none d-block mb-2">I already have a code</Link>
            <Link to="/login" className="small text-decoration-none">← Back to Login</Link>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ForgotPassword;
