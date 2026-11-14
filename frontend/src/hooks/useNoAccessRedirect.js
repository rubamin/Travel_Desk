import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';

/**
 * Pages that load one request (view, history, quotations, tickets):
 * when the backend answers 403 ("you do not have permission to view
 * this request") the person is sent to the Dashboard instead of being
 * left on an error page.
 *
 *   const redirectIfNoAccess = useNoAccessRedirect();
 *   ...catch (err) { if (redirectIfNoAccess(err)) return; setError(...); }
 *
 * @returns {(err: any) => boolean} true when it redirected
 */
export default function useNoAccessRedirect() {
  const navigate = useNavigate();
  return useCallback((err) => {
    const status = err?.response?.status;
    // "Set your password first" is handled by services/api.js.
    if (status === 403 && err.response.data?.code !== 'PASSWORD_CHANGE_REQUIRED') {
      navigate('/', { replace: true });
      return true;
    }
    return false;
  }, [navigate]);
}
