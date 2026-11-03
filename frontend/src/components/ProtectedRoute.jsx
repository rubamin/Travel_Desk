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

  // Bug fix: this used to return the warning banner INSTEAD OF `children`
  // — since `children` here is <AppLayout>...</AppLayout> (see App.jsx),
  // that meant a role-restricted page rendered with no Navbar/Sidebar at
  // all, leaving the user stuck with no way to navigate elsewhere. Now
  // `deniedContent` is swapped in as AppLayout's content instead of
  // replacing AppLayout itself, so the chrome (and therefore the
  // Sidebar) always renders for any authenticated user.
  if (allow && allow.length > 0 && !allow.includes(role)) {
    const deniedContent = (
      <div className="p-4">
        <div className="alert alert-warning mb-0">
          You don't have permission to view this page.
        </div>
      </div>
    );
    if (React.isValidElement(children)) {
      return React.cloneElement(children, { children: deniedContent });
    }
    return deniedContent;
  }

  return children;
};

export default ProtectedRoute;
