'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  Landmark,
  Plus,
  Search,
  RefreshCw,
  Printer,
  Trash2,
  Edit2,
  X,
  Save,
  IndianRupee,
  Scale,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  Clock,
  CreditCard,
  ShieldCheck,
  User,
  Wallet,
  KeyRound,
  Eye,
  Receipt
} from 'lucide-react';
import { Button, Input, Select, Card, toast } from '../components/UIComponents';
import { exportToExcel } from '../components/exportUtils';
import { GirviBillPrint } from '../components/GirviBillPrint';
import { GirviReleasePrint } from '../components/GirviReleasePrint';
import {
  getGirviLoans,
  generateGirviTicketNo,
  generateGirviReleaseReceiptNo,
  createGirviLoan,
  updateGirviLoan,
  deleteGirviLoan,
  getGirviPayments,
  createGirviPayment,
  deleteGirviPayment,
  getCustomers
} from '../db';
import { supabase } from '../supabaseClient';
import { Customer, GirviItem, GirviLoan, GirviPayment } from '../types';
import { useAppSettings } from '../utils/appSettings';
import { usePermissions } from '../utils/permissions';
import {
  calculateGirviMonthlyInterest,
  calculateLoanMonthlySummary,
  formatInrWithPaise,
  formatDateDDMMYYYY,
  splitRsPaise
} from '../utils/girviCalc';
import { useAutoRefresh } from '../hooks/useAutoRefresh';

const addRedemptionPeriod = (dateStr: string): string => {
  const parts = String(dateStr || new Date().toISOString().split('T')[0]).split('-').map(Number);
  const d = parts.length === 3 ? new Date(parts[0], parts[1] - 1, parts[2]) : new Date();
  d.setFullYear(d.getFullYear() + 1);
  d.setDate(d.getDate() + 7);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const Girvi: React.FC = () => {
  const { settings } = useAppSettings();
  const { canWrite, canExportData } = usePermissions();

  const [loans, setLoans] = useState<GirviLoan[]>([]);
  const [payments, setPayments] = useState<GirviPayment[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [todayRates, setTodayRates] = useState<Record<string, number>>({
    gold: 7800,
    gold_916: 7200,
    gold_750: 5900,
    silver_92: 100,
    silver_70: 80
  });
  const [loading, setLoading] = useState(true);

  const getTodayRateForPurity = (purity?: string): number => {
    const p = (purity || '').trim().toLowerCase();
    if (p.includes('silver') && (p.includes('70') || p.includes('payal'))) return todayRates.silver_70 || 80;
    if (p.includes('silver') || p.includes('925')) return todayRates.silver_92 || 100;
    if (p.includes('24') || p.includes('999') || p.includes('pure')) return todayRates.gold || todayRates.gold_916 || 7800;
    if (p.includes('22') || p.includes('916')) return todayRates.gold_916 || todayRates.gold || 7200;
    if (p.includes('18') || p.includes('750')) return todayRates.gold_750 || Math.round((todayRates.gold || 7800) * 0.75);
    if (p.includes('14') || p.includes('585')) return Math.round((todayRates.gold || 7800) * 0.585);
    // Support custom gold touch % (e.g. "70", "75", "80", "84", "91.6") like physical pawn ticket No. 206
    const numMatch = p.match(/^(\d+(?:\.\d+)?)\s*%?$/);
    if (numMatch) {
      const touch = parseFloat(numMatch[1]);
      if (touch > 0 && touch <= 100) {
        return Math.round((todayRates.gold || todayRates.gold_916 || 7800) * (touch / 100));
      }
    }
    return todayRates.gold_916 || todayRates.gold || 7200;
  };
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'overdue' | 'redeemed'>('all');

  // Create / Edit Modal
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingLoan, setEditingLoan] = useState<GirviLoan | null>(null);
  const [saving, setSaving] = useState(false);

  const today = new Date().toISOString().split('T')[0];
  const emptyForm = () => ({
    ticket_no: '',
    loan_date: today,
    redemption_due_date: addRedemptionPeriod(today),
    customer_id: '' as string,
    pawner_name: '',
    guardian_name: '',
    phone: '',
    address: '',
    aadhaar_no: '',
    pan_no: '',
    monthly_income: '',
    income_source: 'Salary',
    principal_amount: '',
    interest_rate: String(settings.girvi_default_interest || 14),
    interest_cycle: 'Monthly',
    status: 'active' as 'active' | 'redeemed' | 'overdue',
    release_date: '',
    release_receipt_no: '',
    release_interest_amount: '',
    notes: ''
  });
  const [form, setForm] = useState(emptyForm);
  const [pledgeItems, setPledgeItems] = useState<GirviItem[]>([
    { description: '', purity: '22K / 916', pcs: 1, gross_weight: 0, net_weight: 0, present_value: 0 }
  ]);

  // Partial Interest / Principal Payment Modal
  const [payModalLoan, setPayModalLoan] = useState<GirviLoan | null>(null);
  const [payForm, setPayForm] = useState({
    payment_date: today,
    payment_type: 'interest' as 'interest' | 'principal',
    amount: '',
    payment_method: 'cash',
    notes: ''
  });

  // Dedicated Release Gold Modal (Form H Rule 12)
  const [releaseModalLoan, setReleaseModalLoan] = useState<GirviLoan | null>(null);
  const [releaseForm, setReleaseForm] = useState({
    release_date: today,
    release_receipt_no: '',
    payment_method: 'cash',
    override_interest: '',
    notes: ''
  });

  // Summary Drawer / Modal (Click any row)
  const [summaryLoan, setSummaryLoan] = useState<any | null>(null);

  // Print Modals (Form 'F' Pawn Ticket vs Form H Release Receipt)
  const [printLoan, setPrintLoan] = useState<GirviLoan | null>(null);
  const [printReleaseLoan, setPrintReleaseLoan] = useState<GirviLoan | null>(null);

  const fetchAll = async () => {
    setLoading(true);
    try {
      const [loanRes, payRes, custRes, rateRes] = await Promise.allSettled([
        getGirviLoans(),
        getGirviPayments(),
        getCustomers(),
        supabase.from('gold_rates').select('*').order('effective_date', { ascending: false }).limit(60)
      ]);
      setLoans(loanRes.status === 'fulfilled' ? (loanRes.value || []) : []);
      setPayments(payRes.status === 'fulfilled' ? (payRes.value || []) : []);
      setCustomers(custRes.status === 'fulfilled' ? (custRes.value || []) : []);

      // Load today's rates from Supabase gold_rates (latest per metal_type) + localStorage fallback
      const nextRates: Record<string, number> = { gold: 7800, gold_916: 7200, gold_750: 5900, silver_92: 100, silver_70: 80 };
      try {
        const localSaved = localStorage.getItem('gold_rates_today');
        if (localSaved) {
          const parsed = JSON.parse(localSaved);
          if (parsed.goldStd) nextRates.gold = Number(parsed.goldStd);
          if (parsed.gold22k) nextRates.gold_916 = Number(parsed.gold22k);
          if (parsed.gold18k) nextRates.gold_750 = Number(parsed.gold18k);
          if (parsed.silver925) nextRates.silver_92 = Number(parsed.silver925);
          if (parsed.silver70) nextRates.silver_70 = Number(parsed.silver70);
        }
      } catch {}
      if (rateRes.status === 'fulfilled' && rateRes.value?.data?.length) {
        const seen = new Set<string>();
        rateRes.value.data.forEach((r: any) => {
          const k = String(r.metal_type || '');
          const val = Number(r.rate_per_gram || 0);
          if (!k || val <= 0 || seen.has(k)) return;
          seen.add(k);
          if (k === 'gold' || k.includes('24')) nextRates.gold = val;
          else if (k === 'gold_916' || k.includes('22')) nextRates.gold_916 = val;
          else if (k === 'gold_750' || k.includes('18')) nextRates.gold_750 = val;
          else if (k === 'silver_92' || k.includes('925')) nextRates.silver_92 = val;
          else if (k === 'silver_70' || k.includes('70')) nextRates.silver_70 = val;
        });
      }
      setTodayRates(nextRates);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
  }, []);

  useAutoRefresh(fetchAll);

  const enrichedLoans = useMemo(() => {
    const todayStr = new Date().toISOString().split('T')[0];
    return loans.map(loan => {
      const loanPays = payments.filter(p => Number(p.loan_id) === Number(loan.id));
      const intPaid = loanPays
        .filter(p => p.payment_type === 'interest')
        .reduce((s, p) => s + Number(p.amount || 0), 0);
      const prinPaid = loanPays
        .filter(p => p.payment_type === 'principal')
        .reduce((s, p) => s + Number(p.amount || 0), 0);

      const effectiveLoan: GirviLoan = {
        ...loan,
        release_date: loan.release_date || loan.closed_date || null,
        total_interest_paid: Number(Math.max(Number(loan.total_interest_paid || 0), intPaid).toFixed(2)),
        principal_paid: Number(Math.max(Number(loan.principal_paid || 0), prinPaid).toFixed(2))
      };

      const isOverdue =
        effectiveLoan.status !== 'redeemed' &&
        Boolean(effectiveLoan.redemption_due_date) &&
        effectiveLoan.redemption_due_date < todayStr;

      const calc = calculateLoanMonthlySummary(effectiveLoan);
      return {
        ...effectiveLoan,
        displayStatus: effectiveLoan.status === 'redeemed' ? 'redeemed' : isOverdue ? 'overdue' : 'active',
        loanPayments: loanPays,
        ...calc
      };
    });
  }, [loans, payments]);

  // Keep summary modal in sync after edits/payments
  useEffect(() => {
    if (summaryLoan) {
      const fresh = enrichedLoans.find(x => x.id === summaryLoan.id);
      if (fresh) setSummaryLoan(fresh);
    }
  }, [enrichedLoans]);

  const filteredLoans = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return enrichedLoans.filter(l => {
      const matchesStatus = statusFilter === 'all' || l.displayStatus === statusFilter;
      if (!matchesStatus) return false;
      if (!q) return true;
      return (
        String(l.ticket_no || '').toLowerCase().includes(q) ||
        String(l.release_receipt_no || '').toLowerCase().includes(q) ||
        (l.pawner_name || '').toLowerCase().includes(q) ||
        (l.phone || '').includes(searchTerm) ||
        (l.aadhaar_no || '').toLowerCase().includes(q) ||
        (l.pan_no || '').toLowerCase().includes(q)
      );
    });
  }, [enrichedLoans, searchTerm, statusFilter]);

  const kpis = useMemo(() => {
    const activeList = enrichedLoans.filter(l => l.displayStatus !== 'redeemed');
    const releasedList = enrichedLoans.filter(l => l.displayStatus === 'redeemed');
    const overdueCount = enrichedLoans.filter(l => l.displayStatus === 'overdue').length;
    const principalLent = activeList.reduce(
      (s, l) => s + Math.max(0, Number(l.principal_amount || 0) - Number(l.principal_paid || 0)),
      0
    );
    const totalGoldWt = activeList.reduce((s, l) => s + Number(l.net_weight || 0), 0);
    const totalInterestCollected = enrichedLoans.reduce((s, l) => {
      if (l.displayStatus === 'redeemed') {
        return s + Number(l.release_interest_amount ?? l.accruedInterest ?? 0);
      }
      return s + Number(l.total_interest_paid || 0);
    }, 0);
    return {
      activeCount: activeList.length,
      releasedCount: releasedList.length,
      overdueCount,
      principalLent: Number(principalLent.toFixed(2)),
      totalGoldWt,
      totalInterestCollected: Number(totalInterestCollected.toFixed(2))
    };
  }, [enrichedLoans]);

  const handleOpenNew = async () => {
    const nextTicket = await generateGirviTicketNo();
    setEditingLoan(null);
    setForm({ ...emptyForm(), ticket_no: nextTicket });
    setPledgeItems([{ description: '', purity: '22K / 916', pcs: 1, gross_weight: 0, net_weight: 0, present_value: 0 }]);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (loan: GirviLoan) => {
    setEditingLoan(loan);
    setForm({
      ticket_no: loan.ticket_no,
      loan_date: loan.loan_date,
      redemption_due_date: loan.redemption_due_date || addRedemptionPeriod(loan.loan_date),
      customer_id: loan.customer_id ? String(loan.customer_id) : '',
      pawner_name: loan.pawner_name || '',
      guardian_name: loan.guardian_name || '',
      phone: loan.phone || '',
      address: loan.address || '',
      aadhaar_no: loan.aadhaar_no || '',
      pan_no: loan.pan_no || '',
      monthly_income: loan.monthly_income || '',
      income_source: loan.income_source || 'Salary',
      principal_amount: String(loan.principal_amount || ''),
      interest_rate: String(loan.interest_rate || 14),
      interest_cycle: (loan.interest_cycle && !/15|30|half/i.test(loan.interest_cycle)) ? loan.interest_cycle : 'Monthly',
      status: loan.status || 'active',
      release_date: loan.release_date || loan.closed_date || '',
      release_receipt_no: loan.release_receipt_no || '',
      release_interest_amount:
        loan.release_interest_amount !== undefined && loan.release_interest_amount !== null
          ? String(loan.release_interest_amount)
          : '',
      notes: loan.notes || ''
    });
    let parsed: GirviItem[] = [];
    try {
      if (loan.items_json) parsed = JSON.parse(loan.items_json);
    } catch {}
    setPledgeItems(
      parsed.length > 0
        ? parsed
        : [{ description: 'Gold Ornaments', purity: '22K / 916', pcs: loan.total_pcs || 1, gross_weight: loan.gross_weight || 0, net_weight: loan.net_weight || 0, present_value: loan.present_value || 0 }]
    );
    setIsModalOpen(true);
  };

  const handleOpenReleaseModal = async (loan: GirviLoan) => {
    setReleaseModalLoan(loan);
    setReleaseForm({
      release_date: loan.release_date || loan.closed_date || today,
      release_receipt_no: loan.ticket_no || loan.release_receipt_no || '',
      payment_method: loan.release_payment_method || 'cash',
      override_interest: '',
      notes: loan.release_notes || ''
    });
  };

  const releasePreviewCalc = useMemo(() => {
    if (!releaseModalLoan) return null;
    const calc = calculateGirviMonthlyInterest(
      Number(releaseModalLoan.principal_amount || 0),
      Number(releaseModalLoan.interest_rate || 14),
      releaseModalLoan.loan_date,
      releaseForm.release_date,
      Number(releaseModalLoan.total_interest_paid || 0),
      Number(releaseModalLoan.principal_paid || 0)
    );
    const manualInt = releaseForm.override_interest.trim() !== '' ? parseFloat(releaseForm.override_interest) : null;
    const finalInterest = manualInt !== null && !isNaN(manualInt) ? Number(manualInt.toFixed(2)) : calc.accruedInterest;
    const payableInterestNow = Number(Math.max(0, finalInterest - Number(releaseModalLoan.total_interest_paid || 0)).toFixed(2));
    const finalTotal = Number((Number(releaseModalLoan.principal_amount || 0) + finalInterest).toFixed(2));
    const payableNowTotal = Number((calc.principalBalance + payableInterestNow).toFixed(2));
    return {
      ...calc,
      finalInterest,
      payableInterestNow,
      finalTotal,
      payableNowTotal
    };
  }, [releaseModalLoan, releaseForm.release_date, releaseForm.override_interest]);

  const handleConfirmRelease = async () => {
    if (!releaseModalLoan || !releasePreviewCalc) return;
    if (!releaseForm.release_date) {
      toast({ title: 'Release Date Required', description: 'Please choose the gold release date.', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const receiptNo = releaseForm.release_receipt_no.trim() || releaseModalLoan.ticket_no;
      await createGirviPayment({
        loan_id: releaseModalLoan.id,
        payment_date: releaseForm.release_date,
        payment_type: 'redemption',
        amount: releasePreviewCalc.payableNowTotal,
        payment_method: releaseForm.payment_method,
        notes: `Form H Receipt #${receiptNo} | ${releasePreviewCalc.periodLabel} | Int: ₹${releasePreviewCalc.finalInterest.toFixed(2)}${releaseForm.notes ? ' | ' + releaseForm.notes.trim() : ''}`
      });

      const updated = await updateGirviLoan(releaseModalLoan.id, {
        status: 'redeemed',
        closed_date: releaseForm.release_date,
        release_date: releaseForm.release_date,
        release_receipt_no: receiptNo,
        release_interest_amount: releasePreviewCalc.finalInterest,
        release_total_amount: releasePreviewCalc.finalTotal,
        billable_months: releasePreviewCalc.billableMonths,
        release_payment_method: releaseForm.payment_method,
        release_notes: releaseForm.notes.trim(),
        principal_paid: Number(releaseModalLoan.principal_amount || 0),
        total_interest_paid: releasePreviewCalc.finalInterest
      });

      toast({
        title: 'Gold Released Successfully!',
        description: `Receipt #${receiptNo} saved — Total ${formatInrWithPaise(releasePreviewCalc.finalTotal)} (${releasePreviewCalc.periodLabel}).`
      });
      setReleaseModalLoan(null);
      setPrintReleaseLoan(updated || {
        ...releaseModalLoan,
        status: 'redeemed',
        release_date: releaseForm.release_date,
        closed_date: releaseForm.release_date,
        release_receipt_no: receiptNo,
        release_interest_amount: releasePreviewCalc.finalInterest,
        release_total_amount: releasePreviewCalc.finalTotal,
        billable_months: releasePreviewCalc.billableMonths,
        release_payment_method: releaseForm.payment_method
      });
      fetchAll();
    } catch (err: any) {
      toast({ title: 'Release Failed', description: err.message || 'Could not release pledge.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const handlePickCustomer = (custId: string) => {
    const c = customers.find(x => String(x.id) === custId);
    if (!c) {
      setForm(prev => ({ ...prev, customer_id: '' }));
      return;
    }
    setForm(prev => ({
      ...prev,
      customer_id: String(c.id),
      pawner_name: c.name || prev.pawner_name,
      guardian_name: c.guardian_name || prev.guardian_name,
      phone: c.phone || prev.phone,
      address: [c.address, c.city].filter(Boolean).join(', ') || prev.address,
      aadhaar_no: c.aadhaar || prev.aadhaar_no,
      pan_no: c.pan || prev.pan_no
    }));
  };

  const handleSaveLoan = async () => {
    if (!form.pawner_name.trim()) {
      toast({ title: 'Pawner Name Required', description: 'Please enter the customer / pawner name.', variant: 'destructive' });
      return;
    }
    if (!form.loan_date) {
      toast({ title: 'Pledge Date Required', description: 'Pledged Date is mandatory.', variant: 'destructive' });
      return;
    }
    const principal = parseFloat(form.principal_amount) || 0;
    if (principal <= 0) {
      toast({ title: 'Principal Required', description: 'Enter the Principal Loan Amount (₹).', variant: 'destructive' });
      return;
    }
    const validItems = pledgeItems.filter(it => it.description.trim() || it.net_weight > 0 || it.gross_weight > 0);
    const itemsToSave =
      validItems.length > 0
        ? validItems.map(it => ({ ...it, description: it.description.trim() || 'Gold Ornament' }))
        : [{ description: 'Gold Ornaments', purity: '22K / 916', pcs: 1, gross_weight: 0, net_weight: 0, present_value: principal }];

    const totalPcs = itemsToSave.reduce((s, it) => s + (Number(it.pcs) || 1), 0);
    const totalGross = Number(itemsToSave.reduce((s, it) => s + (Number(it.gross_weight) || 0), 0).toFixed(3));
    const totalNet = Number(itemsToSave.reduce((s, it) => s + (Number(it.net_weight) || Number(it.gross_weight) || 0), 0).toFixed(3));
    const totalPresentVal = itemsToSave.reduce((s, it) => s + (Number(it.present_value) || 0), 0) || principal;

    setSaving(true);
    try {
      const payload: any = {
        ticket_no: form.ticket_no.trim() || (await generateGirviTicketNo()),
        loan_date: form.loan_date,
        redemption_due_date: form.redemption_due_date || addRedemptionPeriod(form.loan_date),
        customer_id: form.customer_id ? Number(form.customer_id) : null,
        pawner_name: form.pawner_name.trim(),
        guardian_name: form.guardian_name.trim(),
        phone: form.phone.trim(),
        address: form.address.trim(),
        aadhaar_no: form.aadhaar_no.trim(),
        pan_no: form.pan_no.trim().toUpperCase(),
        monthly_income: form.monthly_income.trim(),
        income_source: form.income_source,
        principal_amount: Number(principal.toFixed(2)),
        interest_rate: parseFloat(form.interest_rate) || 14,
        interest_cycle: form.interest_cycle?.trim() || 'Monthly',
        total_pcs: totalPcs,
        gross_weight: totalGross,
        net_weight: totalNet,
        present_value: totalPresentVal,
        items_json: JSON.stringify(itemsToSave),
        status: editingLoan ? form.status : 'active',
        notes: form.notes.trim()
      };

      if (editingLoan && form.status === 'redeemed') {
        const rDate = form.release_date || today;
        const calc = calculateGirviMonthlyInterest(principal, payload.interest_rate, form.loan_date, rDate);
        const relInt =
          form.release_interest_amount.trim() !== ''
            ? Number(parseFloat(form.release_interest_amount).toFixed(2))
            : calc.accruedInterest;
        payload.release_date = rDate;
        payload.closed_date = rDate;
        payload.release_receipt_no = form.release_receipt_no.trim() || payload.ticket_no;
        payload.release_interest_amount = relInt;
        payload.release_total_amount = Number((principal + relInt).toFixed(2));
        payload.billable_months = calc.billableMonths;
      }

      let saved: GirviLoan;
      if (editingLoan) {
        saved = await updateGirviLoan(editingLoan.id, payload);
        toast({ title: 'Girvi Updated', description: `Pawn Ticket #${payload.ticket_no} updated.` });
      } else {
        saved = await createGirviLoan(payload);
        toast({ title: 'Girvi Pledge Saved', description: `Pawn Ticket #${payload.ticket_no} created — ready to print!` });
        setPrintLoan(saved);
      }
      setIsModalOpen(false);
      fetchAll();
    } catch (err: any) {
      toast({ title: 'Save Error', description: err.message || 'Could not save Girvi record.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const handleRecordPayment = async () => {
    if (!payModalLoan) return;
    const amt = parseFloat(payForm.amount) || 0;
    if (amt <= 0) {
      toast({ title: 'Amount Required', description: 'Enter the payment amount (₹).', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      await createGirviPayment({
        loan_id: payModalLoan.id,
        payment_date: payForm.payment_date,
        payment_type: payForm.payment_type,
        amount: Number(amt.toFixed(2)),
        payment_method: payForm.payment_method,
        notes: payForm.notes.trim()
      });

      const updates: Partial<GirviLoan> = {};
      if (payForm.payment_type === 'interest') {
        updates.total_interest_paid = Number((Number(payModalLoan.total_interest_paid || 0) + amt).toFixed(2));
      } else if (payForm.payment_type === 'principal') {
        updates.principal_paid = Number((Number(payModalLoan.principal_paid || 0) + amt).toFixed(2));
      }

      await updateGirviLoan(payModalLoan.id, updates);
      toast({
        title: 'Payment Recorded',
        description: `${formatInrWithPaise(amt)} logged for Ticket #${payModalLoan.ticket_no}.`
      });
      setPayModalLoan(null);
      fetchAll();
    } catch (err: any) {
      toast({ title: 'Payment Error', description: err.message || 'Failed to record payment.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePayment = async (p: GirviPayment, loan: GirviLoan) => {
    if (!window.confirm(`Delete payment of ${formatInrWithPaise(p.amount)} on ${p.payment_date}?`)) return;
    try {
      await deleteGirviPayment(p.id);
      const remaining = payments.filter(x => x.loan_id === loan.id && x.id !== p.id);
      const intSum = remaining.filter(x => x.payment_type === 'interest').reduce((s, x) => s + Number(x.amount || 0), 0);
      const prinSum = remaining.filter(x => x.payment_type === 'principal').reduce((s, x) => s + Number(x.amount || 0), 0);
      await updateGirviLoan(loan.id, {
        total_interest_paid: Number(intSum.toFixed(2)),
        principal_paid: Number(prinSum.toFixed(2))
      });
      toast({ title: 'Payment Deleted', description: 'Balances recalculated.' });
      fetchAll();
    } catch (err: any) {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    }
  };

  const handleDeleteLoan = async (loan: GirviLoan) => {
    if (!window.confirm(`Delete Girvi Ticket #${loan.ticket_no} (${loan.pawner_name})?`)) return;
    try {
      await deleteGirviLoan(loan.id);
      if (summaryLoan?.id === loan.id) setSummaryLoan(null);
      toast({ title: 'Deleted', description: `Ticket #${loan.ticket_no} removed.` });
      fetchAll();
    } catch (err: any) {
      toast({ title: 'Delete Error', description: err.message, variant: 'destructive' });
    }
  };

  const buildGirviExportRows = (list: typeof enrichedLoans) =>
    list.map(l => {
      const principal = Number(l.principal_amount || 0);
      const interest14 = Number((l.release_interest_amount ?? l.accruedInterest ?? 0).toFixed(2));
      const totalWithPaise = Number((l.release_total_amount ?? (principal + interest14)).toFixed(2));
      return {
        Ticket_No: l.ticket_no,
        Release_Receipt_No: l.release_receipt_no || '',
        Pawner_Name: l.pawner_name,
        Guardian: l.guardian_name || '',
        Mobile: l.phone || '',
        Aadhaar_No: l.aadhaar_no || '',
        PAN_No: l.pan_no || '',
        Pledged_Date: l.loan_date,
        Due_Date: l.redemption_due_date || '',
        Release_Date: l.release_date || l.closed_date || '',
        Billable_Months: l.billableMonths,
        Pcs: l.total_pcs,
        Gross_Wt_g: Number(l.gross_weight || 0).toFixed(3),
        Net_Wt_g: Number(l.net_weight || 0).toFixed(3),
        Principal_Amount_INR: Number(principal.toFixed(2)),
        Interest_Rate_PA_Pct: Number(l.interest_rate || 14),
        Interest_14Pct_Amount_INR: interest14,
        Release_Amount_INR: l.displayStatus === 'redeemed' ? totalWithPaise : 0,
        Total_Amount_With_Paise: totalWithPaise,
        Status: l.displayStatus === 'redeemed' ? 'RELEASED' : l.displayStatus.toUpperCase()
      };
    });

  const handleExport = () => {
    if (filteredLoans.length === 0) {
      toast({ title: 'No Data', description: 'No Girvi records to export.', variant: 'destructive' });
      return;
    }
    exportToExcel(buildGirviExportRows(filteredLoans), 'Mayakka_Bankers_Girvi_Ledger');
    toast({ title: 'Excel Exported (.xlsx)', description: `${filteredLoans.length} Girvi records downloaded with paise.` });
  };

  return (
    <div className="min-h-full lg:h-full flex flex-col bg-app-bg lg:overflow-hidden font-sans">
      {/* HEADER */}
      <div className="bg-white border-b border-app-border px-4 lg:px-8 py-4 flex flex-wrap items-center justify-between gap-3 shrink-0 shadow-sm print:hidden">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-royal-900 text-gold-400 flex items-center justify-center shadow-md shrink-0">
            <Landmark size={20} />
          </div>
          <div>
            <h1 className="text-lg lg:text-xl font-serif font-bold text-royal-900">
              Girvi Pledge &amp; Release Ledger ({settings.girvi_banker_name || 'Mayakka Bankers'})
            </h1>
            <p className="text-xs text-charcoal-500">
              Monthly Interest (≤15d = Half Month • ≤30d = 1 Month with Paise) • Form &apos;F&apos; Ticket &amp; Form H Release Bill
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={fetchAll}>
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </Button>
          {canExportData && (
            <Button variant="outline" size="sm" onClick={handleExport}>
              <FileSpreadsheet size={14} className="text-emerald-700" /> Export Excel
            </Button>
          )}
          {canWrite && (
            <Button size="sm" onClick={handleOpenNew} className="btn-gold-gradient shadow-md">
              <Plus size={15} /> New Girvi Pledge
            </Button>
          )}
        </div>
      </div>

      {/* KPI STRIP */}
      <div className="px-4 lg:px-8 pt-4 pb-2 grid grid-cols-2 lg:grid-cols-4 gap-3 shrink-0 print:hidden">
        <Card className="!p-3.5 border-l-4 border-l-royal-800 flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-charcoal-500">Pledged / Released</p>
            <h3 className="text-lg sm:text-xl font-mono font-bold text-royal-900 mt-0.5">
              {kpis.activeCount} <span className="text-xs font-sans text-emerald-700 font-bold">/ {kpis.releasedCount} Rel</span>
            </h3>
            {kpis.overdueCount > 0 && (
              <p className="text-[10px] font-bold text-rose-600">{kpis.overdueCount} Overdue (&gt;1 Yr 7d)</p>
            )}
          </div>
          <div className="w-9 h-9 rounded-full bg-royal-50 text-royal-800 flex items-center justify-center shrink-0">
            <Clock size={17} />
          </div>
        </Card>

        <Card className="!p-3.5 border-l-4 border-l-gold-500 flex items-center justify-between">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-charcoal-500">Active Principal</p>
            <h3 className="text-base sm:text-xl font-mono font-bold text-charcoal-900 mt-0.5 truncate">
              {formatInrWithPaise(kpis.principalLent)}
            </h3>
          </div>
          <div className="w-9 h-9 rounded-full bg-gold-100 text-gold-700 flex items-center justify-center shrink-0">
            <IndianRupee size={17} />
          </div>
        </Card>

        <Card className="!p-3.5 border-l-4 border-l-amber-600 flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-charcoal-500">Pledged Net Weight</p>
            <h3 className="text-lg sm:text-xl font-mono font-bold text-amber-800 mt-0.5">{kpis.totalGoldWt.toFixed(3)} g</h3>
          </div>
          <div className="w-9 h-9 rounded-full bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
            <Scale size={17} />
          </div>
        </Card>

        <Card className="!p-3.5 border-l-4 border-l-emerald-600 flex items-center justify-between">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-charcoal-500">Interest Collected</p>
            <h3 className="text-base sm:text-xl font-mono font-bold text-emerald-700 mt-0.5 truncate">
              {formatInrWithPaise(kpis.totalInterestCollected)}
            </h3>
          </div>
          <div className="w-9 h-9 rounded-full bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
            <Wallet size={17} />
          </div>
        </Card>
      </div>

      {/* FILTER BAR & LEDGER */}
      <div className="flex-1 px-4 lg:px-8 py-3 pb-24 lg:pb-6 flex flex-col lg:overflow-hidden print:hidden">
        <div className="bg-white border border-app-border rounded-xl shadow-sm flex-1 flex flex-col overflow-hidden">
          <div className="p-3.5 border-b border-app-border flex flex-wrap items-center justify-between gap-2.5 bg-app-card/50 shrink-0">
            <div className="relative flex-1 min-w-[200px] max-w-md">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-charcoal-500" size={14} />
              <input
                type="text"
                placeholder="Search Ticket #, Receipt #, Pawner, Mobile, Aadhaar, PAN..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-app-border rounded-lg focus:outline-none focus:border-gold-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {([
                { id: 'all', label: `All (${enrichedLoans.length})` },
                { id: 'active', label: `Pledged (${kpis.activeCount})` },
                { id: 'redeemed', label: `Released (${kpis.releasedCount})` },
                { id: 'overdue', label: `Overdue (${kpis.overdueCount})` }
              ] as const).map(st => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStatusFilter(st.id)}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-bold uppercase cursor-pointer border transition-all ${
                    statusFilter === st.id
                      ? 'bg-royal-900 text-gold-400 border-royal-900'
                      : 'bg-white text-charcoal-700 border-app-border hover:bg-gold-50'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          {/* MOBILE CARD LIST (< md) */}
          <div className="md:hidden flex-1 overflow-y-auto p-3 space-y-2.5">
            {filteredLoans.length === 0 ? (
              <p className="text-center text-xs text-charcoal-500 py-12 italic">
                No Girvi records found. Click &quot;+ New Girvi Pledge&quot; to issue a Form &apos;F&apos; Pawn Ticket.
              </p>
            ) : (
              filteredLoans.map(l => (
                <div
                  key={l.id}
                  onClick={() => setSummaryLoan(l)}
                  className="p-3.5 rounded-xl border border-app-border bg-app-bg/50 space-y-2 active:bg-gold-50/40 cursor-pointer"
                >
                  <div className="flex justify-between items-start gap-2">
                    <div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono text-xs font-black text-rose-700">P.No #{l.ticket_no}</span>
                        {l.release_receipt_no && (
                          <span className="font-mono text-[10px] font-bold bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded">
                            Rel #{l.release_receipt_no}
                          </span>
                        )}
                      </div>
                      <p className="font-bold text-sm text-charcoal-900">{l.pawner_name}</p>
                      <p className="text-[11px] font-mono text-charcoal-600">{l.phone || '-'}</p>
                    </div>
                    <span
                      className={`text-[9.5px] font-bold uppercase px-2 py-0.5 rounded-full shrink-0 ${
                        l.displayStatus === 'redeemed'
                          ? 'bg-emerald-100 text-emerald-800'
                          : l.displayStatus === 'overdue'
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {l.displayStatus === 'redeemed' ? 'RELEASED' : l.displayStatus}
                    </span>
                  </div>

                  {/* Mandatory Pledged & Release Dates */}
                  <div className="grid grid-cols-2 gap-2 text-[10.5px] bg-white p-2 rounded-lg border border-app-border font-mono">
                    <div>
                      <span className="block text-[9px] font-sans font-bold uppercase text-charcoal-500">Pledged Date</span>
                      <strong>{formatDateDDMMYYYY(l.loan_date)}</strong>
                    </div>
                    <div>
                      <span className="block text-[9px] font-sans font-bold uppercase text-charcoal-500">Release Date</span>
                      <strong className={l.release_date ? 'text-emerald-700' : 'text-gray-400'}>
                        {l.release_date ? formatDateDDMMYYYY(l.release_date) : 'Active Pledge'}
                      </strong>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-1 text-[11px] font-mono">
                    <div>
                      <span className="block text-[9px] font-sans uppercase text-charcoal-500">Principal</span>
                      <strong>{formatInrWithPaise(l.principal_amount)}</strong>
                    </div>
                    <div>
                      <span className="block text-[9px] font-sans uppercase text-charcoal-500">Int ({l.billableMonths}m)</span>
                      <strong className="text-rose-600">
                        {formatInrWithPaise(l.displayStatus === 'redeemed' ? (l.release_interest_amount ?? l.accruedInterest) : l.pendingInterest)}
                      </strong>
                    </div>
                    <div className="text-right">
                      <span className="block text-[9px] font-sans uppercase text-charcoal-500">Total</span>
                      <strong className="text-royal-900">
                        {formatInrWithPaise(l.displayStatus === 'redeemed' ? (l.release_total_amount ?? l.totalPayoff) : l.totalPayoff)}
                      </strong>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5 pt-2 border-t border-app-border" onClick={e => e.stopPropagation()}>
                    <Button size="sm" variant="outline" onClick={() => setPrintLoan(l)} className="!py-1 !px-2 text-[10.5px]">
                      <Printer size={12} /> Form F
                    </Button>
                    {l.displayStatus === 'redeemed' ? (
                      <Button size="sm" onClick={() => setPrintReleaseLoan(l)} className="bg-emerald-600 text-white !py-1 !px-2 text-[10.5px]">
                        <Receipt size={12} /> Release Bill
                      </Button>
                    ) : canWrite ? (
                      <>
                        <Button size="sm" onClick={() => handleOpenReleaseModal(l)} className="bg-emerald-600 text-white !py-1 !px-2 text-[10.5px]">
                          <KeyRound size={12} /> Release Gold
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setPayModalLoan(l);
                            setPayForm({
                              payment_date: today,
                              payment_type: 'interest',
                              amount: String(l.pendingInterest || ''),
                              payment_method: 'cash',
                              notes: ''
                            });
                          }}
                          className="!py-1 !px-2 text-[10.5px]"
                        >
                          <IndianRupee size={12} /> Pay Int
                        </Button>
                      </>
                    ) : null}
                    {canWrite && (
                      <>
                        <button type="button" onClick={() => handleOpenEdit(l)} className="p-1.5 text-blue-600 hover:bg-blue-50 rounded cursor-pointer ml-auto">
                          <Edit2 size={13} />
                        </button>
                        <button type="button" onClick={() => handleDeleteLoan(l)} className="p-1.5 text-rose-500 hover:bg-rose-50 rounded cursor-pointer">
                          <Trash2 size={13} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* DESKTOP TABLE (md+) */}
          <div className="hidden md:block flex-1 overflow-auto">
            <table className="w-full min-w-[1080px] text-left text-xs">
              <thead className="bg-gray-50 border-b border-gray-200 text-charcoal-700 font-bold uppercase text-[10px] tracking-wider sticky top-0 z-10">
                <tr>
                  <th className="py-3 px-3">Ticket / Dates</th>
                  <th className="py-3 px-3">Customer / KYC</th>
                  <th className="py-3 px-3">Pledged Articles</th>
                  <th className="py-3 px-3 text-right">Principal (₹)</th>
                  <th className="py-3 px-3 text-right">Monthly Interest (14%)</th>
                  <th className="py-3 px-3 text-right">Total w/ Paise</th>
                  <th className="py-3 px-3 text-center">Status</th>
                  <th className="py-3 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredLoans.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-16 text-center text-charcoal-500 italic">
                      No Girvi pledges found. Click &quot;+ New Girvi Pledge&quot; to create a Form &apos;F&apos; Pawn Ticket.
                    </td>
                  </tr>
                ) : (
                  filteredLoans.map(l => {
                    let parsedItems: GirviItem[] = [];
                    try {
                      if (l.items_json) parsedItems = JSON.parse(l.items_json);
                    } catch {}
                    const displayInterest =
                      l.displayStatus === 'redeemed'
                        ? Number(l.release_interest_amount ?? l.accruedInterest)
                        : l.pendingInterest;
                    const displayTotal =
                      l.displayStatus === 'redeemed'
                        ? Number(l.release_total_amount ?? l.totalPayoff)
                        : l.totalPayoff;

                    return (
                      <tr
                        key={l.id}
                        onClick={() => setSummaryLoan(l)}
                        className="hover:bg-gold-50/30 transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-black text-rose-700 text-sm">#{l.ticket_no}</span>
                            {l.release_receipt_no && (
                              <span className="text-[9px] font-mono font-bold bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded">
                                Rel #{l.release_receipt_no}
                              </span>
                            )}
                          </div>
                          <p className="text-[10.5px] font-mono text-charcoal-800">
                            <span className="text-gray-500 font-sans">Pledged:</span> {formatDateDDMMYYYY(l.loan_date)}
                          </p>
                          <p className="text-[10.5px] font-mono">
                            <span className="text-gray-500 font-sans">Release:</span>{' '}
                            {l.release_date ? (
                              <strong className="text-emerald-700">{formatDateDDMMYYYY(l.release_date)}</strong>
                            ) : (
                              <span className="text-gray-400">Due {formatDateDDMMYYYY(l.redemption_due_date)}</span>
                            )}
                          </p>
                        </td>
                        <td className="py-3 px-3">
                          <p className="font-bold text-charcoal-900">{l.pawner_name}</p>
                          {l.guardian_name && <p className="text-[10px] text-charcoal-500">{l.guardian_name}</p>}
                          <p className="text-[10.5px] font-mono text-charcoal-600">{l.phone || '-'}</p>
                          <div className="flex flex-wrap gap-1 mt-0.5">
                            {l.aadhaar_no && (
                              <span className="text-[9px] font-mono bg-royal-50 text-royal-800 px-1.5 py-0.5 rounded border border-royal-700/15">
                                Aadhaar: {l.aadhaar_no}
                              </span>
                            )}
                            {l.pan_no && (
                              <span className="text-[9px] font-mono bg-amber-50 text-amber-800 px-1.5 py-0.5 rounded border border-amber-200">
                                PAN: {l.pan_no}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <p className="font-semibold text-charcoal-800">
                            {parsedItems.length > 0 ? parsedItems.map(i => i.description).join(', ') : 'Gold Ornaments'}
                          </p>
                          <p className="text-[10.5px] font-mono text-amber-800 font-bold">
                            {l.total_pcs || 1} Pc(s) • Net: {Number(l.net_weight || 0).toFixed(3)}g (Gr: {Number(l.gross_weight || 0).toFixed(3)}g)
                          </p>
                        </td>
                        <td className="py-3 px-3 text-right font-mono">
                          <p className="font-black text-charcoal-900 text-xs">{formatInrWithPaise(l.principal_amount)}</p>
                          {(l.principal_paid || 0) > 0 && l.displayStatus !== 'redeemed' && (
                            <p className="text-[10px] text-emerald-700">Paid: {formatInrWithPaise(l.principal_paid || 0)}</p>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-mono">
                          <p className={`font-bold ${l.displayStatus === 'redeemed' ? 'text-emerald-700' : 'text-rose-700'}`}>
                            {formatInrWithPaise(displayInterest)}
                          </p>
                          <p className="text-[9.5px] text-gray-500">
                            {l.periodLabel} @ {l.interest_rate || 14}%
                          </p>
                          {(l.total_interest_paid || 0) > 0 && l.displayStatus !== 'redeemed' && (
                            <p className="text-[9.5px] text-emerald-700">Paid: {formatInrWithPaise(l.total_interest_paid || 0)}</p>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-black text-royal-900">
                          {formatInrWithPaise(displayTotal)}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              l.displayStatus === 'redeemed'
                                ? 'bg-emerald-100 text-emerald-800'
                                : l.displayStatus === 'overdue'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {l.displayStatus === 'redeemed' ? <CheckCircle2 size={11} /> : l.displayStatus === 'overdue' ? <AlertTriangle size={11} /> : <Clock size={11} />}
                            {l.displayStatus === 'redeemed' ? 'RELEASED' : l.displayStatus}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right" onClick={e => e.stopPropagation()}>
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => setSummaryLoan(l)}
                              className="p-1.5 text-royal-800 hover:bg-royal-50 rounded cursor-pointer"
                              title="View Complete Summary"
                            >
                              <Eye size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setPrintLoan(l)}
                              className="px-2 py-1 rounded bg-royal-50 text-royal-900 hover:bg-royal-100 font-bold text-[10.5px] flex items-center gap-1 cursor-pointer border border-royal-700/20"
                              title="Print Form 'F' Pawn Ticket"
                            >
                              <Printer size={12} /> Form F
                            </button>
                            {l.displayStatus === 'redeemed' ? (
                              <button
                                type="button"
                                onClick={() => setPrintReleaseLoan(l)}
                                className="px-2 py-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 font-bold text-[10.5px] flex items-center gap-1 cursor-pointer"
                                title="Print Form H Rule 12 Release Receipt"
                              >
                                <Receipt size={12} /> Release Bill
                              </button>
                            ) : canWrite ? (
                              <button
                                type="button"
                                onClick={() => handleOpenReleaseModal(l)}
                                className="px-2 py-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 font-bold text-[10.5px] flex items-center gap-1 cursor-pointer"
                                title="Release Gold & Print Form H Receipt"
                              >
                                <KeyRound size={12} /> Release
                              </button>
                            ) : null}
                            {canWrite && (
                              <>
                                <button type="button" onClick={() => handleOpenEdit(l)} className="p-1.5 text-blue-600 hover:bg-blue-50 rounded cursor-pointer" title="Edit">
                                  <Edit2 size={13} />
                                </button>
                                <button type="button" onClick={() => handleDeleteLoan(l)} className="p-1.5 text-rose-500 hover:bg-rose-50 rounded cursor-pointer" title="Delete">
                                  <Trash2 size={13} />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* CLICK-TO-VIEW COMPLETE GIRVI SUMMARY MODAL */}
      {summaryLoan && (
        <div className="fixed inset-0 z-50 bg-charcoal-900/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 print:hidden">
          <div className="bg-white w-full max-w-2xl max-h-[92vh] rounded-2xl shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="bg-royal-900 text-white px-5 py-4 flex justify-between items-center shrink-0">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-bold text-sm uppercase tracking-wider text-white">
                    Girvi Summary — P.No #{summaryLoan.ticket_no}
                  </h3>
                  <span
                    className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                      summaryLoan.displayStatus === 'redeemed'
                        ? 'bg-emerald-500 text-white'
                        : summaryLoan.displayStatus === 'overdue'
                        ? 'bg-rose-500 text-white'
                        : 'bg-gold-400 text-royal-950'
                    }`}
                  >
                    {summaryLoan.displayStatus === 'redeemed' ? 'RELEASED' : summaryLoan.displayStatus}
                  </span>
                </div>
                <p className="text-xs text-gold-400 mt-0.5">
                  {summaryLoan.pawner_name} • {summaryLoan.phone || 'No Phone'}
                </p>
              </div>
              <button onClick={() => setSummaryLoan(null)} className="text-gray-300 hover:text-white cursor-pointer">
                <X size={20} />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {/* Dates & Financial Summary */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-xl bg-royal-50 border border-royal-700/15">
                  <span className="block text-[9.5px] uppercase font-bold text-charcoal-500">Pledged Date</span>
                  <strong className="font-mono text-sm text-royal-900">{formatDateDDMMYYYY(summaryLoan.loan_date)}</strong>
                </div>
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                  <span className="block text-[9.5px] uppercase font-bold text-charcoal-500">Release Date</span>
                  <strong className="font-mono text-sm text-emerald-800">
                    {summaryLoan.release_date ? formatDateDDMMYYYY(summaryLoan.release_date) : 'Not Released'}
                  </strong>
                  {summaryLoan.release_receipt_no && (
                    <span className="block text-[9.5px] font-mono text-emerald-700">Form H #{summaryLoan.release_receipt_no}</span>
                  )}
                </div>
                <div className="p-3 rounded-xl bg-gold-50 border border-gold-300">
                  <span className="block text-[9.5px] uppercase font-bold text-charcoal-500">Principal Loan</span>
                  <strong className="font-mono text-sm text-charcoal-900">{formatInrWithPaise(summaryLoan.principal_amount)}</strong>
                </div>
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
                  <span className="block text-[9.5px] uppercase font-bold text-charcoal-500">
                    Interest ({summaryLoan.periodLabel})
                  </span>
                  <strong className="font-mono text-sm text-rose-700">
                    {formatInrWithPaise(
                      summaryLoan.displayStatus === 'redeemed'
                        ? (summaryLoan.release_interest_amount ?? summaryLoan.accruedInterest)
                        : summaryLoan.accruedInterest
                    )}
                  </strong>
                  <span className="block text-[9.5px] font-mono text-charcoal-600">
                    Total: {formatInrWithPaise(summaryLoan.displayStatus === 'redeemed' ? (summaryLoan.release_total_amount ?? summaryLoan.totalPayoff) : summaryLoan.totalPayoff)}
                  </span>
                </div>
              </div>

              {/* Customer & KYC */}
              <div className="p-3.5 rounded-xl bg-gray-50 border border-app-border grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div><span className="text-charcoal-500">Pawner:</span> <strong>{summaryLoan.pawner_name}</strong></div>
                <div><span className="text-charcoal-500">S/o / W/o:</span> <strong>{summaryLoan.guardian_name || '—'}</strong></div>
                <div><span className="text-charcoal-500">Aadhaar:</span> <strong className="font-mono">{summaryLoan.aadhaar_no || '—'}</strong></div>
                <div><span className="text-charcoal-500">PAN:</span> <strong className="font-mono">{summaryLoan.pan_no || '—'}</strong></div>
                <div className="sm:col-span-2"><span className="text-charcoal-500">Address:</span> <strong>{summaryLoan.address || '—'}</strong></div>
                <div><span className="text-charcoal-500">Due Date (1 Yr 7d):</span> <strong className="font-mono">{formatDateDDMMYYYY(summaryLoan.redemption_due_date)}</strong></div>
                <div><span className="text-charcoal-500">Rate / Term:</span> <strong>{summaryLoan.interest_rate || 14}% p.a. ({summaryLoan.elapsedDays} days)</strong></div>
              </div>

              {/* Pledged Articles */}
              <div className="border border-app-border rounded-xl overflow-hidden">
                <div className="bg-gray-50 px-3 py-2 font-bold uppercase text-[10px] text-royal-900 border-b border-app-border flex justify-between">
                  <span>Pledged Gold Articles ({summaryLoan.total_pcs || 1} Pcs)</span>
                  <span className="font-mono">Gr: {Number(summaryLoan.gross_weight || 0).toFixed(3)}g • Net: {Number(summaryLoan.net_weight || 0).toFixed(3)}g</span>
                </div>
                <div className="divide-y divide-gray-100">
                  {(() => {
                    let parsed: GirviItem[] = [];
                    try { if (summaryLoan.items_json) parsed = JSON.parse(summaryLoan.items_json); } catch {}
                    return parsed.length > 0 ? parsed.map((it, idx) => (
                      <div key={idx} className="px-3 py-2 flex justify-between items-center">
                        <div>
                          <span className="font-bold text-charcoal-900">{idx + 1}. {it.description}</span>
                          <span className="ml-2 text-[10px] text-charcoal-500">{it.purity} • {it.pcs} Pc(s)</span>
                        </div>
                        <span className="font-mono text-amber-800 font-bold">
                          Net {Number(it.net_weight || 0).toFixed(3)}g
                        </span>
                      </div>
                    )) : <p className="p-3 text-charcoal-500 italic">No itemized articles recorded.</p>;
                  })()}
                </div>
              </div>

              {/* Payment History */}
              <div className="border border-app-border rounded-xl overflow-hidden">
                <div className="bg-gray-50 px-3 py-2 font-bold uppercase text-[10px] text-royal-900 border-b border-app-border">
                  Payment &amp; Release History ({summaryLoan.loanPayments?.length || 0})
                </div>
                {(!summaryLoan.loanPayments || summaryLoan.loanPayments.length === 0) ? (
                  <p className="p-3 text-charcoal-500 italic">No payments recorded yet.</p>
                ) : (
                  <div className="divide-y divide-gray-100">
                    {summaryLoan.loanPayments.map((p: GirviPayment) => (
                      <div key={p.id} className="px-3 py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-bold text-charcoal-800">{formatDateDDMMYYYY(p.payment_date)}</span>
                          <span className="ml-2 uppercase text-[10px] font-bold px-1.5 py-0.5 rounded bg-royal-50 text-royal-800">{p.payment_type}</span>
                          <span className="ml-1.5 text-[10px] text-gray-500">{p.payment_method}</span>
                          {p.notes && <p className="text-[10px] text-charcoal-500 mt-0.5">{p.notes}</p>}
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-emerald-700">{formatInrWithPaise(p.amount)}</span>
                          {canWrite && (
                            <button
                              type="button"
                              onClick={() => handleDeletePayment(p, summaryLoan)}
                              className="text-rose-500 hover:bg-rose-50 p-1 rounded cursor-pointer"
                              title="Delete payment"
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="p-4 bg-gray-50 border-t border-app-border flex flex-wrap justify-between items-center gap-2 shrink-0">
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="outline" onClick={() => setPrintLoan(summaryLoan)}>
                  <Printer size={13} /> Print Form F Ticket
                </Button>
                {summaryLoan.displayStatus === 'redeemed' ? (
                  <Button size="sm" onClick={() => setPrintReleaseLoan(summaryLoan)} className="bg-emerald-600 text-white hover:bg-emerald-700">
                    <Receipt size={13} /> Print Form H Release Bill
                  </Button>
                ) : canWrite ? (
                  <>
                    <Button size="sm" onClick={() => handleOpenReleaseModal(summaryLoan)} className="bg-emerald-600 text-white hover:bg-emerald-700">
                      <KeyRound size={13} /> Release Gold
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setPayModalLoan(summaryLoan);
                        setPayForm({
                          payment_date: today,
                          payment_type: 'interest',
                          amount: String(summaryLoan.pendingInterest || ''),
                          payment_method: 'cash',
                          notes: ''
                        });
                      }}
                    >
                      <IndianRupee size={13} /> Pay Interest
                    </Button>
                  </>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5">
                {canWrite && (
                  <>
                    <Button size="sm" variant="outline" onClick={() => { setSummaryLoan(null); handleOpenEdit(summaryLoan); }}>
                      <Edit2 size={13} /> Edit
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => handleDeleteLoan(summaryLoan)}>
                      <Trash2 size={13} /> Delete
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* DEDICATED RELEASE GOLD MODAL (MONTHLY / HALF-MONTH INTEREST WITH PAISE -> FORM H RECEIPT) */}
      {releaseModalLoan && releasePreviewCalc && (
        <div className="fixed inset-0 z-50 bg-charcoal-900/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 print:hidden">
          <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="bg-emerald-800 text-white px-5 py-4 flex justify-between items-center">
              <div>
                <h3 className="font-bold text-sm uppercase tracking-wider flex items-center gap-1.5">
                  <KeyRound size={15} className="text-gold-400" /> Release Pledged Gold (Form H Rule 12)
                </h3>
                <p className="text-[11px] text-emerald-100 mt-0.5">
                  P.No #{releaseModalLoan.ticket_no} • {releaseModalLoan.pawner_name} • Pledged on {formatDateDDMMYYYY(releaseModalLoan.loan_date)}
                </p>
              </div>
              <button onClick={() => setReleaseModalLoan(null)} className="text-emerald-200 hover:text-white cursor-pointer">
                <X size={19} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label="Release Date *"
                  type="date"
                  value={releaseForm.release_date}
                  onChange={e => setReleaseForm({ ...releaseForm, release_date: e.target.value })}
                />
                <Input
                  label="Form H Receipt No. (Same as Ticket No.)"
                  isMonospaced
                  placeholder={releaseModalLoan.ticket_no}
                  value={releaseForm.release_receipt_no}
                  onChange={e => setReleaseForm({ ...releaseForm, release_receipt_no: e.target.value })}
                />
              </div>

              {/* LIVE MONTHLY INTEREST CALCULATION BOX WITH PAISE */}
              <div className="p-4 rounded-xl bg-royal-900 text-white space-y-2">
                <div className="flex justify-between items-center text-[11px] text-gold-400 font-bold uppercase tracking-wider">
                  <span>Monthly Interest Slab ({releaseModalLoan.interest_rate || 14}% p.a.)</span>
                  <span className="bg-royal-800 px-2 py-0.5 rounded font-mono">
                    {releasePreviewCalc.periodLabel} ({releasePreviewCalc.elapsedDays} days)
                  </span>
                </div>
                <p className="text-[10.5px] text-gray-300">
                  Rule: ≤15 extra days = Half Month (0.5m) • 16–30 extra days = 1 Full Month (1.0m) • Exact Paise
                </p>
                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-royal-700 font-mono text-center">
                  <div>
                    <span className="block text-[9.5px] font-sans uppercase text-gray-300">Loan Amount</span>
                    <strong className="text-sm text-white">{formatInrWithPaise(releaseModalLoan.principal_amount)}</strong>
                  </div>
                  <div>
                    <span className="block text-[9.5px] font-sans uppercase text-gray-300">Interest</span>
                    <strong className="text-sm text-gold-400">{formatInrWithPaise(releasePreviewCalc.finalInterest)}</strong>
                    <span className="block text-[9px] text-gray-300">
                      Rs.{splitRsPaise(releasePreviewCalc.finalInterest).rs} | P.{splitRsPaise(releasePreviewCalc.finalInterest).paise}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[9.5px] font-sans uppercase text-gray-300">Total Release</span>
                    <strong className="text-base text-emerald-300">{formatInrWithPaise(releasePreviewCalc.finalTotal)}</strong>
                    <span className="block text-[9px] text-gray-300">
                      Rs.{splitRsPaise(releasePreviewCalc.finalTotal).rs} | P.{splitRsPaise(releasePreviewCalc.finalTotal).paise}
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <Select
                  label="Payment Mode"
                  value={releaseForm.payment_method}
                  onChange={e => setReleaseForm({ ...releaseForm, payment_method: e.target.value })}
                  options={[
                    { value: 'cash', label: 'Cash' },
                    { value: 'upi', label: 'UPI' },
                    { value: 'bank_transfer', label: 'Bank Transfer' }
                  ]}
                />
                <Input
                  label="Override Interest ₹ (Optional)"
                  type="number"
                  step="0.01"
                  isMonospaced
                  placeholder={releasePreviewCalc.accruedInterest.toFixed(2)}
                  value={releaseForm.override_interest}
                  onChange={e => setReleaseForm({ ...releaseForm, override_interest: e.target.value })}
                />
              </div>

              <Input
                label="Release Remarks (Optional)"
                placeholder="e.g. Gold handed over intact to pawner"
                value={releaseForm.notes}
                onChange={e => setReleaseForm({ ...releaseForm, notes: e.target.value })}
              />
            </div>

            <div className="p-4 bg-gray-50 border-t border-app-border flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setReleaseModalLoan(null)}>Cancel</Button>
              <Button size="sm" onClick={handleConfirmRelease} disabled={saving} className="bg-emerald-600 hover:bg-emerald-700 text-white shadow-md">
                <Receipt size={14} /> {saving ? 'Releasing...' : 'Confirm Release & Print Form H Bill'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* NEW / EDIT GIRVI PLEDGE MODAL */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-charcoal-900/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 print:hidden">
          <div className="bg-white w-full max-w-2xl max-h-[94vh] rounded-xl shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="bg-royal-900 text-white px-5 py-4 flex justify-between items-center shrink-0">
              <div>
                <h3 className="font-bold text-sm uppercase tracking-wider">
                  {editingLoan ? `Edit Girvi Ticket #${editingLoan.ticket_no}` : 'New Girvi Pledge (Form F Pawn Ticket)'}
                </h3>
                <p className="text-[10.5px] text-gold-400">{settings.girvi_banker_name || 'Mayakka Bankers'} • {settings.girvi_license_no || 'PBL / KARNATAKA'}</p>
              </div>
              <button onClick={() => setIsModalOpen(false)} className="text-gray-300 hover:text-white cursor-pointer">
                <X size={20} />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1 bg-gray-50/40">
              {/* TICKET META */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Input
                  label="Ticket No. *"
                  isMonospaced
                  placeholder="e.g. 218"
                  value={form.ticket_no}
                  onChange={e => setForm({ ...form, ticket_no: e.target.value })}
                />
                <Input
                  label="Pledged Date *"
                  type="date"
                  value={form.loan_date}
                  onChange={e => setForm({ ...form, loan_date: e.target.value, redemption_due_date: addRedemptionPeriod(e.target.value) })}
                />
                <Input
                  label="Due Date (1 Yr 7 Days)"
                  type="date"
                  value={form.redemption_due_date}
                  onChange={e => setForm({ ...form, redemption_due_date: e.target.value })}
                />
              </div>

              {/* EDIT RELEASE DETAILS IF EDITING EXISTING LOAN */}
              {editingLoan && (
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
                  <Select
                    label="Pledge Status"
                    value={form.status}
                    onChange={e => setForm({ ...form, status: e.target.value as any })}
                    options={[
                      { value: 'active', label: 'Pledged (Active)' },
                      { value: 'redeemed', label: 'Released (Redeemed)' },
                      { value: 'overdue', label: 'Overdue' }
                    ]}
                  />
                  {form.status === 'redeemed' && (
                    <>
                      <Input
                        label="Release Date *"
                        type="date"
                        value={form.release_date}
                        onChange={e => setForm({ ...form, release_date: e.target.value })}
                      />
                      <Input
                        label="Form H Receipt No."
                        isMonospaced
                        placeholder="e.g. 257"
                        value={form.release_receipt_no}
                        onChange={e => setForm({ ...form, release_receipt_no: e.target.value })}
                      />
                      <Input
                        label="Release Interest (₹)"
                        type="number"
                        step="0.01"
                        isMonospaced
                        placeholder="Auto"
                        value={form.release_interest_amount}
                        onChange={e => setForm({ ...form, release_interest_amount: e.target.value })}
                      />
                    </>
                  )}
                </div>
              )}

              {/* CUSTOMER & KYC PLACEHOLDERS */}
              <div className="p-3.5 rounded-xl bg-white border border-royal-700/20 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-royal-900 flex items-center gap-1.5">
                    <User size={13} className="text-gold-600" /> Customer / Pawner KYC Details
                  </span>
                  <select
                    value={form.customer_id}
                    onChange={e => handlePickCustomer(e.target.value)}
                    className="text-xs border border-app-border rounded-lg px-2.5 py-1 bg-gold-50/70 text-royal-900 font-semibold"
                  >
                    <option value="">-- Quick Pick Existing Customer --</option>
                    {customers.map(c => (
                      <option key={c.id} value={String(c.id)}>
                        {c.name} {c.phone ? `(${c.phone})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Customer / Pawner Full Name *"
                    placeholder="Enter customer full name"
                    value={form.pawner_name}
                    onChange={e => setForm({ ...form, pawner_name: e.target.value })}
                  />
                  <Input
                    label="Wife / Son / Daughter of"
                    placeholder="e.g. S/o or W/o Name"
                    value={form.guardian_name}
                    onChange={e => setForm({ ...form, guardian_name: e.target.value })}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <Input
                    label="Mobile Number"
                    isMonospaced
                    placeholder="e.g. 99009 54791"
                    value={form.phone}
                    onChange={e => setForm({ ...form, phone: e.target.value })}
                  />
                  <Input
                    label="Aadhaar Card No."
                    isMonospaced
                    icon={<CreditCard size={13} />}
                    placeholder="XXXX XXXX XXXX"
                    value={form.aadhaar_no}
                    onChange={e => setForm({ ...form, aadhaar_no: e.target.value })}
                  />
                  <Input
                    label="PAN Card No."
                    isMonospaced
                    icon={<ShieldCheck size={13} />}
                    placeholder="ABCDE1234F"
                    value={form.pan_no}
                    onChange={e => setForm({ ...form, pan_no: e.target.value.toUpperCase() })}
                  />
                </div>

                <Input
                  label="Full Address"
                  placeholder="House No, Street, Jayanthinagar, Horamavu, Bengaluru"
                  value={form.address}
                  onChange={e => setForm({ ...form, address: e.target.value })}
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Monthly Income"
                    placeholder="e.g. ₹25,000"
                    value={form.monthly_income}
                    onChange={e => setForm({ ...form, monthly_income: e.target.value })}
                  />
                  <Select
                    label="Income Source"
                    value={form.income_source}
                    onChange={e => setForm({ ...form, income_source: e.target.value })}
                    options={[
                      { value: 'Salary', label: 'By Salary' },
                      { value: 'Business', label: 'By Business' },
                      { value: 'Rent', label: 'By Rent' },
                      { value: 'Other Sources', label: 'By Other Sources' }
                    ]}
                  />
                </div>
              </div>

              {/* LOAN AMOUNT & INTEREST */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-gold-50/70 border border-gold-500/30">
                <Input
                  label="Principal Loan Amount (₹) *"
                  type="number"
                  step="0.01"
                  isMonospaced
                  placeholder="e.g. 10000"
                  value={form.principal_amount}
                  onChange={e => setForm({ ...form, principal_amount: e.target.value })}
                />
                <Input
                  label="Interest Rate (% per annum)"
                  type="number"
                  step="0.5"
                  isMonospaced
                  placeholder="14"
                  value={form.interest_rate}
                  onChange={e => setForm({ ...form, interest_rate: e.target.value })}
                />
                <Input
                  label="Interest Cycle (Shown on Bill)"
                  placeholder="Monthly"
                  value={form.interest_cycle}
                  onChange={e => setForm({ ...form, interest_cycle: e.target.value })}
                />
              </div>

              {/* PLEDGED ARTICLES LIST (AUTO-CALCULATES PRESENT VALUE FROM TODAY'S RATES #6) */}
              <div className="p-3.5 rounded-xl bg-white border border-app-border space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-royal-900">
                      Pledged Jewellery Articles
                    </span>
                    <span className="ml-2 text-[10px] font-mono bg-gold-50 text-amber-800 border border-gold-300 px-2 py-0.5 rounded">
                      Today Rate: 22K ₹{todayRates.gold_916}/g • 24K ₹{todayRates.gold}/g • 18K ₹{todayRates.gold_750}/g
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setPledgeItems([
                        ...pledgeItems,
                        { description: '', purity: '22K / 916', pcs: 1, gross_weight: 0, net_weight: 0, present_value: 0 }
                      ])
                    }
                    className="text-[11px] font-bold text-royal-800 hover:underline cursor-pointer"
                  >
                    + Add Article
                  </button>
                </div>

                {pledgeItems.map((it, idx) => (
                  <div key={idx} className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-end bg-gray-50 p-2 rounded-lg border border-gray-200">
                    <div className="col-span-2 sm:col-span-3">
                      <Input
                        label="Article Description"
                        placeholder="e.g. Gold Chain / Ring"
                        value={it.description}
                        onChange={e => {
                          const next = [...pledgeItems];
                          next[idx] = { ...next[idx], description: e.target.value };
                          setPledgeItems(next);
                        }}
                      />
                    </div>
                    <div className="col-span-1 sm:col-span-2">
                      <label className="block text-[10px] font-bold text-charcoal-500 uppercase tracking-wider mb-1">
                        Purity / Touch
                      </label>
                      <input
                        list="girvi-purity-presets"
                        placeholder="e.g. 916 or 70"
                        value={it.purity}
                        onChange={e => {
                          const pur = e.target.value;
                          const rate = getTodayRateForPurity(pur);
                          const next = [...pledgeItems];
                          const nw = Number(next[idx].net_weight || next[idx].gross_weight || 0);
                          next[idx] = { ...next[idx], purity: pur, present_value: nw > 0 ? Math.round(nw * rate) : next[idx].present_value };
                          setPledgeItems(next);
                        }}
                        className="w-full h-10 px-2.5 text-xs font-mono font-bold bg-white border border-app-border rounded-lg focus:outline-none focus:border-gold-500 text-charcoal-900"
                      />
                    </div>
                    <div className="col-span-1 sm:col-span-1">
                      <Input
                        label="Pcs"
                        type="number"
                        value={String(it.pcs)}
                        onChange={e => {
                          const next = [...pledgeItems];
                          next[idx] = { ...next[idx], pcs: parseInt(e.target.value, 10) || 1 };
                          setPledgeItems(next);
                        }}
                      />
                    </div>
                    <div className="col-span-1 sm:col-span-2">
                      <Input
                        label="Gross Wt (g)"
                        type="number"
                        step="0.001"
                        isMonospaced
                        placeholder="0.000"
                        value={it.gross_weight ? String(it.gross_weight) : ''}
                        onChange={e => {
                          const g = parseFloat(e.target.value) || 0;
                          const next = [...pledgeItems];
                          const prevG = Number(next[idx].gross_weight || 0);
                          const prevN = Number(next[idx].net_weight || 0);
                          const newN = prevN === 0 || prevN === prevG ? g : prevN;
                          const rate = getTodayRateForPurity(next[idx].purity);
                          next[idx] = { ...next[idx], gross_weight: g, net_weight: newN, present_value: Math.round(newN * rate) };
                          setPledgeItems(next);
                        }}
                      />
                    </div>
                    <div className="col-span-1 sm:col-span-2">
                      <Input
                        label="Net Wt (g)"
                        type="number"
                        step="0.001"
                        isMonospaced
                        placeholder="0.000"
                        value={it.net_weight ? String(it.net_weight) : ''}
                        onChange={e => {
                          const nw = parseFloat(e.target.value) || 0;
                          const next = [...pledgeItems];
                          const rate = getTodayRateForPurity(next[idx].purity);
                          next[idx] = { ...next[idx], net_weight: nw, present_value: Math.round(nw * rate) };
                          setPledgeItems(next);
                        }}
                      />
                    </div>
                    <div className="col-span-1 sm:col-span-2 flex items-end gap-1">
                      <div className="flex-1">
                        <Input
                          label="Present Val (₹)"
                          type="number"
                          isMonospaced
                          placeholder="Auto"
                          value={it.present_value ? String(it.present_value) : ''}
                          onChange={e => {
                            const next = [...pledgeItems];
                            next[idx] = { ...next[idx], present_value: parseFloat(e.target.value) || 0 };
                            setPledgeItems(next);
                          }}
                        />
                      </div>
                      {pledgeItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setPledgeItems(pledgeItems.filter((_, i) => i !== idx))}
                          className="p-2 text-rose-500 hover:bg-rose-50 rounded cursor-pointer shrink-0"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}

                <div className="flex justify-between items-center pt-1 text-xs font-mono text-royal-900 bg-gold-50/70 px-3 py-1.5 rounded-lg border border-gold-300">
                  <span className="font-sans font-bold uppercase text-[10px]">Total Present Value (At Today&apos;s Rate):</span>
                  <strong className="text-sm text-emerald-800">
                    ₹{Math.round(pledgeItems.reduce((s, it) => s + Number(it.present_value || 0), 0)).toLocaleString('en-IN')}
                  </strong>
                </div>
                <datalist id="girvi-purity-presets">
                  <option value="22K / 916" />
                  <option value="24K / 999" />
                  <option value="18K / 750" />
                  <option value="14K / 585" />
                  <option value="70" />
                  <option value="75" />
                  <option value="80" />
                  <option value="84" />
                  <option value="Silver 925" />
                  <option value="Silver 70" />
                </datalist>
              </div>

              <Input
                label="Remarks / Storage Packet No. (Optional)"
                placeholder="e.g. Locker Tray B2, sealed pouch"
                value={form.notes}
                onChange={e => setForm({ ...form, notes: e.target.value })}
              />
            </div>

            <div className="p-4 bg-gray-50 border-t border-app-border flex justify-end gap-2 shrink-0">
              <Button variant="outline" size="sm" onClick={() => setIsModalOpen(false)}>Cancel</Button>
              <Button size="sm" onClick={handleSaveLoan} disabled={saving} className="btn-gold-gradient">
                <Save size={14} /> {saving ? 'Saving...' : editingLoan ? 'Update Pledge' : 'Save & Print Pawn Ticket'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* PARTIAL INTEREST / PRINCIPAL PAYMENT MODAL */}
      {payModalLoan && (() => {
        const calc = calculateLoanMonthlySummary(payModalLoan, payForm.payment_date);
        return (
          <div className="fixed inset-0 z-50 bg-charcoal-900/65 backdrop-blur-sm flex items-center justify-center p-4 print:hidden">
            <div className="bg-white w-full max-w-md rounded-xl shadow-2xl overflow-hidden">
              <div className="bg-royal-900 text-white px-5 py-4 flex justify-between items-center">
                <div>
                  <h3 className="font-bold text-sm uppercase">Record Girvi Payment</h3>
                  <p className="text-[11px] text-gold-400">Ticket #{payModalLoan.ticket_no} • {payModalLoan.pawner_name}</p>
                </div>
                <button onClick={() => setPayModalLoan(null)} className="text-gray-300 hover:text-white cursor-pointer">
                  <X size={18} />
                </button>
              </div>
              <div className="p-5 space-y-3.5">
                <div className="grid grid-cols-3 gap-2 p-3 rounded-lg bg-royal-50 border border-royal-700/20 text-xs font-mono text-center">
                  <div>
                    <span className="block text-[9px] font-sans uppercase text-charcoal-500">Principal Bal</span>
                    <strong className="text-royal-900">{formatInrWithPaise(calc.principalBalance)}</strong>
                  </div>
                  <div>
                    <span className="block text-[9px] font-sans uppercase text-charcoal-500">Pending ({calc.billableMonths}m)</span>
                    <strong className="text-rose-600">{formatInrWithPaise(calc.pendingInterest)}</strong>
                  </div>
                  <div>
                    <span className="block text-[9px] font-sans uppercase text-charcoal-500">Full Payoff</span>
                    <strong className="text-emerald-700">{formatInrWithPaise(calc.totalPayoff)}</strong>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {([
                    { id: 'interest', label: 'Monthly Interest', amt: calc.pendingInterest },
                    { id: 'principal', label: 'Part Principal', amt: 0 }
                  ] as const).map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        setPayForm({
                          ...payForm,
                          payment_type: opt.id,
                          amount: opt.amt > 0 ? String(opt.amt) : ''
                        })
                      }
                      className={`py-2 rounded-lg text-[11px] font-bold uppercase border cursor-pointer ${
                        payForm.payment_type === opt.id
                          ? 'bg-royal-900 text-gold-400 border-royal-900'
                          : 'bg-white text-charcoal-700 border-app-border'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <Input
                    label="Date"
                    type="date"
                    value={payForm.payment_date}
                    onChange={e => setPayForm({ ...payForm, payment_date: e.target.value })}
                  />
                  <Select
                    label="Mode"
                    value={payForm.payment_method}
                    onChange={e => setPayForm({ ...payForm, payment_method: e.target.value })}
                    options={[
                      { value: 'cash', label: 'Cash' },
                      { value: 'upi', label: 'UPI' },
                      { value: 'bank_transfer', label: 'Bank Transfer' }
                    ]}
                  />
                </div>

                <Input
                  label="Amount Received (₹ with paise) *"
                  type="number"
                  step="0.01"
                  isMonospaced
                  placeholder="e.g. 116.67"
                  value={payForm.amount}
                  onChange={e => setPayForm({ ...payForm, amount: e.target.value })}
                />
                <Input
                  label="Notes (Optional)"
                  placeholder="e.g. 1 month interest collected"
                  value={payForm.notes}
                  onChange={e => setPayForm({ ...payForm, notes: e.target.value })}
                />
              </div>
              <div className="p-4 bg-gray-50 border-t border-app-border flex justify-between items-center gap-2">
                <button
                  type="button"
                  onClick={() => { const target = payModalLoan; setPayModalLoan(null); handleOpenReleaseModal(target); }}
                  className="text-xs font-bold text-emerald-700 hover:underline cursor-pointer"
                >
                  Full Release instead →
                </button>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => setPayModalLoan(null)}>Cancel</Button>
                  <Button size="sm" onClick={handleRecordPayment} disabled={saving} className="btn-gold-gradient">
                    <Save size={14} /> Record Payment
                  </Button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* DEDICATED PRINT-ONLY CONTAINERS (SO A5 FORM 'F' & FORM H NEVER CLIP OR CUT OUT!) */}
      {printLoan && (
        <div className="hidden print:block">
          <GirviBillPrint loan={printLoan} />
        </div>
      )}
      {printReleaseLoan && (
        <div className="hidden print:block">
          <GirviReleasePrint loan={printReleaseLoan} />
        </div>
      )}

      {/* FORM 'F' PAWN TICKET SCREEN PREVIEW MODAL (HIDDEN DURING PRINT) */}
      {printLoan && (
        <div className="fixed inset-0 z-[100] bg-charcoal-900/75 backdrop-blur-sm flex flex-col items-center overflow-y-auto p-2 sm:p-4 print:hidden">
          <div className="w-full max-w-[160mm] bg-royal-900 text-white px-3 sm:px-4 py-2.5 sm:py-3 rounded-xl flex flex-wrap items-center justify-between gap-2 shadow-lg mb-3">
            <span className="text-xs font-bold uppercase tracking-wider text-gold-400">
              Form &apos;F&apos; Pawn Ticket (1-Page A5) — #{printLoan.ticket_no}
            </span>
            <div className="flex items-center gap-2">
              <Button size="sm" onClick={() => window.print()} className="btn-gold-gradient">
                <Printer size={14} /> Print Ticket
              </Button>
              <button onClick={() => setPrintLoan(null)} className="p-1.5 text-white hover:text-gold-400 cursor-pointer">
                <X size={18} />
              </button>
            </div>
          </div>
          <div className="w-full overflow-x-auto flex justify-start sm:justify-center pb-6">
            <GirviBillPrint loan={printLoan} isScreenPreview />
          </div>
        </div>
      )}

      {/* FORM H RULE 12 RELEASE BILL SCREEN PREVIEW MODAL (HIDDEN DURING PRINT) */}
      {printReleaseLoan && (
        <div className="fixed inset-0 z-[100] bg-charcoal-900/75 backdrop-blur-sm flex flex-col items-center overflow-y-auto p-2 sm:p-4 print:hidden">
          <div className="w-full max-w-[160mm] bg-emerald-900 text-white px-3 sm:px-4 py-2.5 sm:py-3 rounded-xl flex flex-wrap items-center justify-between gap-2 shadow-lg mb-3">
            <span className="text-xs font-bold uppercase tracking-wider text-gold-400">
              Form H Rule 12 Release Receipt (1-Page A5) — No. {printReleaseLoan.ticket_no}
            </span>
            <div className="flex items-center gap-2">
              <Button size="sm" onClick={() => window.print()} className="btn-gold-gradient">
                <Printer size={14} /> Print Release Bill
              </Button>
              <button onClick={() => setPrintReleaseLoan(null)} className="p-1.5 text-white hover:text-gold-400 cursor-pointer">
                <X size={18} />
              </button>
            </div>
          </div>
          <div className="w-full overflow-x-auto flex justify-start sm:justify-center pb-6">
            <GirviReleasePrint loan={printReleaseLoan} isScreenPreview />
          </div>
        </div>
      )}
    </div>
  );
};
