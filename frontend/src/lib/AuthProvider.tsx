import { useState, useEffect, useRef, useCallback, useMemo, type ReactNode } from 'react';
import axios from 'axios';
import { toast } from '../hooks/useToast';
import { AuthContext, type AuthContextType } from './auth';

const API_URL = '/api';

// Token refresh state: promise-based queue so parallel 401s share one refresh
let isRefreshing = false;
let refreshPromise: Promise<string> | null = null;

// Configure axios interceptor for automatic token refresh
axios.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    // Extract the URL path from the request (handle both relative and absolute URLs)
    const requestPath = originalRequest?.url || '';
    const isRefreshEndpoint = requestPath.includes('/auth/refresh');
    const isLoginEndpoint = requestPath.includes('/auth/login');
    const isLogoutEndpoint = requestPath.includes('/auth/logout');

    if (
      error.response?.status !== 401 ||
      !originalRequest ||
      originalRequest._retry ||
      isRefreshEndpoint ||
      isLoginEndpoint ||
      isLogoutEndpoint
    ) {
      return Promise.reject(error);
    }

    originalRequest._retry = true;

    // If a refresh is already in progress, wait for it and retry with the new token
    if (isRefreshing && refreshPromise) {
      const newToken = await refreshPromise;
      originalRequest.headers['Authorization'] = `Bearer ${newToken}`;
      return axios(originalRequest);
    }

    isRefreshing = true;
    refreshPromise = axios
      .post(`${API_URL}/auth/refresh`)
      .then((response) => {
        const { accessToken } = response.data;

        // Keep axios default header in sync so subsequent requests don't hit 401 again!
        axios.defaults.headers.common['Authorization'] = `Bearer ${accessToken}`;

        // Update token in memory
        if (window.authState) {
          window.authState.setAccessToken(accessToken);
        }

        return accessToken as string;
      })
      .catch((refreshError) => {
        // Refresh failed - logout user
        if (window.authState) {
          window.authState.handleLogout();
        }
        throw refreshError;
      })
      .finally(() => {
        isRefreshing = false;
        refreshPromise = null;
      });

    try {
      const newToken = await refreshPromise;
      originalRequest.headers['Authorization'] = `Bearer ${newToken}`;
      return axios(originalRequest);
    } catch (refreshError) {
      return Promise.reject(refreshError);
    }
  }
);

// Global auth state reference for interceptor
declare global {
  interface Window {
    authState?: {
      setAccessToken: (token: string) => void;
      handleLogout: () => void;
    };
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<{ userId: number; role: string } | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);

  const isAuthenticated = !!accessToken && !!user;

  const login = useCallback(async (username: string, password: string) => {
    try {
      const response = await axios.post(`${API_URL}/auth/login`, {
        username,
        password,
      });

      const { accessToken: token } = response.data;

      // Decode JWT payload to get user info
      const payload = JSON.parse(atob(token.split('.')[1]));

      setAccessToken(token);
      setUser({
        userId: payload.userId,
        role: payload.role,
      });

      axios.defaults.headers.common['Authorization'] = `Bearer ${token}`;
      localStorage.setItem('sessionStart', Date.now().toString());
    } catch (error) {
      console.error('Login failed:', error);
      throw error;
    }
  }, []);

  const handleLogout = useCallback(() => {
    setAccessToken(null);
    setUser(null);
    delete axios.defaults.headers.common['Authorization'];
    localStorage.removeItem('sessionStart');
  }, []);

  const logout = useCallback(async () => {
    try {
      if (accessToken) {
        await axios.post(
          `${API_URL}/auth/logout`,
          {},
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
      }
    } catch (error) {
      console.error('Logout request failed:', error);
    } finally {
      handleLogout();
    }
  }, [accessToken, handleLogout]);

  // Restore session on mount
  useEffect(() => {
    const restoreSession = async () => {
      try {
        const response = await axios.post(`${API_URL}/auth/refresh`);
        const { accessToken: token } = response.data;
        const payload = JSON.parse(atob(token.split('.')[1]));

        setAccessToken(token);
        setUser({
          userId: payload.userId,
          role: payload.role,
        });
        axios.defaults.headers.common['Authorization'] = `Bearer ${token}`;
      } catch {
        // No valid session - stay logged out
      }
    };

    restoreSession();
  }, []);

  // Setup global auth state reference for interceptor
  useEffect(() => {
    window.authState = {
      setAccessToken,
      handleLogout,
    };

    return () => {
      delete window.authState;
    };
  }, [handleLogout]);

  // Session expiry warning (check every hour)
  const sessionWarningShown = useRef(false);
  useEffect(() => {
    if (!isAuthenticated) {
      sessionWarningShown.current = false;
      return;
    }

    const SESSION_MAX_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
    const WARNING_THRESHOLD_MS = 24 * 60 * 60 * 1000; // 1 day before expiry

    const checkSessionExpiry = () => {
      const sessionStart = localStorage.getItem('sessionStart');
      if (!sessionStart) return;

      const elapsed = Date.now() - parseInt(sessionStart, 10);
      const remaining = SESSION_MAX_MS - elapsed;

      if (remaining <= 0) {
        toast.warning('Sitzung abgelaufen. Bitte erneut anmelden.');
        handleLogout();
      } else if (remaining <= WARNING_THRESHOLD_MS && !sessionWarningShown.current) {
        sessionWarningShown.current = true;
        const hoursLeft = Math.round(remaining / (60 * 60 * 1000));
        toast.warning(`Sitzung läuft in ${hoursLeft}h ab. Bitte erneut anmelden.`);
      }
    };

    checkSessionExpiry();
    const interval = setInterval(checkSessionExpiry, 60 * 60 * 1000);
    return () => clearInterval(interval);
  }, [isAuthenticated, handleLogout]);

  const value = useMemo<AuthContextType>(
    () => ({
      user,
      accessToken,
      isAuthenticated,
      login,
      logout,
    }),
    [user, accessToken, isAuthenticated, login, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
