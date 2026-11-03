import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import api from '../services/api';
import { disablePushNotifications } from '../utils/pushNotifications';

const AuthContext = createContext(undefined);

const TOKEN_KEY = 'td_token';
const USER_KEY = 'td_user';

function readStoredUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (err) {
    return null;
  }
}

export const AuthProvider = ({ children }) => {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY));
  const [user, setUser] = useState(readStoredUser);
  // true while we're re-validating a stored token against /auth/me on
  // first load, so ProtectedRoute doesn't redirect-then-flash-login.
  const [isBootstrapping, setIsBootstrapping] = useState(Boolean(localStorage.getItem(TOKEN_KEY)));

  const persistSession = useCallback((nextToken, nextUser) => {
    if (nextToken) {
      localStorage.setItem(TOKEN_KEY, nextToken);
    } else {
      localStorage.removeItem(TOKEN_KEY);
    }

    if (nextUser) {
      localStorage.setItem(USER_KEY, JSON.stringify(nextUser));
    } else {
      localStorage.removeItem(USER_KEY);
    }

    setToken(nextToken);
    setUser(nextUser);
  }, []);

  const login = useCallback(
    async (officialEmail, password) => {
      const response = await api.post('/auth/login', {
        official_email: officialEmail,
        password
      });

      const { token: nextToken, user: nextUser } = response.data;
      persistSession(nextToken, nextUser);
      return nextUser;
    },
    [persistSession]
  );

  const logout = useCallback(() => {
    // Stop desktop notifications for this browser so the next person on
    // this computer doesn't see the previous user's notifications. Token
    // is passed explicitly since persistSession clears it right after.
    disablePushNotifications(localStorage.getItem(TOKEN_KEY));
    persistSession(null, null);
  }, [persistSession]);

  // On first mount, if we have a stored token, re-validate it against
  // /auth/me so a stale/expired token doesn't leave the UI thinking the
  // user is still logged in.
  useEffect(() => {
    let isMounted = true;

    async function bootstrap() {
      if (!token) {
        setIsBootstrapping(false);
        return;
      }

      try {
        const response = await api.get('/auth/me');
        if (isMounted) {
          setUser(response.data.user);
          localStorage.setItem(USER_KEY, JSON.stringify(response.data.user));
        }
      } catch (err) {
        if (isMounted) {
          persistSession(null, null);
        }
      } finally {
        if (isMounted) {
          setIsBootstrapping(false);
        }
      }
    }

    bootstrap();

    return () => {
      isMounted = false;
    };
    // Intentionally only run once on mount — `token` here is the initial
    // value read from localStorage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const value = useMemo(
    () => ({
      token,
      user,
      role: user?.role || null,
      // Someone reports to this user -> they approve those people's
      // requests (Approval Inbox). Any role can be a Reporting Manager.
      isManager: Boolean(user?.isManager),
      isAuthenticated: Boolean(token && user),
      // Signed in with the temporary password: only "Set password" opens.
      mustChangePassword: Boolean(user?.mustChangePassword),
      isBootstrapping,
      login,
      logout,
      // Stores the new token + user the server returns after a password
      // set / change (the change ends every older session).
      applySession: persistSession
    }),
    [token, user, isBootstrapping, login, logout, persistSession]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (ctx === undefined) {
    throw new Error('useAuth must be used within an <AuthProvider>');
  }
  return ctx;
}

export default AuthContext;
