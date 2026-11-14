import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

/**
 * Wrap any route element that requires a logged-in Employee/
 * BusinessHead/HRAdmin/MainAdmin session. Optionally restrict to a
 * subset of roles via `allow`.
 *
 * <ProtectedRoute><Dashboard /></ProtectedRoute>
 * <ProtectedRoute allow={['HRAdmin', 'MainAdmin']}><AdminRouting /></ProtectedRoute>
 */
const ProtectedRoute = ({ children, allow }) => {
  const { isAuthenticated, isBootstrapping, mustChangePassword, role } = useAuth();
  const location = useLocation();

  if (isBootstrapping) {
    return (
      <div className="d-flex align-items-center justify-content-center vh-100">
        <div className="spinner-border text-primary" role="status" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  if (mustChangePassword) {
    return <Navigate to="/set-password" replace state={{ from: location }} />;
  }

  // No access to this page (role not allowed) -> straight to the
  // Dashboard instead of an error page.
  if (allow && allow.length > 0 && !allow.includes(role)) {
    return <Navigate to="/" replace />;
  }

  return children;
};

export default ProtectedRoute;
