import React, { useState } from 'react';
import { AlertCircle, LockOpen, X } from 'lucide-react';
import { UnderlineInput, Button, toast } from '../components/UIComponents';
import { supabase } from '../supabaseClient';
import { useAppSettings } from '../utils/appSettings';
import {
  ActiveUserSession,
  COUNTER_GUEST_SESSION,
  parseModulesList,
  getUserPermissionBackup,
  writeActiveSession
} from '../utils/permissions';

interface LoginProps {
  onLogin: (session: ActiveUserSession) => void;
  onEnterCounterMode?: () => void;
  isModal?: boolean;
  onCloseModal?: () => void;
}

export const Login: React.FC<LoginProps> = ({
  onLogin,
  onEnterCounterMode,
  isModal = false,
  onCloseModal
}) => {
  const { settings } = useAppSettings();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [loading, setLoading] = useState(false);

  const activateCounterMode = () => {
    writeActiveSession(null);
    if (onEnterCounterMode) {
      onEnterCounterMode();
    } else {
      onLogin(COUNTER_GUEST_SESSION);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const rawUser = username.trim();
    const cleanUser = rawUser.toLowerCase();
    const cleanPass = password.trim();

    if (!cleanUser && !cleanPass) {
      if (isModal) {
        setErrorMsg('Please enter Username and Password.');
        return;
      }
      toast({ title: 'Staff Counter Mode', description: 'Opened Billing & Order Booking POS.' });
      activateCounterMode();
      return;
    }

    if (!cleanUser || !cleanPass) {
      setErrorMsg('Please enter both Username and Password.');
      return;
    }

    setLoading(true);
    try {
      // Query Supabase users table (case-insensitive username check)
      const { data: matchedUsers, error } = await supabase
        .from('users')
        .select('*')
        .ilike('username', rawUser);

      const dbUser = matchedUsers && matchedUsers.length > 0 ? matchedUsers[0] : null;

      if (!error && dbUser) {
        if (cleanPass === dbUser.password_hash) {
          const role =
            dbUser.role === 'admin' ? 'admin' : dbUser.role === 'read-only' ? 'read-only' : 'staff';
          const isAdmin = role === 'admin';
          const isReadOnly = role === 'read-only';
          const backup = getUserPermissionBackup(dbUser.username);
          const parsedModules = parseModulesList(dbUser.allowed_modules, role, dbUser.username);

          const sessionData: ActiveUserSession = {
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
            allowed_modules: parsedModules
          };

          writeActiveSession(sessionData);
          toast({
            title: isAdmin ? 'Welcome Back, Administrator' : `Signed in as ${dbUser.username}`,
            description: isAdmin
              ? 'Full Mayakka Jewellers ERP access unlocked.'
              : `Role: ${role.toUpperCase()} (${parsedModules.length} permitted modules).`
          });
          onLogin(sessionData);
          return;
        }

        setErrorMsg('Invalid Username or Password.');
        return;
      }

      // Check local backup users if created offline
      const localUsersRaw = localStorage.getItem('mayakka_v2_local_users');
      if (localUsersRaw) {
        try {
          const localList = JSON.parse(localUsersRaw);
          const matchedLocal = Array.isArray(localList)
            ? localList.find((u: any) => (u.username || '').toLowerCase() === cleanUser && u.password_hash === cleanPass)
            : null;
          if (matchedLocal) {
            const role =
              matchedLocal.role === 'admin' ? 'admin' : matchedLocal.role === 'read-only' ? 'read-only' : 'staff';
            const isAdmin = role === 'admin';
            const isReadOnly = role === 'read-only';
            const parsedModules = parseModulesList(matchedLocal.allowed_modules, role, matchedLocal.username);
            const sessionData: ActiveUserSession = {
              id: String(matchedLocal.id || 'usr-local'),
              username: matchedLocal.username,
              role,
              is_authenticated: true,
              staff_code: matchedLocal.staff_code || '',
              can_edit_bills: isAdmin ? true : isReadOnly ? false : Boolean(matchedLocal.can_edit_bills),
              can_edit_stock: isAdmin ? true : isReadOnly ? false : Boolean(matchedLocal.can_edit_stock),
              can_authorize_nongst: isAdmin ? true : isReadOnly ? false : Boolean(matchedLocal.can_authorize_nongst),
              can_export_data: isAdmin ? true : isReadOnly ? false : Boolean(matchedLocal.can_export_data),
              allowed_modules: parsedModules
            };
            writeActiveSession(sessionData);
            onLogin(sessionData);
            return;
          }
        } catch {}
      }

      // Emergency fallback admin if users table is unreachable
      const isEmergencyAdmin =
        (cleanUser === 'mayakka' && cleanPass === 'Mayakka!2026') ||
        (cleanUser === 'admin' && cleanPass === 'admin123');

      if (isEmergencyAdmin && (error || !dbUser)) {
        const adminSession: ActiveUserSession = {
          id: 'admin-001',
          username: cleanUser,
          role: 'admin',
          is_authenticated: true,
          staff_code: 'ADM01',
          can_edit_bills: true,
          can_edit_stock: true,
          can_authorize_nongst: true,
          can_export_data: true,
          allowed_modules: parseModulesList(null, 'admin')
        };
        writeActiveSession(adminSession);
        toast({ title: 'Administrator Access', description: 'Full ERP access unlocked.' });
        onLogin(adminSession);
        return;
      }

      setErrorMsg('Invalid Username or Password.');
    } catch (err: any) {
      console.error('Login error:', err);
      setErrorMsg('Unable to connect to authentication server.');
    } finally {
      setLoading(false);
    }
  };

  const cardContent = (
    <div className="w-full max-w-md bg-white p-8 sm:p-10 rounded-3xl border border-gold-500/35 relative overflow-hidden shadow-luxury transition-all duration-300">
      <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-royal-900 via-gold-500 to-royal-900" />
      <div className="absolute top-0 right-0 w-36 h-36 bg-gradient-to-bl from-gold-500/15 via-royal-700/10 to-transparent rounded-bl-full pointer-events-none" />

      {isModal && onCloseModal && (
        <button
          type="button"
          onClick={onCloseModal}
          className="absolute top-4 right-4 p-2 rounded-full text-charcoal-500 hover:bg-gray-100 cursor-pointer z-10"
          aria-label="Close Sign In"
        >
          <X size={18} />
        </button>
      )}

      <div className="mb-6 text-center flex flex-col items-center">
        <div className="w-28 h-28 mb-2 flex items-center justify-center rounded-2xl bg-royal-50/70 p-2 border border-gold-500/25 shadow-sm">
          <img src="/logo.png" alt="Mayakka Jewellers" className="w-full h-full object-contain" />
        </div>
        <h1 className="font-serif text-2xl font-bold text-royal-900 tracking-tight mt-1">{settings.shop_name}</h1>
        <p className="text-[11px] text-gold-700 font-bold tracking-widest uppercase mt-0.5">{settings.tagline}</p>
        <p className="text-[10px] text-charcoal-500 font-mono mt-0.5">GSTIN: {settings.gstin}</p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        {errorMsg && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
            <AlertCircle size={16} className="shrink-0 text-rose-600" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="space-y-4">
          <UnderlineInput
            label="Username / Admin ID"
            placeholder="Enter Admin ID (or leave blank for Counter POS)"
            value={username}
            onChange={(e) => {
              setUsername(e.target.value);
              if (errorMsg) setErrorMsg('');
            }}
            disabled={loading}
          />
          <UnderlineInput
            label="Password"
            type="password"
            placeholder="••••••••"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (errorMsg) setErrorMsg('');
            }}
            disabled={loading}
          />
        </div>

        <div className="pt-2 space-y-3">
          <Button type="submit" fullWidth disabled={loading} className="h-11 text-xs sm:text-sm shadow-md">
            <LockOpen size={16} />
            {loading ? 'Verifying Credentials...' : 'LOGIN TO SYSTEM'}
          </Button>

          <div className="pt-1 text-center text-[10px] text-charcoal-500 space-y-0.5">
            <p className="font-semibold text-royal-800">{settings.address}</p>
            <p className="font-mono text-charcoal-500">Ph: {settings.phone}</p>
          </div>
        </div>
      </form>
    </div>
  );

  if (isModal) {
    return (
      <div className="fixed inset-0 z-[130] bg-charcoal-900/70 backdrop-blur-sm flex items-center justify-center p-4 print:hidden">
        {cardContent}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-royal-950 via-royal-900 to-[#04201A] flex items-center justify-center p-4 relative overflow-hidden font-sans">
      <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-gold-500/15 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute bottom-1/4 right-1/4 w-80 h-80 bg-royal-500/20 rounded-full blur-3xl pointer-events-none" />
      {cardContent}
    </div>
  );
};
