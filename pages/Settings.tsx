'use client';

import React, { useState, useEffect } from 'react';
import {
  Settings as SettingsIcon,
  Store,
  FileText,
  Tags,
  Sun,
  Moon,
  KeyRound,
  Save,
  Plus,
  Trash2,
  ShieldCheck,
  Coins,
  EyeOff,
  Eye,
  RotateCcw,
  Lock,
  Unlock
} from 'lucide-react';
import { Button, Input, Select, Card, toast } from '../components/UIComponents';
import { useAppSettings, DEFAULT_SETTINGS, DEFAULT_CATEGORIES } from '../utils/appSettings';
import { usePermissions } from '../utils/permissions';
import { getAnnualRenewalInfo } from '../utils/renewalDate';
import { supabase } from '../supabaseClient';

type SettingsTab = 'shop' | 'rates' | 'terms' | 'categories' | 'appearance' | 'security';

export const Settings: React.FC = () => {
  const { settings, updateSettings } = useAppSettings();
  const { isReadOnly } = usePermissions();
  const [activeTab, setActiveTab] = useState<SettingsTab>('shop');
  const [form, setForm] = useState(settings);
  const [saving, setSaving] = useState(false);

  // Category manager state
  const [newCategory, setNewCategory] = useState('');

  // Add custom rate state (#6)
  const [newRateName, setNewRateName] = useState('');
  const [newRateValue, setNewRateValue] = useState('');

  // Live daily metal rates state
  const today = new Date().toISOString().split('T')[0];
  const [dailyRates, setDailyRates] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    Object.keys(settings.rate_labels || DEFAULT_SETTINGS.rate_labels).forEach(k => {
      initial[k] = '';
    });
    return initial;
  });

  // Password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPass, setChangingPass] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  useEffect(() => {
    const fetchTodayRates = async () => {
      try {
        const { data } = await supabase
          .from('gold_rates')
          .select('*')
          .order('effective_date', { ascending: false })
          .limit(100);
        if (data && data.length > 0) {
          const map: Record<string, string> = {};
          Object.keys(form.rate_labels || DEFAULT_SETTINGS.rate_labels).forEach(k => {
            map[k] = '';
          });
          // Prefer today's rate, else latest recorded rate for each metal_type
          const seen = new Set<string>();
          data.forEach((r: any) => {
            const key = r.metal_type;
            if (!key) return;
            if (r.effective_date === today || !seen.has(key)) {
              if (r.effective_date === today) seen.add(key);
              if (!map[key] || r.effective_date === today) {
                map[key] = String(r.rate_per_gram || '');
              }
              seen.add(key);
            }
          });
          setDailyRates(prev => ({ ...prev, ...map }));
        }
      } catch {}
    };
    fetchTodayRates();
  }, []);

  const handleAddCustomRate = async () => {
    const cleanLabel = newRateName.trim();
    if (!cleanLabel) {
      toast({ title: 'Rate Name Required', description: 'Enter a name like "Gold 14K" or "Pure Silver 999".', variant: 'destructive' });
      return;
    }
    const slug = cleanLabel
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || `rate_${Date.now()}`;
    if (form.rate_labels[slug]) {
      toast({ title: 'Rate Already Exists', description: `"${cleanLabel}" is already in the rates list.`, variant: 'destructive' });
      return;
    }
    const updatedLabels = { ...form.rate_labels, [slug]: cleanLabel };
    const valStr = newRateValue.trim();
    const numericVal = parseFloat(valStr) || 0;

    setForm(prev => ({ ...prev, rate_labels: updatedLabels }));
    setDailyRates(prev => ({ ...prev, [slug]: valStr }));
    setNewRateName('');
    setNewRateValue('');

    try {
      await updateSettings({ rate_labels: updatedLabels });
      if (numericVal > 0) {
        await supabase
          .from('gold_rates')
          .upsert([{ effective_date: today, metal_type: slug, rate_per_gram: numericVal }], {
            onConflict: 'effective_date, metal_type'
          });
      }
      toast({
        title: 'New Rate Added',
        description: `"${cleanLabel}"${numericVal > 0 ? ` (₹${numericVal}/g)` : ''} added and saved.`
      });
    } catch (err: any) {
      toast({ title: 'Saved Locally', description: err.message || 'Rate label saved.' });
    }
  };

  const handleRemoveCustomRate = async (key: string) => {
    if (key in DEFAULT_SETTINGS.rate_labels) return;
    const updatedLabels = { ...form.rate_labels };
    const labelName = updatedLabels[key];
    delete updatedLabels[key];
    setForm(prev => ({ ...prev, rate_labels: updatedLabels }));
    setDailyRates(prev => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    await updateSettings({ rate_labels: updatedLabels });
    toast({ title: 'Rate Removed', description: `"${labelName || key}" removed.` });
  };

  const handleToggleShowStaffName = async () => {
    const next = !form.show_staff_name;
    setForm(prev => ({ ...prev, show_staff_name: next }));
    await updateSettings({ show_staff_name: next });
    toast({
      title: next ? 'Staff Name Visible' : 'Staff Name Hidden',
      description: next
        ? 'Logged-in staff name will now display in the top bar and sidebar.'
        : 'Staff / Admin name is hidden from the header and sidebar.'
    });
  };

  const handleSaveAll = async () => {
    setSaving(true);
    try {
      await updateSettings(form);

      // Persist any entered daily metal rates to gold_rates table
      const rateRows = Object.entries(dailyRates)
        .filter(([, val]) => parseFloat(String(val)) > 0)
        .map(([metal_type, val]) => ({
          effective_date: today,
          metal_type,
          rate_per_gram: parseFloat(String(val))
        }));

      if (rateRows.length > 0) {
        await supabase.from('gold_rates').upsert(rateRows, { onConflict: 'effective_date, metal_type' });
      }

      toast({ title: 'Settings Saved', description: 'All showroom preferences, rates, terms & theme updated.' });
    } catch (err: any) {
      toast({ title: 'Save Error', description: err.message || 'Could not save settings.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const handleAddCategory = async () => {
    const clean = newCategory.trim();
    if (!clean) return;
    if (form.categories.some(c => c.toLowerCase() === clean.toLowerCase())) {
      toast({ title: 'Already Exists', description: `Category "${clean}" is already in the list.`, variant: 'destructive' });
      return;
    }
    const updatedCats = [...form.categories, clean];
    setForm({ ...form, categories: updatedCats });
    setNewCategory('');
    await updateSettings({ categories: updatedCats });
    toast({ title: 'Category Added', description: `"${clean}" is now available in Inventory & Billing.` });
  };

  const handleRemoveCategory = async (cat: string) => {
    const updatedCats = form.categories.filter(c => c !== cat);
    if (updatedCats.length === 0) return;
    setForm({ ...form, categories: updatedCats });
    await updateSettings({ categories: updatedCats });
    toast({ title: 'Category Removed', description: `"${cat}" removed from categories.` });
  };

  const handleResetCategories = async () => {
    setForm({ ...form, categories: DEFAULT_CATEGORIES });
    await updateSettings({ categories: DEFAULT_CATEGORIES });
    toast({ title: 'Categories Reset', description: 'Restored default jewellery categories.' });
  };

  const handleThemeToggle = async (mode: 'light' | 'dark') => {
    setForm(prev => ({ ...prev, theme_mode: mode }));
    await updateSettings({ theme_mode: mode });
    toast({ title: `${mode === 'dark' ? 'Dark' : 'Light'} Mode Activated`, description: 'Theme applied across all screens.' });
  };

  const handleToggleHideNonGst = async () => {
    const next = !form.hide_nongst;
    setForm(prev => ({ ...prev, hide_nongst: next, default_sale_type: next ? 'GST' : prev.default_sale_type }));
    await updateSettings({ hide_nongst: next, default_sale_type: next ? 'GST' : form.default_sale_type });
    toast({
      title: next ? 'GST-Only Mode Active (Non-GST Hidden)' : 'All Bills Mode Active (GST + Non-GST)',
      description: next
        ? 'All Non-GST bills, labels, and filter options are now hidden across the software.'
        : 'Both GST and Non-GST bills & filters are now visible.'
    });
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPassword.trim() || !newPassword.trim()) {
      toast({ title: 'Validation Error', description: 'Please fill in current and new passwords.', variant: 'destructive' });
      return;
    }
    if (newPassword.trim().length < 4) {
      toast({ title: 'Weak Password', description: 'New password must be at least 4 characters.', variant: 'destructive' });
      return;
    }
    if (newPassword !== confirmPassword) {
      toast({ title: 'Mismatch', description: 'New password and confirm password do not match.', variant: 'destructive' });
      return;
    }

    setChangingPass(true);
    try {
      const currentUser = JSON.parse(localStorage.getItem('user') || '{}');
      const username = (currentUser.username || 'mayakka').toLowerCase();

      const { data: dbUser, error } = await supabase
        .from('users')
        .select('*')
        .eq('username', username)
        .maybeSingle();

      if (error || !dbUser) {
        throw new Error('Could not locate your account in the database.');
      }

      if (dbUser.password_hash !== currentPassword.trim()) {
        toast({ title: 'Incorrect Current Password', description: 'Please enter your current password accurately.', variant: 'destructive' });
        return;
      }

      const { error: upErr } = await supabase
        .from('users')
        .update({ password_hash: newPassword.trim() })
        .eq('id', dbUser.id);

      if (upErr) throw upErr;

      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast({ title: 'Password Updated', description: `Password for "${username}" has been changed successfully.` });
    } catch (err: any) {
      toast({ title: 'Password Change Failed', description: err.message || 'Unable to update password.', variant: 'destructive' });
    } finally {
      setChangingPass(false);
    }
  };

  const TABS: { id: SettingsTab; label: string; icon: any }[] = [
    { id: 'shop', label: 'Shop Details', icon: Store },
    { id: 'rates', label: 'Rates & Tax', icon: Coins },
    { id: 'terms', label: 'Bill Terms', icon: FileText },
    { id: 'categories', label: 'Categories', icon: Tags },
    { id: 'appearance', label: 'Dark / Light', icon: form.theme_mode === 'dark' ? Moon : Sun },
    { id: 'security', label: 'Password', icon: KeyRound }
  ];

  return (
    <div className="min-h-full lg:h-full flex flex-col bg-app-bg lg:overflow-hidden font-sans">
      {/* HEADER WITH MASTER GST CONTROL (#3) */}
      <div className="bg-white border-b border-app-border px-4 lg:px-8 py-4 flex flex-wrap justify-between items-center gap-3 shadow-sm shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-royal-900 text-gold-500 flex items-center justify-center shadow-md shrink-0">
            <SettingsIcon size={20} />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-charcoal-900 tracking-tight leading-none">
              Showroom Settings &amp; Master GST Control
            </h2>
            <p className="text-xs text-charcoal-500 font-medium mt-1">
              Shop Profile, Master GST Switch, Metal Rate Labels, Invoice Terms, Categories, Dark/Light Theme &amp; Password
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Master GST Control Switch (Moved from User Management to Settings per #3) */}
          <div
            className={`flex items-center gap-3 px-4 py-2 rounded-xl border transition-all ${
              form.hide_nongst
                ? 'bg-emerald-50/80 border-emerald-300'
                : 'bg-gold-50/70 border-gold-500/30'
            }`}
          >
            <div className="flex items-center gap-2">
              {form.hide_nongst ? (
                <Lock size={16} className="text-emerald-700 shrink-0" />
              ) : (
                <Unlock size={16} className="text-gold-700 shrink-0" />
              )}
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-charcoal-800 leading-tight">
                  Master GST Control
                </p>
                <p
                  className={`text-[10px] font-bold ${
                    form.hide_nongst ? 'text-emerald-700' : 'text-gold-700'
                  }`}
                >
                  {form.hide_nongst ? 'GST Enabled (3% Active • Non-GST Hidden)' : 'All Bills (GST + Non-GST)'}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={isReadOnly}
              onClick={handleToggleHideNonGst}
              aria-label="Toggle Master GST Control"
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer shrink-0 disabled:opacity-50 ${
                form.hide_nongst ? 'bg-emerald-600' : 'bg-charcoal-500'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                  form.hide_nongst ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {!isReadOnly && (
            <Button onClick={handleSaveAll} disabled={saving} className="btn-gold-gradient shadow-md text-xs px-5">
              <Save size={15} /> {saving ? 'Saving...' : 'Save All Changes'}
            </Button>
          )}
        </div>
      </div>

      {/* HORIZONTAL TAB PILLS (Mobile & Desktop Friendly) */}
      <div className="px-4 lg:px-8 pt-4 pb-2 shrink-0 overflow-x-auto">
        <div className="inline-flex gap-2 bg-white p-1.5 rounded-xl border border-app-border shadow-sm min-w-max">
          {TABS.map(tab => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-wide transition-all cursor-pointer ${
                  active
                    ? 'bg-royal-900 text-gold-500 shadow-sm'
                    : 'text-charcoal-700 hover:bg-gold-50/70'
                }`}
              >
                <Icon size={15} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB CONTENT */}
      <div className="flex-1 overflow-y-auto px-4 lg:px-8 py-4 pb-24 lg:pb-8">
        <div className="max-w-4xl space-y-5">
          {/* 1. SHOP DETAILS */}
          {activeTab === 'shop' && (
            <div className="space-y-5">
              {/* AUTOMATIC ANNUAL RENEWAL BANNER (#10) */}
              {(() => {
                const ren = getAnnualRenewalInfo();
                return (
                  <div className="p-4 rounded-xl bg-royal-900 text-white border border-gold-400/40 flex flex-wrap items-center justify-between gap-3 shadow-md">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-widest text-gold-400">
                        Software Annual Renewal (Auto-Updates Every Year)
                      </p>
                      <p className="text-sm font-bold text-white mt-0.5">
                        Next Renewal Date:{' '}
                        <span className="font-mono text-gold-400 text-base">{ren.shortDate}</span>{' '}
                        <span className="text-xs font-mono text-blue-200">({ren.fullDate})</span>
                      </p>
                    </div>
                    <span className="px-3 py-1 rounded-full bg-white/10 border border-gold-400/30 font-mono text-xs font-bold text-gold-300">
                      {ren.daysRemaining} days left • Auto-renews 17 Jan yearly
                    </span>
                  </div>
                );
              })()}
              <Card title="Showroom & Invoice Branding Details">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Input
                    label="Shop / Showroom Name *"
                    value={form.shop_name}
                    onChange={e => setForm({ ...form, shop_name: e.target.value })}
                  />
                  <Input
                    label="Proprietor Name"
                    value={form.proprietor_name || ''}
                    placeholder="MAYAKKA JEWELLERS"
                    onChange={e => setForm({ ...form, proprietor_name: e.target.value })}
                  />
                  <Input
                    label="Tagline / Subtitle"
                    value={form.tagline}
                    onChange={e => setForm({ ...form, tagline: e.target.value })}
                  />
                  <Input
                    label="GSTIN Number"
                    isMonospaced
                    value={form.gstin}
                    onChange={e => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
                  />
                  <Input
                    label="Contact Phone"
                    isMonospaced
                    value={form.phone}
                    onChange={e => setForm({ ...form, phone: e.target.value })}
                  />
                  <Input
                    label="Email Address"
                    value={form.email}
                    onChange={e => setForm({ ...form, email: e.target.value })}
                  />
                  <div className="sm:col-span-2">
                    <Input
                      label="Full Showroom Address"
                      value={form.address}
                      onChange={e => setForm({ ...form, address: e.target.value })}
                    />
                  </div>
                </div>
                <p className="text-[11px] text-charcoal-500 mt-4">
                  Changes saved here automatically update the header, GST Tax Invoice, Estimate, URD Voucher, Order Booking Receipt, and QR Tags.
                </p>
              </Card>

              <Card title="Company Bank Details (Printed on GST Tax Invoice)">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Input
                    label="A/c Holder Name"
                    placeholder="Mayakka Jewellers"
                    value={form.bank_account_holder || ''}
                    onChange={e => setForm({ ...form, bank_account_holder: e.target.value })}
                  />
                  <Input
                    label="Bank Name"
                    placeholder="e.g. State Bank of India / Bank of India"
                    value={form.bank_name || ''}
                    onChange={e => setForm({ ...form, bank_name: e.target.value })}
                  />
                  <Input
                    label="Bank Account Number"
                    isMonospaced
                    placeholder="Enter A/c No."
                    value={form.bank_account_no || ''}
                    onChange={e => setForm({ ...form, bank_account_no: e.target.value })}
                  />
                  <Input
                    label="IFSC Code"
                    isMonospaced
                    placeholder="e.g. SBIN0001234"
                    value={form.bank_ifsc || ''}
                    onChange={e => setForm({ ...form, bank_ifsc: e.target.value.toUpperCase() })}
                  />
                  <Input
                    label="Branch Name"
                    placeholder="e.g. Jumma Masjid Road Branch"
                    value={form.bank_branch || ''}
                    onChange={e => setForm({ ...form, bank_branch: e.target.value })}
                  />
                </div>
              </Card>

              <Card title="Girvi / Bankers Pawn Ticket Details (Form 'F')">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <Input
                    label="Bankers Business Name"
                    placeholder="Mayakka Bankers"
                    value={form.girvi_banker_name || ''}
                    onChange={e => setForm({ ...form, girvi_banker_name: e.target.value })}
                  />
                  <Input
                    label="Pawn Broker License No."
                    isMonospaced
                    placeholder="PBL / KARNATAKA"
                    value={form.girvi_license_no || ''}
                    onChange={e => setForm({ ...form, girvi_license_no: e.target.value })}
                  />
                  <Input
                    label="Default Interest Rate (% p.a.)"
                    type="number"
                    isMonospaced
                    value={String(form.girvi_default_interest ?? 14)}
                    onChange={e => setForm({ ...form, girvi_default_interest: parseFloat(e.target.value) || 14 })}
                  />
                </div>
              </Card>
            </div>
          )}

          {/* 2. RATES & GST / NON-GST CONTROLS */}
          {activeTab === 'rates' && (
            <div className="space-y-5">
              <Card title="GST / Non-GST Visibility & Default Tax">
                <div className="space-y-4">
                  {/* Hide Non-GST Master Switch (#9) */}
                  <div
                    className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      form.hide_nongst ? 'bg-emerald-50/70 border-emerald-300' : 'bg-gold-50/50 border-gold-500/30'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-9 h-9 rounded-lg bg-royal-900 text-gold-500 flex items-center justify-center shrink-0">
                        {form.hide_nongst ? <EyeOff size={18} /> : <Eye size={18} />}
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-charcoal-900">
                          Master GST Control — GST Enabled (3% Active)
                        </h4>
                        <p className="text-xs text-charcoal-600 mt-0.5">
                          When enabled, all Non-GST bills, "Non-GST" badges, and "Non-GST" filter buttons completely disappear across Sales Bill, All Sales, and Order Booking.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleToggleHideNonGst}
                      className={`px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-wider cursor-pointer shrink-0 transition-all shadow-sm ${
                        form.hide_nongst
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          : 'bg-royal-900 hover:bg-royal-800 text-gold-500'
                      }`}
                    >
                      {form.hide_nongst ? 'Non-GST Hidden (ON)' : 'Hide Non-GST (OFF)'}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Select
                      label="Default Billing Mode"
                      value={form.hide_nongst ? 'GST' : form.default_sale_type}
                      disabled={form.hide_nongst}
                      onChange={e => setForm({ ...form, default_sale_type: e.target.value as 'GST' | 'NON GST' })}
                      options={
                        form.hide_nongst
                          ? [{ value: 'GST', label: 'GST (3%)' }]
                          : [
                              { value: 'GST', label: 'GST (Tax Invoice)' },
                              { value: 'NON GST', label: 'Non-GST (Estimate)' }
                            ]
                      }
                    />
                    <Input
                      label="Standard Jewellery GST Rate (%)"
                      type="number"
                      step="0.5"
                      isMonospaced
                      value={form.gst_rate}
                      onChange={e => setForm({ ...form, gst_rate: parseFloat(e.target.value) || 3 })}
                    />
                  </div>
                </div>
              </Card>

              <Card
                title={`Rate Display Names & Today's Live Rates (${today})`}
                headerAction={
                  <Button size="sm" onClick={handleSaveAll} disabled={saving || isReadOnly} className="btn-gold-gradient">
                    <Save size={14} /> {saving ? 'Saving...' : 'Save Rates'}
                  </Button>
                }
              >
                {/* ADD NEW RATE BAR (#6) */}
                {!isReadOnly && (
                  <div className="mb-4 p-3.5 rounded-xl bg-gold-50/70 border border-gold-500/35 flex flex-col sm:flex-row items-stretch sm:items-end gap-2.5">
                    <div className="flex-1">
                      <Input
                        label="New Metal / Purity Rate Name"
                        placeholder="e.g. Gold (14K), Pure Silver 999, Platinum..."
                        value={newRateName}
                        onChange={e => setNewRateName(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && handleAddCustomRate()}
                      />
                    </div>
                    <div className="w-full sm:w-40">
                      <Input
                        label="Today Rate (₹/g)"
                        type="number"
                        isMonospaced
                        placeholder="e.g. 5200"
                        value={newRateValue}
                        onChange={e => setNewRateValue(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && handleAddCustomRate()}
                      />
                    </div>
                    <Button onClick={handleAddCustomRate} className="btn-gold-gradient shrink-0 h-10">
                      <Plus size={15} /> Add Rate
                    </Button>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {Object.keys(form.rate_labels || DEFAULT_SETTINGS.rate_labels).map(key => {
                    const isCustom = !(key in DEFAULT_SETTINGS.rate_labels);
                    return (
                      <div key={key} className="p-3 rounded-lg bg-app-card/60 border border-app-border flex items-end gap-2">
                        <div className="flex-1 grid grid-cols-2 gap-2.5">
                          <Input
                            label={`Label (${key})`}
                            value={form.rate_labels[key] || ''}
                            onChange={e =>
                              setForm({
                                ...form,
                                rate_labels: { ...form.rate_labels, [key]: e.target.value }
                              })
                            }
                          />
                          <Input
                            label="Today Rate (₹/g)"
                            type="number"
                            isMonospaced
                            placeholder="0"
                            value={dailyRates[key] || ''}
                            onChange={e => setDailyRates({ ...dailyRates, [key]: e.target.value })}
                          />
                        </div>
                        {isCustom && !isReadOnly && (
                          <button
                            type="button"
                            onClick={() => handleRemoveCustomRate(key)}
                            className="p-2 mb-0.5 text-rose-500 hover:bg-rose-50 rounded-lg cursor-pointer shrink-0"
                            title="Remove Custom Rate"
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </Card>
            </div>
          )}

          {/* 3. TERMS & CONDITIONS */}
          {activeTab === 'terms' && (
            <Card title="Printable Invoice Terms & Conditions">
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-charcoal-800 uppercase tracking-wide mb-1.5">
                    Gold Tax Invoice / Estimate Terms
                  </label>
                  <textarea
                    rows={5}
                    value={form.terms_gold}
                    onChange={e => setForm({ ...form, terms_gold: e.target.value })}
                    className="w-full bg-white border border-app-border rounded-lg p-3 text-xs leading-relaxed focus:border-gold-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-charcoal-800 uppercase tracking-wide mb-1.5">
                    Silver Bill Terms
                  </label>
                  <textarea
                    rows={3}
                    value={form.terms_silver}
                    onChange={e => setForm({ ...form, terms_silver: e.target.value })}
                    className="w-full bg-white border border-app-border rounded-lg p-3 text-xs leading-relaxed focus:border-gold-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-charcoal-800 uppercase tracking-wide mb-1.5">
                    Nose Pin Bill Terms
                  </label>
                  <textarea
                    rows={3}
                    value={form.terms_nosepin}
                    onChange={e => setForm({ ...form, terms_nosepin: e.target.value })}
                    className="w-full bg-white border border-app-border rounded-lg p-3 text-xs leading-relaxed focus:border-gold-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-charcoal-800 uppercase tracking-wide mb-1.5">
                    Order Booking Receipt Notes
                  </label>
                  <textarea
                    rows={2}
                    value={form.terms_booking}
                    onChange={e => setForm({ ...form, terms_booking: e.target.value })}
                    className="w-full bg-white border border-app-border rounded-lg p-3 text-xs leading-relaxed focus:border-gold-500 outline-none"
                  />
                </div>
              </div>
            </Card>
          )}

          {/* 4. CATEGORIES MANAGER (#13) */}
          {activeTab === 'categories' && (
            <Card
              title={`Jewellery Categories (${form.categories.length})`}
              headerAction={
                <Button variant="outline" size="sm" onClick={handleResetCategories}>
                  <RotateCcw size={13} /> Reset Defaults
                </Button>
              }
            >
              <div className="flex flex-col sm:flex-row gap-2 mb-5">
                <Input
                  placeholder="Enter new category (e.g. Mangalsutra, Anklet, Coin)..."
                  value={newCategory}
                  onChange={e => setNewCategory(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleAddCategory()}
                  className="flex-1"
                />
                <Button onClick={handleAddCategory} className="btn-gold-gradient shrink-0">
                  <Plus size={16} /> Add Category
                </Button>
              </div>

              <div className="flex flex-wrap gap-2">
                {form.categories.map(cat => (
                  <div
                    key={cat}
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-gold-50/70 border border-gold-500/30 text-charcoal-900 text-xs font-bold"
                  >
                    <span>{cat}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveCategory(cat)}
                      className="text-rose-500 hover:text-rose-700 cursor-pointer"
                      title={`Remove ${cat}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* 5. APPEARANCE (DARK / LIGHT MODE) (#6) */}
          {activeTab === 'appearance' && (
            <Card title="Display Theme (Light & Dark Mode)">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => handleThemeToggle('light')}
                  className={`p-5 rounded-xl border-2 text-left transition-all cursor-pointer ${
                    form.theme_mode === 'light'
                      ? 'border-gold-500 bg-gold-50/60 shadow-md'
                      : 'border-app-border bg-white hover:border-gold-500/50'
                  }`}
                >
                  <div className="flex items-center justify-between mb-3">
                    <div className="w-10 h-10 rounded-full bg-amber-100 text-gold-700 flex items-center justify-center">
                      <Sun size={20} />
                    </div>
                    {form.theme_mode === 'light' && (
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-gold-500 text-white">
                        Active
                      </span>
                    )}
                  </div>
                  <h4 className="font-bold text-charcoal-900 text-sm">Imperial Emerald &amp; Ivory Light</h4>
                  <p className="text-xs text-charcoal-500 mt-1">
                    Warm alabaster ivory surfaces, Imperial Emerald navigation, and luminous 22K Gold accents for showroom lighting.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => handleThemeToggle('dark')}
                  className={`p-5 rounded-xl border-2 text-left transition-all cursor-pointer ${
                    form.theme_mode === 'dark'
                      ? 'border-gold-500 bg-royal-900 text-white shadow-md'
                      : 'border-app-border bg-charcoal-900 text-white hover:border-gold-500/60'
                  }`}
                >
                  <div className="flex items-center justify-between mb-3">
                    <div className="w-10 h-10 rounded-full bg-gold-500/20 text-gold-400 flex items-center justify-center">
                      <Moon size={20} />
                    </div>
                    {form.theme_mode === 'dark' && (
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-gold-500 text-charcoal-900">
                        Active
                      </span>
                    )}
                  </div>
                  <h4 className="font-bold text-white text-sm">Obsidian Emerald Dark</h4>
                  <p className="text-xs text-stone-300 mt-1">
                    Deep obsidian emerald surfaces with glowing 22K Gold highlights — easy on eyes during late evening billing.
                  </p>
                </button>
              </div>

              {/* Optional Staff Name Display Toggle (#3) */}
              <div className="mt-5 p-4 rounded-xl border border-app-border bg-app-card/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-bold text-charcoal-900">Show Logged-in Staff Name</h4>
                  <p className="text-xs text-charcoal-500 mt-0.5">
                    Hidden by default. Turn ON only when you want the signed-in staff username shown in the top bar and sidebar.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleToggleShowStaffName}
                  className={`px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-wider cursor-pointer shrink-0 transition-all ${
                    form.show_staff_name
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'bg-gray-200 hover:bg-gray-300 text-charcoal-800'
                  }`}
                >
                  {form.show_staff_name ? 'Showing Staff Name (ON)' : 'Hidden (OFF)'}
                </button>
              </div>
            </Card>
          )}

          {/* 6. CHANGE PASSWORD (#12) */}
          {activeTab === 'security' && (
            <Card title="Change Software Login Password">
              <form onSubmit={handleChangePassword} className="space-y-4 max-w-md">
                <div className="p-3 rounded-lg bg-gold-50/70 border border-gold-500/30 flex items-center gap-2.5 text-xs text-charcoal-800">
                  <ShieldCheck size={18} className="text-gold-600 shrink-0" />
                  <span>
                    Signed in as{' '}
                    <strong className="uppercase text-royal-900">
                      {(() => {
                        try {
                          return JSON.parse(localStorage.getItem('user') || '{}').username || 'admin';
                        } catch {
                          return 'admin';
                        }
                      })()}
                    </strong>
                    . Password changes apply immediately across all devices.
                  </span>
                </div>

                <Input
                  label="Current Password *"
                  type="password"
                  value={currentPassword}
                  onChange={e => setCurrentPassword(e.target.value)}
                  placeholder="Enter current password"
                />
                <Input
                  label="New Password *"
                  type="password"
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  placeholder="Enter new password"
                />
                <Input
                  label="Confirm New Password *"
                  type="password"
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                />
                <Button type="submit" disabled={changingPass} className="btn-gold-gradient shadow-md">
                  <KeyRound size={15} /> {changingPass ? 'Updating Password...' : 'Update Password'}
                </Button>
              </form>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
};
