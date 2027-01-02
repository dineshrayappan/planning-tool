import React, { createContext, useContext, useEffect, useState } from 'react';
import { api } from '../api';

export interface UserInfo {
  id: string;
  name: string;
  email: string;
  role: 'Admin' | 'PPC Manager' | 'Planner' | 'Supervisor' | 'IE';
  factoryId?: string;
}

interface AuthContextValue {
  user: UserInfo | null;
  token: string | null;
  selectedFactoryId: string;
  setSelectedFactoryId: (id: string) => void;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  loading: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserInfo | null>(() => {
    try {
      const raw = localStorage.getItem('spt_user');
      return raw ? JSON.parse(raw) : null;
    } catch {
      localStorage.removeItem('spt_user');
      return null;
    }
  });
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('spt_token'));
  const [selectedFactoryId, setSelectedFactoryId] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);

  useEffect(() => {
    if (token && !user) {
      setLoading(true);
      api
        .get('/auth/me')
        .then((res) => {
          setUser(res.data);
          localStorage.setItem('spt_user', JSON.stringify(res.data));
        })
        .catch(() => {
          setToken(null);
          localStorage.removeItem('spt_token');
        })
        .finally(() => setLoading(false));
    }
  }, [token, user]);

  const login = async (email: string, password: string) => {
    const res = await api.post('/auth/login', { email, password });
    localStorage.setItem('spt_token', res.data.token);
    localStorage.setItem('spt_user', JSON.stringify(res.data.user));
    setToken(res.data.token);
    setUser(res.data.user);
  };

  const logout = () => {
    localStorage.removeItem('spt_token');
    localStorage.removeItem('spt_user');
    setToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{ user, token, selectedFactoryId, setSelectedFactoryId, login, logout, loading }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
