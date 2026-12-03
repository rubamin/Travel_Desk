import React, { useLayoutEffect } from 'react';
import {
  LayoutDashboard, Plane, CheckCircle2, Route, ClipboardCheck,
  Users, Building2, MapPinned, ClipboardList, BedDouble, ListChecks, ShieldCheck, Wallet, GitBranch, Mail, PanelLeftClose, PanelLeftOpen, DatabaseZap,
  FlaskConical, Compass
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { NavLink } from 'react-router-dom';
import { EXPENSE_MODULE_ENABLED } from '../utils/features';

// Role strings here are the canonical RBAC values from
// src/utils/rbac.js (Employee, Manager, BusinessHead, CMD, HRAdmin, MainAdmin, Finance).
// `managers: true` links are also shown to anyone who is a Reporting
// Manager (someone reports to them), whatever their role.
const ALL_ROLES = ['Employee', 'Manager', 'BusinessHead', 'CMD', 'HRAdmin', 'MainAdmin', 'Finance'];
// Main Admin only organises the system: no Travel Request of its own.
const REQUEST_ROLES = ALL_ROLES.filter((r) => r !== 'MainAdmin');
const NAV_LINKS = [
  { label: 'Dashboard', path: '/', icon: LayoutDashboard, roles: ALL_ROLES },
  { label: 'Travel Request', path: '/travel-request', icon: Plane, roles: REQUEST_ROLES },
  { label: 'My Requests', path: '/requests', icon: ListChecks, roles: REQUEST_ROLES },
  { label: 'All Requests', path: '/requests', icon: ListChecks, roles: ['MainAdmin'] },
  // Hidden while the expense module is off (utils/features.js).
  ...(EXPENSE_MODULE_ENABLED ? [{ label: 'Finance Claims', path: '/finance/claims', icon: Wallet, roles: ['Finance', 'MainAdmin'] }] : []),
  { label: 'Approvals', path: '/approvals', icon: CheckCircle2, roles: ['Manager', 'BusinessHead', 'CMD', 'HRAdmin', 'MainAdmin'], managers: true },
  { label: 'Admin Routing', path: '/admin-routing', icon: Route, roles: ['HRAdmin', 'MainAdmin'] },
  { label: 'Booking Management', path: '/booking-management', icon: ClipboardCheck, roles: ['HRAdmin', 'MainAdmin'] },
  // Optional local-only UAT kit (frontend/src/uat is gitignored): shown only where that folder exists.
  ...(Object.keys(import.meta.glob('../uat/UatTesting.jsx')).length ? [{ label: 'UAT Testing', path: '/uat', icon: FlaskConical, roles: ALL_ROLES }] : []),
  // Optional local-only Software Tour (frontend/src/tour is not in git): shown only where that folder exists.
  ...(Object.keys(import.meta.glob('../tour/SoftwareTour.jsx')).length ? [{ label: 'Software Tour', path: '/tour', icon: Compass, roles: ALL_ROLES }] : [])
];

// MainAdmin-only master-data modules, shown as their own section.
const MASTER_DATA_LINKS = [
  { label: 'Employee Master', path: '/admin/employees', icon: Users, roles: ['MainAdmin'] },
  { label: 'Vendor Master', path: '/admin/vendors', icon: Building2, roles: ['MainAdmin'] },
  { label: EXPENSE_MODULE_ENABLED ? 'Admin / HR & Finance Mapping' : 'Admin / HR Mapping', path: '/admin/hr-admin-mapping', icon: MapPinned, roles: ['MainAdmin'] },
  { label: 'Org Master', path: '/admin/org', icon: ClipboardList, roles: ['MainAdmin'] },
  { label: 'Hotel Budget Policy', path: '/admin/hotel-budget-policy', icon: BedDouble, roles: ['MainAdmin'] },
  { label: 'Travel Policy', path: '/admin/travel-policy', icon: ShieldCheck, roles: ['MainAdmin'] },
  { label: 'Approval Workflow', path: '/admin/approval-workflow', icon: GitBranch, roles: ['MainAdmin'] },
  { label: 'Email Templates', path: '/admin/email-templates', icon: Mail, roles: ['MainAdmin'] },
  { label: 'Data Tools', path: '/admin/data-tools', icon: DatabaseZap, roles: ['MainAdmin'] }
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
          end={path === '/'}
          // Native tooltip: page name when minimized, or when a long name is cut off.
          title={label}
          aria-label={label}
          className={({ isActive }) => `nav-link d-flex align-items-center ${isActive ? 'active' : ''}`}
        >
          <Icon size={18} className="td-nav-icon" />
          <span className="td-nav-label">{label}</span>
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

/**
 * collapsed  — desktop "minimized" mode: icons only (state lives in App.jsx).
 * mobileOpen — phone/tablet: sidebar slides in over the page as a drawer.
 * onToggleCollapse — the minimize / expand button next to "Menu".
 */
const Sidebar = ({ userRole = 'Employee', collapsed = false, mobileOpen = false, onCloseMobile, onToggleCollapse }) => {
  const showMasterData = MASTER_DATA_LINKS.some((link) => link.roles.includes(userRole));
  useNavbarHeightVar();

  return (
    <>
      {/* Dark backdrop behind the mobile drawer — tap to close. */}
      <div
        className={`td-sidebar-backdrop ${mobileOpen ? 'show' : ''}`}
        onClick={onCloseMobile}
        aria-hidden="true"
      />
      <aside
        className={`td-sidebar ${collapsed ? 'collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''}`}
        aria-label="Main menu"
      >
        <div className="td-sidebar-scroll px-2 py-3">
          <div className="td-sidebar-head">
            <div className="td-sidebar-section">Menu</div>
            {/* Desktop: minimize / expand the menu. Phones use the drawer instead. */}
            <button
              type="button"
              className="td-sidebar-toggle d-none d-md-inline-flex"
              onClick={onToggleCollapse}
              title={collapsed ? 'Expand menu' : 'Minimize menu'}
              aria-label={collapsed ? 'Expand menu' : 'Minimize menu'}
              aria-expanded={!collapsed}
            >
              {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
            </button>
          </div>
          <NavSection links={NAV_LINKS} userRole={userRole} />

          {showMasterData && (
            <div className="td-sidebar-group mt-3">
              <div className="td-sidebar-section">Master Data</div>
              <NavSection links={MASTER_DATA_LINKS} userRole={userRole} />
            </div>
          )}
        </div>

      </aside>
    </>
  );
};

export default Sidebar;