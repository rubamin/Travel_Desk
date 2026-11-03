import React, { useLayoutEffect } from 'react';
import {
  LayoutDashboard, Plane, CheckCircle2, Route, ClipboardCheck,
  Users, Building2, MapPinned, ClipboardList, BedDouble, ListChecks, ShieldCheck, Wallet, GitBranch
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { NavLink } from 'react-router-dom';
import { EXPENSE_MODULE_ENABLED } from '../utils/features';

// Role strings here are the canonical RBAC values from
// src/utils/rbac.js (Employee, BusinessHead, HRAdmin, MainAdmin, Finance).
// `managers: true` links are also shown to anyone who is a Reporting
// Manager (someone reports to them), whatever their role.
const ALL_ROLES = ['Employee', 'BusinessHead', 'HRAdmin', 'MainAdmin', 'Finance'];
const NAV_LINKS = [
  { label: 'Dashboard', path: '/', icon: LayoutDashboard, roles: ALL_ROLES },
  { label: 'Travel Request', path: '/travel-request', icon: Plane, roles: ALL_ROLES },
  { label: 'My Requests', path: '/requests', icon: ListChecks, roles: ALL_ROLES },
  // Hidden while the expense module is off (utils/features.js).
  ...(EXPENSE_MODULE_ENABLED ? [{ label: 'Finance Claims', path: '/finance/claims', icon: Wallet, roles: ['Finance', 'MainAdmin'] }] : []),
  { label: 'Approvals', path: '/approvals', icon: CheckCircle2, roles: ['BusinessHead', 'HRAdmin', 'MainAdmin'], managers: true },
  { label: 'Admin Routing', path: '/admin-routing', icon: Route, roles: ['HRAdmin', 'MainAdmin'] },
  { label: 'Booking Management', path: '/booking-management', icon: ClipboardCheck, roles: ['HRAdmin', 'MainAdmin'] }
];

// MainAdmin-only master-data modules, shown as their own section.
const MASTER_DATA_LINKS = [
  { label: 'Employee Master', path: '/admin/employees', icon: Users, roles: ['MainAdmin'] },
  { label: 'Vendor Master', path: '/admin/vendors', icon: Building2, roles: ['MainAdmin'] },
  { label: 'Admin / HR & Finance Mapping', path: '/admin/hr-admin-mapping', icon: MapPinned, roles: ['MainAdmin'] },
  { label: 'Org Master', path: '/admin/org', icon: ClipboardList, roles: ['MainAdmin'] },
  { label: 'Hotel Budget Policy', path: '/admin/hotel-budget-policy', icon: BedDouble, roles: ['MainAdmin'] },
  { label: 'Travel Policy', path: '/admin/travel-policy', icon: ShieldCheck, roles: ['MainAdmin'] },
  { label: 'Approval Workflow', path: '/admin/approval-workflow', icon: GitBranch, roles: ['MainAdmin'] }
];

const NavSection = ({ links, userRole }) => {
  const { isManager } = useAuth();
  const visibleLinks = links.filter((link) => link.roles.includes(userRole) || (link.managers && isManager));
  if (visibleLinks.length === 0) return null;

  return (
    <nav className="nav flex-column gap-1">
      {visibleLinks.map(({ label, path, icon: Icon }) => (
        <NavLink
          key={path}
          to={path}
          className={({ isActive }) => `nav-link rounded px-3 py-2 d-flex align-items-center ${isActive ? 'active' : ''}`}
        >
          <Icon size={18} className="me-2" />
          {label}
        </NavLink>
      ))}
    </nav>
  );
};

// Keeps the --td-navbar-height CSS variable (consumed by .td-sidebar in
// theme.css) in sync with the *actual* rendered height of .td-navbar,
// instead of hard-coding a guessed pixel value that would drift if the
// navbar's content ever wraps or its padding/typography changes.
const useNavbarHeightVar = () => {
  useLayoutEffect(() => {
    const navbarEl = document.querySelector('.td-navbar');
    if (!navbarEl) return undefined;

    const applyHeight = () => {
      const height = navbarEl.getBoundingClientRect().height;
      if (height > 0) {
        document.documentElement.style.setProperty('--td-navbar-height', `${height}px`);
      }
    };

    applyHeight();

    const resizeObserver = new ResizeObserver(applyHeight);
    resizeObserver.observe(navbarEl);
    return () => resizeObserver.disconnect();
  }, []);
};

const Sidebar = ({ userRole = 'Employee' }) => {
  const showMasterData = MASTER_DATA_LINKS.some((link) => link.roles.includes(userRole));
  useNavbarHeightVar();

  return (
    <aside className="td-sidebar p-3" style={{ width: '260px' }}>
      <div className="d-flex align-items-center mb-4">
        <div className="rounded-circle p-2 me-2 text-white" style={{ background: 'linear-gradient(135deg, var(--td-primary), var(--td-primary-dark))' }}>
          <Plane size={18} />
        </div>
        <div>
          <h6 className="mb-0 fw-bold">Travel Desk</h6>
          <small className="text-muted">{userRole}</small>
        </div>
      </div>

      <NavSection links={NAV_LINKS} userRole={userRole} />

      {showMasterData && (
        <>
          <hr />
          <div className="text-muted small fw-semibold text-uppercase px-3 mb-1" style={{ fontSize: '0.7rem' }}>
            Master Data
          </div>
          <NavSection links={MASTER_DATA_LINKS} userRole={userRole} />
        </>
      )}
    </aside>
  );
};

export default Sidebar;