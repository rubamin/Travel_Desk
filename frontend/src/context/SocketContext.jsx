import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { useAuth } from './AuthContext';
import { API_BASE_URL } from '../services/api';

// Socket.IO is attached to the same HTTP server as the REST API (see
// backend/server.js), so this is the same origin as
// frontend/src/services/api.js's VITE_API_BASE_URL, minus the '/api'
// suffix. VITE_SOCKET_URL can override this directly if the two are
// ever split onto different origins.
const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || API_BASE_URL.replace(/\/api\/?$/, '');

const SocketContext = createContext(null);

/**
 * Owns the single Socket.IO connection for the app, authenticated with
 * the same employee session JWT AuthContext holds (see
 * backend/server.js's io.use() handshake auth, which verifies it with
 * backend/utils/jwt.js — mirrors authMiddleware.js's `authenticate` for
 * REST routes). Reconnects with a fresh socket whenever the token
 * changes (login, or a refreshed token) and disconnects on logout
 * (token/isAuthenticated goes away).
 */
export const SocketProvider = ({ children }) => {
  const { token, isAuthenticated, mustChangePassword } = useAuth();
  const [socket, setSocket] = useState(null);
  const socketRef = useRef(null);

  useEffect(() => {
    // Always tear down any previous connection first — this effect
    // re-runs on every token change, so a socket authenticated with a
    // stale token never lingers alongside a new one.
    if (socketRef.current) {
      socketRef.current.disconnect();
      socketRef.current = null;
      setSocket(null);
    }

    // The limited "set your password" token can't open a socket.
    if (!isAuthenticated || !token || mustChangePassword) {
      return undefined;
    }

    const nextSocket = io(SOCKET_URL, {
      auth: { token },
      transports: ['websocket', 'polling']
    });

    socketRef.current = nextSocket;
    setSocket(nextSocket);

    return () => {
      nextSocket.disconnect();
      if (socketRef.current === nextSocket) {
        socketRef.current = null;
      }
    };
  }, [token, isAuthenticated, mustChangePassword]);

  return <SocketContext.Provider value={socket}>{children}</SocketContext.Provider>;
};

export function useSocket() {
  return useContext(SocketContext);
}

export default SocketContext;