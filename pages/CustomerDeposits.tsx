'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  Wallet,
  Plus,
  MinusCircle,
  Search,
  RefreshCw,
  Trash2,
  X,
  Save,
  FileSpreadsheet,
  Coins,
  UserPlus,
  ChevronRight,
  Phone,
  Edit2,
  Eye
} from 'lucide-react';
import { Button, Input, Select, Card, toast } from '../components/UIComponents';
import { exportToExcel } from '../components/exportUtils';
import {
  getCustomers,
  createCustomer,
  getCustomerWalletTransactions,
  createCustomerWalletTransaction,
  updateCustomerWalletTransaction,
  deleteCustomerWalletTransaction
} from '../db';
import { Customer, CustomerWalletTransaction } from '../types';
import { usePermissions } from '../utils/permissions';
import { useAutoRefresh } from '../hooks/useAutoRefresh';

const formatCurrency = (n: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n || 0);

export const CustomerDeposits: React.FC = () => {
  const { canWrite, canExportData } = usePermissions();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [transactions, setTransactions] = useState<CustomerWalletTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | 'ALL'>('ALL');
  const [searchTerm, setSearchTerm] = useState('');

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingTxId, setEditingTxId] = useState<number | null>(null);
  const [summaryTx, setSummaryTx] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [showQuickCustomer, setShowQuickCustomer] = useState(false);
  const [quickCust, setQuickCust] = useState({ name: '', phone: '' });
  const [form, setForm] = useState({
    customer_id: '',
    tx_date: new Date().toISOString().split('T')[0],
    tx_type: 'deposit' as 'deposit' | 'redemption' | 'refund',
    amount: '',
    payment_method: 'cash',
    gold_weight: '',
    notes: ''
  });

  const fetchAll = async () => {
    setLoading(true);
    try {
      const [c, t] = await Promise.all([getCustomers(), getCustomerWalletTransactions()]);
      setCustomers(c || []);
      setTransactions(t || []);
    } catch (err: any) {
      toast({
        title: 'Database Migration Needed',
        description: err.message || 'Run schema_v2_migration.sql in Supabase SQL Editor to enable Customer Savings Wallet.',
        variant: 'destructive'
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
  }, []);

  useAutoRefresh(fetchAll);

  // Per-customer balance calculations
  const walletSummaries = useMemo(() => {
    const map: Record<number, { deposited: number; redeemed: number; balance: number; txCount: number }> = {};
    transactions.forEach(tx => {
      if (!map[tx.customer_id]) {
        map[tx.customer_id] = { deposited: 0, redeemed: 0, balance: 0, txCount: 0 };
      }
      const amt = Number(tx.amount || 0);
      if (tx.tx_type === 'deposit') {
        map[tx.customer_id].deposited += amt;
      } else {
        map[tx.customer_id].redeemed += amt;
      }
      map[tx.customer_id].balance = map[tx.customer_id].deposited - map[tx.customer_id].redeemed;
      map[tx.customer_id].txCount += 1;
    });
    return map;
  }, [transactions]);

  // Show customers with active deposits first, then searchable directory
  const walletCustomers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = customers.filter(c => {
      if (!q) return (walletSummaries[c.id]?.txCount || 0) > 0 || customers.length <= 25;
      return c.name.toLowerCase().includes(q) || (c.phone || '').includes(q);
    });
    return list.sort((a, b) => (walletSummaries[b.id]?.balance || 0) - (walletSummaries[a.id]?.balance || 0));
  }, [customers, walletSummaries, searchTerm]);

  // Chronological running balance rows
  const ledgerRows = useMemo(() => {
    const filtered = transactions.filter(
      tx => selectedCustomerId === 'ALL' || tx.customer_id === selectedCustomerId
    );
    const asc = [...filtered].sort((a, b) => (a.tx_date > b.tx_date ? 1 : a.tx_date < b.tx_date ? -1 : a.id - b.id));
    const runningByCust: Record<number, number> = {};
    return asc
      .map(tx => {
        const prev = runningByCust[tx.customer_id] || 0;
        const amt = Number(tx.amount || 0);
        const next = tx.tx_type === 'deposit' ? prev + amt : prev - amt;
        runningByCust[tx.customer_id] = next;
        return { ...tx, running_balance: next };
      })
      .reverse();
  }, [transactions, selectedCustomerId]);

  const kpis = useMemo(() => {
    const ids = Object.keys(walletSummaries).map(Number);
    const activeAccounts = ids.filter(id => walletSummaries[id].balance > 0).length;
    const totalDeposited = ids.reduce((s, id) => s + walletSummaries[id].deposited, 0);
    const totalRedeemed = ids.reduce((s, id) => s + walletSummaries[id].redeemed, 0);
    const netAvailable = totalDeposited - totalRedeemed;
    return { activeAccounts, totalDeposited, totalRedeemed, netAvailable };
  }, [walletSummaries]);

  const openModal = (type: 'deposit' | 'redemption', custId?: number) => {
    setEditingTxId(null);
    const cid = custId || (selectedCustomerId !== 'ALL' ? selectedCustomerId : customers[0]?.id);
    setForm({
      customer_id: cid ? String(cid) : '',
      tx_date: new Date().toISOString().split('T')[0],
      tx_type: type,
      amount: '',
      payment_method: 'cash',
      gold_weight: '',
      notes: type === 'deposit' ? 'Monthly / Flexible Cash Deposit' : 'Gold Purchase Deduction'
    });
    setShowQuickCustomer(false);
    setIsModalOpen(true);
  };

  const openEditModal = (tx: CustomerWalletTransaction) => {
    setEditingTxId(tx.id);
    setForm({
      customer_id: String(tx.customer_id),
      tx_date: tx.tx_date || new Date().toISOString().split('T')[0],
      tx_type: tx.tx_type || 'deposit',
      amount: String(tx.amount || ''),
      payment_method: tx.payment_method || 'cash',
      gold_weight: tx.gold_weight ? String(tx.gold_weight) : '',
      notes: tx.notes || ''
    });
    setShowQuickCustomer(false);
    setIsModalOpen(true);
  };

  const handleQuickCreateCustomer = async () => {
    if (!quickCust.name.trim()) return;
    try {
      const created = await createCustomer({ name: quickCust.name.trim(), phone: quickCust.phone.trim() || null });
      if (created?.id) {
        setCustomers(prev => [created, ...prev]);
        setForm(prev => ({ ...prev, customer_id: String(created.id) }));
        setQuickCust({ name: '', phone: '' });
        setShowQuickCustomer(false);
        toast({ title: 'Customer Created', description: created.name });
      }
    } catch (err: any) {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    }
  };

  const handleSave = async () => {
    const cid = Number(form.customer_id);
    const amt = parseFloat(form.amount) || 0;
    if (!cid || amt <= 0) {
      toast({ title: 'Invalid Entry', description: 'Select a customer and enter a valid amount.', variant: 'destructive' });
      return;
    }

    const currentBal = walletSummaries[cid]?.balance || 0;
    if (!editingTxId && form.tx_type !== 'deposit' && amt > currentBal) {
      toast({
        title: 'Insufficient Savings Balance',
        description: `Available balance is ${formatCurrency(currentBal)}. Cannot deduct ${formatCurrency(amt)}.`,
        variant: 'destructive'
      });
      return;
    }

    setSaving(true);
    try {
      const payload = {
        customer_id: cid,
        tx_date: form.tx_date,
        tx_type: form.tx_type,
        amount: amt,
        payment_method: form.payment_method,
        gold_weight: parseFloat(form.gold_weight) || 0,
        notes: form.notes.trim() || null
      };
      if (editingTxId) {
        await updateCustomerWalletTransaction(editingTxId, payload);
        toast({ title: 'Entry Updated', description: 'Customer savings transaction updated.' });
      } else {
        await createCustomerWalletTransaction(payload);
        const newBal = form.tx_type === 'deposit' ? currentBal + amt : currentBal - amt;
        toast({
          title: form.tx_type === 'deposit' ? 'Deposit Added' : 'Balance Deducted',
          description: `Remaining wallet balance: ${formatCurrency(newBal)}`
        });
      }
      setEditingTxId(null);
      setSelectedCustomerId(cid);
      setIsModalOpen(false);
      fetchAll();
    } catch (err: any) {
      toast({ title: 'Save Failed', description: err.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    if (!canWrite) {
      toast({ title: 'Read-Only Access', description: 'Your role cannot delete wallet transactions.', variant: 'destructive' });
      return;
    }
    if (!window.confirm('Delete this deposit/redemption entry?')) return;
    try {
      await deleteCustomerWalletTransaction(id);
      toast({ title: 'Deleted', description: 'Wallet entry removed and balance updated.' });
      fetchAll();
    } catch (err: any) {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    }
  };

  const handleExport = () => {
    if (ledgerRows.length === 0) {
      toast({ title: 'No Data', description: 'No wallet transactions to export.', variant: 'destructive' });
      return;
    }
    exportToExcel(
      ledgerRows.map(r => ({
        Date: r.tx_date,
        Customer: r.customers?.name || '',
        Phone: r.customers?.phone || '',
        Type: r.tx_type.toUpperCase(),
        Amount: Number(r.amount || 0),
        Gold_Weight_g: Number(r.gold_weight || 0),
        Running_Balance: Number(r.running_balance || 0),
        Mode: r.payment_method || '',
        Bill_No: r.bill_no || '',
        Notes: r.notes || ''
      })),
      'Mayakka_Customer_Deposits_Wallet'
    );
    toast({ title: 'Exported', description: `${ledgerRows.length} wallet transactions exported.` });
  };

  const selectedCustomer = selectedCustomerId === 'ALL' ? null : customers.find(c => c.id === selectedCustomerId) || null;
  const selectedBalance = selectedCustomer ? walletSummaries[selectedCustomer.id]?.balance || 0 : 0;

  return (
    <div className="min-h-full lg:h-full flex flex-col bg-app-bg lg:overflow-hidden font-sans">
      {/* HEADER */}
      <div className="bg-white border-b border-app-border px-4 lg:px-8 py-4 flex flex-wrap justify-between items-center gap-3 shadow-sm shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-royal-900 text-gold-500 flex items-center justify-center shadow-md shrink-0">
            <Wallet size={20} />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-charcoal-900 tracking-tight leading-none">
              Customer Savings & Gold Deposit Wallet
            </h2>
            <p className="text-xs text-charcoal-500 font-medium mt-1">
              Flexible Customer Cash Deposits — Auto-Shows & Deducts in Sales Bill When Buying Gold
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={fetchAll} className="bg-white">
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </Button>
          {canExportData && (
            <button
              type="button"
              onClick={handleExport}
              className="bg-emerald-700 hover:bg-emerald-800 text-white px-3 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              <FileSpreadsheet size={14} /> Export
            </button>
          )}
          {canWrite && (
            <Button variant="secondary" size="sm" onClick={() => openModal('redemption')}>
              <MinusCircle size={15} /> Redeem for Gold
            </Button>
          )}
          <Button size="sm" onClick={() => openModal('deposit')} className="btn-gold-gradient shadow-md">
            <Plus size={15} /> Add Cash Deposit
          </Button>
        </div>
      </div>

      {/* KPI STRIP */}
      <div className="px-4 lg:px-8 pt-4 pb-2 grid grid-cols-2 lg:grid-cols-4 gap-3 lg:gap-4 shrink-0">
        <Card className="!p-3.5 sm:!p-4 border-l-4 border-l-royal-800 flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold text-charcoal-500 uppercase tracking-wider">Active Savers</p>
            <h3 className="text-lg sm:text-2xl font-mono font-bold text-charcoal-900 mt-0.5">{kpis.activeAccounts}</h3>
          </div>
          <div className="w-9 h-9 bg-royal-50 rounded-full flex items-center justify-center text-royal-800">
            <Wallet size={18} />
          </div>
        </Card>
        <Card className="!p-3.5 sm:!p-4 border-l-4 border-l-emerald-600 flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold text-charcoal-500 uppercase tracking-wider">Total Deposited</p>
            <h3 className="text-lg sm:text-2xl font-mono font-bold text-emerald-700 mt-0.5">{formatCurrency(kpis.totalDeposited)}</h3>
          </div>
          <div className="w-9 h-9 bg-emerald-50 rounded-full flex items-center justify-center text-emerald-600">
            <Plus size={18} />
          </div>
        </Card>
        <Card className="!p-3.5 sm:!p-4 border-l-4 border-l-amber-500 flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold text-charcoal-500 uppercase tracking-wider">Redeemed in Gold</p>
            <h3 className="text-lg sm:text-2xl font-mono font-bold text-amber-700 mt-0.5">{formatCurrency(kpis.totalRedeemed)}</h3>
          </div>
          <div className="w-9 h-9 bg-amber-50 rounded-full flex items-center justify-center text-amber-600">
            <Coins size={18} />
          </div>
        </Card>
        <Card className="!p-3.5 sm:!p-4 border-l-4 border-l-gold-500 flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold text-charcoal-500 uppercase tracking-wider">Net Wallet Balance</p>
            <h3 className="text-lg sm:text-2xl font-mono font-bold text-gold-700 mt-0.5">{formatCurrency(kpis.netAvailable)}</h3>
          </div>
          <div className="w-9 h-9 bg-gold-100 rounded-full flex items-center justify-center text-gold-700">
            <Wallet size={18} />
          </div>
        </Card>
      </div>

      {/* MAIN SPLIT */}
      <div className="flex-1 px-4 lg:px-8 py-3 pb-24 lg:pb-6 grid grid-cols-1 lg:grid-cols-12 gap-4 lg:overflow-hidden">
        {/* LEFT: CUSTOMER WALLETS */}
        <div className="lg:col-span-4 bg-white border border-app-border rounded-xl shadow-sm flex flex-col overflow-hidden max-h-[340px] lg:max-h-none">
          <div className="p-3 border-b border-app-border space-y-2 bg-app-card/50 shrink-0">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-royal-900">Customer Wallets</span>
              {selectedCustomerId !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setSelectedCustomerId('ALL')}
                  className="text-[11px] font-bold text-gold-700 hover:underline cursor-pointer"
                >
                  All Customers
                </button>
              )}
            </div>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-charcoal-500" size={14} />
              <input
                type="text"
                placeholder="Search customer name or mobile..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-app-border rounded-lg focus:outline-none focus:border-gold-500"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-gray-100">
            <button
              type="button"
              onClick={() => setSelectedCustomerId('ALL')}
              className={`w-full text-left px-4 py-3 flex items-center justify-between cursor-pointer ${
                selectedCustomerId === 'ALL' ? 'bg-gold-50/90 border-l-4 border-l-gold-500' : 'hover:bg-gray-50'
              }`}
            >
              <div>
                <p className="text-xs font-bold text-charcoal-900 uppercase">All Wallet Activity</p>
                <p className="text-[11px] text-charcoal-500">{transactions.length} transactions</p>
              </div>
              <ChevronRight size={15} className="text-gold-600" />
            </button>

            {walletCustomers.map(cust => {
              const s = walletSummaries[cust.id] || { deposited: 0, redeemed: 0, balance: 0, txCount: 0 };
              const active = selectedCustomerId === cust.id;
              return (
                <div
                  key={cust.id}
                  onClick={() => setSelectedCustomerId(cust.id)}
                  className={`px-4 py-3 cursor-pointer flex items-center justify-between gap-2 ${
                    active ? 'bg-gold-50/90 border-l-4 border-l-gold-500' : 'hover:bg-gray-50'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="font-bold text-sm text-charcoal-900 truncate">{cust.name}</p>
                    <p className="text-[11px] text-charcoal-500 font-mono flex items-center gap-1">
                      {cust.phone ? <><Phone size={10} /> {cust.phone}</> : 'No phone'} • {s.txCount} tx
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono font-bold text-xs text-emerald-700">{formatCurrency(s.balance)}</p>
                    <span className="text-[9px] uppercase text-charcoal-500 font-bold">Available</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* RIGHT: PASSBOOK LEDGER */}
        <div className="lg:col-span-8 bg-white border border-app-border rounded-xl shadow-sm flex flex-col overflow-hidden min-h-[380px]">
          <div className="p-3.5 border-b border-app-border flex flex-wrap items-center justify-between gap-2 bg-app-card/50 shrink-0">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-royal-900">
                {selectedCustomer ? `${selectedCustomer.name} — Savings Passbook` : 'All Customer Deposit & Redemption Activity'}
              </h3>
              {selectedCustomer && (
                <p className="text-xs text-charcoal-600 mt-0.5">
                  Available to buy Gold: <strong className="text-emerald-700 font-mono text-sm">{formatCurrency(selectedBalance)}</strong>
                </p>
              )}
            </div>
            {selectedCustomer && (
              <div className="flex gap-2">
                <Button size="sm" onClick={() => openModal('deposit', selectedCustomer.id)} className="btn-gold-gradient text-xs">
                  + Deposit
                </Button>
                <Button size="sm" variant="secondary" onClick={() => openModal('redemption', selectedCustomer.id)} className="text-xs">
                  - Redeem Gold
                </Button>
              </div>
            )}
          </div>

          {/* Mobile Cards */}
          <div className="md:hidden flex-1 overflow-y-auto p-3 space-y-2.5">
            {ledgerRows.length === 0 ? (
              <p className="text-center text-xs text-charcoal-500 py-12 italic">
                No deposits recorded yet. Tap "+ Add Cash Deposit" to start a customer savings wallet.
              </p>
            ) : (
              ledgerRows.map(tx => (
                <div
                  key={tx.id}
                  onClick={() => setSummaryTx(tx)}
                  className="p-3.5 rounded-xl border border-app-border bg-app-bg/50 space-y-1.5 cursor-pointer active:bg-gold-50/40"
                >
                  <div className="flex justify-between items-start">
                    <div>
                      <span className="text-[10px] font-mono font-bold text-gold-700">{tx.tx_date}</span>
                      <p className="font-bold text-sm text-charcoal-900">{tx.customers?.name || 'Customer'}</p>
                      <p className="text-xs text-charcoal-500">{tx.notes || tx.tx_type}</p>
                    </div>
                    {canWrite && (
                      <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                        <button type="button" onClick={() => openEditModal(tx)} className="text-blue-600 p-1">
                          <Edit2 size={14} />
                        </button>
                        <button type="button" onClick={() => handleDelete(tx.id)} className="text-rose-500 p-1">
                          <Trash2 size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="flex justify-between items-center pt-2 border-t border-app-border text-xs font-mono">
                    <span className={`font-bold ${tx.tx_type === 'deposit' ? 'text-emerald-700' : 'text-rose-600'}`}>
                      {tx.tx_type === 'deposit' ? '+ ' : '- '}
                      {formatCurrency(tx.amount)}
                      {Number(tx.gold_weight || 0) > 0 ? ` (${Number(tx.gold_weight).toFixed(3)}g)` : ''}
                    </span>
                    <span className="font-bold text-royal-900">Bal: {formatCurrency(tx.running_balance)}</span>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block flex-1 overflow-auto">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead className="bg-gray-50 border-b border-gray-200 text-charcoal-700 font-bold uppercase text-[10px] tracking-wider sticky top-0 z-10">
                <tr>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Type & Notes</th>
                  <th className="py-3 px-4 text-right">Gold Wt</th>
                  <th className="py-3 px-4 text-right">Amount (₹)</th>
                  <th className="py-3 px-4 text-right">Remaining Bal (₹)</th>
                  <th className="py-3 px-4 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {ledgerRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-16 text-center text-charcoal-500 italic">
                      No deposits recorded yet. Click "+ Add Cash Deposit" to start tracking customer savings.
                    </td>
                  </tr>
                ) : (
                  ledgerRows.map(tx => (
                    <tr
                      key={tx.id}
                      onClick={() => setSummaryTx(tx)}
                      className="hover:bg-gold-50/25 cursor-pointer"
                    >
                      <td className="py-3 px-4 font-mono text-charcoal-700">{tx.tx_date}</td>
                      <td className="py-3 px-4 font-bold text-charcoal-900">
                        {tx.customers?.name || '-'}
                        {tx.bill_no && (
                          <span className="block text-[10px] font-mono text-gold-700">Bill: {tx.bill_no}</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[9px] font-bold uppercase mr-1.5 ${
                            tx.tx_type === 'deposit'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {tx.tx_type}
                        </span>
                        <span className="text-charcoal-700">{tx.notes || '-'}</span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono">
                        {Number(tx.gold_weight || 0) > 0 ? `${Number(tx.gold_weight).toFixed(3)}g` : '-'}
                      </td>
                      <td className={`py-3 px-4 text-right font-mono font-bold ${tx.tx_type === 'deposit' ? 'text-emerald-700' : 'text-rose-600'}`}>
                        {tx.tx_type === 'deposit' ? '+ ' : '- '}
                        {formatCurrency(tx.amount)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-royal-900">
                        {formatCurrency(tx.running_balance)}
                      </td>
                      <td className="py-3 px-4 text-center" onClick={e => e.stopPropagation()}>
                        <div className="flex items-center justify-center gap-1">
                          <button type="button" onClick={() => setSummaryTx(tx)} className="p-1 text-royal-800 hover:bg-royal-50 rounded cursor-pointer" title="View Summary">
                            <Eye size={13} />
                          </button>
                          {canWrite && (
                            <>
                              <button type="button" onClick={() => openEditModal(tx)} className="p-1 text-blue-600 hover:bg-blue-50 rounded cursor-pointer" title="Edit Entry">
                                <Edit2 size={13} />
                              </button>
                              <button type="button" onClick={() => handleDelete(tx.id)} className="p-1 text-rose-500 hover:bg-rose-50 rounded cursor-pointer" title="Delete Entry">
                                <Trash2 size={13} />
                              </button>
                            </>
                          )}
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

      {/* CLICK-TO-VIEW SAVINGS SUMMARY MODAL */}
      {summaryTx && (
        <div className="fixed inset-0 z-50 bg-charcoal-900/65 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="bg-royal-900 text-white px-5 py-4 flex justify-between items-center">
              <div>
                <span className="text-[10px] font-mono uppercase text-gold-400">{summaryTx.tx_date} • {summaryTx.tx_type}</span>
                <h3 className="font-bold text-sm text-white">{summaryTx.customers?.name || 'Customer'}</h3>
              </div>
              <button onClick={() => setSummaryTx(null)} className="text-gray-300 hover:text-white cursor-pointer">
                <X size={19} />
              </button>
            </div>
            <div className="p-5 divide-y divide-gray-100 text-xs">
              <div className="py-2 flex justify-between"><span className="text-charcoal-500">Phone</span><strong className="font-mono">{summaryTx.customers?.phone || '—'}</strong></div>
              <div className="py-2 flex justify-between"><span className="text-charcoal-500">Transaction Type</span><strong className="uppercase">{summaryTx.tx_type}</strong></div>
              <div className="py-2 flex justify-between"><span className="text-charcoal-500">Amount</span><strong className={`font-mono ${summaryTx.tx_type === 'deposit' ? 'text-emerald-700' : 'text-rose-600'}`}>{formatCurrency(summaryTx.amount)}</strong></div>
              <div className="py-2 flex justify-between"><span className="text-charcoal-500">Gold Weight</span><strong className="font-mono">{Number(summaryTx.gold_weight || 0).toFixed(3)} g</strong></div>
              <div className="py-2 flex justify-between"><span className="text-charcoal-500">Payment Mode</span><strong className="uppercase">{summaryTx.payment_method || 'cash'}</strong></div>
              <div className="py-2 flex justify-between"><span className="text-charcoal-500">Running Balance</span><strong className="font-mono text-royal-900">{formatCurrency(summaryTx.running_balance)}</strong></div>
              <div className="py-2 flex justify-between"><span className="text-charcoal-500">Notes</span><strong>{summaryTx.notes || '—'}</strong></div>
            </div>
            <div className="p-4 bg-gray-50 border-t border-app-border flex justify-between items-center">
              {canWrite && (
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => { const t = summaryTx; setSummaryTx(null); openEditModal(t); }}>
                    <Edit2 size={13} /> Edit
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => { const id = summaryTx.id; setSummaryTx(null); handleDelete(id); }}>
                    <Trash2 size={13} /> Delete
                  </Button>
                </div>
              )}
              <Button size="sm" variant="outline" onClick={() => setSummaryTx(null)} className="ml-auto">Close</Button>
            </div>
          </div>
        </div>
      )}

      {/* ADD / EDIT DEPOSIT / REDEEM MODAL */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-charcoal-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md max-h-[92vh] rounded-xl shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="bg-royal-900 text-white px-5 py-4 flex justify-between items-center shrink-0">
              <h3 className="font-bold text-sm uppercase tracking-wider">
                {editingTxId ? 'Edit Savings Entry' : form.tx_type === 'deposit' ? 'Add Customer Cash Deposit' : 'Redeem Wallet for Gold Purchase'}
              </h3>
              <button onClick={() => { setIsModalOpen(false); setEditingTxId(null); }} className="text-gray-300 hover:text-white cursor-pointer">
                <X size={20} />
              </button>
            </div>
            <div className="p-5 space-y-3.5 overflow-y-auto flex-1">
              <div className="flex items-end gap-2">
                <Select
                  label="Customer *"
                  value={form.customer_id}
                  onChange={e => setForm({ ...form, customer_id: e.target.value })}
                  options={[
                    { value: '', label: '-- Select Customer --' },
                    ...customers.map(c => ({
                      value: String(c.id),
                      label: `${c.name}${c.phone ? ` (${c.phone})` : ''} — Bal: ₹${(walletSummaries[c.id]?.balance || 0).toLocaleString('en-IN')}`
                    }))
                  ]}
                  className="flex-1"
                />
                <Button type="button" variant="secondary" size="sm" onClick={() => setShowQuickCustomer(!showQuickCustomer)}>
                  <UserPlus size={14} />
                </Button>
              </div>

              {showQuickCustomer && (
                <div className="p-3 rounded-lg bg-gold-50/70 border border-gold-500/30 space-y-2">
                  <p className="text-[10px] font-bold uppercase text-royal-900">Quick Register New Customer</p>
                  <div className="grid grid-cols-2 gap-2">
                    <Input placeholder="Full Name *" value={quickCust.name} onChange={e => setQuickCust({ ...quickCust, name: e.target.value })} />
                    <Input placeholder="Phone" value={quickCust.phone} onChange={e => setQuickCust({ ...quickCust, phone: e.target.value })} />
                  </div>
                  <Button type="button" size="sm" onClick={handleQuickCreateCustomer} className="btn-gold-gradient w-full">
                    Create & Select
                  </Button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <Input label="Date" type="date" value={form.tx_date} onChange={e => setForm({ ...form, tx_date: e.target.value })} />
                <Select
                  label="Payment Mode"
                  value={form.payment_method}
                  onChange={e => setForm({ ...form, payment_method: e.target.value })}
                  options={[
                    { value: 'cash', label: 'Cash' },
                    { value: 'upi', label: 'UPI' },
                    { value: 'card', label: 'Card' },
                    { value: 'bank_transfer', label: 'Bank Transfer' }
                  ]}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <Input
                  label={form.tx_type === 'deposit' ? 'Deposit Amount (₹) *' : 'Redeem Amount (₹) *'}
                  type="number"
                  isMonospaced
                  placeholder="e.g. 10000"
                  value={form.amount}
                  onChange={e => setForm({ ...form, amount: e.target.value })}
                />
                <Input
                  label="Gold Wt (g) Optional"
                  type="number"
                  step="0.001"
                  isMonospaced
                  placeholder="e.g. 1.000"
                  value={form.gold_weight}
                  onChange={e => setForm({ ...form, gold_weight: e.target.value })}
                />
              </div>

              <Input
                label="Notes / Remarks"
                placeholder="e.g. Month 2 installment / Bought 1g Gold Coin"
                value={form.notes}
                onChange={e => setForm({ ...form, notes: e.target.value })}
              />

              {form.customer_id && (
                <div className="p-3 rounded-lg bg-royal-900 text-white text-xs flex justify-between items-center">
                  <span>
                    Current Balance: <strong className="font-mono">{formatCurrency(walletSummaries[Number(form.customer_id)]?.balance || 0)}</strong>
                  </span>
                  <span className="text-gold-400 font-mono font-bold">
                    After:{' '}
                    {formatCurrency(
                      form.tx_type === 'deposit'
                        ? (walletSummaries[Number(form.customer_id)]?.balance || 0) + (parseFloat(form.amount) || 0)
                        : Math.max(0, (walletSummaries[Number(form.customer_id)]?.balance || 0) - (parseFloat(form.amount) || 0))
                    )}
                  </span>
                </div>
              )}
            </div>
            <div className="p-4 bg-gray-50 border-t border-app-border flex justify-end gap-2 shrink-0">
              <Button variant="outline" size="sm" onClick={() => setIsModalOpen(false)}>Cancel</Button>
              <Button size="sm" onClick={handleSave} disabled={saving} className="btn-gold-gradient">
                <Save size={14} /> {saving ? 'Saving...' : 'Confirm Entry'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
