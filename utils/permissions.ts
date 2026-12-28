import { useState, useEffect } from 'react';
import { supabase } from '../supabaseClient';

export type UserRole = 'admin' | 'staff' | 'read-only' | 'counter';

export interface ActiveUserSession {
  id: string;
  username: string;
  role: UserRole;
  is_authenticated: boolean;
  staff_code?: string;
  can_edit_bills: boolean;
  can_edit_stock: boolean;
  can_authorize_nongst: boolean;
  can_export_data: boolean;
  allowed_modules: string[];
}

export const COUNTER_MODE_MODULES = ['sales-bill', 'advance'];

export const ALL_SYSTEM_MODULES = [
  'sales-bill',
  'all-sales',
  'layaway',
  'advance',
  'urd',
  'gold-exchange',
  'inventory',
  'customers',
  'parties',
  'girvi',
  'deposits',
  'balance-sheet',
  'auditor',
  'users',
  'settings'
];

const USER_STORAGE_KEY = 'user';
const ROLE_OVERRIDES_KEY = 'mayakka_user_permissions_v2';
export const AUTH_CHANGE_EVENT = 'mayakka-auth-updated';

export const COUNTER_GUEST_SESSION: ActiveUserSession = {
  id: 'staff-counter',
  username: 'Counter Billing',
  role: 'counter',
  is_authenticated: false,
  staff_code: 'STF01',
  can_edit_bills: false,
  can_edit_stock: false,
  can_authorize_nongst: true,
  can_export_data: false,
  allowed_modules: COUNTER_MODE_MODULES
};

export const saveUserPermissionBackup = (
  username: string,
  backup: {
    allowed_modules?: string[];
    can_export_data?: boolean;
    can_edit_bills?: boolean;
    can_edit_stock?: boolean;
    can_authorize_nongst?: boolean;
    role?: string;
  }
) => {
  try {
    const clean = username.trim().toLowerCase();
    const raw = localStorage.getItem(ROLE_OVERRIDES_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[clean] = { ...(map[clean] || {}), ...backup };
    localStorage.setItem(ROLE_OVERRIDES_KEY, JSON.stringify(map));
  } catch {}
};

export const getUserPermissionBackup = (username: string): any | null => {
  try {
    const clean = (username || '').trim().toLowerCase();
    const raw = localStorage.getItem(ROLE_OVERRIDES_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw);
    return map[clean] || null;
  } catch {
    return null;
  }
};

export const parseModulesList = (raw: any, role: string, username?: string): string[] => {
  if (role === 'admin') return ALL_SYSTEM_MODULES;
  if (role === 'counter') return COUNTER_MODE_MODULES;

  if (Array.isArray(raw) && raw.length > 0) {
    return raw;
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {}
  }

  if (username) {
    const backup = getUserPermissionBackup(username);
    if (backup && Array.isArray(backup.allowed_modules) && backup.allowed_modules.length > 0) {
      return backup.allowed_modules;
    }
  }

  if (role === 'read-only') {
    return ['all-sales', 'inventory', 'customers'];
  }
  return ['sales-bill', 'advance'];
};

export const readActiveSession = (): ActiveUserSession => {
  try {
    const raw = localStorage.getItem(USER_STORAGE_KEY);
    if (!raw) return COUNTER_GUEST_SESSION;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.username || parsed.role === 'counter' || parsed.is_authenticated === false) {
      return COUNTER_GUEST_SESSION;
    }

    const role: UserRole =
      parsed.role === 'admin'
        ? 'admin'
        : parsed.role === 'read-only'
        ? 'read-only'
        : 'staff';

    const backup = getUserPermissionBackup(parsed.username);
    const isAdmin = role === 'admin';
    const isReadOnly = role === 'read-only';

    const allowed = parseModulesList(parsed.allowed_modules, role, parsed.username);

    return {
      id: String(parsed.id || 'staff'),
      username: String(parsed.username),
      role,
      is_authenticated: true,
      staff_code: parsed.staff_code || '',
      can_edit_bills: isAdmin ? true : isReadOnly ? false : Boolean(parsed.can_edit_bills ?? backup?.can_edit_bills ?? false),
      can_edit_stock: isAdmin ? true : isReadOnly ? false : Boolean(parsed.can_edit_stock ?? backup?.can_edit_stock ?? false),
      can_authorize_nongst: isAdmin ? true : isReadOnly ? false : Boolean(parsed.can_authorize_nongst ?? backup?.can_authorize_nongst ?? false),
      can_export_data: isAdmin ? true : isReadOnly ? false : Boolean(parsed.can_export_data ?? backup?.can_export_data ?? false),
      allowed_modules: allowed
    };
  } catch {
    return COUNTER_GUEST_SESSION;
  }
};

export const writeActiveSession = (session: ActiveUserSession | null) => {
  try {
    if (!session || !session.is_authenticated || session.role === 'counter') {
      localStorage.removeItem(USER_STORAGE_KEY);
    } else {
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(session));
    }
  } catch {}
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AUTH_CHANGE_EVENT));
  }
};

export const refreshSessionFromDB = async (): Promise<ActiveUserSession> => {
  const current = readActiveSession();
  if (!current.is_authenticated || current.role === 'counter') {
    return COUNTER_GUEST_SESSION;
  }
  try {
    const { data: dbUser, error } = await supabase
      .from('users')
      .select('*')
      .eq('username', current.username.trim().toLowerCase())
      .maybeSingle();

    if (!error && dbUser) {
      const role: UserRole =
        dbUser.role === 'admin' ? 'admin' : dbUser.role === 'read-only' ? 'read-only' : 'staff';
      const isAdmin = role === 'admin';
      const isReadOnly = role === 'read-only';
      const backup = getUserPermissionBackup(dbUser.username);
      const allowed = parseModulesList(dbUser.allowed_modules, role, dbUser.username);

      const refreshed: ActiveUserSession = {
        id: String(dbUser.id),
        username: dbUser.username,
        role,
        is_authenticated: true,
        staff_code: dbUser.staff_code || '',
        can_edit_bills: isAdmin ? true : isReadOnly ? false : Boolean(dbUser.can_edit_bills),
        can_edit_stock: isAdmin ? true : isReadOnly ? false : Boolean(dbUser.can_edit_stock),
        can_authorize_nongst: isAdmin ? true : isReadOnly ? false : Boolean(dbUser.can_authorize_nongst),
        can_export_data: isAdmin
          ? true
          : isReadOnly
          ? false
          : dbUser.can_export_data !== undefined && dbUser.can_export_data !== null
          ? Boolean(dbUser.can_export_data)
          : Boolean(backup?.can_export_data ?? false),
        allowed_modules: allowed
      };
      writeActiveSession(refreshed);
      return refreshed;
    }
  } catch {}
  return current;
};

export const canUserAccessModule = (mod: string, session: ActiveUserSession): boolean => {
  if (!ALL_SYSTEM_MODULES.includes(mod)) return false;
  if (!session.is_authenticated || session.role === 'counter') {
    return COUNTER_MODE_MODULES.includes(mod);
  }
  if (session.role === 'admin') return true;
  if (mod === 'users') return false;
  if (mod === 'gold-exchange') {
    return session.allowed_modules.includes('urd') || session.allowed_modules.includes('gold-exchange');
  }
  return session.allowed_modules.includes(mod);
};

export const usePermissions = () => {
  const [session, setSession] = useState<ActiveUserSession>(() => readActiveSession());

  useEffect(() => {
    const sync = () => setSession(readActiveSession());
    window.addEventListener(AUTH_CHANGE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(AUTH_CHANGE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const isAdmin = session.is_authenticated && session.role === 'admin';
  const isReadOnly = session.is_authenticated && session.role === 'read-only';
  const isCounterMode = !session.is_authenticated || session.role === 'counter';

  return {
    session,
    isAdmin,
    isReadOnly,
    isCounterMode,
    canWrite: !isReadOnly,
    canEditBills: isAdmin || (session.is_authenticated && !isReadOnly && session.can_edit_bills),
    canEditStock: isAdmin || (session.is_authenticated && !isReadOnly && session.can_edit_stock),
    canAuthorizeNonGst: isAdmin || isCounterMode || (!isReadOnly && session.can_authorize_nongst),
    canExportData: isAdmin || (session.is_authenticated && !isReadOnly && session.can_export_data),
    canAccessModule: (mod: string) => canUserAccessModule(mod, session)
  };
};
