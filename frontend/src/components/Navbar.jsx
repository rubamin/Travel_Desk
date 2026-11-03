import React from 'react';
import { roleLabel } from '../utils/rbac';
import { KeyRound, LogOut, Search, UserCircle2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import NotificationBell from './NotificationBell';

const Navbar = ({ userRole = 'Employee', employeeName, onLogout }) => {
  const navigate = useNavigate();

  const handleLogout = () => {
    onLogout?.();
    navigate('/login', { replace: true });
  };

  return (
    <nav className="navbar navbar-expand-lg navbar-dark td-navbar sticky-top">
      <div className="container-fluid">
        <Link className="navbar-brand fw-bold" to="/">Travel Desk</Link>
        <button className="navbar-toggler" type="button" data-bs-toggle="collapse" data-bs-target="#navbarNav">
          <span className="navbar-toggler-icon" />
        </button>

        <div className="collapse navbar-collapse" id="navbarNav">
          <form className="d-flex ms-auto me-3">
            <div className="input-group">
              <span className="input-group-text"><Search size={16} /></span>
              <input className="form-control" placeholder="Search" />
            </div>
          </form>

          <ul className="navbar-nav align-items-center">
            <li className="nav-item me-3">
              <NotificationBell />
            </li>
            <li className="nav-item d-flex align-items-center text-white me-3">
              <UserCircle2 size={20} className="me-2" />
              <Link to="/profile" className="text-white text-decoration-none me-2">
                {employeeName ? `${employeeName} · ${roleLabel(userRole)}` : roleLabel(userRole)}
              </Link>
            </li>
            <li className="nav-item me-2">
              <Link to="/change-password" className="btn btn-outline-light btn-sm d-flex align-items-center">
                <KeyRound size={14} className="me-1" />
                Change password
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
