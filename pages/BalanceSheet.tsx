'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  Landmark,
  Plus,
  RefreshCw,
  Trash2,
  X,
  Save,
  FileSpreadsheet,
  TrendingUp,
  TrendingDown,
  Wallet,
  Scale,
  Calendar,
  Printer,
  BookOpen,
  Edit2,
  Eye
} from 'lucide-react';
import { Button, Input, Select, Card, toast } from '../components/UIComponents';
import { exportToExcel } from '../components/exportUtils';
import { supabase } from '../supabaseClient';
import {
  getExpenses,
  createExpense,
  updateExpense,
  deleteExpense,
  getExchanges,
  getPartyTransactions,
  getCustomerWalletTransactions,
  getAdvanceBookings,
  getGirviLoans,
  getGirviPayments
} from '../db';
import { useAppSettings } from '../utils/appSettings';
import { usePermissions } from '../utils/permissions';
import { ExpenseRecord } from '../types';
import { useAutoRefresh } from '../hooks/useAutoRefresh';

const EXPENSE_CATEGORIES = [
  'Showroom Rent',
  'Staff Salary',
  'Electricity & Utilities',
  'Karigar / Making / Polish',
  'Hallmarking (BIS / HUID)',
  'Packaging & Boxes',
  'Marketing & Ads',
  'Tea / Hospitality',
  'Security & Insurance',
  'Repair & Maintenance',
  'Miscellaneous',
  'Other Income',
  'Owner Capital',
  'Owner Drawings'
];

const formatCurrency = (n: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n || 0);

export const BalanceSheet: React.FC = () => {
  const { settings } = useAppSettings();
  const { canWrite, canExportData } = usePermissions();
  const hideNonGst = !!settings.hide_nongst;

  const [loading, setLoading] = useState(true);
  const [activeView, setActiveView] = useState<'balance-sheet' | 'day-book'>('balance-sheet');
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [bills, setBills] = useState<any[]>([]);
  const [exchanges, setExchanges] = useState<any[]>([]);
  const [partyTx, setPartyTx] = useState<any[]>([]);
  const [walletTx, setWalletTx] = useState<any[]>([]);
  const [bookings, setBookings] = useState<any[]>([]);
  const [girviLoans, setGirviLoans] = useState<any[]>([]);
  const [girviPayments, setGirviPayments] = useState<any[]>([]);

  // Date range (default: current month) & Day Book single date (default: today)
  const now = new Date();
  const todayIso = now.toISOString().split('T')[0];
  const [fromDate, setFromDate] = useState(() => new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split('T')[0]);
  const [toDate, setToDate] = useState(() => todayIso);
  const [dayBookDate, setDayBookDate] = useState(() => todayIso);
  const [dayBookAllRange, setDayBookAllRange] = useState(false);

  // Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingExpenseId, setEditingExpenseId] = useState<number | null>(null);
  const [summaryEntry, setSummaryEntry] = useState<{ title: string; subtitle: string; rows: [string, string][]; expenseObj?: ExpenseRecord } | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    expense_date: new Date().toISOString().split('T')[0],
    tx_type: 'expense' as 'expense' | 'income' | 'capital' | 'drawing',
    category: 'Showroom Rent',
    description: '',
    amount: '',
    payment_method: 'cash',
    reference_no: '',
    notes: ''
  });

  const fetchAll = async () => {
    setLoading(true);
    try {
      const [expRes, billsRes, urdRes, partyRes, walletRes, bkRes, girviLRes, girviPRes] = await Promise.allSettled([
        getExpenses(),
        supabase.from('bills').select('*, customers(name)'),
        getExchanges(),
        getPartyTransactions(),
        getCustomerWalletTransactions(),
        getAdvanceBookings(),
        getGirviLoans(),
        getGirviPayments()
      ]);

      setExpenses(expRes.status === 'fulfilled' ? expRes.value : []);
      const rawBills = billsRes.status === 'fulfilled' ? (billsRes.value.data || []) : [];
      setBills(rawBills.filter((b: any) => b.bill_status !== 'draft' && b.bill_status !== 'advance_booking' && !String(b.bill_no || '').startsWith('BK-')));
      setExchanges(urdRes.status === 'fulfilled' ? (urdRes.value || []) : []);
      setPartyTx(partyRes.status === 'fulfilled' ? (partyRes.value || []) : []);
      setWalletTx(walletRes.status === 'fulfilled' ? (walletRes.value || []) : []);
      setBookings(bkRes.status === 'fulfilled' ? (bkRes.value || []) : []);
      setGirviLoans(girviLRes.status === 'fulfilled' ? (girviLRes.value || []) : []);
      setGirviPayments(girviPRes.status === 'fulfilled' ? (girviPRes.value || []) : []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
  }, []);

  useAutoRefresh(fetchAll);

  const inRange = (d?: string) => {
    if (!d) return true;
    const clean = d.split('T')[0];
    if (fromDate && clean < fromDate) return false;
    if (toDate && clean > toDate) return false;
    return true;
  };

  const filteredExpenses = useMemo(() => expenses.filter(e => inRange(e.expense_date)), [expenses, fromDate, toDate]);

  const metrics = useMemo(() => {
    const validBills = bills.filter(b => {
      if (!inRange(b.bill_date)) return false;
      const rawType = (b.sale_type || '').toUpperCase();
      const isNonGst = rawType.includes('NON') || rawType === 'NOGST';
      if (hideNonGst && isNonGst) return false;
      return true;
    });

    const salesRevenue = validBills.reduce((s, b) => s + Number(b.grand_total || 0), 0);
    const gstCollected = validBills.reduce((s, b) => s + Number(b.gst_amount || 0), 0);
    const urdPurchases = exchanges.filter(e => inRange(e.date || e.created_at)).reduce((s, e) => s + Number(e.total_value ?? e.total ?? 0), 0);

    const periodPartyTx = partyTx.filter(t => inRange(t.tx_date));
    const partyPurchases = periodPartyTx.reduce((s, t) => s + (t.tx_type === 'return' ? -Number(t.purchase_amount || 0) : Number(t.purchase_amount || 0)), 0);
    const partyPayments = periodPartyTx.reduce((s, t) => s + Number(t.paid_amount || 0), 0);
    const allTimePartyPayable = partyTx.reduce((s, t) => s + (t.tx_type === 'return' ? -Number(t.purchase_amount || 0) : Number(t.purchase_amount || 0) - Number(t.paid_amount || 0)), 0);

    const periodDeposits = walletTx.filter(w => inRange(w.tx_date) && w.tx_type === 'deposit').reduce((s, w) => s + Number(w.amount || 0), 0);
    const allTimeWalletLiability = walletTx.reduce((s, w) => s + (w.tx_type === 'deposit' ? Number(w.amount || 0) : -Number(w.amount || 0)), 0);

    const activeAdvanceLiability = bookings
      .filter(b => b.booking_status === 'active')
      .reduce((s, b) => s + Number(b.advance_amount || 0), 0);

    const shopExpenses = filteredExpenses.filter(e => e.tx_type === 'expense').reduce((s, e) => s + Number(e.amount || 0), 0);
    const otherIncome = filteredExpenses.filter(e => e.tx_type === 'income').reduce((s, e) => s + Number(e.amount || 0), 0);
    const capitalAdded = filteredExpenses.filter(e => e.tx_type === 'capital').reduce((s, e) => s + Number(e.amount || 0), 0);
    const drawings = filteredExpenses.filter(e => e.tx_type === 'drawing').reduce((s, e) => s + Number(e.amount || 0), 0);

    const girviLent = girviLoans.filter(g => inRange(g.loan_date)).reduce((s, g) => s + Number(g.principal_amount || 0), 0);
    const girviCollected = girviPayments.filter(p => inRange(p.payment_date)).reduce((s, p) => s + Number(p.amount || 0), 0);

    const totalInflow = salesRevenue + otherIncome + capitalAdded + periodDeposits + girviCollected;
    const totalOutflow = urdPurchases + partyPayments + shopExpenses + drawings + girviLent;
    const netCashPosition = totalInflow - totalOutflow;

    return {
      billCount: validBills.length,
      salesRevenue,
      gstCollected,
      urdPurchases,
      partyPurchases,
      partyPayments,
      allTimePartyPayable,
      periodDeposits,
      allTimeWalletLiability,
      activeAdvanceLiability,
      shopExpenses,
      otherIncome,
      capitalAdded,
      drawings,
      girviLent,
      girviCollected,
      totalInflow,
      totalOutflow,
      netCashPosition
    };
  }, [bills, exchanges, partyTx, walletTx, bookings, girviLoans, girviPayments, filteredExpenses, fromDate, toDate, hideNonGst]);

  // --- DAY BOOK ENTRIES (Unified Chronological Daily Cash & Bank Register) ---
  const dayBookEntries = useMemo(() => {
    const matchDay = (d?: string) => {
      if (!d) return false;
      const clean = d.split('T')[0];
      if (dayBookAllRange) return inRange(clean);
      return clean === dayBookDate;
    };

    const rows: {
      id: string;
      date: string;
      module: string;
      ref: string;
      particulars: string;
      mode: string;
      credit: number;
      debit: number;
    }[] = [];

    bills.forEach(b => {
      const rawType = (b.sale_type || '').toUpperCase();
      if (hideNonGst && (rawType.includes('NON') || rawType === 'NOGST')) return;
      if (!matchDay(b.bill_date)) return;
      rows.push({
        id: `bill-${b.id}`,
        date: (b.bill_date || '').split('T')[0],
        module: 'Sales Bill',
        ref: b.bill_no || `BILL-${b.id}`,
        particulars: `${b.customers?.name || 'Walk-in Customer'} (${rawType || 'GST'})`,
        mode: b.payment_method || 'Cash',
        credit: Number(b.grand_total || 0),
        debit: 0
      });
    });

    bookings.forEach(bk => {
      if (!matchDay(bk.booking_date) || Number(bk.advance_amount || 0) <= 0) return;
      rows.push({
        id: `bk-${bk.id}`,
        date: (bk.booking_date || '').split('T')[0],
        module: 'Order Advance',
        ref: bk.bills?.bill_no || `BK-${bk.id}`,
        particulars: `${bk.bills?.customers?.name || 'Customer'} — ${bk.item_description || 'Order Booking'}`,
        mode: 'Advance',
        credit: Number(bk.advance_amount || 0),
        debit: 0
      });
    });

    walletTx.forEach(w => {
      if (!matchDay(w.tx_date)) return;
      const isIn = w.tx_type === 'deposit';
      rows.push({
        id: `wl-${w.id}`,
        date: (w.tx_date || '').split('T')[0],
        module: 'Customer Savings',
        ref: w.bill_no || `SAV-${w.id}`,
        particulars: `${w.customers?.name || 'Customer'} (${w.tx_type})`,
        mode: w.payment_method || 'Cash',
        credit: isIn ? Number(w.amount || 0) : 0,
        debit: isIn ? 0 : Number(w.amount || 0)
      });
    });

    exchanges.forEach(e => {
      const d = (e.date || e.created_at || '').split('T')[0];
      if (!matchDay(d)) return;
      rows.push({
        id: `urd-${e.id}`,
        date: d,
        module: 'URD Old Gold',
        ref: e.reference_no || `URD-${e.id}`,
        particulars: `${e.customer_name || 'Customer'} — ${e.particulars || 'Old Gold'} (${Number(e.weight || 0).toFixed(3)}g)`,
        mode: 'URD Payout',
        credit: 0,
        debit: Number(e.total_value ?? e.total ?? 0)
      });
    });

    partyTx.forEach(t => {
      if (!matchDay(t.tx_date) || Number(t.paid_amount || 0) <= 0) return;
      rows.push({
        id: `pty-${t.id}`,
        date: (t.tx_date || '').split('T')[0],
        module: 'Party Payment',
        ref: t.reference_no || `PTY-${t.id}`,
        particulars: `${t.parties?.name || 'Supplier'} — ${t.description || 'Payment'}`,
        mode: t.payment_method || 'Cash',
        credit: 0,
        debit: Number(t.paid_amount || 0)
      });
    });

    girviLoans.forEach(g => {
      if (!matchDay(g.loan_date)) return;
      rows.push({
        id: `gl-${g.id}`,
        date: (g.loan_date || '').split('T')[0],
        module: 'Girvi Disbursed',
        ref: `Ticket #${g.ticket_no}`,
        particulars: `${g.pawner_name} (${Number(g.net_weight || 0).toFixed(3)}g pledged)`,
        mode: 'Cash Loan',
        credit: 0,
        debit: Number(g.principal_amount || 0)
      });
    });

    girviPayments.forEach(p => {
      if (!matchDay(p.payment_date)) return;
      const loan = girviLoans.find(g => Number(g.id) === Number(p.loan_id));
      rows.push({
        id: `gp-${p.id}`,
        date: (p.payment_date || '').split('T')[0],
        module: `Girvi ${p.payment_type}`,
        ref: loan ? `Ticket #${loan.ticket_no}` : `GP-${p.id}`,
        particulars: `${loan?.pawner_name || 'Pawner'} — ${p.notes || p.payment_type}`,
        mode: p.payment_method || 'Cash',
        credit: Number(p.amount || 0),
        debit: 0
      });
    });

    expenses.forEach(ex => {
      if (!matchDay(ex.expense_date)) return;
      const isIn = ex.tx_type === 'income' || ex.tx_type === 'capital';
      rows.push({
        id: `exp-${ex.id}`,
        date: (ex.expense_date || '').split('T')[0],
        module: isIn ? 'Other Income' : 'Shop Expense',
        ref: ex.reference_no || `EXP-${ex.id}`,
        particulars: `${ex.category}${ex.description ? ` — ${ex.description}` : ''}`,
        mode: ex.payment_method || 'Cash',
        credit: isIn ? Number(ex.amount || 0) : 0,
        debit: isIn ? 0 : Number(ex.amount || 0)
      });
    });

    rows.sort((a, b) => (a.date > b.date ? 1 : a.date < b.date ? -1 : 0));
    let running = 0;
    return rows.map(r => {
      running += r.credit - r.debit;
      return { ...r, runningBalance: running };
    });
  }, [bills, bookings, walletTx, exchanges, partyTx, girviLoans, girviPayments, expenses, dayBookDate, dayBookAllRange, fromDate, toDate, hideNonGst]);

  const dayBookTotals = useMemo(() => {
    const totalCredit = dayBookEntries.reduce((s, r) => s + r.credit, 0);
    const totalDebit = dayBookEntries.reduce((s, r) => s + r.debit, 0);
    return { totalCredit, totalDebit, net: totalCredit - totalDebit };
  }, [dayBookEntries]);

  const openNewExpenseModal = () => {
    setEditingExpenseId(null);
    setForm({
      expense_date: new Date().toISOString().split('T')[0],
      tx_type: 'expense',
      category: 'Showroom Rent',
      description: '',
      amount: '',
      payment_method: 'cash',
      reference_no: '',
      notes: ''
    });
    setIsModalOpen(true);
  };

  const openEditExpenseModal = (exp: ExpenseRecord) => {
    setEditingExpenseId(exp.id);
    setForm({
      expense_date: exp.expense_date || new Date().toISOString().split('T')[0],
      tx_type: exp.tx_type || 'expense',
      category: exp.category || 'Showroom Rent',
      description: exp.description || '',
      amount: String(exp.amount || ''),
      payment_method: exp.payment_method || 'cash',
      reference_no: exp.reference_no || '',
      notes: exp.notes || ''
    });
    setIsModalOpen(true);
  };

  const handleSaveExpense = async () => {
    const amt = parseFloat(form.amount) || 0;
    if (amt <= 0) {
      toast({ title: 'Amount Required', description: 'Please enter a valid amount.', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const payload = {
        expense_date: form.expense_date,
        tx_type: form.tx_type,
        category: form.category,
        description: form.description.trim() || form.category,
        amount: amt,
        payment_method: form.payment_method,
        reference_no: form.reference_no.trim() || null,
        notes: form.notes.trim() || null
      };
      if (editingExpenseId) {
        await updateExpense(editingExpenseId, payload);
        toast({ title: 'Entry Updated', description: `${form.category} (${formatCurrency(amt)}) updated.` });
      } else {
        await createExpense(payload);
        toast({ title: 'Entry Saved', description: `${form.category} (${formatCurrency(amt)}) recorded in Balance Sheet.` });
      }
      setEditingExpenseId(null);
      setIsModalOpen(false);
      setForm({ ...form, description: '', amount: '', reference_no: '', notes: '' });
      fetchAll();
    } catch (err: any) {
      toast({
        title: 'Save Failed',
        description: err.message || 'Run schema_v2_migration.sql in Supabase SQL Editor to enable Expenses.',
        variant: 'destructive'
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteExpense = async (id: number) => {
    if (!canWrite) {
      toast({ title: 'Read-Only Access', description: 'Your role cannot delete expense entries.', variant: 'destructive' });
      return;
    }
    if (!window.confirm('Delete this expense/ledger entry?')) return;
    try {
      await deleteExpense(id);
      toast({ title: 'Deleted', description: 'Entry removed.' });
      fetchAll();
    } catch (err: any) {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    }
  };

  const handleExport = () => {
    const summaryRows = [
      { Section: 'REVENUE', Item: `Sales Revenue (${metrics.billCount} bills)`, Amount_INR: metrics.salesRevenue },
      { Section: 'REVENUE', Item: 'GST Collected (Included above)', Amount_INR: metrics.gstCollected },
      { Section: 'REVENUE', Item: 'Other Income', Amount_INR: metrics.otherIncome },
      { Section: 'REVENUE', Item: 'Capital Added', Amount_INR: metrics.capitalAdded },
      { Section: 'REVENUE', Item: 'Customer Savings Deposits (Period)', Amount_INR: metrics.periodDeposits },
      { Section: 'REVENUE', Item: 'Girvi Interest & Redemptions Collected', Amount_INR: metrics.girviCollected },
      { Section: 'OUTFLOW', Item: 'URD Old Gold Purchases', Amount_INR: metrics.urdPurchases },
      { Section: 'OUTFLOW', Item: 'Party / Bullion Payments Made', Amount_INR: metrics.partyPayments },
      { Section: 'OUTFLOW', Item: 'Operating Shop Expenses', Amount_INR: metrics.shopExpenses },
      { Section: 'OUTFLOW', Item: 'Owner Drawings', Amount_INR: metrics.drawings },
      { Section: 'OUTFLOW', Item: 'Girvi Gold Loans Disbursed', Amount_INR: metrics.girviLent },
      { Section: 'NET', Item: 'Net Cash Position (Inflow - Outflow)', Amount_INR: metrics.netCashPosition },
      { Section: 'LIABILITIES', Item: 'Party Balance Payable (All-Time)', Amount_INR: metrics.allTimePartyPayable },
      { Section: 'LIABILITIES', Item: 'Active Order Advances Held', Amount_INR: metrics.activeAdvanceLiability },
      { Section: 'LIABILITIES', Item: 'Customer Savings Wallet Liability', Amount_INR: metrics.allTimeWalletLiability }
    ];
    exportToExcel(summaryRows, `Mayakka_Balance_Sheet_${fromDate}_to_${toDate}`);
    toast({ title: 'Balance Sheet Exported', description: 'Downloaded Balance Sheet summary to Excel.' });
  };

  const handleExportDayBook = () => {
    if (dayBookEntries.length === 0) {
      toast({ title: 'No Entries', description: 'No Day Book entries for the selected date.', variant: 'destructive' });
      return;
    }
    const rows = dayBookEntries.map(r => ({
      Date: r.date,
      Module: r.module,
      Ref_No: r.ref,
      Particulars: r.particulars,
      Mode: r.mode,
      Credit_In_INR: r.credit,
      Debit_Out_INR: r.debit,
      Running_Balance_INR: r.runningBalance
    }));
    const label = dayBookAllRange ? `${fromDate}_to_${toDate}` : dayBookDate;
    exportToExcel(rows, `Mayakka_Day_Book_${label}`);
    toast({ title: 'Day Book Exported', description: `${rows.length} Day Book entries downloaded.` });
  };

  return (
    <div className="min-h-full lg:h-full flex flex-col bg-app-bg lg:overflow-hidden font-sans">
      {/* HEADER */}
      <div className="bg-white border-b border-app-border px-4 lg:px-8 py-4 flex flex-wrap justify-between items-center gap-3 shadow-sm shrink-0 print:hidden">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-royal-900 text-gold-500 flex items-center justify-center shadow-md shrink-0">
            {activeView === 'day-book' ? <BookOpen size={20} /> : <Landmark size={20} />}
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-charcoal-900 tracking-tight leading-none">
              Balance Sheet &amp; Day Book
            </h2>
            <p className="text-xs text-charcoal-500 font-medium mt-1">
              Daily Cash Register, Live Cashflow, Girvi, Operating Expenses &amp; Financial Position
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* VIEW SWITCHER: BALANCE SHEET | DAY BOOK */}
          <div className="flex bg-app-card/80 rounded-lg p-0.5 border border-app-border">
            <button
              type="button"
              onClick={() => setActiveView('balance-sheet')}
              className={`px-3 py-1.5 rounded-md text-xs font-bold uppercase cursor-pointer transition-all ${
                activeView === 'balance-sheet' ? 'bg-royal-900 text-gold-400 shadow-sm' : 'text-charcoal-700 hover:bg-white'
              }`}
            >
              Balance Sheet
            </button>
            <button
              type="button"
              onClick={() => setActiveView('day-book')}
              className={`px-3 py-1.5 rounded-md text-xs font-bold uppercase cursor-pointer transition-all ${
                activeView === 'day-book' ? 'bg-royal-900 text-gold-400 shadow-sm' : 'text-charcoal-700 hover:bg-white'
              }`}
            >
              Day Book
            </button>
          </div>

          {activeView === 'day-book' ? (
            <div className="flex items-center gap-1.5 bg-app-card/60 border border-app-border rounded-lg px-2.5 py-1.5 text-xs">
              <Calendar size={13} className="text-gold-600" />
              <input
                type="date"
                value={dayBookDate}
                onChange={e => {
                  setDayBookAllRange(false);
                  setDayBookDate(e.target.value);
                }}
                className="bg-transparent outline-none text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => {
                  setDayBookAllRange(false);
                  setDayBookDate(todayIso);
                }}
                className="px-1.5 py-0.5 rounded bg-royal-900 text-gold-400 text-[10px] font-bold cursor-pointer"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setDayBookAllRange(!dayBookAllRange)}
                className={`px-1.5 py-0.5 rounded text-[10px] font-bold cursor-pointer border ${
                  dayBookAllRange ? 'bg-emerald-700 text-white border-emerald-700' : 'bg-white text-charcoal-700 border-app-border'
                }`}
              >
                {dayBookAllRange ? 'Full Period' : 'Use Range'}
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 bg-app-card/60 border border-app-border rounded-lg px-2.5 py-1.5 text-xs">
              <Calendar size={13} className="text-gold-600" />
              <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} className="bg-transparent outline-none text-xs" />
              <span className="text-charcoal-500">to</span>
              <input type="date" value={toDate} onChange={e => setToDate(e.target.value)} className="bg-transparent outline-none text-xs" />
            </div>
          )}

          <Button variant="outline" size="sm" onClick={fetchAll} className="bg-white">
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </Button>
          {canExportData && (
            <button
              type="button"
              onClick={activeView === 'day-book' ? handleExportDayBook : handleExport}
              className="bg-emerald-700 hover:bg-emerald-800 text-white px-3 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <FileSpreadsheet size={14} /> Export
            </button>
          )}
          <Button variant="outline" size="sm" onClick={() => window.print()} className="bg-white">
            <Printer size={14} /> Print
          </Button>
          {canWrite && (
            <Button size="sm" onClick={openNewExpenseModal} className="btn-gold-gradient shadow-md">
              <Plus size={15} /> Add Expense / Entry
            </Button>
          )}
        </div>
      </div>

      {/* BODY */}
      <div className="flex-1 overflow-y-auto px-4 lg:px-8 py-4 pb-24 lg:pb-8 space-y-5">
        {activeView === 'day-book' ? (
          <div className="space-y-4">
            {/* DAY BOOK KPI CARDS */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 lg:gap-4">
              <Card className="!p-4 border-l-4 border-l-emerald-600 flex items-center justify-between">
                <div>
                  <p className="text-[10px] font-bold text-charcoal-500 uppercase tracking-wider">Day Total Credit (In)</p>
                  <h3 className="text-lg sm:text-2xl font-mono font-bold text-emerald-700 mt-0.5">{formatCurrency(dayBookTotals.totalCredit)}</h3>
                </div>
                <TrendingUp size={20} className="text-emerald-600 shrink-0" />
              </Card>
              <Card className="!p-4 border-l-4 border-l-rose-600 flex items-center justify-between">
                <div>
                  <p className="text-[10px] font-bold text-charcoal-500 uppercase tracking-wider">Day Total Debit (Out)</p>
                  <h3 className="text-lg sm:text-2xl font-mono font-bold text-rose-600 mt-0.5">{formatCurrency(dayBookTotals.totalDebit)}</h3>
                </div>
                <TrendingDown size={20} className="text-rose-600 shrink-0" />
              </Card>
              <Card className="!p-4 border-l-4 border-l-gold-500 flex items-center justify-between">
                <div>
                  <p className="text-[10px] font-bold text-charcoal-500 uppercase tracking-wider">Net Day Balance</p>
                  <h3 className={`text-lg sm:text-2xl font-mono font-bold mt-0.5 ${dayBookTotals.net >= 0 ? 'text-royal-900' : 'text-rose-600'}`}>
                    {formatCurrency(dayBookTotals.net)}
                  </h3>
                </div>
                <Wallet size={20} className="text-gold-600 shrink-0" />
              </Card>
              <Card className="!p-4 border-l-4 border-l-royal-800 flex items-center justify-between">
                <div>
                  <p className="text-[10px] font-bold text-charcoal-500 uppercase tracking-wider">Total Entries</p>
                  <h3 className="text-lg sm:text-2xl font-mono font-bold text-royal-900 mt-0.5">{dayBookEntries.length}</h3>
                  <p className="text-[10px] font-mono text-charcoal-500">{dayBookAllRange ? `${fromDate} → ${toDate}` : dayBookDate}</p>
                </div>
                <BookOpen size={20} className="text-royal-800 shrink-0" />
              </Card>
            </div>

            {/* CHRONOLOGICAL DAY BOOK TABLE */}
            <Card title={`Day Book Register — ${dayBookAllRange ? `${fromDate} to ${toDate}` : dayBookDate}`}>
              {dayBookEntries.length === 0 ? (
                <p className="text-center text-xs text-charcoal-500 py-12 italic">
                  No transactions recorded on {dayBookAllRange ? `${fromDate} to ${toDate}` : dayBookDate}.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[780px] text-left text-xs">
                    <thead className="bg-gray-50 border-b border-gray-200 text-charcoal-700 font-bold uppercase text-[10px]">
                      <tr>
                        <th className="py-2.5 px-3">Date</th>
                        <th className="py-2.5 px-3">Module</th>
                        <th className="py-2.5 px-3">Ref / Bill #</th>
                        <th className="py-2.5 px-3">Particulars</th>
                        <th className="py-2.5 px-3">Mode</th>
                        <th className="py-2.5 px-3 text-right text-emerald-700">Credit / In (₹)</th>
                        <th className="py-2.5 px-3 text-right text-rose-700">Debit / Out (₹)</th>
                        <th className="py-2.5 px-3 text-right">Running Bal (₹)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {dayBookEntries.map(row => (
                        <tr
                          key={row.id}
                          onClick={() =>
                            setSummaryEntry({
                              title: `${row.module} — ${row.ref}`,
                              subtitle: `Date: ${row.date} • Mode: ${row.mode}`,
                              rows: [
                                ['Module', row.module],
                                ['Reference / Bill #', row.ref],
                                ['Particulars', row.particulars],
                                ['Payment Mode', row.mode],
                                ['Credit (In)', row.credit > 0 ? formatCurrency(row.credit) : '₹0'],
                                ['Debit (Out)', row.debit > 0 ? formatCurrency(row.debit) : '₹0'],
                                ['Running Balance', formatCurrency(row.runningBalance)]
                              ]
                            })
                          }
                          className="hover:bg-gold-50/25 cursor-pointer"
                        >
                          <td className="py-2.5 px-3 font-mono whitespace-nowrap">{row.date}</td>
                          <td className="py-2.5 px-3">
                            <span className={`px-2 py-0.5 rounded text-[9.5px] font-bold uppercase ${row.credit > 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
                              {row.module}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-mono font-bold text-royal-900">{row.ref}</td>
                          <td className="py-2.5 px-3 font-medium text-charcoal-800">{row.particulars}</td>
                          <td className="py-2.5 px-3 uppercase font-mono text-[10px] text-charcoal-600">{row.mode}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-700">
                            {row.credit > 0 ? formatCurrency(row.credit) : '-'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-rose-600">
                            {row.debit > 0 ? formatCurrency(row.debit) : '-'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-black text-charcoal-900">
                            {formatCurrency(row.runningBalance)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-royal-50 font-mono font-black border-t-2 border-royal-900/20">
                        <td colSpan={5} className="py-2.5 px-3 text-right font-sans uppercase text-royal-900">Day Totals</td>
                        <td className="py-2.5 px-3 text-right text-emerald-700">{formatCurrency(dayBookTotals.totalCredit)}</td>
                        <td className="py-2.5 px-3 text-right text-rose-700">{formatCurrency(dayBookTotals.totalDebit)}</td>
                        <td className="py-2.5 px-3 text-right text-royal-900">{formatCurrency(dayBookTotals.net)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </Card>
          </div>
        ) : (
        <>
        {/* TOP 4 KPI CARDS */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 lg:gap-4">
          <Card className="!p-4 border-l-4 border-l-emerald-600 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-bold text-charcoal-500 uppercase tracking-wider">Total Inflow</p>
              <h3 className="text-lg sm:text-2xl font-mono font-bold text-emerald-700 mt-0.5">{formatCurrency(metrics.totalInflow)}</h3>
            </div>
            <TrendingUp size={20} className="text-emerald-600 shrink-0" />
          </Card>

          <Card className="!p-4 border-l-4 border-l-rose-600 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-bold text-charcoal-500 uppercase tracking-wider">Total Outflow</p>
              <h3 className="text-lg sm:text-2xl font-mono font-bold text-rose-600 mt-0.5">{formatCurrency(metrics.totalOutflow)}</h3>
            </div>
            <TrendingDown size={20} className="text-rose-600 shrink-0" />
          </Card>

          <Card className="!p-4 border-l-4 border-l-gold-500 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-bold text-charcoal-500 uppercase tracking-wider">Net Cash Surplus</p>
              <h3 className={`text-lg sm:text-2xl font-mono font-bold mt-0.5 ${metrics.netCashPosition >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                {formatCurrency(metrics.netCashPosition)}
              </h3>
            </div>
            <Scale size={20} className="text-gold-600 shrink-0" />
          </Card>

          <Card className="!p-4 border-l-4 border-l-royal-800 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-bold text-charcoal-500 uppercase tracking-wider">Shop Expenses</p>
              <h3 className="text-lg sm:text-2xl font-mono font-bold text-royal-800 mt-0.5">{formatCurrency(metrics.shopExpenses)}</h3>
            </div>
            <Wallet size={20} className="text-royal-800 shrink-0" />
          </Card>
        </div>

        {/* BALANCE SHEET T-ACCOUNT BREAKDOWN */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card title="Inflows & Revenue Summary">
            <div className="space-y-2.5 text-xs font-mono">
              <div className="flex justify-between py-1.5 border-b border-app-border">
                <span className="font-sans font-semibold text-charcoal-700">Sales Revenue ({metrics.billCount} bills)</span>
                <span className="font-bold text-emerald-700">{formatCurrency(metrics.salesRevenue)}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-app-border">
                <span className="font-sans text-charcoal-500 pl-3">↳ GST Collected ({settings.gst_rate || 3}%)</span>
                <span className="text-charcoal-700">{formatCurrency(metrics.gstCollected)}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-app-border">
                <span className="font-sans font-semibold text-charcoal-700">Customer Savings Deposits (Period)</span>
                <span className="font-bold text-emerald-700">{formatCurrency(metrics.periodDeposits)}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-app-border">
                <span className="font-sans font-semibold text-charcoal-700">Girvi Interest &amp; Redemptions Collected</span>
                <span className="font-bold text-emerald-700">{formatCurrency(metrics.girviCollected)}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-app-border">
                <span className="font-sans font-semibold text-charcoal-700">Other Income</span>
                <span className="font-bold text-emerald-700">{formatCurrency(metrics.otherIncome)}</span>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="font-sans font-semibold text-charcoal-700">Owner Capital Injected</span>
                <span className="font-bold text-emerald-700">{formatCurrency(metrics.capitalAdded)}</span>
              </div>
            </div>
          </Card>

          <Card title="Outflows & Outstanding Liabilities">
            <div className="space-y-2.5 text-xs font-mono">
              <div className="flex justify-between py-1.5 border-b border-app-border">
                <span className="font-sans font-semibold text-charcoal-700">URD Old Gold Purchases</span>
                <span className="font-bold text-rose-600">{formatCurrency(metrics.urdPurchases)}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-app-border">
                <span className="font-sans font-semibold text-charcoal-700">Payments to Parties / Suppliers</span>
                <span className="font-bold text-rose-600">{formatCurrency(metrics.partyPayments)}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-app-border">
                <span className="font-sans font-semibold text-charcoal-700">Girvi Gold Loans Disbursed</span>
                <span className="font-bold text-rose-600">{formatCurrency(metrics.girviLent)}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-app-border">
                <span className="font-sans font-semibold text-charcoal-700">Operating Shop Expenses</span>
                <span className="font-bold text-rose-600">{formatCurrency(metrics.shopExpenses)}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-app-border">
                <span className="font-sans font-semibold text-charcoal-700">Owner Drawings</span>
                <span className="font-bold text-rose-600">{formatCurrency(metrics.drawings)}</span>
              </div>
              <div className="pt-2 space-y-1.5 bg-gold-50/60 p-2.5 rounded-lg border border-gold-500/25">
                <p className="font-sans text-[10px] font-bold uppercase tracking-wider text-royal-900">Current Standing Liabilities</p>
                <div className="flex justify-between">
                  <span className="font-sans text-charcoal-700">Party Payable Balance:</span>
                  <span className="font-bold text-rose-600">{formatCurrency(metrics.allTimePartyPayable)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-sans text-charcoal-700">Active Order Advances Held:</span>
                  <span className="font-bold text-amber-700">{formatCurrency(metrics.activeAdvanceLiability)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-sans text-charcoal-700">Customer Savings Wallets Held:</span>
                  <span className="font-bold text-amber-700">{formatCurrency(metrics.allTimeWalletLiability)}</span>
                </div>
              </div>
            </div>
          </Card>
        </div>

        {/* EXPENSE & MANUAL JOURNAL REGISTER */}
        <Card title={`Shop Expenses & Journal Entries (${filteredExpenses.length})`}>
          {filteredExpenses.length === 0 ? (
            <p className="text-center text-xs text-charcoal-500 py-8 italic">
              No shop expenses recorded for this date range. Click "+ Add Expense / Entry" to log Rent, Salary, Electricity, Karigar charges, etc.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead className="bg-gray-50 border-b border-gray-200 text-charcoal-700 font-bold uppercase text-[10px]">
                  <tr>
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Type</th>
                    <th className="py-2.5 px-3">Category</th>
                    <th className="py-2.5 px-3">Description</th>
                    <th className="py-2.5 px-3">Mode</th>
                    <th className="py-2.5 px-3 text-right">Amount (₹)</th>
                    <th className="py-2.5 px-3 text-center print:hidden">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredExpenses.map(exp => (
                    <tr
                      key={exp.id}
                      onClick={() =>
                        setSummaryEntry({
                          title: `${exp.category} (${exp.tx_type.toUpperCase()})`,
                          subtitle: `Date: ${exp.expense_date} • Mode: ${exp.payment_method || 'cash'}`,
                          rows: [
                            ['Date', exp.expense_date],
                            ['Type', exp.tx_type.toUpperCase()],
                            ['Category', exp.category],
                            ['Description', exp.description || '—'],
                            ['Mode', (exp.payment_method || 'cash').toUpperCase()],
                            ['Reference No', exp.reference_no || '—'],
                            ['Amount', formatCurrency(exp.amount)]
                          ],
                          expenseObj: exp
                        })
                      }
                      className="hover:bg-gold-50/25 cursor-pointer"
                    >
                      <td className="py-2.5 px-3 font-mono">{exp.expense_date}</td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[9px] font-bold uppercase ${
                            exp.tx_type === 'income' || exp.tx_type === 'capital'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {exp.tx_type}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-bold text-charcoal-900">{exp.category}</td>
                      <td className="py-2.5 px-3 text-charcoal-700">{exp.description || '-'}</td>
                      <td className="py-2.5 px-3 uppercase font-mono text-[10px]">{exp.payment_method || 'cash'}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold">
                        {formatCurrency(exp.amount)}
                      </td>
                      <td className="py-2.5 px-3 text-center print:hidden" onClick={e => e.stopPropagation()}>
                        <div className="flex items-center justify-center gap-1">
                          {canWrite && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditExpenseModal(exp)}
                                className="p-1 text-blue-600 hover:bg-blue-50 rounded cursor-pointer"
                                title="Edit Entry"
                              >
                                <Edit2 size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteExpense(exp.id)}
                                className="p-1 text-rose-500 hover:bg-rose-50 rounded cursor-pointer"
                                title="Delete Entry"
                              >
                                <Trash2 size={13} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        </>
        )}
      </div>

      {/* CLICK-TO-VIEW ENTRY SUMMARY MODAL */}
      {summaryEntry && (
        <div className="fixed inset-0 z-50 bg-charcoal-900/65 backdrop-blur-sm flex items-center justify-center p-4 print:hidden">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="bg-royal-900 text-white px-5 py-4 flex justify-between items-center">
              <div>
                <h3 className="font-bold text-sm text-white flex items-center gap-1.5">
                  <Eye size={15} className="text-gold-400" /> {summaryEntry.title}
                </h3>
                <p className="text-[11px] text-gold-400 mt-0.5">{summaryEntry.subtitle}</p>
              </div>
              <button onClick={() => setSummaryEntry(null)} className="text-gray-300 hover:text-white cursor-pointer">
                <X size={19} />
              </button>
            </div>
            <div className="p-5 divide-y divide-gray-100 text-xs">
              {summaryEntry.rows.map(([k, v]) => (
                <div key={k} className="py-2 flex justify-between gap-3">
                  <span className="text-charcoal-500 font-semibold">{k}</span>
                  <strong className="text-charcoal-900 text-right font-mono">{v}</strong>
                </div>
              ))}
            </div>
            <div className="p-4 bg-gray-50 border-t border-app-border flex justify-between items-center">
              {summaryEntry.expenseObj && canWrite && (
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => { const e = summaryEntry.expenseObj!; setSummaryEntry(null); openEditExpenseModal(e); }}>
                    <Edit2 size={13} /> Edit
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => { const id = summaryEntry.expenseObj!.id; setSummaryEntry(null); handleDeleteExpense(id); }}>
                    <Trash2 size={13} /> Delete
                  </Button>
                </div>
              )}
              <Button size="sm" variant="outline" onClick={() => setSummaryEntry(null)} className="ml-auto">Close</Button>
            </div>
          </div>
        </div>
      )}

      {/* ADD / EDIT EXPENSE MODAL */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-charcoal-900/60 backdrop-blur-sm flex items-center justify-center p-4 print:hidden">
          <div className="bg-white w-full max-w-md max-h-[92vh] rounded-xl shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="bg-royal-900 text-white px-5 py-4 flex justify-between items-center shrink-0">
              <h3 className="font-bold text-sm uppercase tracking-wider">
                {editingExpenseId ? 'Edit Expense / Balance Entry' : 'Record Expense / Balance Entry'}
              </h3>
              <button onClick={() => { setIsModalOpen(false); setEditingExpenseId(null); }} className="text-gray-300 hover:text-white cursor-pointer">
                <X size={20} />
              </button>
            </div>
            <div className="p-5 space-y-3.5 overflow-y-auto flex-1">
              <div className="grid grid-cols-2 gap-3">
                <Input label="Date" type="date" value={form.expense_date} onChange={e => setForm({ ...form, expense_date: e.target.value })} />
                <Select
                  label="Entry Type"
                  value={form.tx_type}
                  onChange={e => setForm({ ...form, tx_type: e.target.value as any })}
                  options={[
                    { value: 'expense', label: 'Shop Expense' },
                    { value: 'income', label: 'Other Income' },
                    { value: 'capital', label: 'Owner Capital (+)' },
                    { value: 'drawing', label: 'Owner Drawing (-)' }
                  ]}
                />
              </div>
              <Select
                label="Category"
                value={form.category}
                onChange={e => setForm({ ...form, category: e.target.value })}
                options={EXPENSE_CATEGORIES.map(c => ({ value: c, label: c }))}
              />
              <Input
                label="Description"
                placeholder="e.g. Monthly shop rent / Karigar making bill"
                value={form.description}
                onChange={e => setForm({ ...form, description: e.target.value })}
              />
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label="Amount (₹) *"
                  type="number"
                  isMonospaced
                  placeholder="0"
                  value={form.amount}
                  onChange={e => setForm({ ...form, amount: e.target.value })}
                />
                <Select
                  label="Payment Mode"
                  value={form.payment_method}
                  onChange={e => setForm({ ...form, payment_method: e.target.value })}
                  options={[
                    { value: 'cash', label: 'Cash' },
                    { value: 'upi', label: 'UPI' },
                    { value: 'bank_transfer', label: 'Bank / NEFT' },
                    { value: 'card', label: 'Card' }
                  ]}
                />
              </div>
              <Input
                label="Reference / Voucher No (Optional)"
                placeholder="Receipt # or UTR"
                value={form.reference_no}
                onChange={e => setForm({ ...form, reference_no: e.target.value })}
              />
            </div>
            <div className="p-4 bg-gray-50 border-t border-app-border flex justify-end gap-2 shrink-0">
              <Button variant="outline" size="sm" onClick={() => setIsModalOpen(false)}>Cancel</Button>
              <Button size="sm" onClick={handleSaveExpense} disabled={saving} className="btn-gold-gradient">
                <Save size={14} /> {saving ? 'Saving...' : 'Save Entry'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
