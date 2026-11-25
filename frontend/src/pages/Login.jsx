import React, { useState } from 'react';
import { useLocation, useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import PasswordField from '../components/auth/PasswordField';
import AuthBrand from '../components/auth/AuthBrand';

const Login = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { login } = useAuth();

  const [form, setForm] = useState({ official_email: '', password: '' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      const user = await login(form.official_email, form.password);
      if (user.mustChangePassword) {
        navigate('/set-password', { replace: true, state: { from: location.state?.from } });
        return;
      }
      const redirectTo = location.state?.from?.pathname || '/';
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(err.response?.data?.message || 'Login failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-shell min-vh-100 d-flex align-items-center justify-content-center p-3">
      <div className="card auth-card shadow-lg border-0" style={{ width: '100%', maxWidth: '440px' }}>
        <div className="card-body p-4 p-md-5">
          <AuthBrand />
          <h2 className="fw-bold mb-2 text-center">Welcome Back</h2>
          <p className="text-muted text-center mb-4">Sign in to your Travel Desk account</p>
          {location.state?.from?.pathname ? (
            // Came here from a link (e.g. "View Request" in an email):
            // after signing in, the person lands back on that page.
            <div className="alert alert-info small text-center mb-4">
              Please sign in to continue. You'll be taken straight back to the page you opened.
            </div>
          ) : (
            <p className="text-muted text-center small mb-4">
              Vendors: use the link emailed to you instead — there's no vendor login here.
            </p>
          )}

          {location.state?.notice && !error && <div className="alert alert-success">{location.state.notice}</div>}
          {error && <div className="alert alert-danger">{error}</div>}

          <form onSubmit={handleSubmit}>
            <div className="mb-3">
              <label className="form-label">Official Email</label>
              <input
                type="email"
                className="form-control"
                name="official_email"
                value={form.official_email}
                onChange={handleChange}
                autoComplete="username"
                required
              />
            </div>

            <PasswordField
              label="Password"
              name="password"
              value={form.password}
              onChange={handleChange}
              autoComplete="current-password"
              className="mb-2"
            />

            <div className="text-end mb-3">
              <Link to="/forgot-password" className="small text-decoration-none">Forgot password?</Link>
            </div>

            <button className="btn btn-primary w-100" type="submit" disabled={loading}>
              {loading ? 'Signing in...' : 'Login'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};

export default Login;
