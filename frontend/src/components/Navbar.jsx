import React, { useState } from 'react';
import { roleLabel } from '../utils/rbac';
import { KeyRound, LogOut, Menu, Search } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import NotificationBell from './NotificationBell';

// "Payal Hemil Chokshi" -> "PC"
const initialsOf = (name = '') => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
};

const Navbar = ({ userRole = 'Employee', employeeName, onLogout, onMenuClick, sidebarCollapsed = false }) => {
  const navigate = useNavigate();
  const [searchTerm, setSearchTerm] = useState('');

  const handleLogout = () => {
    onLogout?.();
    navigate('/login', { replace: true });
  };

  // Same search the Dashboard uses: Request No, name, or city.
  const handleSearch = (e) => {
    e.preventDefault();
    const term = searchTerm.trim();
    if (!term) return;
    navigate(`/requests?search=${encodeURIComponent(term)}`);
  };

  return (
    <nav className="navbar navbar-expand-lg navbar-dark td-navbar sticky-top">
      <div className="container-fluid px-3 px-lg-4">
        <button
          type="button"
          // Phones / tablets only: opens the menu drawer. On desktop the
          // minimize / expand button sits next to "Menu" in the sidebar.
          className="td-menu-btn me-2 d-md-none"
          onClick={onMenuClick}
          title={sidebarCollapsed ? 'Expand menu' : 'Minimize menu'}
          aria-label="Open menu"
        >
          <Menu size={20} />
        </button>
        <Link className="navbar-brand" to="/" aria-label="Rubamin Travel Desk — Dashboard">
          <span className="td-brand-plate"><img src="/logo-web.png" alt="Rubamin" className="td-brand-logo" /></span>
          <span className="td-brand-app">Travel Desk</span>
        </Link>
        <button
          className="navbar-toggler"
          type="button"
          data-bs-toggle="collapse"
          data-bs-target="#navbarNav"
          aria-controls="navbarNav"
          aria-label="Toggle navigation"
        >
          <span className="navbar-toggler-icon" />
        </button>

        <div className="collapse navbar-collapse" id="navbarNav">
          <form className="td-navbar-search ms-lg-auto me-lg-3 my-2 my-lg-0" onSubmit={handleSearch} role="search">
            <div className="input-group input-group-sm">
              <span className="input-group-text"><Search size={15} /></span>
              <input
                className="form-control"
                placeholder="Search requests..."
                aria-label="Search requests"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
          </form>

          <ul className="navbar-nav align-items-lg-center gap-2">
            <li className="nav-item">
              <NotificationBell />
            </li>
            <li className="nav-item">
              <Link to="/profile" className="td-user-chip" title="My Profile">
                <span className="td-user-avatar">{initialsOf(employeeName || roleLabel(userRole))}</span>
                <span className="d-flex flex-column">
                  <span className="td-user-name">{employeeName || 'My Profile'}</span>
                  <span className="td-user-role">{roleLabel(userRole)}</span>
                </span>
              </Link>
            </li>
            <li className="nav-item">
              <Link
                to="/change-password"
                className="btn btn-outline-light btn-sm d-flex align-items-center"
                title="Change password"
              >
                <KeyRound size={14} className="me-1" />
                <span className="d-lg-none d-xl-inline">Change password</span>
              </Link>
            </li>
            <li className="nav-item">
              <button className="btn btn-outline-light btn-sm d-flex align-items-center" onClick={handleLogout} type="button">
                <LogOut size={14} className="me-1" />
                Logout
              </button>
            </li>
          </ul>
        </div>
      </div>
    </nav>
  );
};

export default Navbar;
