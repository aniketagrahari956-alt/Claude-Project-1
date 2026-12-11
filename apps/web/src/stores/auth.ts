'use client';
import { create } from 'zustand';
import { get, post } from '@/lib/api';
import type { OrgSummary, User } from '@/lib/types';

interface AuthState {
  user: User | null;
  organizations: OrgSummary[];
  status: 'unknown' | 'authenticated' | 'anonymous';
  load: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  register: (input: { email: string; name: string; password: string; organizationName?: string }) => Promise<void>;
  logout: () => Promise<void>;
}

export const useAuth = create<AuthState>((set, getState) => ({
  user: null,
  organizations: [],
  status: 'unknown',
  async load() {
    try {
      const me = await get<{ user: User; organizations: OrgSummary[] }>('/auth/me');
      set({ user: me.user, organizations: me.organizations, status: 'authenticated' });
    } catch {
      set({ user: null, organizations: [], status: 'anonymous' });
    }
  },
  async login(email, password) {
    await post('/auth/login', { email, password });
    await getState().load();
  },
  async register(input) {
    await post('/auth/register', input);
    await getState().load();
  },
  async logout() {
    await post('/auth/logout').catch(() => undefined);
    set({ user: null, organizations: [], status: 'anonymous' });
  },
}));
