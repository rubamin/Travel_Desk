import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import 'bootstrap/dist/css/bootstrap.min.css';
import 'bootstrap/dist/js/bootstrap.bundle.min.js';
import './theme.css';
import { AuthProvider, useAuth } from './context/AuthContext';
import { SocketProvider } from './context/SocketContext';
import ProtectedRoute from './components/ProtectedRoute';
import Navbar from './components/Navbar';
import Sidebar from './components/Sidebar';
import NotificationToast from './components/NotificationToast';
import PendingApprovalPopup from './components/PendingApprovalPopup';
import Login from './pages/Login';
import ForgotPassword from './pages/auth/ForgotPassword';
import ResetPassword from './pages/auth/ResetPassword';
import ChangePassword from './pages/auth/ChangePassword';
import SetPassword from './pages/auth/SetPassword';
import Dashboard from './pages/Dashboard';
import BookTravel from './pages/BookTravel';
import BookingManagement from './pages/BookingManagement';
import TravelRequestForm from './pages/TravelRequestForm';
import RequestList from './pages/RequestList';
import RequestView from './pages/RequestView';
import RequestHistory from './pages/RequestHistory';
import ApprovalInbox from './pages/ApprovalInbox';
import AdminRouting from './pages/AdminRouting';
import VendorQuotationAccess from './pages/VendorQuotationAccess';
import SendForQuotation from './pages/hr/SendForQuotation';
import QuotationComparison from './pages/hr/QuotationComparison';
import HRUploadTicket from './pages/hr/UploadTicket';
import AddExpenses from './pages/expenses/AddExpenses';
import ExpenseClaimReview from './pages/expenses/ExpenseClaimReview';
import FinanceClaims from './pages/finance/FinanceClaims';
import { EXPENSE_MODULE_ENABLED } from './utils/features';
import MyProfile from './pages/MyProfile';
import EmployeeMaster from './pages/admin/EmployeeMaster';
import VendorMaster from './pages/admin/VendorMaster';
import HRAdminServiceMapping from './pages/admin/HRAdminServiceMapping';
import OrgMaster from './pages/admin/OrgMaster';
import HotelBudgetPolicy from './pages/admin/HotelBudgetPolicy';
import TravelPolicy from './pages/admin/TravelPolicy';
import ApprovalWorkflow from './pages/admin/ApprovalWorkflow';

// Shared chrome (navbar + sidebar) for every authenticated page.
const AppLayout = ({ children }) => {
  const { user, role, logout } = useAuth();

  return (
    <div className="min-vh-100 bg-light">
      <Navbar userRole={role} employeeName={user?.employeeName} onLogout={logout} />
      <div className="d-flex">
        <Sidebar userRole={role} />
        <main className="flex-grow-1 td-main">{children}</main>
      </div>
    </div>
  );
};

const App = () => {
  return (
    <BrowserRouter>
      <AuthProvider>
        <SocketProvider>
          {/* Mounted once, globally — realtime toast/sound/native-notification
              reactions to 'notification:new' (see NotificationToast.jsx). */}
          <NotificationToast />
          {/* Mounted once, globally — approvers see what is waiting on them
              after login and on each new notification. */}
          <PendingApprovalPopup />
          <Routes>
            {/* Public routes — no employee login, no app chrome */}
            <Route path="/login" element={<Login />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            {/* Old emailed reset links (before the code-based flow) */}
            <Route path="/reset-password/:token" element={<Navigate to="/forgot-password" replace />} />
            {/* Accounts are created by the Main Admin only */}
            <Route path="/register" element={<Navigate to="/login" replace />} />
            <Route path="/set-password" element={<SetPassword />} />
            <Route path="/vendor/quotation/:token" element={<VendorQuotationAccess />} />

            {/* Authenticated routes */}
            <Route
              path="/"
              element={
                <ProtectedRoute>
                  <AppLayout>
                    <Dashboard />
                  </AppLayout>
                </ProtectedRoute>
              }
            />
            <Route
              path="/travel-request"
              element={
                <ProtectedRoute>
                  <AppLayout>
                    <BookTravel />
                  </AppLayout>
                </ProtectedRoute>
              }
            />
            <Route
              path="/travel-request/:id/edit"
              element={
                <ProtectedRoute>
                  <AppLayout>
                    <TravelRequestForm />
                  </AppLayout>
                </ProtectedRoute>
              }
            />
            <Route
              path="/requests"
              element={
                <ProtectedRoute>
                  <AppLayout>
                    <RequestList />
                  </AppLayout>
                </ProtectedRoute>
              }
            />
            <Route
              path="/requests/:id"
              element={
                <ProtectedRoute>
                  <AppLayout>
                    <RequestView />
                  </AppLayout>
                </ProtectedRoute>
              }
            />
            <Route
              path="/requests/:id/history"
              element={
                <ProtectedRoute>
                  <AppLayout>
                    <RequestHistory />
                  </AppLayout>
                </ProtectedRoute>
              }
            />

            <Route
              path="/booking-management"
              element={
                <ProtectedRoute allow={['HRAdmin', 'MainAdmin']}>
                  <AppLayout>
                    <BookingManagement />
                  </AppLayout>
                </ProtectedRoute>
              }
            />

            {/* HR Admin vendor coordination */}
            <Route
              path="/hr/requests/:id/send-to-vendors"
              element={
                <ProtectedRoute allow={['HRAdmin', 'MainAdmin']}>
                  <AppLayout>
                    <SendForQuotation />
                  </AppLayout>
                </ProtectedRoute>
              }
            />
            <Route
              path="/hr/requests/:id/quotations"
              element={
                <ProtectedRoute allow={['HRAdmin', 'MainAdmin', 'BusinessHead', 'Employee', 'Finance']}>
                  <AppLayout>
                    <QuotationComparison />
                  </AppLayout>
                </ProtectedRoute>
              }
            />
            <Route
              path="/hr/requests/:id/upload-ticket"
              element={
                <ProtectedRoute allow={['HRAdmin', 'MainAdmin']}>
                  <AppLayout>
                    <HRUploadTicket />
                  </AppLayout>
                </ProtectedRoute>
              }
            />

            {/* Post-travel expense module — hidden (redirects home) unless
                VITE_EXPENSE_MODULE_ENABLED=true; see utils/features.js. */}
            {EXPENSE_MODULE_ENABLED ? (
              <>
                <Route
                  path="/requests/:id/expenses"
                  element={
                    <ProtectedRoute>
                      <AppLayout>
                        <AddExpenses />
                      </AppLayout>
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/expense-claims/:id/review"
                  element={
                    <ProtectedRoute>
                      <AppLayout>
                        <ExpenseClaimReview />
                      </AppLayout>
                    </ProtectedRoute>
                  }
                />
                {/* Finance: verify + settle expense claims */}
                <Route
                  path="/finance/claims"
                  element={
                    <ProtectedRoute allow={['Finance', 'MainAdmin']}>
                      <AppLayout>
                        <FinanceClaims />
                      </AppLayout>
                    </ProtectedRoute>
                  }
                />
              </>
            ) : (
              ['/requests/:id/expenses', '/expense-claims/:id/review', '/finance/claims'].map((path) => (
                <Route key={path} path={path} element={<Navigate to="/" replace />} />
              ))
            )}
            <Route
              path="/profile"
              element={
                <ProtectedRoute>
                  <AppLayout>
                    <MyProfile />
                  </AppLayout>
                </ProtectedRoute>
              }
            />
            <Route
              path="/change-password"
              element={
                <ProtectedRoute>
                  <AppLayout>
                    <ChangePassword />
                  </AppLayout>
                </ProtectedRoute>
              }
            />
            <Route
              path="/approvals"
              element={
                <ProtectedRoute allow={['Employee', 'BusinessHead', 'HRAdmin', 'MainAdmin', 'Finance']}>
                  <AppLayout>
                    <ApprovalInbox />
                  </AppLayout>
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin-routing"
              element={
                <ProtectedRoute allow={['HRAdmin', 'MainAdmin']}>
                  <AppLayout>
                    <AdminRouting />
                  </AppLayout>
                </ProtectedRoute>
              }
            />

            {/* Main Admin master-data modules */}
            <Route
              path="/admin/employees"
              element={
                <ProtectedRoute allow={['MainAdmin']}>
                  <AppLayout>
                    <EmployeeMaster />
                  </AppLayout>
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/vendors"
              element={
                <ProtectedRoute allow={['MainAdmin']}>
                  <AppLayout>
                    <VendorMaster />
                  </AppLayout>
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/hr-admin-mapping"
              element={
                <ProtectedRoute allow={['MainAdmin']}>
                  <AppLayout>
                    <HRAdminServiceMapping />
                  </AppLayout>
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/org"
              element={
                <ProtectedRoute allow={['MainAdmin']}>
                  <AppLayout>
                    <OrgMaster />
                  </AppLayout>
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/hotel-budget-policy"
              element={
                <ProtectedRoute allow={['MainAdmin']}>
                  <AppLayout>
                    <HotelBudgetPolicy />
                  </AppLayout>
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/travel-policy"
              element={
                <ProtectedRoute allow={['MainAdmin']}>
                  <AppLayout>
                    <TravelPolicy />
                  </AppLayout>
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/approval-workflow"
              element={
                <ProtectedRoute allow={['MainAdmin']}>
                  <AppLayout>
                    <ApprovalWorkflow />
                  </AppLayout>
                </ProtectedRoute>
              }
            />

            {/* Any other address (unknown page / no access) -> Dashboard
                (Login first when signed out — ProtectedRoute on "/"). */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </SocketProvider>
      </AuthProvider>
    </BrowserRouter>
  );
};

export default App;