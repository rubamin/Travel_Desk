import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import PasswordField from '../../components/auth/PasswordField';
import PasswordChecklist from '../../components/auth/PasswordChecklist';

const EMPTY_FORM = { current_password: '', new_password: '', confirm_password: '' };

const ChangePassword = () => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState(EMPTY_FORM);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setMessage('');

    if (form.new_password !== form.confirm_password) {
      setError('The new password and the repeated password do not match.');
      return;
    }

    setLoading(true);
    try {
      const response = await api.post('/auth/change-password', form);
      // The change ends every older session. Sign this one out too, so the
      // user logs in again with the new password.
      setForm(EMPTY_FORM);
      logout();
      navigate('/login', {
        replace: true,
        state: { notice: `${response.data.message || 'Password changed.'} Please log in again with your new password.` }
      });
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to change password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-4">
      <h2 className="fw-bold mb-1">Change Password</h2>
      <p className="text-muted mb-4">Update the password used to sign in to Travel Desk.</p>

      <div className="card border-0 shadow-sm" style={{ maxWidth: '520px' }}>
        <div className="card-body p-4">
          {message && <div className="alert alert-success">{message}</div>}
          {error && <div className="alert alert-danger">{error}</div>}

          <form onSubmit={handleSubmit}>
            <PasswordField
              label="Current Password"
              name="current_password"
              value={form.current_password}
              onChange={handleChange}
              autoComplete="current-password"
            />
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
            <button className="btn btn-primary" type="submit" disabled={loading}>
              {loading ? 'Saving...' : 'Change Password'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};

export default ChangePassword;
