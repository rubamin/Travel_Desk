import React, { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import api from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import PasswordField from '../../components/auth/PasswordField';
import PasswordChecklist from '../../components/auth/PasswordChecklist';
import { PASSWORD_EXPIRY_DAYS } from '../../utils/passwordRules';
import AuthBrand from '../../components/auth/AuthBrand';

const SESSION_EXPIRED_NOTICE = 'Your time to set a password ran out. Please sign in again with the password from the email.';

/**
 * First sign-in (new account or after an admin reset): the person must
 * choose their own password before anything else opens.
 */
const SetPassword = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, isAuthenticated, isBootstrapping, mustChangePassword, applySession, logout } = useAuth();

  const [form, setForm] = useState({ new_password: '', confirm_password: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  if (isBootstrapping) {
    return (
      <div className="d-flex align-items-center justify-content-center vh-100">
        <div className="spinner-border text-primary" role="status" />
      </div>
    );
  }
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  if (!mustChangePassword) return <Navigate to="/" replace />;

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const signOut = (notice) => {
    logout();
    navigate('/login', { replace: true, state: notice ? { notice } : undefined });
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
      const response = await api.post('/auth/set-password', form);
      applySession(response.data.token, response.data.user);
      navigate(location.state?.from?.pathname || '/', { replace: true });
    } catch (err) {
      if (err.response?.status === 401) {
        signOut(SESSION_EXPIRED_NOTICE);
        return;
      }
      setError(err.response?.data?.message || 'Could not set your password. Please try again.');
      setLoading(false);
    }
  };

  return (
    <div className="auth-shell min-vh-100 d-flex align-items-center justify-content-center p-3">
      <div className="card auth-card shadow-lg border-0" style={{ width: '100%', maxWidth: '460px' }}>
        <div className="card-body p-4 p-md-5">
          <AuthBrand />
          <h2 className="fw-bold mb-2 text-center">Set Your Password</h2>
          <p className="text-muted text-center mb-4">
            {user?.passwordExpired
              ? `Hi${user?.employeeName ? ` ${user.employeeName}` : ''}, your password is older than ${PASSWORD_EXPIRY_DAYS} days and has expired. Set a new password to continue.`
              : `Welcome${user?.employeeName ? `, ${user.employeeName}` : ''}. Before you continue, replace the temporary password from the email with one of your own.`}
          </p>

          {error && <div className="alert alert-danger">{error}</div>}

          <form onSubmit={handleSubmit}>
            <PasswordField
              label="New Password"
              name="new_password"
              value={form.new_password}
              onChange={handleChange}
              autoComplete="new-password"
              className="mb-2"
            />
            <PasswordChecklist
              password={form.new_password}
              name={user?.employeeName}
              email={user?.officialEmail}
              employeeCode={user?.employeeId}
              mobile={user?.mobileNumber}
            />

            <PasswordField
              label="Repeat New Password"
              name="confirm_password"
              value={form.confirm_password}
              onChange={handleChange}
              autoComplete="new-password"
              className="mb-4"
            />

            <button className="btn btn-primary w-100" type="submit" disabled={loading}>
              {loading ? 'Saving...' : 'Set Password and Continue'}
            </button>
          </form>

          <div className="text-center mt-4">
            <button type="button" className="btn btn-link btn-sm text-decoration-none" onClick={() => signOut()}>
              Sign out
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SetPassword;
