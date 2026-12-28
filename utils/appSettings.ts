import { useState, useEffect } from 'react';
import { supabase } from '../supabaseClient';
import { AppSettings } from '../types';

export const DEFAULT_CATEGORIES = [
  'Ring',
  'Bangle',
  'Chain',
  'Haar',
  'Laccha',
  'Choker',
  'Japka',
  'Mangtila',
  'Motol',
  'Necklace',
  'Tops',
  'Bracelet',
  'Kada',
  'Baali',
  'Earring',
  'Pendent',
  'Nose Pin',
  'Silver Article'
];

export const DEFAULT_RATE_LABELS: Record<string, string> = {
  gold: 'Gold (Std)',
  gold_916: 'Gold (22k)',
  gold_750: 'Gold (18k)',
  silver_92: 'Silver (925)',
  silver_70: 'Silver (70)',
  selam_silver: 'Selam Silver',
  nose_pin: 'Nose Pin'
};

export const DEFAULT_SETTINGS: AppSettings = {
  id: 'default',
  shop_name: 'Mayakka Jewellers',
  proprietor_name: 'MAYAKKA JEWELLERS',
  tagline: 'Fine 916 Gold & Silver Hallmarked Jewellery',
  address: '#312, Jumma Masjid Road, (O.P.H Road), Bengaluru – 560051',
  state_name: 'Karnataka',
  state_code: '29',
  gstin: '29BBGPM2303C1Z4',
  phone: '99009 54791, 94491 19542',
  email: 'mayakkajewellers916@gmail.com',
  girvi_banker_name: 'MAYAKKA BANKERS',
  girvi_license_no: 'PBL / KARNATAKA',
  girvi_default_interest: 14,
  bank_account_holder: 'Mayakka Jewellers',
  bank_name: '',
  bank_account_no: '',
  bank_ifsc: '',
  bank_branch: '',
  default_sale_type: 'GST',
  gst_rate: 3,
  hide_nongst: false,
  show_staff_name: false,
  theme_mode: 'light',
  categories: DEFAULT_CATEGORIES,
  rate_labels: DEFAULT_RATE_LABELS,
  terms_gold:
    '• Ornaments once sold can be Returned or Exchanged within one week. Later it will be treated as Old Gold.\n' +
    '• Old Gold buy back will be 5% Less as per Market Rate.\n' +
    '• Guaranteed Purity: 75% (18ct) & 91.6 (22ct). We are responsible for any purity differences.\n' +
    '• We are not responsible for breakage of ornaments. Advance Rate valid for one week only.',
  terms_silver:
    '• Old Silver exchange / buy back as per prevailing market rate.\n' +
    '• No guarantee for colour change or breakage after delivery.\n' +
    '• No returns of Making Charges & Wastage.',
  terms_nosepin:
    '• No exchange or return for Nose Pin due to health & hygiene reasons.\n' +
    '• No guarantee for stones, colour change or enameling.\n' +
    '• Resale / Exchange as per Board Rate of the day. No returns of Making Charges.',
  terms_booking:
    'This is an order booking receipt. Final invoice will be generated at the time of delivery.\n' +
    'Prices are subject to metal rate fluctuations unless price is locked. Advance rate valid for one week only.'
};

const STORAGE_KEY = 'mayakka_erp_settings_v2';
const SETTINGS_EVENT = 'mayakka-settings-updated';

export const applyThemeMode = (mode: 'light' | 'dark') => {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (mode === 'dark') {
    root.classList.add('dark');
    root.setAttribute('data-theme', 'dark');
  } else {
    root.classList.remove('dark');
    root.setAttribute('data-theme', 'light');
  }
};

export const getCachedSettings = (): AppSettings => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        show_staff_name: Boolean(parsed.show_staff_name ?? false),
        categories: Array.isArray(parsed.categories) && parsed.categories.length > 0 ? parsed.categories : DEFAULT_CATEGORIES,
        rate_labels: parsed.rate_labels && Object.keys(parsed.rate_labels).length > 0
          ? { ...parsed.rate_labels }
          : { ...DEFAULT_RATE_LABELS }
      };
    }
  } catch {
    // Fallback to defaults
  }
  return { ...DEFAULT_SETTINGS };
};

export const broadcastSettings = (next: AppSettings) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    localStorage.setItem('hide_nongst_mode', String(!!next.hide_nongst));
  } catch {}
  applyThemeMode(next.theme_mode || 'light');
  window.dispatchEvent(new CustomEvent(SETTINGS_EVENT, { detail: next }));
};

export const loadSettingsFromDB = async (): Promise<AppSettings> => {
  const cached = getCachedSettings();
  try {
    const { data, error } = await supabase
      .from('app_settings')
      .select('*')
      .eq('id', 'default')
      .maybeSingle();

    if (!error && data) {
      let categories = DEFAULT_CATEGORIES;
      let rateLabels = DEFAULT_RATE_LABELS;
      try {
        if (data.categories_json) {
          const c = JSON.parse(data.categories_json);
          if (Array.isArray(c) && c.length > 0) categories = c;
        }
      } catch {}
      try {
        if (data.rate_labels_json) {
          const parsedLabels = JSON.parse(data.rate_labels_json);
          if (parsedLabels && typeof parsedLabels === 'object' && Object.keys(parsedLabels).length > 0) {
            rateLabels = { ...parsedLabels };
          }
        }
      } catch {}

      const merged: AppSettings = {
        id: 'default',
        shop_name: data.shop_name || DEFAULT_SETTINGS.shop_name,
        proprietor_name: data.proprietor_name || cached.proprietor_name || DEFAULT_SETTINGS.proprietor_name,
        tagline: data.tagline || DEFAULT_SETTINGS.tagline,
        address: data.address || DEFAULT_SETTINGS.address,
        state_name: data.state_name || cached.state_name || DEFAULT_SETTINGS.state_name,
        state_code: data.state_code || cached.state_code || DEFAULT_SETTINGS.state_code,
        gstin: data.gstin || DEFAULT_SETTINGS.gstin,
        phone: data.phone || DEFAULT_SETTINGS.phone,
        email: data.email || DEFAULT_SETTINGS.email,
        girvi_banker_name: data.girvi_banker_name || cached.girvi_banker_name || DEFAULT_SETTINGS.girvi_banker_name,
        girvi_license_no: data.girvi_license_no || cached.girvi_license_no || DEFAULT_SETTINGS.girvi_license_no,
        girvi_default_interest: Number(data.girvi_default_interest ?? cached.girvi_default_interest ?? 14),
        bank_account_holder: data.bank_account_holder ?? cached.bank_account_holder ?? DEFAULT_SETTINGS.bank_account_holder,
        bank_name: data.bank_name ?? cached.bank_name ?? '',
        bank_account_no: data.bank_account_no ?? cached.bank_account_no ?? '',
        bank_ifsc: data.bank_ifsc ?? cached.bank_ifsc ?? '',
        bank_branch: data.bank_branch ?? cached.bank_branch ?? '',
        default_sale_type: data.default_sale_type === 'NON GST' ? 'NON GST' : 'GST',
        gst_rate: Number(data.gst_rate ?? 3),
        hide_nongst: Boolean(data.hide_nongst),
        show_staff_name: Boolean(cached.show_staff_name ?? false),
        theme_mode: data.theme_mode === 'dark' ? 'dark' : 'light',
        categories,
        rate_labels: rateLabels,
        terms_gold: data.terms_gold || DEFAULT_SETTINGS.terms_gold,
        terms_silver: data.terms_silver || DEFAULT_SETTINGS.terms_silver,
        terms_nosepin: data.terms_nosepin || DEFAULT_SETTINGS.terms_nosepin,
        terms_booking: data.terms_booking || DEFAULT_SETTINGS.terms_booking
      };
      broadcastSettings(merged);
      return merged;
    }
  } catch {
    // Table may not be migrated yet; local cache works seamlessly
  }
  applyThemeMode(cached.theme_mode || 'light');
  return cached;
};

export const saveSettings = async (patch: Partial<AppSettings>): Promise<AppSettings> => {
  const current = getCachedSettings();
  const next: AppSettings = {
    ...current,
    ...patch,
    show_staff_name: patch.show_staff_name !== undefined ? Boolean(patch.show_staff_name) : Boolean(current.show_staff_name ?? false),
    categories: patch.categories ?? current.categories,
    rate_labels: patch.rate_labels ? { ...patch.rate_labels } : current.rate_labels
  };
  broadcastSettings(next);

  try {
    await supabase.from('app_settings').upsert(
      {
        id: 'default',
        shop_name: next.shop_name,
        tagline: next.tagline,
        address: next.address,
        gstin: next.gstin,
        phone: next.phone,
        email: next.email,
        default_sale_type: next.default_sale_type,
        gst_rate: next.gst_rate,
        hide_nongst: next.hide_nongst,
        theme_mode: next.theme_mode,
        categories_json: JSON.stringify(next.categories),
        rate_labels_json: JSON.stringify(next.rate_labels),
        terms_gold: next.terms_gold,
        terms_silver: next.terms_silver,
        terms_nosepin: next.terms_nosepin,
        terms_booking: next.terms_booking,
        updated_at: new Date().toISOString()
      },
      { onConflict: 'id' }
    );
  } catch (err) {
    console.warn('Settings persisted locally (Supabase app_settings sync skipped):', err);
  }

  return next;
};

export const useAppSettings = () => {
  const [settings, setSettings] = useState<AppSettings>(() => {
    const c = getCachedSettings();
    applyThemeMode(c.theme_mode || 'light');
    return c;
  });

  useEffect(() => {
    const onUpdate = (e: Event) => {
      const ce = e as CustomEvent<AppSettings>;
      if (ce.detail) {
        setSettings(ce.detail);
      } else {
        setSettings(getCachedSettings());
      }
    };
    window.addEventListener(SETTINGS_EVENT, onUpdate);
    window.addEventListener('storage', onUpdate);
    return () => {
      window.removeEventListener(SETTINGS_EVENT, onUpdate);
      window.removeEventListener('storage', onUpdate);
    };
  }, []);

  return { settings, updateSettings: saveSettings };
};
