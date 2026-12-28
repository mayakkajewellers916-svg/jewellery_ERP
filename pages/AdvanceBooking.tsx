'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  CalendarCheck,
  Plus,
  Search,
  RefreshCw,
  Printer,
  Edit2,
  Trash2,
  X,
  Save,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  UserPlus,
  Lock,
  IndianRupee,
  ListChecks,
  Eye,
  RotateCcw
} from 'lucide-react';
import { Button, Input, Select, Card, toast } from '../components/UIComponents';
import { AdvanceBookingPrint } from '../components/AdvanceBookingPrint';
import { exportToExcel } from '../components/exportUtils';
import { useAutoRefresh } from '../hooks/useAutoRefresh';
import {
  getAdvanceBookings,
  createAdvanceBooking,
  updateAdvanceBooking,
  deleteAdvanceBooking,
  getBookingPayments,
  createBookingPayment,
  deleteBookingPayment,
  searchCustomers,
  createCustomer,
  createBill,
  createBillItems,
  generateBillNo,
  getDailyRates,
  createExchange,
  generateURDNo
} from '../db';
import { useAppSettings } from '../utils/appSettings';
import { usePermissions } from '../utils/permissions';
import { Customer, AdvanceBookingPayment } from '../types';

interface BookingItemRow {
  id: string;
  name: string;
  metalType: string;
  weight: number;
  purity: string;
  rate: number;
  makingCharges: number;
  makingChargesType: 'rs' | 'pct';
  makingChargesInput: string;
  lineTotal: number;
}

const DEFAULT_RATES: Record<string, number> = {
  '24K (Pure)': 7800,
  '22K (916)': 7200,
  '18K (750)': 5900,
  '14K (585)': 4600,
  'Silver (925)': 100,
  'Silver (70)': 80,
  'Selam Silver': 80,
  'Platinum (950)': 4200,
  'Custom': 0
};

const METAL_OPTIONS = ['Gold', 'Silver', 'Rose Gold', 'Platinum', 'Other'] as const;

const PURITIES_BY_METAL: Record<string, string[]> = {
  Gold: ['24K (Pure)', '22K (916)', '18K (750)', '14K (585)'],
  Silver: ['Silver (925)', 'Silver (70)', 'Selam Silver'],
  'Rose Gold': ['18K (750)', '14K (585)', '22K (916)'],
  Platinum: ['Platinum (950)', 'Custom'],
  Other: ['Custom', '22K (916)', '18K (750)', 'Silver (925)']
};

interface BookingUrdMeta {
  enabled: boolean;
  metal: 'Old Gold' | 'Old Silver';
  particulars: string;
  hsnCode: string;
  weight: number;
  purity: string;
  rate: number;
  amount: number;
}

const emptyUrdForm = () => ({
  enabled: false,
  metal: 'Old Gold' as 'Old Gold' | 'Old Silver',
  particulars: '',
  hsnCode: '7113',
  weight: '',
  purity: '22K',
  rate: '',
  amountInput: '',
  saveToUrdRegister: true
});

interface BookingAdvanceMetalMeta {
  enabled: boolean;
  metal: 'Gold' | 'Silver';
  purity: string;
  weight: number;
  rate: number;
  value: number;
  notes?: string;
}

const emptyAdvanceMetalForm = () => ({
  enabled: false,
  metal: 'Gold' as 'Gold' | 'Silver',
  purity: '22K (916)',
  weight: '',
  rate: '',
  valueInput: '',
  notes: ''
});

const parseNotesPayload = (rawNotes: string) => {
  if (!rawNotes) {
    return {
      items: [] as BookingItemRow[],
      text: '',
      saleType: 'GST',
      oldGoldAmount: 0,
      urdDetails: null as BookingUrdMeta | null,
      advanceMetal: null as BookingAdvanceMetalMeta | null,
      priceLocked: false
    };
  }
  try {
    const parsed = JSON.parse(rawNotes);
    if (parsed && typeof parsed === 'object' && parsed.__bookingMeta) {
      return {
        items: Array.isArray(parsed.items) ? parsed.items : [],
        text: parsed.text || '',
        saleType: parsed.saleType || 'GST',
        oldGoldAmount: Number(parsed.oldGoldAmount || 0),
        urdDetails: parsed.urdDetails || null,
        advanceMetal: parsed.advanceMetal || null,
        priceLocked: !!parsed.priceLocked
      };
    }
  } catch {
    // Plain text notes
  }
  return {
    items: [] as BookingItemRow[],
    text: rawNotes,
    saleType: 'GST',
    oldGoldAmount: 0,
    urdDetails: null as BookingUrdMeta | null,
    advanceMetal: null as BookingAdvanceMetalMeta | null,
    priceLocked: false
  };
};

export const AdvanceBooking: React.FC = () => {
  const { settings } = useAppSettings();
  const { canWrite, canEditBills, canAuthorizeNonGst, canExportData } = usePermissions();
  const hideNonGst = !!settings.hide_nongst;
  const forceGstOnly = hideNonGst || !canAuthorizeNonGst;

  const [bookings, setBookings] = useState<any[]>([]);
  const [allPayments, setAllPayments] = useState<AdvanceBookingPayment[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'overview' | 'transactions'>('overview');
  const [statusFilter, setStatusFilter] = useState<'all' | 'not_delivered' | 'delivered' | 'completed' | 'cancelled'>('all');
  const [searchTerm, setSearchTerm] = useState('');

  // Multi-Advance (2nd, 3rd, Nth installment) Modal State (#8)
  const [advanceModalBooking, setAdvanceModalBooking] = useState<any | null>(null);
  const [newAdvAmount, setNewAdvAmount] = useState('');
  const [newAdvDate, setNewAdvDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [newAdvMode, setNewAdvMode] = useState('cash');
  const [newAdvNotes, setNewAdvNotes] = useState('');
  const [savingAdv, setSavingAdv] = useState(false);

  useEffect(() => {
    if (forceGstOnly) setSaleType('GST');
  }, [forceGstOnly]);

  // Daily Rates
  const [ratesByPurity, setRatesByPurity] = useState<Record<string, number>>(DEFAULT_RATES);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingBooking, setEditingBooking] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);

  // Customer selection inside modal
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerResults, setCustomerResults] = useState<Customer[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [newCustAddress, setNewCustAddress] = useState('');

  // Order Details inside modal
  const [bookingDate, setBookingDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [deliveryDate, setDeliveryDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 15);
    return d.toISOString().split('T')[0];
  });
  const [saleType, setSaleType] = useState<'GST' | 'NON-GST'>('GST');
  const [items, setItems] = useState<BookingItemRow[]>([]);
  const [oldGoldAmount, setOldGoldAmount] = useState<string>('0');
  const [urdForm, setUrdForm] = useState(emptyUrdForm);
  const [advMetalForm, setAdvMetalForm] = useState(emptyAdvanceMetalForm);
  const [priceLocked, setPriceLocked] = useState<boolean>(false);
  const [manualTotalOverride, setManualTotalOverride] = useState<string>('');
  const [advanceAmount, setAdvanceAmount] = useState<string>('0');
  const [bookingStatus, setBookingStatus] = useState<'active' | 'delivered' | 'cancelled' | 'completed'>('active');
  const [customerNotes, setCustomerNotes] = useState('');

  // Print Preview & Summary Modal State
  const [previewBooking, setPreviewBooking] = useState<any | null>(null);
  const [summaryBooking, setSummaryBooking] = useState<any | null>(null);

  const fetchBookings = async () => {
    setLoading(true);
    try {
      const data = await getAdvanceBookings();
      setBookings(data || []);
      try {
        const payData = await getBookingPayments();
        setAllPayments(payData || []);
      } catch {
        setAllPayments([]);
      }
    } catch (error: any) {
      console.error('Error loading advance bookings:', error);
      toast({ title: 'Error', description: error.message || 'Failed to load order bookings.', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBookings();

    // Load saved local or daily rates
    const loadRates = async () => {
      try {
        const localSaved = localStorage.getItem('gold_rates_today');
        if (localSaved) {
          const parsed = JSON.parse(localSaved);
          setRatesByPurity({
            '24K (Pure)': Number(parsed.goldStd) || DEFAULT_RATES['24K (Pure)'],
            '22K (916)': Number(parsed.gold22k) || DEFAULT_RATES['22K (916)'],
            '18K (750)': Number(parsed.gold18k) || DEFAULT_RATES['18K (750)'],
            'Silver (925)': Number(parsed.silver925) || DEFAULT_RATES['Silver (925)'],
            'Silver (70)': Number(parsed.silver70) || DEFAULT_RATES['Silver (70)']
          });
          return;
        }
        const today = new Date().toISOString().split('T')[0];
        const dbRates = await getDailyRates(today);
        if (dbRates && dbRates.length > 0) {
          const next = { ...DEFAULT_RATES };
          dbRates.forEach((r: any) => {
            const mt = String(r.metal_type || '').toLowerCase();
            const val = Number(r.rate_per_gram || 0);
            if (val <= 0) return;
            if (mt === 'gold' || mt.includes('24')) next['24K (Pure)'] = val;
            else if (mt === 'gold_916' || mt.includes('22') || mt.includes('916')) next['22K (916)'] = val;
            else if (mt === 'gold_750' || mt.includes('18') || mt.includes('750')) next['18K (750)'] = val;
            else if (mt === 'silver_92' || mt.includes('925')) next['Silver (925)'] = val;
            else if (mt === 'silver_70' || mt.includes('70')) next['Silver (70)'] = val;
          });
          setRatesByPurity(next);
        }
      } catch {
        // Use fallback rates
      }
    };
    loadRates();
  }, []);

  useAutoRefresh(fetchBookings);

  // Customer search debounce
  useEffect(() => {
    const q = customerSearch.trim();
    if (!q) {
      setCustomerResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await searchCustomers(q);
        setCustomerResults(res || []);
      } catch {
        setCustomerResults([]);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [customerSearch]);

  const recalcRow = (row: BookingItemRow): BookingItemRow => {
    const base = (Number(row.weight) || 0) * (Number(row.rate) || 0);
    const mcInputVal = parseFloat(row.makingChargesInput) || 0;
    const mc = row.makingChargesType === 'pct' ? (base * mcInputVal) / 100 : mcInputVal;
    return {
      ...row,
      makingCharges: Math.round(mc),
      lineTotal: Math.round(base + mc)
    };
  };

  const addEmptyItemRow = () => {
    const defaultRate = ratesByPurity['22K (916)'] || 7200;
    setItems(prev => [
      ...prev,
      {
        id: `itm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: '',
        metalType: 'Gold',
        weight: 0,
        purity: '22K (916)',
        rate: defaultRate,
        makingCharges: 0,
        makingChargesType: 'rs',
        makingChargesInput: '0',
        lineTotal: 0
      }
    ]);
  };

  const updateItemRow = (id: string, patch: Partial<BookingItemRow>) => {
    setItems(prev =>
      prev.map(row => {
        if (row.id !== id) return row;
        const merged = { ...row, ...patch };
        if (patch.metalType !== undefined && patch.purity === undefined) {
          const validPurities = PURITIES_BY_METAL[patch.metalType] || Object.keys(DEFAULT_RATES);
          const defaultPurity =
            patch.metalType === 'Gold'
              ? '22K (916)'
              : patch.metalType === 'Silver'
              ? 'Silver (925)'
              : patch.metalType === 'Rose Gold'
              ? '18K (750)'
              : patch.metalType === 'Platinum'
              ? 'Platinum (950)'
              : validPurities[0];
          merged.purity = defaultPurity;
          if (ratesByPurity[defaultPurity] !== undefined && patch.rate === undefined) {
            merged.rate = ratesByPurity[defaultPurity];
          }
        }
        if (patch.purity && ratesByPurity[patch.purity] !== undefined && patch.rate === undefined) {
          merged.rate = ratesByPurity[patch.purity];
          if (patch.metalType === undefined) {
            if (patch.purity.toLowerCase().includes('silver') || patch.purity.toLowerCase().includes('payal')) {
              merged.metalType = 'Silver';
            } else if (patch.purity.toLowerCase().includes('platinum')) {
              merged.metalType = 'Platinum';
            } else if (!merged.metalType || merged.metalType === 'Silver' || merged.metalType === 'Platinum') {
              merged.metalType = 'Gold';
            }
          }
        }
        return recalcRow(merged);
      })
    );
  };

  const removeItemRow = (id: string) => {
    setItems(prev => prev.filter(r => r.id !== id));
  };

  // Financial Calculations inside Modal (Matches SalesBill: Subtotal - URD -> GST -> Total!)
  const gstRateFraction = (Number(settings.gst_rate) || 3) / 100;
  const calcSubtotal = useMemo(() => items.reduce((s, r) => s + (r.lineTotal || 0), 0), [items]);
  const effectiveSaleType = forceGstOnly ? 'GST' : saleType;
  const computedUrdValue = useMemo(() => {
    if (!urdForm.enabled) return Math.max(0, parseFloat(oldGoldAmount) || 0);
    const direct = parseFloat(urdForm.amountInput);
    if (!isNaN(direct) && direct > 0) return Math.round(direct);
    const w = parseFloat(urdForm.weight) || 0;
    const r = parseFloat(urdForm.rate) || 0;
    return Math.round(w * r);
  }, [urdForm, oldGoldAmount]);
  const parsedOldGold = computedUrdValue;
  const taxableAfterUrd = Math.max(0, calcSubtotal - parsedOldGold);
  const calcGst = useMemo(
    () => (effectiveSaleType === 'GST' ? Math.round(taxableAfterUrd * gstRateFraction) : 0),
    [taxableAfterUrd, effectiveSaleType, gstRateFraction]
  );
  const computedTotal = Math.max(0, taxableAfterUrd + calcGst);
  const finalOrderTotal =
    priceLocked && manualTotalOverride.trim() !== '' ? Math.max(0, parseFloat(manualTotalOverride) || 0) : computedTotal;
  const computedAdvMetalValue = useMemo(() => {
    if (!advMetalForm.enabled) return 0;
    const direct = parseFloat(advMetalForm.valueInput);
    if (!isNaN(direct) && direct > 0) return Math.round(direct);
    const w = parseFloat(advMetalForm.weight) || 0;
    const r = parseFloat(advMetalForm.rate) || 0;
    return Math.round(w * r);
  }, [advMetalForm]);
  const parsedCashAdvance = parseFloat(advanceAmount) || 0;
  const parsedAdvance = parsedCashAdvance + computedAdvMetalValue;
  const balanceDue = Math.max(0, finalOrderTotal - parsedAdvance);

  const handleOpenCreate = () => {
    setEditingBooking(null);
    setSelectedCustomer(null);
    setCustomerSearch('');
    setCustomerResults([]);
    setNewCustName('');
    setNewCustPhone('');
    setNewCustAddress('');
    setBookingDate(new Date().toISOString().split('T')[0]);
    const d = new Date();
    d.setDate(d.getDate() + 15);
    setDeliveryDate(d.toISOString().split('T')[0]);
    setSaleType('GST');
    setItems([
      {
        id: `itm-${Date.now()}`,
        name: '',
        metalType: 'Gold',
        weight: 0,
        purity: '22K (916)',
        rate: ratesByPurity['22K (916)'] || 7200,
        makingCharges: 0,
        makingChargesType: 'rs',
        makingChargesInput: '0',
        lineTotal: 0
      }
    ]);
    setOldGoldAmount('0');
    setUrdForm(emptyUrdForm());
    setAdvMetalForm(emptyAdvanceMetalForm());
    setPriceLocked(false);
    setManualTotalOverride('');
    setAdvanceAmount('0');
    setBookingStatus('active');
    setCustomerNotes('');
    setIsModalOpen(true);
  };

  const handleOpenEdit = (booking: any) => {
    setEditingBooking(booking);
    const cust = booking.bills?.customers || null;
    setSelectedCustomer(cust);
    setNewCustName(cust?.name || booking.bills?.customer_name || '');
    setNewCustPhone(cust?.phone || booking.bills?.customer_phone || '');
    setNewCustAddress(cust?.address || '');
    setCustomerSearch('');
    setCustomerResults([]);
    setBookingDate(booking.booking_date || new Date().toISOString().split('T')[0]);
    setDeliveryDate(booking.delivery_date || new Date().toISOString().split('T')[0]);

    const meta = parseNotesPayload(booking.customer_notes || '');
    setSaleType(hideNonGst ? 'GST' : ((meta.saleType as 'GST' | 'NON-GST') || 'GST'));
    setItems(
      meta.items.length > 0
        ? meta.items
        : [
            {
              id: `itm-${Date.now()}`,
              name: booking.item_description || 'Custom Order',
              metalType: 'Gold',
              weight: 0,
              purity: '22K (916)',
              rate: ratesByPurity['22K (916)'] || 7200,
              makingCharges: 0,
              makingChargesType: 'rs',
              makingChargesInput: '0',
              lineTotal: Number(booking.total_amount || 0)
            }
          ]
    );
    setOldGoldAmount(String(meta.oldGoldAmount || 0));
    if (meta.urdDetails && (meta.urdDetails.enabled || Number(meta.urdDetails.amount || 0) > 0 || Number(meta.urdDetails.weight || 0) > 0)) {
      setUrdForm({
        enabled: true,
        metal: (meta.urdDetails.metal as 'Old Gold' | 'Old Silver') || 'Old Gold',
        particulars: meta.urdDetails.particulars || '',
        hsnCode: meta.urdDetails.hsnCode || '7113',
        weight: meta.urdDetails.weight ? String(meta.urdDetails.weight) : '',
        purity: meta.urdDetails.purity || '22K',
        rate: meta.urdDetails.rate ? String(meta.urdDetails.rate) : '',
        amountInput: meta.urdDetails.amount ? String(meta.urdDetails.amount) : String(meta.oldGoldAmount || ''),
        saveToUrdRegister: false
      });
    } else if (meta.oldGoldAmount > 0) {
      setUrdForm({
        ...emptyUrdForm(),
        enabled: true,
        amountInput: String(meta.oldGoldAmount),
        saveToUrdRegister: false
      });
    } else {
      setUrdForm(emptyUrdForm());
    }
    if (meta.advanceMetal && (meta.advanceMetal.enabled || Number(meta.advanceMetal.weight || 0) > 0)) {
      const mVal = Number(meta.advanceMetal.value || 0);
      setAdvMetalForm({
        enabled: true,
        metal: (meta.advanceMetal.metal as 'Gold' | 'Silver') || 'Gold',
        purity: meta.advanceMetal.purity || '22K (916)',
        weight: meta.advanceMetal.weight ? String(meta.advanceMetal.weight) : '',
        rate: meta.advanceMetal.rate ? String(meta.advanceMetal.rate) : '',
        valueInput: mVal > 0 ? String(mVal) : '',
        notes: meta.advanceMetal.notes || ''
      });
      setAdvanceAmount(String(Math.max(0, Number(booking.advance_amount || 0) - mVal)));
    } else {
      setAdvMetalForm(emptyAdvanceMetalForm());
      setAdvanceAmount(String(booking.advance_amount || 0));
    }
    setPriceLocked(meta.priceLocked);
    setManualTotalOverride(meta.priceLocked ? String(booking.total_amount || 0) : '');
    setBookingStatus(booking.booking_status || 'active');
    setCustomerNotes(meta.text || '');
    setIsModalOpen(true);
  };

  const handleSaveBooking = async () => {
    const validItems = items.filter(i => i.name.trim() !== '');
    if (validItems.length === 0) {
      toast({ title: 'Validation Error', description: 'Please add at least one jewellery item to the order.', variant: 'destructive' });
      return;
    }

    const custName = selectedCustomer?.name || newCustName.trim();
    if (!custName) {
      toast({ title: 'Validation Error', description: 'Please select or enter a customer name.', variant: 'destructive' });
      return;
    }

    setSaving(true);
    try {
      let customerId = selectedCustomer?.id || null;
      const custPhone = selectedCustomer?.phone || newCustPhone.trim();

      if (!customerId && custName) {
        const createdCust = await createCustomer({
          name: custName,
          phone: custPhone || null,
          address: newCustAddress.trim() || null
        });
        customerId = createdCust?.id || null;
      }

      const itemSummary = validItems
        .map(i => `${i.name} (${i.metalType || 'Gold'} ${i.purity}, ${i.weight.toFixed(3)}g)`)
        .join(', ');
      const urdDetailsPayload: BookingUrdMeta | null =
        urdForm.enabled && (parsedOldGold > 0 || (parseFloat(urdForm.weight) || 0) > 0)
          ? {
              enabled: true,
              metal: urdForm.metal,
              particulars: urdForm.particulars.trim() || `${urdForm.metal} Exchange`,
              hsnCode: urdForm.hsnCode.trim() || '7113',
              weight: parseFloat(urdForm.weight) || 0,
              purity: urdForm.purity || '22K',
              rate: parseFloat(urdForm.rate) || 0,
              amount: parsedOldGold
            }
          : null;

      const advMetalPayload: BookingAdvanceMetalMeta | null =
        advMetalForm.enabled && ((parseFloat(advMetalForm.weight) || 0) > 0 || computedAdvMetalValue > 0)
          ? {
              enabled: true,
              metal: advMetalForm.metal,
              purity: advMetalForm.purity || '22K (916)',
              weight: parseFloat(advMetalForm.weight) || 0,
              rate: parseFloat(advMetalForm.rate) || 0,
              value: computedAdvMetalValue,
              notes: advMetalForm.notes.trim() || undefined
            }
          : null;

      const notesPayload = JSON.stringify({
        __bookingMeta: true,
        items: validItems,
        text: customerNotes.trim(),
        saleType: effectiveSaleType,
        oldGoldAmount: parsedOldGold,
        urdDetails: urdDetailsPayload,
        advanceMetal: advMetalPayload,
        priceLocked
      });

      if (editingBooking) {
        await updateAdvanceBooking(editingBooking.id, {
          booking_date: bookingDate,
          delivery_date: deliveryDate,
          advance_amount: parsedAdvance,
          total_amount: finalOrderTotal,
          remaining_amount: balanceDue,
          item_description: itemSummary,
          customer_notes: notesPayload,
          booking_status: bookingStatus,
          updated_at: new Date().toISOString()
        });
        toast({ title: 'Booking Updated', description: `Order booking for ${custName} updated successfully.` });
      } else {
        // Create linked bill record so customer history & receipt numbering stay unified
        const billNo = await generateBillNo();
        let currentStaffId: string | null = null;
        try {
          const u = JSON.parse(localStorage.getItem('user') || '{}');
          currentStaffId = u.id || null;
        } catch {}

        const bill = await createBill({
          bill_no: `BK-${billNo}`,
          bill_date: bookingDate,
          customer_id: customerId,
          staff_id: currentStaffId,
          sale_type: effectiveSaleType === 'GST' ? 'gst' : 'nongst',
          subtotal: calcSubtotal,
          gst_amount: calcGst,
          old_gold_amount: parsedOldGold,
          grand_total: finalOrderTotal,
          discount: 0,
          payment_method: JSON.stringify([{ id: 'adv', type: 'cash', amount: String(parsedAdvance), reference: 'Advance' }]),
          bill_status: 'draft'
        });

        if (bill?.id) {
          await createBillItems(
            bill.id,
            validItems.map((it, idx) => ({
              sl_no: idx + 1,
              item_name: it.name,
              metal_type: it.metalType,
              purity: it.purity,
              gross_weight: it.weight,
              net_weight: it.weight,
              weight: it.weight,
              rate: it.rate,
              making_charges: it.makingCharges,
              making_charges_type: it.makingChargesType === 'pct' ? 'pct' : 'amt',
              making_charges_input: it.makingChargesInput || '',
              line_total: it.lineTotal
            }))
          );
        }

        const createdBk = await createAdvanceBooking({
          bill_id: bill?.id || null,
          booking_date: bookingDate,
          delivery_date: deliveryDate,
          advance_amount: parsedAdvance,
          total_amount: finalOrderTotal,
          remaining_amount: balanceDue,
          item_description: itemSummary,
          customer_notes: notesPayload,
          booking_status: bookingStatus
        });

        // Record 1st advance installment in advance_booking_payments
        if (createdBk?.id && parsedAdvance > 0) {
          try {
            await createBookingPayment({
              booking_id: createdBk.id,
              payment_date: bookingDate,
              amount: parsedAdvance,
              payment_method: 'cash',
              installment_no: 1,
              notes: '1st Advance (At Booking)'
            });
          } catch {}
        }

        // If URD was included and "Save to URD Register" is checked, create the matching URD voucher
        if (urdDetailsPayload && urdForm.saveToUrdRegister && parsedOldGold > 0) {
          try {
            const urdRefNo = await generateURDNo();
            const purityStr = urdDetailsPayload.purity || '22K';
            let purityNum = 22;
            if (purityStr.includes('24')) purityNum = 24;
            else if (purityStr.includes('18') || purityStr.includes('750')) purityNum = 18;
            else if (purityStr.includes('14')) purityNum = 14;
            else if (purityStr.includes('925')) purityNum = 92.5;
            else if (purityStr.includes('70')) purityNum = 70;
            await createExchange({
              reference_no: urdRefNo,
              customer_name: custName,
              customer_phone: custPhone || 'N/A',
              particulars: `${urdDetailsPayload.particulars} (Order ${bill?.bill_no || `BK-${createdBk?.id || ''}`})`,
              description: `${urdDetailsPayload.particulars} (Order ${bill?.bill_no || `BK-${createdBk?.id || ''}`})`,
              hsn_code: urdDetailsPayload.hsnCode || '7113',
              weight: urdDetailsPayload.weight || 0,
              purity: purityNum,
              rate: urdDetailsPayload.rate || 0,
              gst_rate: 0,
              gst_amount: 0,
              total: parsedOldGold,
              total_value: parsedOldGold,
              total_amount: parsedOldGold
            });
          } catch (urdErr) {
            console.warn('Linked URD voucher creation skipped:', urdErr);
          }
        }

        toast({ title: 'Order Booking Confirmed', description: `Booking created for ${custName} (Advance: ₹${parsedAdvance.toLocaleString()}).` });
      }

      setIsModalOpen(false);
      fetchBookings();
    } catch (error: any) {
      console.error('Error saving booking:', error);
      toast({ title: 'Save Failed', description: error.message || 'Could not save order booking.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const handleMarkStatus = async (booking: any, nextStatus: 'active' | 'delivered' | 'cancelled' | 'completed') => {
    try {
      await updateAdvanceBooking(booking.id, {
        booking_status: nextStatus,
        updated_at: new Date().toISOString()
      });
      toast({ title: 'Status Updated', description: `Order #${booking.id} marked as ${nextStatus.toUpperCase()}.` });
      fetchBookings();
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' });
    }
  };

  const handleDeleteBooking = async (id: number) => {
    if (!canEditBills) {
      toast({ title: 'Permission Denied', description: 'Your role does not allow deleting order bookings.', variant: 'destructive' });
      return;
    }
    if (!window.confirm('Are you sure you want to delete this order booking?')) return;
    try {
      await deleteAdvanceBooking(id);
      toast({ title: 'Booking Deleted', description: 'Order booking removed.' });
      fetchBookings();
    } catch (error: any) {
      toast({ title: 'Delete Failed', description: error.message, variant: 'destructive' });
    }
  };

  // Add 2nd, 3rd, Nth Advance Installment (#8)
  const handleAddSubsequentAdvance = async () => {
    if (!advanceModalBooking) return;
    const amt = parseFloat(newAdvAmount) || 0;
    if (amt <= 0) {
      toast({ title: 'Enter Amount', description: 'Please enter a valid advance amount.', variant: 'destructive' });
      return;
    }
    setSavingAdv(true);
    try {
      const existingList = allPayments.filter(p => p.booking_id === advanceModalBooking.id);
      const nextInstallmentNo = existingList.length > 0 ? existingList.length + 1 : (Number(advanceModalBooking.advance_amount || 0) > 0 ? 2 : 1);

      // If 1st advance existed before migration and isn't in payments table yet, seed it so ledger sums accurately
      if (existingList.length === 0 && Number(advanceModalBooking.advance_amount || 0) > 0) {
        await createBookingPayment({
          booking_id: advanceModalBooking.id,
          payment_date: advanceModalBooking.booking_date || newAdvDate,
          amount: Number(advanceModalBooking.advance_amount),
          payment_method: 'cash',
          installment_no: 1,
          notes: '1st Advance (Initial)'
        });
      }

      await createBookingPayment({
        booking_id: advanceModalBooking.id,
        payment_date: newAdvDate,
        amount: amt,
        payment_method: newAdvMode,
        installment_no: nextInstallmentNo,
        notes: newAdvNotes.trim() || `${nextInstallmentNo}${nextInstallmentNo === 2 ? 'nd' : nextInstallmentNo === 3 ? 'rd' : 'th'} Advance`
      });

      const newTotalAdvance = Number(advanceModalBooking.advance_amount || 0) + amt;
      const newRemaining = Math.max(0, Number(advanceModalBooking.total_amount || 0) - newTotalAdvance);
      await updateAdvanceBooking(advanceModalBooking.id, {
        advance_amount: newTotalAdvance,
        remaining_amount: newRemaining,
        updated_at: new Date().toISOString()
      });

      toast({
        title: `Advance #${nextInstallmentNo} Recorded`,
        description: `Added ₹${amt.toLocaleString('en-IN')}. Total Paid: ₹${newTotalAdvance.toLocaleString('en-IN')} • Balance: ₹${newRemaining.toLocaleString('en-IN')}`
      });
      setNewAdvAmount('');
      setNewAdvNotes('');
      const refreshed = await getAdvanceBookings();
      setBookings(refreshed || []);
      const updatedBk = (refreshed || []).find((b: any) => b.id === advanceModalBooking.id);
      if (updatedBk) setAdvanceModalBooking(updatedBk);
      const payData = await getBookingPayments();
      setAllPayments(payData || []);
    } catch (err: any) {
      toast({
        title: 'Error Recording Advance',
        description: err.message || 'Ensure schema_v2_migration.sql has been run in Supabase.',
        variant: 'destructive'
      });
    } finally {
      setSavingAdv(false);
    }
  };

  const handleDeleteAdvanceInstallment = async (pay: AdvanceBookingPayment) => {
    if (!advanceModalBooking || !window.confirm(`Delete Advance #${pay.installment_no} (₹${pay.amount})?`)) return;
    try {
      await deleteBookingPayment(pay.id);
      const newTotalAdvance = Math.max(0, Number(advanceModalBooking.advance_amount || 0) - Number(pay.amount || 0));
      const newRemaining = Math.max(0, Number(advanceModalBooking.total_amount || 0) - newTotalAdvance);
      await updateAdvanceBooking(advanceModalBooking.id, {
        advance_amount: newTotalAdvance,
        remaining_amount: newRemaining,
        updated_at: new Date().toISOString()
      });
      toast({ title: 'Installment Deleted', description: 'Advance totals recalculated.' });
      fetchBookings();
      setAdvanceModalBooking({ ...advanceModalBooking, advance_amount: newTotalAdvance, remaining_amount: newRemaining });
    } catch (err: any) {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    }
  };

  // Filtered bookings (with Hide Non-GST #9 and Delivered / Not Delivered filters #8)
  const filteredBookings = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return bookings.filter(b => {
      const meta = parseNotesPayload(b.customer_notes || '');
      const rawType = (meta.saleType || b.bills?.sale_type || 'GST').toUpperCase();
      const isNonGst = rawType.includes('NON') || rawType === 'NOGST';
      if (hideNonGst && isNonGst) {
        return false;
      }
      const matchesStatus =
        statusFilter === 'all'
          ? true
          : statusFilter === 'not_delivered'
          ? b.booking_status === 'active'
          : b.booking_status === statusFilter;
      const custName = (b.bills?.customers?.name || b.bills?.customer_name || '').toLowerCase();
      const custPhone = (b.bills?.customers?.phone || b.bills?.customer_phone || '').toLowerCase();
      const billNo = (b.bills?.bill_no || `BK-${b.id}`).toLowerCase();
      const desc = (b.item_description || '').toLowerCase();
      const matchesSearch = !q || custName.includes(q) || custPhone.includes(q) || billNo.includes(q) || desc.includes(q);
      return matchesStatus && matchesSearch;
    });
  }, [bookings, statusFilter, searchTerm, hideNonGst]);

  // KPI metrics
  const kpis = useMemo(() => {
    const activeCount = filteredBookings.filter(b => b.booking_status === 'active').length;
    const totalAdvance = filteredBookings.reduce((s, b) => s + Number(b.advance_amount || 0), 0);
    const totalValue = filteredBookings.reduce((s, b) => s + Number(b.total_amount || 0), 0);
    const pendingBalance = filteredBookings
      .filter(b => b.booking_status === 'active')
      .reduce((s, b) => s + Math.max(0, Number(b.total_amount || 0) - Number(b.advance_amount || 0)), 0);
    const coveragePct = totalValue > 0 ? Math.round((totalAdvance / totalValue) * 100) : 0;
    return { activeCount, totalAdvance, pendingBalance, coveragePct };
  }, [filteredBookings]);

  const handleExportExcel = () => {
    if (filteredBookings.length === 0) {
      toast({ title: 'Export Warning', description: 'No order bookings available to export.', variant: 'destructive' });
      return;
    }
    const rows = filteredBookings.map(b => ({
      Booking_No: b.bills?.bill_no || `BK-${b.id}`,
      Booking_Date: b.booking_date,
      Delivery_Date: b.delivery_date,
      Customer: b.bills?.customers?.name || b.bills?.customer_name || 'Walk-in',
      Phone: b.bills?.customers?.phone || b.bills?.customer_phone || '',
      Items: b.item_description || '',
      Total_Amount: Number(b.total_amount || 0),
      Advance_Paid: Number(b.advance_amount || 0),
      Balance_Due: Math.max(0, Number(b.total_amount || 0) - Number(b.advance_amount || 0)),
      Status: (b.booking_status || 'active').toUpperCase()
    }));
    exportToExcel(rows, 'Mayakka_Order_Bookings_Report');
    toast({ title: 'Excel Exported', description: `${rows.length} order booking records downloaded.` });
  };

  const buildPrintProps = (booking: any) => {
    const meta = parseNotesPayload(booking.customer_notes || '');
    const subtotal = meta.items.reduce((s, i) => s + (i.lineTotal || 0), 0) || Number(booking.total_amount || 0);
    const urdDed = Number(meta.oldGoldAmount || 0);
    const preGst = Math.max(0, subtotal - urdDed);
    const gstAmt = meta.saleType === 'GST' ? Math.round(preGst * ((Number(settings.gst_rate) || 3) / 100)) : 0;
    const total = Number(booking.total_amount || 0);
    const adv = Number(booking.advance_amount || 0);
    return {
      bookingNo: booking.bills?.bill_no || `BK-${String(booking.id).padStart(4, '0')}`,
      bookingDate: booking.booking_date,
      deliveryDate: booking.delivery_date,
      customerName: booking.bills?.customers?.name || booking.bills?.customer_name || 'Walk-in Customer',
      customerPhone: booking.bills?.customers?.phone || booking.bills?.customer_phone || '',
      customerAddress: booking.bills?.customers?.address || '',
      saleType: meta.saleType || 'GST',
      subtotal,
      gstAmount: gstAmt,
      oldGoldAmount: meta.oldGoldAmount || 0,
      urdDetails: meta.urdDetails || null,
      advanceMetal: meta.advanceMetal || null,
      items: meta.items,
      itemDescription: booking.item_description,
      totalAmount: total,
      advanceAmount: adv,
      balanceDue: Math.max(0, total - adv),
      notes: meta.text
    };
  };

  return (
    <div className="min-h-full lg:h-full flex flex-col bg-app-bg lg:overflow-hidden font-sans relative">
      {/* 1. HEADER */}
      <div className="bg-white border-b border-gray-200 px-4 lg:px-8 py-4 flex flex-wrap justify-between items-center gap-3 shadow-sm shrink-0 print:hidden">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-full bg-royal-900 text-gold-500 flex items-center justify-center shadow-md shrink-0">
            <CalendarCheck size={20} />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-charcoal-900 tracking-tight leading-none">
              Order Advance Booking
            </h2>
            <p className="text-xs text-gray-500 font-medium mt-1">
              Custom Jewellery Orders, Advance Receipts & Delivery Tracking
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button variant="outline" size="sm" onClick={fetchBookings} className="bg-white">
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </Button>
          {canExportData && (
            <button
              type="button"
              onClick={handleExportExcel}
              className="bg-green-700 hover:bg-green-800 text-white px-3 py-2 rounded-lg text-xs font-bold tracking-wide flex items-center gap-1.5 transition-all shadow-sm cursor-pointer"
            >
              <FileSpreadsheet size={14} /> Export Excel
            </button>
          )}
          {canWrite && (
            <Button onClick={handleOpenCreate} className="btn-gold-gradient shadow-md text-xs px-4 py-2.5">
              <Plus size={16} /> New Order Booking
            </Button>
          )}
        </div>
      </div>

      {/* 2. KPI CARDS */}
      <div className="px-4 lg:px-8 pt-4 pb-2 grid grid-cols-2 lg:grid-cols-4 gap-3 lg:gap-5 shrink-0 print:hidden">
        <Card className="!p-4 border-l-4 border-l-gold-500 flex items-center justify-between shadow-sm bg-white">
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Active Bookings</p>
            <h3 className="text-2xl font-bold text-charcoal-900 mt-0.5">{kpis.activeCount}</h3>
          </div>
          <div className="w-10 h-10 bg-gold-100 rounded-full flex items-center justify-center text-gold-600">
            <Clock size={20} />
          </div>
        </Card>

        <Card className="!p-4 border-l-4 border-l-emerald-600 flex items-center justify-between shadow-sm bg-white">
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Advance Collected</p>
            <h3 className="text-xl sm:text-2xl font-mono font-bold text-emerald-700 mt-0.5">
              ₹{kpis.totalAdvance.toLocaleString('en-IN')}
            </h3>
          </div>
          <div className="w-10 h-10 bg-emerald-50 rounded-full flex items-center justify-center text-emerald-600">
            <IndianRupee size={20} />
          </div>
        </Card>

        <Card className="!p-4 border-l-4 border-l-rose-500 flex items-center justify-between shadow-sm bg-white">
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Pending Balance</p>
            <h3 className="text-xl sm:text-2xl font-mono font-bold text-rose-600 mt-0.5">
              ₹{kpis.pendingBalance.toLocaleString('en-IN')}
            </h3>
          </div>
          <div className="w-10 h-10 bg-rose-50 rounded-full flex items-center justify-center text-rose-600">
            <ListChecks size={20} />
          </div>
        </Card>

        <Card className="!p-4 border-l-4 border-l-royal-800 flex items-center justify-between shadow-sm bg-white">
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Advance Coverage</p>
            <h3 className="text-2xl font-mono font-bold text-royal-800 mt-0.5">{kpis.coveragePct}%</h3>
          </div>
          <div className="w-10 h-10 bg-royal-50 rounded-full flex items-center justify-center text-royal-800">
            <CheckCircle2 size={20} />
          </div>
        </Card>
      </div>

      {/* 3. TABS, FILTER & SEARCH */}
      <div className="px-4 lg:px-8 py-3 flex flex-col md:flex-row md:items-center md:justify-between gap-3 shrink-0 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex bg-white border border-gray-200 rounded-lg p-1 shadow-sm">
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className={`px-3 py-1.5 rounded-md text-xs font-bold uppercase tracking-wide cursor-pointer transition-colors ${
                activeTab === 'overview' ? 'bg-royal-900 text-gold-500' : 'text-charcoal-700 hover:bg-gray-50'
              }`}
            >
              Bookings Overview
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('transactions')}
              className={`px-3 py-1.5 rounded-md text-xs font-bold uppercase tracking-wide cursor-pointer transition-colors ${
                activeTab === 'transactions' ? 'bg-royal-900 text-gold-500' : 'text-charcoal-700 hover:bg-gray-50'
              }`}
            >
              Advance Ledger
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5 bg-white border border-gray-200 rounded-lg p-1 shadow-sm">
            {[
              { id: 'all', label: 'All' },
              { id: 'not_delivered', label: 'Not Delivered' },
              { id: 'delivered', label: 'Delivered' },
              { id: 'completed', label: 'Completed' },
              { id: 'cancelled', label: 'Cancelled' }
            ].map(f => (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id as any)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold uppercase cursor-pointer transition-colors ${
                  statusFilter === f.id
                    ? 'bg-gold-500 text-charcoal-900 shadow-sm'
                    : 'text-charcoal-700 hover:bg-gray-100'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative w-full md:w-80">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
          <input
            type="text"
            placeholder="Search customer, booking no, item..."
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-4 py-2 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-gold-500 focus:ring-1 focus:ring-gold-500 shadow-sm"
          />
        </div>
      </div>

      {/* 4. DATA TABLE & MOBILE CARDS */}
      <div className="flex-1 px-4 lg:px-8 pb-24 lg:pb-6 lg:overflow-hidden flex flex-col print:hidden">
        <div className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden flex flex-col min-h-[360px] lg:min-h-0 lg:h-full">
          {/* Mobile Booking Cards (< md) */}
          <div className="md:hidden divide-y divide-gray-100 overflow-y-auto flex-1">
            {loading ? (
              <div className="py-16 text-center text-gray-400">
                <RefreshCw className="animate-spin mx-auto mb-2" size={24} />
                <span className="text-xs font-bold uppercase">Loading Order Bookings...</span>
              </div>
            ) : filteredBookings.length === 0 ? (
              <div className="py-16 text-center text-gray-400 text-xs italic px-4">
                No advance bookings found. Tap "+ New Order Booking" above.
              </div>
            ) : (
              filteredBookings.map(booking => {
                const total = Number(booking.total_amount || 0);
                const adv = Number(booking.advance_amount || 0);
                const bal = Math.max(0, total - adv);
                const custName = booking.bills?.customers?.name || booking.bills?.customer_name || 'Walk-in Customer';
                return (
                  <div
                    key={booking.id}
                    onClick={() => setSummaryBooking(booking)}
                    className="p-3.5 space-y-2.5 cursor-pointer active:bg-gold-50/40"
                  >
                    <div className="flex justify-between items-start gap-2">
                      <div className="min-w-0">
                        <span className="font-mono font-bold text-xs text-royal-900">
                          {booking.bills?.bill_no || `BK-${String(booking.id).padStart(4, '0')}`}
                        </span>
                        <p className="font-bold text-sm text-charcoal-900 truncate">{custName}</p>
                        <p className="text-xs text-gray-500 line-clamp-2">{booking.item_description || '-'}</p>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase border shrink-0 ${
                          booking.booking_status === 'active'
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : booking.booking_status === 'delivered' || booking.booking_status === 'completed'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-rose-50 text-rose-700 border-rose-200'
                        }`}
                      >
                        {booking.booking_status || 'active'}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 bg-gray-50 p-2 rounded-lg text-[11px] font-mono">
                      <div>
                        <span className="block text-[9px] font-sans uppercase text-gray-400">Total</span>
                        <span className="font-bold">₹{total.toLocaleString('en-IN')}</span>
                      </div>
                      <div>
                        <span className="block text-[9px] font-sans uppercase text-gray-400">Paid</span>
                        <span className="font-bold text-emerald-700">₹{adv.toLocaleString('en-IN')}</span>
                      </div>
                      <div className="text-right">
                        <span className="block text-[9px] font-sans uppercase text-gray-400">Due</span>
                        <span className="font-bold text-rose-600">₹{bal.toLocaleString('en-IN')}</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1" onClick={e => e.stopPropagation()}>
                      <span className="text-[10px] font-mono text-gray-500">
                        Del: {booking.delivery_date ? new Date(booking.delivery_date).toLocaleDateString('en-GB') : '-'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setAdvanceModalBooking(booking);
                            setNewAdvAmount('');
                            setNewAdvNotes('');
                            setNewAdvDate(new Date().toISOString().split('T')[0]);
                          }}
                          className="px-2.5 py-1 bg-emerald-600 text-white rounded text-[10px] font-bold uppercase"
                        >
                          + Advance
                        </button>
                        <button onClick={() => setPreviewBooking(booking)} className="p-1.5 bg-gold-50 text-gold-700 rounded">
                          <Printer size={14} />
                        </button>
                        {booking.booking_status === 'active' && (
                          <button onClick={() => handleMarkStatus(booking, 'delivered')} className="p-1.5 bg-emerald-50 text-emerald-600 rounded">
                            <CheckCircle2 size={14} />
                          </button>
                        )}
                        <button onClick={() => handleOpenEdit(booking)} className="p-1.5 bg-blue-50 text-blue-600 rounded">
                          <Edit2 size={14} />
                        </button>
                        <button onClick={() => handleDeleteBooking(booking.id)} className="p-1.5 bg-rose-50 text-rose-500 rounded">
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Desktop Table (md+) */}
          <div className="hidden md:block overflow-auto flex-1">
            {activeTab === 'overview' ? (
              <table className="w-full min-w-[880px] text-left text-sm">
                <thead className="bg-gray-50 border-b border-gray-200 text-charcoal-700 font-bold uppercase text-[11px] tracking-wider sticky top-0 z-10">
                  <tr>
                    <th className="py-3.5 px-5">Booking No / Date</th>
                    <th className="py-3.5 px-5">Customer</th>
                    <th className="py-3.5 px-5">Order Details</th>
                    <th className="py-3.5 px-5">Delivery Date</th>
                    <th className="py-3.5 px-5 text-right">Order Total</th>
                    <th className="py-3.5 px-5 text-right">Advance / Bal</th>
                    <th className="py-3.5 px-5 text-center">Status</th>
                    <th className="py-3.5 px-5 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="py-16 text-center text-gray-400">
                        <RefreshCw className="animate-spin mx-auto mb-2" size={24} />
                        <span className="text-xs font-bold uppercase tracking-widest">Loading Order Bookings...</span>
                      </td>
                    </tr>
                  ) : filteredBookings.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-16 text-center text-gray-400 italic">
                        No advance bookings found. Click "New Order Booking" to create one.
                      </td>
                    </tr>
                  ) : (
                    filteredBookings.map(booking => {
                      const total = Number(booking.total_amount || 0);
                      const adv = Number(booking.advance_amount || 0);
                      const bal = Math.max(0, total - adv);
                      const custName = booking.bills?.customers?.name || booking.bills?.customer_name || 'Walk-in Customer';
                      const custPhone = booking.bills?.customers?.phone || booking.bills?.customer_phone || '';
                      return (
                        <tr
                          key={booking.id}
                          onClick={() => setSummaryBooking(booking)}
                          className="hover:bg-gold-50/25 transition-colors cursor-pointer"
                        >
                          <td className="py-3.5 px-5">
                            <p className="font-mono font-bold text-royal-900 text-xs">
                              {booking.bills?.bill_no || `BK-${String(booking.id).padStart(4, '0')}`}
                            </p>
                            <p className="text-[11px] text-gray-500">
                              {booking.booking_date ? new Date(booking.booking_date).toLocaleDateString('en-GB') : '-'}
                            </p>
                          </td>
                          <td className="py-3.5 px-5">
                            <p className="font-bold text-charcoal-900">{custName}</p>
                            {custPhone && <p className="text-[11px] font-mono text-gray-500">{custPhone}</p>}
                          </td>
                          <td className="py-3.5 px-5 max-w-[240px]">
                            <p className="text-xs font-medium text-charcoal-800 line-clamp-2">
                              {booking.item_description || '-'}
                            </p>
                            {(() => {
                              const m = parseNotesPayload(booking.customer_notes || '');
                              return m.oldGoldAmount > 0 ? (
                                <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-pink-50 text-pink-700 border border-pink-200 font-mono text-[10px] font-bold">
                                  URD: -₹{m.oldGoldAmount.toLocaleString('en-IN')}
                                </span>
                              ) : null;
                            })()}
                          </td>
                          <td className="py-3.5 px-5 font-mono text-xs font-bold text-charcoal-800">
                            {booking.delivery_date ? new Date(booking.delivery_date).toLocaleDateString('en-GB') : '-'}
                          </td>
                          <td className="py-3.5 px-5 text-right font-mono font-bold text-charcoal-900">
                            ₹{total.toLocaleString('en-IN')}
                          </td>
                          <td className="py-3.5 px-5 text-right font-mono text-xs">
                            <p className="font-bold text-emerald-700">Paid: ₹{adv.toLocaleString('en-IN')}</p>
                            <p className="font-bold text-rose-600">Due: ₹{bal.toLocaleString('en-IN')}</p>
                          </td>
                          <td className="py-3.5 px-5 text-center">
                            <span
                              className={`inline-block px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                                booking.booking_status === 'active'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : booking.booking_status === 'delivered' || booking.booking_status === 'completed'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-rose-50 text-rose-700 border-rose-200'
                              }`}
                            >
                              {booking.booking_status || 'active'}
                            </span>
                          </td>
                          <td className="py-3.5 px-5 text-center" onClick={e => e.stopPropagation()}>
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setSummaryBooking(booking)}
                                className="p-1.5 hover:bg-royal-50 text-royal-800 rounded transition-colors cursor-pointer"
                                title="View Booking Summary"
                              >
                                <Eye size={16} />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setAdvanceModalBooking(booking);
                                  setNewAdvAmount('');
                                  setNewAdvNotes('');
                                  setNewAdvDate(new Date().toISOString().split('T')[0]);
                                }}
                                className="px-2 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-[10px] font-bold uppercase tracking-wide cursor-pointer shadow-sm"
                                title="Record 2nd / 3rd / Nth Advance Payment"
                              >
                                + Advance
                              </button>
                              <button
                                type="button"
                                onClick={() => setPreviewBooking(booking)}
                                className="p-1.5 hover:bg-gold-50 text-gold-600 rounded transition-colors cursor-pointer"
                                title="Print A5 Booking Receipt"
                              >
                                <Printer size={16} />
                              </button>
                              {booking.booking_status === 'active' && (
                                <button
                                  type="button"
                                  onClick={() => handleMarkStatus(booking, 'delivered')}
                                  className="p-1.5 hover:bg-emerald-50 text-emerald-600 rounded transition-colors cursor-pointer"
                                  title="Mark Delivered"
                                >
                                  <CheckCircle2 size={16} />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleOpenEdit(booking)}
                                className="p-1.5 hover:bg-blue-50 text-blue-600 rounded transition-colors cursor-pointer"
                                title="Edit Booking"
                              >
                                <Edit2 size={16} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteBooking(booking.id)}
                                className="p-1.5 hover:bg-rose-50 text-rose-500 rounded transition-colors cursor-pointer"
                                title="Delete Booking"
                              >
                                <Trash2 size={16} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            ) : (
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="bg-gray-50 border-b border-gray-200 text-charcoal-700 font-bold uppercase text-[11px] tracking-wider sticky top-0 z-10">
                  <tr>
                    <th className="py-3.5 px-5">Date</th>
                    <th className="py-3.5 px-5">Receipt No</th>
                    <th className="py-3.5 px-5">Customer</th>
                    <th className="py-3.5 px-5 text-right">Advance Received</th>
                    <th className="py-3.5 px-5 text-right">Remaining Balance</th>
                    <th className="py-3.5 px-5 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredBookings.map(booking => {
                    const total = Number(booking.total_amount || 0);
                    const adv = Number(booking.advance_amount || 0);
                    return (
                      <tr key={booking.id} className="hover:bg-gold-50/15">
                        <td className="py-3 px-5 font-mono text-xs">
                          {booking.booking_date ? new Date(booking.booking_date).toLocaleDateString('en-GB') : '-'}
                        </td>
                        <td className="py-3 px-5 font-mono font-bold text-royal-900 text-xs">
                          {booking.bills?.bill_no || `BK-${String(booking.id).padStart(4, '0')}`}
                        </td>
                        <td className="py-3 px-5 font-bold text-charcoal-900">
                          {booking.bills?.customers?.name || booking.bills?.customer_name || 'Walk-in'}
                        </td>
                        <td className="py-3 px-5 text-right font-mono font-bold text-emerald-700">
                          ₹{adv.toLocaleString('en-IN')}
                        </td>
                        <td className="py-3 px-5 text-right font-mono font-bold text-rose-600">
                          ₹{Math.max(0, total - adv).toLocaleString('en-IN')}
                        </td>
                        <td className="py-3 px-5 text-center uppercase text-[10px] font-bold">
                          {booking.booking_status || 'active'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      {/* 5. CREATE / EDIT BOOKING MODAL */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-charcoal-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 print:hidden">
          <div className="bg-white w-full max-w-4xl rounded-xl shadow-2xl flex flex-col max-h-[94vh] overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="bg-royal-900 text-white px-5 sm:px-6 py-4 flex justify-between items-center shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-full bg-gold-500 text-charcoal-900 flex items-center justify-center font-bold">
                  <CalendarCheck size={18} />
                </div>
                <h3 className="font-bold text-base sm:text-lg uppercase tracking-wide">
                  {editingBooking ? 'Edit Order Advance Booking' : 'New Order Advance Booking'}
                </h3>
              </div>
              <button type="button" onClick={() => setIsModalOpen(false)} className="text-gray-300 hover:text-white cursor-pointer">
                <X size={24} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 bg-gray-50/50">
              {/* Customer & Dates */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-white p-4 rounded-lg border border-gray-200 space-y-3">
                  <p className="text-xs font-bold uppercase tracking-wider text-gold-600 flex items-center gap-1.5">
                    <UserPlus size={14} /> Customer Information
                  </p>
                  {!editingBooking && (
                    <div className="relative">
                      <input
                        type="text"
                        placeholder="Search existing customer by phone or name..."
                        value={customerSearch}
                        onChange={e => setCustomerSearch(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-gray-50 border border-gray-300 rounded-lg focus:outline-none focus:border-gold-500"
                      />
                      {customerResults.length > 0 && (
                        <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-lg shadow-lg max-h-40 overflow-auto">
                          {customerResults.map(c => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setSelectedCustomer(c);
                                setNewCustName(c.name);
                                setNewCustPhone(c.phone || '');
                                setNewCustAddress(c.address || '');
                                setCustomerSearch('');
                                setCustomerResults([]);
                              }}
                              className="w-full text-left px-3 py-2 text-xs hover:bg-gold-50 flex justify-between items-center cursor-pointer"
                            >
                              <span className="font-bold text-charcoal-900">{c.name}</span>
                              <span className="font-mono text-gray-500">{c.phone}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Input
                      label="Customer Name *"
                      value={newCustName}
                      onChange={e => {
                        setNewCustName(e.target.value);
                        if (selectedCustomer && e.target.value !== selectedCustomer.name) setSelectedCustomer(null);
                      }}
                      placeholder="Full Name"
                    />
                    <Input
                      label="Phone Number"
                      value={newCustPhone}
                      onChange={e => setNewCustPhone(e.target.value)}
                      placeholder="10-digit mobile"
                    />
                  </div>
                  <Input
                    label="Address"
                    value={newCustAddress}
                    onChange={e => setNewCustAddress(e.target.value)}
                    placeholder="Optional address"
                  />
                </div>

                <div className="bg-white p-4 rounded-lg border border-gray-200 space-y-3">
                  <p className="text-xs font-bold uppercase tracking-wider text-gold-600">
                    Booking Schedule & Billing Type
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Input
                      label="Booking Date"
                      type="date"
                      value={bookingDate}
                      onChange={e => setBookingDate(e.target.value)}
                    />
                    <Input
                      label="Expected Delivery Date"
                      type="date"
                      value={deliveryDate}
                      onChange={e => setDeliveryDate(e.target.value)}
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-charcoal-800 mb-1.5 uppercase tracking-wide">
                        Tax Type
                      </label>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setSaleType('GST')}
                          className={`flex-1 py-2 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                            effectiveSaleType === 'GST'
                              ? 'bg-royal-900 text-gold-500 border-royal-900'
                              : 'bg-white text-charcoal-700 border-gray-300'
                          }`}
                        >
                          GST (3%)
                        </button>
                        {!forceGstOnly && (
                          <button
                            type="button"
                            onClick={() => setSaleType('NON-GST')}
                            className={`flex-1 py-2 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                              effectiveSaleType === 'NON-GST'
                                ? 'bg-royal-900 text-gold-500 border-royal-900'
                                : 'bg-white text-charcoal-700 border-gray-300'
                            }`}
                          >
                            Non-GST
                          </button>
                        )}
                      </div>
                    </div>

                    <Select
                      label="Order Status"
                      value={bookingStatus}
                      onChange={e => setBookingStatus(e.target.value as any)}
                      options={[
                        { value: 'active', label: 'Active' },
                        { value: 'delivered', label: 'Delivered' },
                        { value: 'completed', label: 'Completed' },
                        { value: 'cancelled', label: 'Cancelled' }
                      ]}
                    />
                  </div>
                </div>
              </div>

              {/* Order Items Builder */}
              <div className="bg-white p-4 rounded-lg border border-gray-200 space-y-3">
                <div className="flex flex-wrap justify-between items-center gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs font-bold uppercase tracking-wider text-gold-600">
                      Ordered Jewellery Items
                    </p>
                    {/* Quick Metal Switcher Pills for simple 1-tap selection */}
                    <div className="inline-flex bg-gray-100 rounded-lg p-0.5 border border-gray-200">
                      {(['Gold', 'Silver', 'Rose Gold', 'Platinum'] as const).map(m => {
                        const isActive = items.length > 0 && items[0].metalType === m;
                        return (
                          <button
                            key={m}
                            type="button"
                            onClick={() => {
                              if (items.length > 0) {
                                items.forEach(r => updateItemRow(r.id, { metalType: m }));
                              }
                            }}
                            className={`px-2.5 py-1 rounded-md text-[10.5px] font-bold cursor-pointer transition-colors ${
                              isActive ? 'bg-royal-900 text-gold-400 shadow-xs' : 'text-charcoal-700 hover:bg-white'
                            }`}
                          >
                            {m}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setUrdForm(prev => ({ ...prev, enabled: !prev.enabled }))}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                        urdForm.enabled
                          ? 'bg-pink-600 text-white border-pink-600'
                          : 'bg-pink-50 text-pink-700 border-pink-200 hover:bg-pink-100'
                      }`}
                    >
                      <RotateCcw size={13} /> {urdForm.enabled ? 'URD Included ✓' : '+ Add URD (Old Gold)'}
                    </button>
                    <Button type="button" size="sm" variant="secondary" onClick={addEmptyItemRow}>
                      <Plus size={14} /> Add Item
                    </Button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full min-w-[780px] text-xs">
                    <thead>
                      <tr className="border-b border-gray-200 text-gray-500 uppercase text-[10px]">
                        <th className="py-2 pr-2 text-left">Item Description</th>
                        <th className="py-2 px-1 text-left w-28">Metal *</th>
                        <th className="py-2 px-1 text-left w-28">Purity</th>
                        <th className="py-2 px-1 text-right w-20">Wt (g)</th>
                        <th className="py-2 px-1 text-right w-24">Rate/g</th>
                        <th className="py-2 px-1 text-right w-28">MC (₹ / %)</th>
                        <th className="py-2 pl-2 text-right w-24">Total</th>
                        <th className="py-2 w-8"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {items.map(row => {
                        const purityChoices = PURITIES_BY_METAL[row.metalType || 'Gold'] || Object.keys(DEFAULT_RATES);
                        const allChoices = purityChoices.includes(row.purity) ? purityChoices : [row.purity, ...purityChoices];
                        return (
                          <tr key={row.id}>
                            <td className="py-2 pr-2">
                              <input
                                type="text"
                                placeholder="e.g. 22K Bridal Necklace"
                                value={row.name}
                                onChange={e => updateItemRow(row.id, { name: e.target.value })}
                                className="w-full px-2.5 py-1.5 border border-gray-300 rounded focus:outline-none focus:border-gold-500"
                              />
                            </td>
                            <td className="py-2 px-1">
                              <select
                                value={row.metalType || 'Gold'}
                                onChange={e => updateItemRow(row.id, { metalType: e.target.value })}
                                className="w-full px-2 py-1.5 border border-gray-300 rounded bg-gold-50/50 font-bold text-royal-900 focus:outline-none focus:border-gold-500"
                              >
                                {METAL_OPTIONS.map(m => (
                                  <option key={m} value={m}>
                                    {m}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-2 px-1">
                              <select
                                value={row.purity}
                                onChange={e => updateItemRow(row.id, { purity: e.target.value })}
                                className="w-full px-2 py-1.5 border border-gray-300 rounded bg-white focus:outline-none focus:border-gold-500"
                              >
                                {allChoices.map(p => (
                                  <option key={p} value={p}>
                                    {p}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-2 px-1">
                              <input
                                type="number"
                                step="0.001"
                                value={row.weight || ''}
                                onChange={e => updateItemRow(row.id, { weight: parseFloat(e.target.value) || 0 })}
                                className="w-full px-2 py-1.5 border border-gray-300 rounded text-right font-mono focus:outline-none focus:border-gold-500"
                              />
                            </td>
                            <td className="py-2 px-1">
                              <input
                                type="number"
                                value={row.rate || ''}
                                onChange={e => updateItemRow(row.id, { rate: parseFloat(e.target.value) || 0 })}
                                className="w-full px-2 py-1.5 border border-gray-300 rounded text-right font-mono focus:outline-none focus:border-gold-500"
                              />
                            </td>
                            <td className="py-2 px-1">
                              <div className="flex">
                                <input
                                  type="number"
                                  value={row.makingChargesInput}
                                  onChange={e => updateItemRow(row.id, { makingChargesInput: e.target.value })}
                                  className="w-16 px-1.5 py-1.5 border border-gray-300 rounded-l text-right font-mono focus:outline-none focus:border-gold-500"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateItemRow(row.id, {
                                      makingChargesType: row.makingChargesType === 'rs' ? 'pct' : 'rs'
                                    })
                                  }
                                  className="px-2 py-1.5 bg-gray-100 border border-l-0 border-gray-300 rounded-r font-bold text-charcoal-800 cursor-pointer"
                                >
                                  {row.makingChargesType === 'pct' ? '%' : '₹'}
                                </button>
                              </div>
                            </td>
                            <td className="py-2 pl-2 text-right font-mono font-bold text-charcoal-900">
                              ₹{row.lineTotal.toLocaleString('en-IN')}
                            </td>
                            <td className="py-2 text-center">
                              {items.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => removeItemRow(row.id)}
                                  className="text-rose-500 hover:text-rose-700 cursor-pointer"
                                >
                                  <Trash2 size={14} />
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* DEDICATED URD (OLD GOLD / OLD SILVER) EXCHANGE SECTION (#20) */}
              <div className="bg-white p-4 rounded-lg border border-pink-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-pink-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={urdForm.enabled}
                      onChange={e => {
                        const checked = e.target.checked;
                        setUrdForm(prev => ({ ...prev, enabled: checked }));
                        if (!checked) setOldGoldAmount('0');
                      }}
                      className="w-4 h-4 accent-pink-600 cursor-pointer"
                    />
                    <RotateCcw size={14} /> URD Exchange (Old Gold / Old Silver Deduction)
                  </label>
                  {urdForm.enabled && parsedOldGold > 0 && (
                    <span className="font-mono text-xs font-black bg-pink-50 text-pink-700 border border-pink-200 px-2.5 py-0.5 rounded-full">
                      Less URD: - ₹{parsedOldGold.toLocaleString('en-IN')}
                    </span>
                  )}
                </div>

                {urdForm.enabled && (
                  <div className="p-3.5 rounded-xl bg-pink-50/50 border border-pink-100 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                      <div className="sm:col-span-3">
                        <Select
                          label="URD Metal"
                          value={urdForm.metal}
                          onChange={e => {
                            const m = e.target.value as 'Old Gold' | 'Old Silver';
                            setUrdForm(prev => ({
                              ...prev,
                              metal: m,
                              purity: m === 'Old Silver' ? '925 Silver' : '22K'
                            }));
                          }}
                          options={[
                            { value: 'Old Gold', label: 'Old Gold (URD)' },
                            { value: 'Old Silver', label: 'Old Silver (URD)' }
                          ]}
                        />
                      </div>
                      <div className="sm:col-span-6">
                        <Input
                          label="URD Particulars / Item"
                          placeholder="e.g. Old Gold Chain / Broken Bangle"
                          value={urdForm.particulars}
                          onChange={e => setUrdForm(prev => ({ ...prev, particulars: e.target.value }))}
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <Input
                          label="HSN Code"
                          isMonospaced
                          placeholder="7113"
                          value={urdForm.hsnCode}
                          onChange={e => setUrdForm(prev => ({ ...prev, hsnCode: e.target.value }))}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <Input
                        label="URD Weight (g)"
                        type="number"
                        step="0.001"
                        isMonospaced
                        placeholder="e.g. 8.500"
                        value={urdForm.weight}
                        onChange={e => setUrdForm(prev => ({ ...prev, weight: e.target.value }))}
                      />
                      <Select
                        label="URD Purity"
                        value={urdForm.purity}
                        onChange={e => setUrdForm(prev => ({ ...prev, purity: e.target.value }))}
                        options={[
                          { value: '22K', label: '22K (916)' },
                          { value: '24K', label: '24K (999)' },
                          { value: '18K', label: '18K (750)' },
                          { value: '14K', label: '14K (585)' },
                          { value: '925 Silver', label: 'Silver (925)' },
                          { value: '70 Silver', label: 'Silver (70)' },
                          { value: 'Other', label: 'Other' }
                        ]}
                      />
                      <Input
                        label="URD Rate / g (₹)"
                        type="number"
                        isMonospaced
                        placeholder="e.g. 7000"
                        value={urdForm.rate}
                        onChange={e => setUrdForm(prev => ({ ...prev, rate: e.target.value }))}
                      />
                      <Input
                        label="URD Value (₹) Override"
                        type="number"
                        isMonospaced
                        placeholder={
                          (parseFloat(urdForm.weight) || 0) * (parseFloat(urdForm.rate) || 0) > 0
                            ? `Auto ₹${Math.round((parseFloat(urdForm.weight) || 0) * (parseFloat(urdForm.rate) || 0))}`
                            : 'Direct ₹'
                        }
                        value={urdForm.amountInput}
                        onChange={e => setUrdForm(prev => ({ ...prev, amountInput: e.target.value }))}
                      />
                    </div>

                    {!editingBooking && (
                      <label className="flex items-center gap-2 text-[11px] font-bold text-pink-800 cursor-pointer pt-1">
                        <input
                          type="checkbox"
                          checked={urdForm.saveToUrdRegister}
                          onChange={e => setUrdForm(prev => ({ ...prev, saveToUrdRegister: e.target.checked }))}
                          className="w-3.5 h-3.5 accent-pink-600 cursor-pointer"
                        />
                        Also save URD Purchase Voucher automatically in URD (Old Gold) Register
                      </label>
                    )}
                  </div>
                )}
              </div>

              {/* Financial Summary & Notes */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-white p-4 rounded-lg border border-gray-200 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Input
                      label="Cash Advance Received (₹)"
                      type="number"
                      isMonospaced
                      placeholder="0"
                      value={advanceAmount}
                      onChange={e => setAdvanceAmount(e.target.value)}
                    />
                    <div className="p-2.5 rounded-lg bg-pink-50/70 border border-pink-200 flex flex-col justify-center">
                      <span className="text-[10px] font-bold uppercase text-pink-700">URD Deduction Applied</span>
                      <strong className="font-mono text-sm text-pink-800">₹ {parsedOldGold.toLocaleString('en-IN')}</strong>
                    </div>
                  </div>

                  {/* OPTIONAL CLIENT ADVANCE METAL SECTION (#3) */}
                  <div className="p-3 rounded-xl bg-amber-50/60 border border-amber-200 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-2 text-xs font-bold text-amber-900 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={advMetalForm.enabled}
                          onChange={e => setAdvMetalForm(prev => ({ ...prev, enabled: e.target.checked }))}
                          className="w-4 h-4 accent-amber-600 cursor-pointer"
                        />
                        Client Gave Metal as Advance (Optional)
                      </label>
                      {advMetalForm.enabled && (parseFloat(advMetalForm.weight) || 0) > 0 && (
                        <span className="font-mono text-[11px] font-bold text-amber-900">
                          {parseFloat(advMetalForm.weight).toFixed(3)} g {advMetalForm.metal}
                        </span>
                      )}
                    </div>
                    {advMetalForm.enabled && (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        <Select
                          label="Metal"
                          value={advMetalForm.metal}
                          onChange={e => {
                            const m = e.target.value as 'Gold' | 'Silver';
                            setAdvMetalForm(prev => ({
                              ...prev,
                              metal: m,
                              purity: m === 'Silver' ? 'Silver (925)' : '22K (916)'
                            }));
                          }}
                          options={[
                            { value: 'Gold', label: 'Gold' },
                            { value: 'Silver', label: 'Silver' }
                          ]}
                        />
                        <Select
                          label="Purity"
                          value={advMetalForm.purity}
                          onChange={e => setAdvMetalForm(prev => ({ ...prev, purity: e.target.value }))}
                          options={[
                            { value: '24K (Pure)', label: '24K (Pure)' },
                            { value: '22K (916)', label: '22K (916)' },
                            { value: '18K (750)', label: '18K (750)' },
                            { value: 'Silver (925)', label: 'Silver (925)' },
                            { value: 'Silver (70)', label: 'Silver (70)' }
                          ]}
                        />
                        <Input
                          label="Metal Wt (g)"
                          type="number"
                          step="0.001"
                          isMonospaced
                          placeholder="e.g. 5.000"
                          value={advMetalForm.weight}
                          onChange={e => setAdvMetalForm(prev => ({ ...prev, weight: e.target.value }))}
                        />
                        <Input
                          label="Rate/g (₹) Opt."
                          type="number"
                          isMonospaced
                          placeholder="Optional"
                          value={advMetalForm.rate}
                          onChange={e => setAdvMetalForm(prev => ({ ...prev, rate: e.target.value }))}
                        />
                        <Input
                          label="Metal Val (₹) Opt."
                          type="number"
                          isMonospaced
                          placeholder={computedAdvMetalValue > 0 ? `Auto ₹${computedAdvMetalValue}` : '0'}
                          value={advMetalForm.valueInput}
                          onChange={e => setAdvMetalForm(prev => ({ ...prev, valueInput: e.target.value }))}
                        />
                        <Input
                          label="Metal Note"
                          placeholder="e.g. Gold coin"
                          value={advMetalForm.notes}
                          onChange={e => setAdvMetalForm(prev => ({ ...prev, notes: e.target.value }))}
                        />
                      </div>
                    )}
                  </div>

                  <div className="pt-1">
                    <label className="flex items-center gap-2 text-xs font-bold text-royal-900 cursor-pointer mb-2">
                      <input
                        type="checkbox"
                        checked={priceLocked}
                        onChange={e => {
                          setPriceLocked(e.target.checked);
                          if (e.target.checked && !manualTotalOverride) {
                            setManualTotalOverride(String(computedTotal));
                          }
                        }}
                        className="w-4 h-4 accent-royal-900"
                      />
                      <Lock size={13} className="text-gold-600" /> Lock Fixed Order Total (Override Rate Fluctuation)
                    </label>
                    {priceLocked && (
                      <Input
                        label="Locked Total Order Value (₹)"
                        type="number"
                        isMonospaced
                        value={manualTotalOverride}
                        onChange={e => setManualTotalOverride(e.target.value)}
                      />
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-charcoal-800 mb-1 uppercase tracking-wide">
                      Design Instructions / Notes
                    </label>
                    <textarea
                      rows={3}
                      value={customerNotes}
                      onChange={e => setCustomerNotes(e.target.value)}
                      placeholder="Ring size, engraving, polish finish, custom instructions..."
                      className="w-full border border-gray-300 rounded-lg p-2.5 text-xs focus:outline-none focus:border-gold-500"
                    />
                  </div>
                </div>

                <div className="bg-royal-900 text-white p-5 rounded-xl flex flex-col justify-between space-y-3 shadow-md">
                  <p className="text-xs font-bold uppercase tracking-widest text-gold-500 border-b border-gold-500/20 pb-2">
                    Order Financial Summary
                  </p>
                  <div className="space-y-2 text-xs font-mono">
                    <div className="flex justify-between text-stone-300">
                      <span className="font-sans">Items Subtotal:</span>
                      <span>₹{calcSubtotal.toLocaleString('en-IN')}</span>
                    </div>
                    {effectiveSaleType === 'GST' && (
                      <div className="flex justify-between text-stone-300">
                        <span className="font-sans">GST (3%):</span>
                        <span>+ ₹{calcGst.toLocaleString('en-IN')}</span>
                      </div>
                    )}
                    {parsedOldGold > 0 && (
                      <div className="flex justify-between text-amber-300">
                        <span className="font-sans">
                          Less URD ({urdForm.enabled ? urdForm.metal : 'Old Gold'}
                          {urdForm.enabled && parseFloat(urdForm.weight) > 0 ? ` ${parseFloat(urdForm.weight).toFixed(3)}g` : ''}):
                        </span>
                        <span>- ₹{parsedOldGold.toLocaleString('en-IN')}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-base font-bold text-white border-t border-white/15 pt-2">
                      <span className="font-sans uppercase text-xs">Net Order Total:</span>
                      <span>₹{finalOrderTotal.toLocaleString('en-IN')}</span>
                    </div>
                    <div className="flex justify-between text-emerald-400 font-bold">
                      <span className="font-sans uppercase text-xs">
                        Total Advance Paid
                        {advMetalForm.enabled && (parseFloat(advMetalForm.weight) || 0) > 0
                          ? ` (+ ${parseFloat(advMetalForm.weight).toFixed(3)}g ${advMetalForm.metal})`
                          : ''}:
                      </span>
                      <span>₹{parsedAdvance.toLocaleString('en-IN')}</span>
                    </div>
                    <div className="flex justify-between text-lg font-bold text-gold-500 border-t border-gold-500/30 pt-2">
                      <span className="font-sans uppercase text-xs self-center">Balance Due at Delivery:</span>
                      <span>₹{balanceDue.toLocaleString('en-IN')}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="p-4 sm:p-5 bg-gray-50 border-t border-gray-200 flex justify-end gap-3 shrink-0">
              <Button variant="outline" onClick={() => setIsModalOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleSaveBooking} disabled={saving} className="btn-gold-gradient px-6 shadow-md">
                <Save size={16} /> {saving ? 'Saving...' : editingBooking ? 'Update Booking' : 'Confirm Order Booking'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 5B. MULTIPLE ADVANCE INSTALLMENTS MODAL (2ND, 3RD, NTH ADVANCE - #8) */}
      {advanceModalBooking && (
        <div className="fixed inset-0 z-50 bg-charcoal-900/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 print:hidden">
          <div className="bg-white w-full max-w-lg max-h-[92vh] rounded-xl shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="bg-royal-900 text-white px-5 py-4 flex justify-between items-center shrink-0">
              <div>
                <h3 className="font-bold text-sm uppercase tracking-wider">
                  Order Advances — {advanceModalBooking.bills?.bill_no || `BK-${advanceModalBooking.id}`}
                </h3>
                <p className="text-[11px] text-gold-300">
                  {advanceModalBooking.bills?.customers?.name || 'Customer'} • Total Order: ₹{Number(advanceModalBooking.total_amount || 0).toLocaleString('en-IN')}
                </p>
              </div>
              <button onClick={() => setAdvanceModalBooking(null)} className="text-gray-300 hover:text-white cursor-pointer">
                <X size={20} />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              {/* Summary Strip */}
              <div className="grid grid-cols-3 gap-2 text-center bg-gold-50/70 p-3 rounded-lg border border-gold-500/30 font-mono text-xs">
                <div>
                  <span className="block text-[9px] font-sans uppercase font-bold text-charcoal-500">Order Total</span>
                  <span className="font-bold text-charcoal-900">₹{Number(advanceModalBooking.total_amount || 0).toLocaleString('en-IN')}</span>
                </div>
                <div>
                  <span className="block text-[9px] font-sans uppercase font-bold text-charcoal-500">Total Paid</span>
                  <span className="font-bold text-emerald-700">₹{Number(advanceModalBooking.advance_amount || 0).toLocaleString('en-IN')}</span>
                </div>
                <div>
                  <span className="block text-[9px] font-sans uppercase font-bold text-charcoal-500">Balance Due</span>
                  <span className="font-bold text-rose-600">
                    ₹{Math.max(0, Number(advanceModalBooking.total_amount || 0) - Number(advanceModalBooking.advance_amount || 0)).toLocaleString('en-IN')}
                  </span>
                </div>
              </div>

              {/* Add Next Advance Form */}
              <div className="bg-gray-50 p-4 rounded-lg border border-gray-200 space-y-3">
                <p className="text-xs font-bold uppercase text-royal-900">
                  Add Next Advance Payment (#{allPayments.filter(p => p.booking_id === advanceModalBooking.id).length + (allPayments.some(p => p.booking_id === advanceModalBooking.id) ? 1 : (Number(advanceModalBooking.advance_amount || 0) > 0 ? 2 : 1))})
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <Input
                    label="Amount (₹) *"
                    type="number"
                    isMonospaced
                    placeholder="e.g. 15000"
                    value={newAdvAmount}
                    onChange={e => setNewAdvAmount(e.target.value)}
                  />
                  <Input label="Date" type="date" value={newAdvDate} onChange={e => setNewAdvDate(e.target.value)} />
                  <Select
                    label="Mode"
                    value={newAdvMode}
                    onChange={e => setNewAdvMode(e.target.value)}
                    options={[
                      { value: 'cash', label: 'Cash' },
                      { value: 'upi', label: 'UPI' },
                      { value: 'card', label: 'Card' },
                      { value: 'bank_transfer', label: 'Bank' }
                    ]}
                  />
                </div>
                <Input
                  label="Notes (Optional)"
                  placeholder="e.g. 2nd Advance received in Cash"
                  value={newAdvNotes}
                  onChange={e => setNewAdvNotes(e.target.value)}
                />
                <Button onClick={handleAddSubsequentAdvance} disabled={savingAdv} className="btn-gold-gradient w-full text-xs">
                  <Plus size={14} /> {savingAdv ? 'Recording Advance...' : 'Record Advance Payment'}
                </Button>
              </div>

              {/* Installment History */}
              <div className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider text-charcoal-700">Payment History</p>
                {allPayments.filter(p => p.booking_id === advanceModalBooking.id).length === 0 ? (
                  <p className="text-xs text-gray-500 italic bg-gray-50 p-3 rounded border border-dashed">
                    Initial Advance: ₹{Number(advanceModalBooking.advance_amount || 0).toLocaleString('en-IN')} on {advanceModalBooking.booking_date}. Add 2nd advance above to build the installment log.
                  </p>
                ) : (
                  <div className="divide-y divide-gray-100 border border-gray-200 rounded-lg overflow-hidden">
                    {allPayments
                      .filter(p => p.booking_id === advanceModalBooking.id)
                      .map(pay => (
                        <div key={pay.id} className="p-3 bg-white flex items-center justify-between text-xs">
                          <div>
                            <span className="font-bold text-royal-900">Advance #{pay.installment_no}</span>
                            <span className="text-gray-400 mx-1.5">•</span>
                            <span className="font-mono text-gray-600">{pay.payment_date}</span>
                            <span className="text-gray-400 mx-1.5">•</span>
                            <span className="uppercase font-bold text-gold-700">{pay.payment_method}</span>
                            {pay.notes && <p className="text-[11px] text-gray-500 mt-0.5">{pay.notes}</p>}
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-emerald-700">₹{Number(pay.amount || 0).toLocaleString('en-IN')}</span>
                            <button
                              type="button"
                              onClick={() => handleDeleteAdvanceInstallment(pay)}
                              className="p-1 text-rose-500 hover:bg-rose-50 rounded cursor-pointer"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </div>

            <div className="p-4 bg-gray-50 border-t border-gray-200 flex justify-end shrink-0">
              <Button variant="outline" size="sm" onClick={() => setAdvanceModalBooking(null)}>Close</Button>
            </div>
          </div>
        </div>
      )}

      {/* 5A. CLICK-TO-VIEW ORDER BOOKING SUMMARY MODAL */}
      {summaryBooking && (() => {
        const total = Number(summaryBooking.total_amount || 0);
        const adv = Number(summaryBooking.advance_amount || 0);
        const bal = Math.max(0, total - adv);
        const meta = parseNotesPayload(summaryBooking.customer_notes || '');
        const bkPays = allPayments.filter(p => p.booking_id === summaryBooking.id);
        const custName = summaryBooking.bills?.customers?.name || summaryBooking.bills?.customer_name || 'Walk-in Customer';
        const custPhone = summaryBooking.bills?.customers?.phone || summaryBooking.bills?.customer_phone || '—';
        return (
          <div className="fixed inset-0 z-50 bg-charcoal-900/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 print:hidden">
            <div className="bg-white w-full max-w-xl max-h-[90vh] rounded-2xl shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
              <div className="bg-royal-900 text-white px-5 py-4 flex justify-between items-center shrink-0">
                <div>
                  <span className="text-[10px] font-mono uppercase text-gold-400">
                    Order Booking • {summaryBooking.bills?.bill_no || `BK-${summaryBooking.id}`}
                  </span>
                  <h3 className="font-bold text-base text-white">{custName}</h3>
                </div>
                <button onClick={() => setSummaryBooking(null)} className="text-gray-300 hover:text-white cursor-pointer">
                  <X size={20} />
                </button>
              </div>
              <div className="p-5 overflow-y-auto space-y-4 text-xs">
                <div className="grid grid-cols-3 gap-2.5 text-center font-mono">
                  <div className="p-3 rounded-xl bg-gray-50 border border-gray-200">
                    <span className="block text-[9.5px] font-sans uppercase font-bold text-gray-500">Order Total</span>
                    <strong className="text-sm text-charcoal-900">₹{total.toLocaleString('en-IN')}</strong>
                  </div>
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                    <span className="block text-[9.5px] font-sans uppercase font-bold text-emerald-700">Advance Paid</span>
                    <strong className="text-sm text-emerald-700">₹{adv.toLocaleString('en-IN')}</strong>
                  </div>
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
                    <span className="block text-[9.5px] font-sans uppercase font-bold text-rose-700">Balance Due</span>
                    <strong className="text-sm text-rose-600">₹{bal.toLocaleString('en-IN')}</strong>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 p-3 rounded-xl bg-gray-50 border border-gray-200">
                  <div><span className="text-gray-500">Phone:</span> <strong className="font-mono">{custPhone}</strong></div>
                  <div><span className="text-gray-500">Status:</span> <strong className="uppercase">{summaryBooking.booking_status || 'active'}</strong></div>
                  <div><span className="text-gray-500">Booking Date:</span> <strong className="font-mono">{summaryBooking.booking_date || '—'}</strong></div>
                  <div><span className="text-gray-500">Delivery Date:</span> <strong className="font-mono">{summaryBooking.delivery_date || '—'}</strong></div>
                  <div className="col-span-2"><span className="text-gray-500">Order Items:</span> <strong>{summaryBooking.item_description || '—'}</strong></div>
                  {meta.urdDetails && (Number(meta.urdDetails.amount || 0) > 0 || Number(meta.urdDetails.weight || 0) > 0) && (
                    <div className="col-span-2 p-2 rounded-lg bg-pink-50 border border-pink-200 text-pink-900">
                      <span className="font-bold uppercase text-[10px]">URD Exchange ({meta.urdDetails.metal}): </span>
                      <span>
                        {meta.urdDetails.particulars || 'Old Gold'}
                        {Number(meta.urdDetails.weight || 0) > 0 ? ` • ${Number(meta.urdDetails.weight).toFixed(3)}g` : ''}
                        {meta.urdDetails.purity ? ` (${meta.urdDetails.purity})` : ''}
                        {Number(meta.urdDetails.rate || 0) > 0 ? ` @ ₹${Number(meta.urdDetails.rate).toLocaleString('en-IN')}/g` : ''}
                        {' — '}
                        <strong className="font-mono">- ₹{Number(meta.urdDetails.amount || meta.oldGoldAmount || 0).toLocaleString('en-IN')}</strong>
                      </span>
                    </div>
                  )}
                  {meta.advanceMetal && (Number(meta.advanceMetal.weight || 0) > 0 || Number(meta.advanceMetal.value || 0) > 0) && (
                    <div className="col-span-2 p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
                      <span className="font-bold uppercase text-[10px]">Advance Metal Given: </span>
                      <span className="font-mono font-bold">
                        {Number(meta.advanceMetal.weight || 0).toFixed(3)} g {meta.advanceMetal.metal} ({meta.advanceMetal.purity})
                        {Number(meta.advanceMetal.value || 0) > 0 ? ` — ₹${Number(meta.advanceMetal.value).toLocaleString('en-IN')}` : ''}
                      </span>
                      {meta.advanceMetal.notes && <span className="ml-1.5 text-amber-800">({meta.advanceMetal.notes})</span>}
                    </div>
                  )}
                  {meta.text && <div className="col-span-2"><span className="text-gray-500">Notes:</span> <strong>{meta.text}</strong></div>}
                </div>
                {bkPays.length > 0 && (
                  <div className="border border-gray-200 rounded-xl overflow-hidden">
                    <div className="bg-gray-50 px-3 py-2 font-bold uppercase text-[10px] text-royal-900 border-b border-gray-200">
                      Advance Installments ({bkPays.length})
                    </div>
                    <div className="divide-y divide-gray-100">
                      {bkPays.map(p => (
                        <div key={p.id} className="px-3 py-2 flex justify-between items-center">
                          <span>#{p.installment_no} • {p.payment_date} ({p.payment_method})</span>
                          <strong className="font-mono text-emerald-700">₹{Number(p.amount || 0).toLocaleString('en-IN')}</strong>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              <div className="p-4 bg-gray-50 border-t border-gray-200 flex flex-wrap justify-between items-center gap-2 shrink-0">
                <div className="flex gap-1.5">
                  <Button size="sm" onClick={() => { const b = summaryBooking; setSummaryBooking(null); setAdvanceModalBooking(b); }} className="bg-emerald-600 text-white hover:bg-emerald-700">
                    + Add Advance
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => { const b = summaryBooking; setSummaryBooking(null); setPreviewBooking(b); }}>
                    <Printer size={13} /> Print Receipt
                  </Button>
                </div>
                <div className="flex gap-1.5">
                  {canWrite && (
                    <Button size="sm" variant="outline" onClick={() => { const b = summaryBooking; setSummaryBooking(null); handleOpenEdit(b); }}>
                      <Edit2 size={13} /> Edit
                    </Button>
                  )}
                  {canEditBills && (
                    <Button size="sm" variant="danger" onClick={() => { const id = summaryBooking.id; setSummaryBooking(null); handleDeleteBooking(id); }}>
                      <Trash2 size={13} /> Delete
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 5B. DEDICATED A5 PRINT CONTAINER (FOR HP DESKJET 5135 / A5 PRINTERS) */}
      {previewBooking && (
        <div className="hidden print:block">
          <AdvanceBookingPrint {...buildPrintProps(previewBooking)} />
        </div>
      )}

      {/* 6. A5 PRINT PREVIEW MODAL */}
      {previewBooking && (
        <div className="fixed inset-0 z-50 bg-charcoal-900/75 backdrop-blur-sm flex flex-col items-center justify-center p-3 sm:p-4 print:hidden">
          <div className="bg-white w-full max-w-3xl rounded-xl shadow-2xl flex flex-col max-h-[95vh] overflow-hidden">
            <div className="bg-royal-900 text-white px-5 py-3.5 flex justify-between items-center shrink-0">
              <h3 className="font-bold text-sm uppercase tracking-wider">Order Booking Receipt (A5 Preview)</h3>
              <div className="flex items-center gap-2">
                <Button size="sm" onClick={() => window.print()} className="btn-gold-gradient text-xs">
                  <Printer size={14} /> Print A5 Receipt
                </Button>
                <button
                  type="button"
                  onClick={() => setPreviewBooking(null)}
                  className="p-1.5 text-gray-300 hover:text-white cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-gray-100 p-4">
              <AdvanceBookingPrint {...buildPrintProps(previewBooking)} isScreenPreview={true} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
