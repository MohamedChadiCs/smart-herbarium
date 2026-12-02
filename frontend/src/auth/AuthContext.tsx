import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Permission, RoleCode } from '@herbarium/shared';
import { api, refreshAccessToken, setAccessToken } from '../api/client';

export interface LabLocation {
  address?: string | null;
  city?: string | null;
  country?: string | null;
  building?: string | null;
  room?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

export interface UserHerbarium {
  id: string;
  name: string;
  code: string;
  accessionPrefix: string;
  institution: string;
  location: LabLocation | null;
}

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  institutionId: string | null;
  roles: RoleCode[];
  permissions: Permission[];
  herbariumIds: string[];
  herbaria: UserHerbarium[];
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  hasPermission: (perm: Permission) => boolean;
  hasAnyPermission: (...perms: Permission[]) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  const loadMe = useCallback(async () => {
    const res = await api.get<{ data: AuthUser }>('/auth/me');
    setUser(res.data);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const token = await refreshAccessToken();
        if (token && active) {
          await loadMe();
        }
      } catch {
        setAccessToken(null);
        if (active) setUser(null);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadMe]);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await api.post<{ data: { accessToken: string } }>(
        '/auth/login',
        { email, password },
        undefined,
        false,
      );
      setAccessToken(res.data.accessToken);
      await loadMe();
    },
    [loadMe],
  );

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout', undefined, undefined, false);
    } finally {
      setAccessToken(null);
      setUser(null);
    }
  }, []);

  const hasPermission = useCallback(
    (perm: Permission) => Boolean(user?.permissions.includes(perm)),
    [user],
  );

  const hasAnyPermission = useCallback(
    (...perms: Permission[]) => perms.some((p) => Boolean(user?.permissions.includes(p))),
    [user],
  );

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, hasPermission, hasAnyPermission }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
