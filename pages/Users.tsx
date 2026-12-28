'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  UserCog,
  Plus,
  Edit2,
  Trash2,
  Shield,
  ShieldCheck,
  ShieldAlert,
  Lock,
  Unlock,
  KeyRound,
  Phone,
  Search,
  RefreshCw,
  X,
  Save,
  CheckCircle2,
  UserCheck
} from 'lucide-react';
import { Button, Input, Select, Card, toast } from '../components/UIComponents';
import { supabase } from '../supabaseClient';
import {
  saveUserPermissionBackup,
  getUserPermissionBackup,
  refreshSessionFromDB
} from '../utils/permissions';

export const ALL_ERP_MODULES = [
  { id: 'sales-bill', label: 'Sales Bill (POS)' },
  { id: 'all-sales', label: 'All Sales' },
  { id: 'layaway', label: 'Layaway' },
  { id: 'advance', label: 'Order Booking' },
  { id: 'urd', label: 'URD (Old Gold)' },
  { id: 'inventory', label: 'Inventory & Barcodes' },
  { id: 'customers', label: 'Customers' },
  { id: 'parties', label: 'Parties / Suppliers' },
  { id: 'girvi', label: 'Girvi (Gold Loan)' },
  { id: 'deposits', label: 'Customer Savings' },
  { id: 'balance-sheet', label: 'Balance Sheet & Day Book' },
  { id: 'auditor', label: 'Auditor Export' },
  { id: 'settings', label: 'Settings' },
  { id: 'users', label: 'User Management' }
];

interface UserRecord {
  id: string;
  username: string;
  password_hash: string;
  role: 'admin' | 'staff' | 'read-only';
  staff_code?: string;
  phone?: string;
  can_edit_bills: boolean;
  can_edit_stock: boolean;
  can_authorize_nongst: boolean;
  can_export_data?: boolean;
  allowed_modules?: string | null;
  is_2fa_enabled?: boolean;
  created_at?: string;
}

const parseAllowedModules = (raw?: string | null, role?: string, username?: string): string[] => {
  if (role === 'admin') return ALL_ERP_MODULES.map(m => m.id);
  if (raw) {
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
  if (role === 'read-only') return ['all-sales', 'inventory', 'customers'];
  return ['sales-bill', 'advance'];
};

const initialUserForm = {
  username: '',
  password_hash: '',
  role: 'staff' as 'admin' | 'staff' | 'read-only',
  staff_code: '',
  phone: '',
  can_edit_bills: false,
  can_edit_stock: false,
  can_authorize_nongst: false,
  can_export_data: false,
  allowed_modules: ['sales-bill'] as string[],
  is_2fa_enabled: false
};

export const Users: React.FC = () => {
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserRecord | null>(null);
  const [formData, setFormData] = useState(initialUserForm);
  const [saving, setSaving] = useState(false);

  const fetchUsers = async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('users')
        .select('*')
        .order('created_at', { ascending: true });

      if (error) throw error;
      setUsers((data || []) as UserRecord[]);
    } catch (error: any) {
      console.error('Error fetching users:', error);
      toast({
        title: 'Error Loading Users',
        description: error.message || 'Unable to load user directory from database.',
        variant: 'destructive'
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchUsers();
  }, []);

  const filteredUsers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      u =>
        (u.username || '').toLowerCase().includes(q) ||
        (u.staff_code || '').toLowerCase().includes(q) ||
        (u.role || '').toLowerCase().includes(q) ||
        (u.phone || '').toLowerCase().includes(q)
    );
  }, [users, searchTerm]);

  const stats = useMemo(() => {
    const total = users.length;
    const admins = users.filter(u => u.role === 'admin').length;
    const staff = users.filter(u => u.role === 'staff').length;
    const twoFa = users.filter(u => u.is_2fa_enabled).length;
    return { total, admins, staff, twoFa };
  }, [users]);

  const handleOpenCreate = () => {
    setEditingUser(null);
    const nextCode = `STF${String(users.length + 1).padStart(2, '0')}`;
    setFormData({ ...initialUserForm, staff_code: nextCode });
    setIsModalOpen(true);
  };

  const handleOpenEdit = (user: UserRecord) => {
    setEditingUser(user);
    const backup = getUserPermissionBackup(user.username);
    const isAdmin = user.role === 'admin';
    const isReadOnly = user.role === 'read-only';
    setFormData({
      username: user.username || '',
      password_hash: user.password_hash || '',
      role: user.role || 'staff',
      staff_code: user.staff_code || '',
      phone: user.phone || '',
      can_edit_bills: isAdmin ? true : isReadOnly ? false : !!(user.can_edit_bills ?? backup?.can_edit_bills),
      can_edit_stock: isAdmin ? true : isReadOnly ? false : !!(user.can_edit_stock ?? backup?.can_edit_stock),
      can_authorize_nongst: isAdmin ? true : isReadOnly ? false : !!(user.can_authorize_nongst ?? backup?.can_authorize_nongst),
      can_export_data: isAdmin
        ? true
        : isReadOnly
        ? false
        : user.can_export_data !== undefined && user.can_export_data !== null
        ? Boolean(user.can_export_data)
        : Boolean(backup?.can_export_data ?? false),
      allowed_modules: parseAllowedModules(user.allowed_modules, user.role, user.username),
      is_2fa_enabled: !!user.is_2fa_enabled
    });
    setIsModalOpen(true);
  };

  const handleRoleChange = (role: 'admin' | 'staff' | 'read-only') => {
    if (role === 'admin') {
      setFormData(prev => ({
        ...prev,
        role,
        can_edit_bills: true,
        can_edit_stock: true,
        can_authorize_nongst: true,
        can_export_data: true,
        allowed_modules: ALL_ERP_MODULES.map(m => m.id)
      }));
    } else if (role === 'read-only') {
      setFormData(prev => ({
        ...prev,
        role,
        can_edit_bills: false,
        can_edit_stock: false,
        can_authorize_nongst: false,
        can_export_data: false,
        allowed_modules: ['all-sales', 'inventory', 'customers']
      }));
    } else {
      setFormData(prev => ({
        ...prev,
        role,
        allowed_modules: prev.allowed_modules.length > 0 ? prev.allowed_modules.filter(m => m !== 'users') : ['sales-bill']
      }));
    }
  };

  const toggleModulePermission = (modId: string) => {
    setFormData(prev => {
      const exists = prev.allowed_modules.includes(modId);
      const next = exists ? prev.allowed_modules.filter(m => m !== modId) : [...prev.allowed_modules, modId];
      return { ...prev, allowed_modules: next.length > 0 ? next : ['sales-bill'] };
    });
  };

  const handleSave = async () => {
    const cleanUsername = formData.username.trim().toLowerCase();
    const cleanPassword = formData.password_hash.trim();

    if (!cleanUsername || !cleanPassword) {
      toast({
        title: 'Validation Error',
        description: 'Username and Password are required.',
        variant: 'destructive'
      });
      return;
    }

    setSaving(true);
    try {
      const effectiveModules =
        formData.role === 'admin'
          ? ALL_ERP_MODULES.map(m => m.id)
          : formData.allowed_modules.filter(m => m !== 'users');

      const isAdmin = formData.role === 'admin';
      const isReadOnly = formData.role === 'read-only';

      const payload: any = {
        username: cleanUsername,
        password_hash: cleanPassword,
        role: formData.role,
        staff_code: formData.staff_code.trim().toUpperCase() || null,
        phone: formData.phone.trim() || null,
        can_edit_bills: isAdmin ? true : isReadOnly ? false : formData.can_edit_bills,
        can_edit_stock: isAdmin ? true : isReadOnly ? false : formData.can_edit_stock,
        can_authorize_nongst: isAdmin ? true : isReadOnly ? false : formData.can_authorize_nongst,
        can_export_data: isAdmin ? true : isReadOnly ? false : formData.can_export_data,
        allowed_modules: JSON.stringify(effectiveModules),
        is_2fa_enabled: formData.is_2fa_enabled
      };

      // Always store permission backup so restrictions work even if legacy DB lacks allowed_modules column
      saveUserPermissionBackup(cleanUsername, {
        role: formData.role,
        allowed_modules: effectiveModules,
        can_edit_bills: payload.can_edit_bills,
        can_edit_stock: payload.can_edit_stock,
        can_authorize_nongst: payload.can_authorize_nongst,
        can_export_data: payload.can_export_data
      });

      const attemptSave = async (dataToWrite: any) => {
        if (editingUser) {
          return await supabase.from('users').update(dataToWrite).eq('id', editingUser.id);
        }
        const newId = `usr-${Date.now().toString(36)}`;
        return await supabase.from('users').insert([{ id: newId, ...dataToWrite }]);
      };

      let { error } = await attemptSave(payload);
      // Graceful fallback if allowed_modules / can_export_data columns aren't migrated yet
      if (error && (error.message?.includes('allowed_modules') || error.message?.includes('can_export_data'))) {
        const { allowed_modules: _am, can_export_data: _ce, ...legacyPayload } = payload;
        const retry = await attemptSave(legacyPayload);
        error = retry.error;
      }
      if (error) throw error;

      await refreshSessionFromDB();

      toast({
        title: editingUser ? 'Account Updated' : 'Account Created',
        description: `User "${cleanUsername}" (${formData.role}) saved with ${effectiveModules.length} module(s).`
      });

      setIsModalOpen(false);
      fetchUsers();
    } catch (error: any) {
      console.error('Error saving user:', error);
      toast({
        title: 'Save Failed',
        description: error.message || 'Could not save user account.',
        variant: 'destructive'
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (user: UserRecord) => {
    if (user.id === 'admin-001' || user.username === 'mayakka') {
      toast({
        title: 'Protected Account',
        description: 'The primary Mayakka Jewellers administrator account cannot be deleted.',
        variant: 'destructive'
      });
      return;
    }

    if (!window.confirm(`Delete user "${user.username}"? They will no longer be able to sign in.`)) return;

    try {
      const { error } = await supabase.from('users').delete().eq('id', user.id);
      if (error) throw error;
      toast({ title: 'Account Removed', description: `User "${user.username}" has been deleted.` });
      fetchUsers();
    } catch (error: any) {
      console.error('Error deleting user:', error);
      toast({
        title: 'Delete Failed',
        description: error.message || 'Unable to delete user.',
        variant: 'destructive'
      });
    }
  };

  const handleToggle2FA = async (user: UserRecord) => {
    const nextState = !user.is_2fa_enabled;
    try {
      const { error } = await supabase
        .from('users')
        .update({ is_2fa_enabled: nextState })
        .eq('id', user.id);
      if (error) throw error;
      setUsers(prev => prev.map(u => (u.id === user.id ? { ...u, is_2fa_enabled: nextState } : u)));
    } catch (error: any) {
      toast({ title: 'Update Failed', description: error.message, variant: 'destructive' });
    }
  };

  return (
    <div className="min-h-full lg:h-full flex flex-col bg-app-bg lg:overflow-hidden font-sans">
      {/* 1. HEADER */}
      <div className="bg-white border-b border-gray-200 px-4 lg:px-8 py-4 flex flex-wrap justify-between items-center gap-4 shadow-sm shrink-0">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-full bg-royal-900 text-gold-500 flex items-center justify-center shadow-md shrink-0">
            <UserCog size={20} />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-charcoal-900 tracking-tight leading-none">
              User Management &amp; Role Restrictions
            </h2>
            <p className="text-xs text-gray-500 font-medium mt-1">
              Mayakka Jewellers • Admin, Staff &amp; Read-Only Accounts and Module Permissions
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={handleOpenCreate} className="btn-gold-gradient shadow-md text-xs px-4 py-2.5">
            <Plus size={16} /> Add Staff / Admin
          </Button>
        </div>
      </div>

      {/* 2. KPI SUMMARY CARDS */}
      <div className="px-4 lg:px-8 pt-4 pb-2 grid grid-cols-2 lg:grid-cols-4 gap-3 lg:gap-5 shrink-0">
        <Card className="!p-4 border-l-4 border-l-gold-500 flex items-center justify-between shadow-sm bg-white">
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Total Accounts</p>
            <h3 className="text-2xl font-bold text-charcoal-900 mt-0.5">{stats.total}</h3>
          </div>
          <div className="w-10 h-10 bg-gold-100 rounded-full flex items-center justify-center text-gold-600">
            <UserCog size={20} />
          </div>
        </Card>

        <Card className="!p-4 border-l-4 border-l-royal-800 flex items-center justify-between shadow-sm bg-white">
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Administrators</p>
            <h3 className="text-2xl font-bold text-royal-800 mt-0.5">{stats.admins}</h3>
          </div>
          <div className="w-10 h-10 bg-royal-50 rounded-full flex items-center justify-center text-royal-800">
            <ShieldCheck size={20} />
          </div>
        </Card>

        <Card className="!p-4 border-l-4 border-l-blue-600 flex items-center justify-between shadow-sm bg-white">
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Billing Staff</p>
            <h3 className="text-2xl font-bold text-blue-700 mt-0.5">{stats.staff}</h3>
          </div>
          <div className="w-10 h-10 bg-blue-50 rounded-full flex items-center justify-center text-blue-600">
            <UserCheck size={20} />
          </div>
        </Card>

        <Card className="!p-4 border-l-4 border-l-emerald-600 flex items-center justify-between shadow-sm bg-white">
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">2FA Protected</p>
            <h3 className="text-2xl font-bold text-emerald-700 mt-0.5">{stats.twoFa}</h3>
          </div>
          <div className="w-10 h-10 bg-emerald-50 rounded-full flex items-center justify-center text-emerald-600">
            <KeyRound size={20} />
          </div>
        </Card>
      </div>

      {/* 3. SEARCH BAR */}
      <div className="px-4 lg:px-8 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shrink-0">
        <div className="relative w-full sm:w-80">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
          <input
            type="text"
            placeholder="Search username, staff code, role..."
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-4 py-2 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-gold-500 focus:ring-1 focus:ring-gold-500 shadow-sm"
          />
        </div>
        <Button variant="outline" size="sm" onClick={fetchUsers} className="bg-white self-start sm:self-auto">
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh Accounts
        </Button>
      </div>

      {/* 4. USERS TABLE & MOBILE CARDS */}
      <div className="flex-1 px-4 lg:px-8 pb-24 lg:pb-6 lg:overflow-hidden flex flex-col">
        <div className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden flex flex-col min-h-[360px] lg:min-h-0 lg:h-full">
          {/* Mobile Staff Cards (< md) */}
          <div className="md:hidden divide-y divide-gray-100 overflow-y-auto flex-1">
            {loading ? (
              <div className="py-12 text-center text-gray-400">
                <RefreshCw className="animate-spin mx-auto mb-2" size={22} />
                <span className="text-xs font-bold uppercase">Loading Accounts...</span>
              </div>
            ) : (
              filteredUsers.map(user => (
                <div key={user.id} className="p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className={`w-9 h-9 rounded-full flex items-center justify-center font-bold text-xs uppercase ${user.role === 'admin' ? 'bg-royal-900 text-gold-500' : 'bg-gold-100 text-royal-900'}`}>
                        {(user.username || 'U').slice(0, 2)}
                      </div>
                      <div>
                        <p className="font-bold text-sm text-charcoal-900">{user.username}</p>
                        <p className="text-[11px] font-mono text-gray-500">{user.staff_code || user.id} • {parseAllowedModules(user.allowed_modules, user.role, user.username).length} Modules</p>
                      </div>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${user.role === 'admin' ? 'bg-royal-900 text-gold-500' : 'bg-blue-50 text-blue-700'}`}>
                      {user.role}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-gray-100">
                    <button onClick={() => handleToggle2FA(user)} className="text-[11px] font-bold text-emerald-700">
                      2FA: {user.is_2fa_enabled ? 'ON' : 'OFF'}
                    </button>
                    <div className="flex items-center gap-2">
                      <button onClick={() => handleOpenEdit(user)} className="px-2.5 py-1 bg-blue-50 text-blue-600 rounded text-xs font-bold">
                        Edit Access
                      </button>
                      <button
                        onClick={() => handleDelete(user)}
                        disabled={user.id === 'admin-001' || user.username === 'mayakka'}
                        className="p-1.5 bg-rose-50 text-rose-500 rounded disabled:opacity-30"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Desktop Table (md+) */}
          <div className="hidden md:block overflow-auto flex-1">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead className="bg-gray-50 border-b border-gray-200 text-charcoal-700 font-bold uppercase text-[11px] tracking-wider sticky top-0 z-10">
                <tr>
                  <th className="py-3.5 px-5">User / Staff Code</th>
                  <th className="py-3.5 px-5">Role</th>
                  <th className="py-3.5 px-5">Contact Phone</th>
                  <th className="py-3.5 px-5">Permissions</th>
                  <th className="py-3.5 px-5 text-center">2FA Status</th>
                  <th className="py-3.5 px-5 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-16 text-center text-gray-400">
                      <RefreshCw className="animate-spin mx-auto mb-2" size={24} />
                      <span className="text-xs font-bold uppercase tracking-widest">Loading User Accounts...</span>
                    </td>
                  </tr>
                ) : filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-16 text-center text-gray-400 italic">
                      No user accounts found matching your search.
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map(user => (
                    <tr key={user.id} className="hover:bg-gold-50/15 transition-colors">
                      <td className="py-3.5 px-5">
                        <div className="flex items-center gap-3">
                          <div
                            className={`w-9 h-9 rounded-full flex items-center justify-center font-bold text-xs uppercase shrink-0 ${
                              user.role === 'admin'
                                ? 'bg-royal-900 text-gold-500'
                                : 'bg-gold-100 text-royal-900'
                            }`}
                          >
                            {(user.username || 'U').slice(0, 2)}
                          </div>
                          <div>
                            <p className="font-bold text-charcoal-900">{user.username}</p>
                            <p className="text-[11px] font-mono text-gray-500">{user.staff_code || user.id}</p>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-5">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                            user.role === 'admin'
                              ? 'bg-royal-900 text-gold-500 border-royal-800'
                              : user.role === 'staff'
                              ? 'bg-blue-50 text-blue-700 border-blue-200'
                              : 'bg-gray-100 text-gray-600 border-gray-200'
                          }`}
                        >
                          {user.role === 'admin' ? <ShieldCheck size={12} /> : <Shield size={12} />}
                          {user.role}
                        </span>
                      </td>

                      <td className="py-3.5 px-5 font-mono text-xs text-charcoal-700">
                        {user.phone ? (
                          <span className="inline-flex items-center gap-1.5">
                            <Phone size={12} className="text-gold-600" />
                            {user.phone}
                          </span>
                        ) : (
                          <span className="text-gray-400">-</span>
                        )}
                      </td>

                      <td className="py-3.5 px-5">
                        <div className="flex flex-wrap gap-1.5">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold border bg-royal-50 text-royal-900 border-royal-200">
                            {parseAllowedModules(user.allowed_modules, user.role, user.username).length} Modules
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                              user.can_edit_bills
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-gray-50 text-gray-400 border-gray-200 line-through'
                            }`}
                          >
                            Edit Bills
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                              user.can_edit_stock
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-gray-50 text-gray-400 border-gray-200 line-through'
                            }`}
                          >
                            Edit Stock
                          </span>
                        </div>
                      </td>

                      <td className="py-3.5 px-5 text-center">
                        <button
                          type="button"
                          onClick={() => handleToggle2FA(user)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-bold uppercase cursor-pointer border transition-colors ${
                            user.is_2fa_enabled
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                              : 'bg-gray-50 text-gray-500 border-gray-200 hover:bg-gray-100'
                          }`}
                        >
                          {user.is_2fa_enabled ? (
                            <>
                              <CheckCircle2 size={12} /> Enabled
                            </>
                          ) : (
                            <>
                              <ShieldAlert size={12} /> Off
                            </>
                          )}
                        </button>
                      </td>

                      <td className="py-3.5 px-5 text-center">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(user)}
                            className="p-1.5 hover:bg-blue-50 text-blue-600 rounded transition-colors cursor-pointer"
                            title="Edit Account"
                          >
                            <Edit2 size={16} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(user)}
                            disabled={user.id === 'admin-001' || user.username === 'mayakka'}
                            className="p-1.5 hover:bg-rose-50 text-rose-500 rounded transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                            title="Delete Account"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* 5. ADD / EDIT USER MODAL */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-charcoal-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-lg rounded-xl shadow-2xl flex flex-col max-h-[92vh] overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="bg-royal-900 text-white px-6 py-4 flex justify-between items-center shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-full bg-gold-500 text-charcoal-900 flex items-center justify-center font-bold">
                  {editingUser ? <Edit2 size={16} /> : <Plus size={18} />}
                </div>
                <h3 className="font-bold text-base uppercase tracking-wide">
                  {editingUser ? `Edit Account: ${editingUser.username}` : 'Create Staff / Admin Account'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="text-gray-300 hover:text-white transition-colors cursor-pointer"
              >
                <X size={22} />
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-4 overflow-y-auto bg-gray-50/50">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label="Username *"
                  placeholder="e.g. cashier1"
                  value={formData.username}
                  onChange={e => setFormData({ ...formData, username: e.target.value })}
                />
                <Input
                  label="Password *"
                  type="text"
                  placeholder="Enter password"
                  value={formData.password_hash}
                  onChange={e => setFormData({ ...formData, password_hash: e.target.value })}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <Select
                  label="Role"
                  value={formData.role}
                  onChange={e => handleRoleChange(e.target.value as 'admin' | 'staff' | 'read-only')}
                  options={[
                    { value: 'admin', label: 'Admin (Full Access)' },
                    { value: 'staff', label: 'Staff (Sales Bill)' },
                    { value: 'read-only', label: 'Read-Only' }
                  ]}
                />
                <Input
                  label="Staff Code"
                  placeholder="STF02"
                  isMonospaced
                  value={formData.staff_code}
                  onChange={e => setFormData({ ...formData, staff_code: e.target.value })}
                />
                <Input
                  label="Phone"
                  placeholder="99009 54791"
                  isMonospaced
                  value={formData.phone}
                  onChange={e => setFormData({ ...formData, phone: e.target.value })}
                />
              </div>

              <div className="bg-white p-4 rounded-lg border border-gray-200 space-y-3">
                <p className="text-xs font-bold uppercase tracking-wider text-royal-800 border-b border-gray-100 pb-2">
                  Allowed Software Modules (Admin Restrictions)
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {ALL_ERP_MODULES.map(mod => {
                    const checked = formData.role === 'admin' || formData.allowed_modules.includes(mod.id);
                    const disabled = formData.role === 'admin' || mod.id === 'users';
                    return (
                      <label
                        key={mod.id}
                        className={`flex items-center gap-2 p-2 rounded-lg border text-xs font-bold cursor-pointer transition-colors ${
                          checked ? 'bg-gold-50/80 border-gold-500/40 text-charcoal-900' : 'bg-gray-50 border-gray-200 text-gray-500'
                        } ${disabled ? 'opacity-60 cursor-not-allowed' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={disabled}
                          onChange={() => toggleModulePermission(mod.id)}
                          className="w-3.5 h-3.5 accent-royal-900"
                        />
                        <span className="truncate">{mod.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="bg-white p-4 rounded-lg border border-gray-200 space-y-3">
                <p className="text-xs font-bold uppercase tracking-wider text-royal-800 border-b border-gray-100 pb-2">
                  Action Permissions &amp; Security
                </p>

                {formData.role === 'read-only' && (
                  <p className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
                    Read-Only accounts can only view &amp; print records inside their allowed modules. All create/edit/delete/export actions are automatically disabled.
                  </p>
                )}

                <label className={`flex items-center justify-between text-xs font-bold text-charcoal-800 ${formData.role !== 'staff' ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}>
                  <span>Allow Editing &amp; Deleting Sales Bills / Bookings</span>
                  <input
                    type="checkbox"
                    disabled={formData.role !== 'staff'}
                    checked={formData.role === 'admin' ? true : formData.role === 'read-only' ? false : formData.can_edit_bills}
                    onChange={e => setFormData({ ...formData, can_edit_bills: e.target.checked })}
                    className="w-4 h-4 accent-royal-900"
                  />
                </label>

                <label className={`flex items-center justify-between text-xs font-bold text-charcoal-800 ${formData.role !== 'staff' ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}>
                  <span>Allow Adding, Tagging &amp; Editing Inventory Stock</span>
                  <input
                    type="checkbox"
                    disabled={formData.role !== 'staff'}
                    checked={formData.role === 'admin' ? true : formData.role === 'read-only' ? false : formData.can_edit_stock}
                    onChange={e => setFormData({ ...formData, can_edit_stock: e.target.checked })}
                    className="w-4 h-4 accent-royal-900"
                  />
                </label>

                <label className={`flex items-center justify-between text-xs font-bold text-charcoal-800 ${formData.role !== 'staff' ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}>
                  <span>Allow Non-GST (0% Estimate) Billing</span>
                  <input
                    type="checkbox"
                    disabled={formData.role !== 'staff'}
                    checked={formData.role === 'admin' ? true : formData.role === 'read-only' ? false : formData.can_authorize_nongst}
                    onChange={e => setFormData({ ...formData, can_authorize_nongst: e.target.checked })}
                    className="w-4 h-4 accent-royal-900"
                  />
                </label>

                <label className={`flex items-center justify-between text-xs font-bold text-charcoal-800 ${formData.role !== 'staff' ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}>
                  <span>Allow Exporting Reports to Excel</span>
                  <input
                    type="checkbox"
                    disabled={formData.role !== 'staff'}
                    checked={formData.role === 'admin' ? true : formData.role === 'read-only' ? false : formData.can_export_data}
                    onChange={e => setFormData({ ...formData, can_export_data: e.target.checked })}
                    className="w-4 h-4 accent-royal-900"
                  />
                </label>

                <label className="flex items-center justify-between text-xs font-bold text-charcoal-800 cursor-pointer pt-1 border-t border-gray-100">
                  <span>Two-Factor Authentication (2FA) Flag</span>
                  <input
                    type="checkbox"
                    checked={formData.is_2fa_enabled}
                    onChange={e => setFormData({ ...formData, is_2fa_enabled: e.target.checked })}
                    className="w-4 h-4 accent-emerald-600"
                  />
                </label>
              </div>
            </div>

            <div className="p-4 sm:p-5 bg-gray-50 border-t border-gray-200 flex justify-end gap-3 shrink-0">
              <Button variant="outline" onClick={() => setIsModalOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleSave} disabled={saving} className="btn-gold-gradient px-6 shadow-md">
                <Save size={16} /> {saving ? 'Saving...' : editingUser ? 'Update Account' : 'Create Account'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
