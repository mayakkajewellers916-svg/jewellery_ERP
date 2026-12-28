'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  Building2,
  Plus,
  Search,
  RefreshCw,
  Trash2,
  Edit2,
  X,
  Save,
  IndianRupee,
  Scale,
  FileSpreadsheet,
  ArrowDownLeft,
  ArrowUpRight,
  Calendar,
  Phone,
  ChevronRight,
  Coins,
  Wrench,
  Landmark,
  Eye
} from 'lucide-react';
import { Button, Input, Select, Card, toast } from '../components/UIComponents';
import { exportToExcel } from '../components/exportUtils';
import {
  getParties,
  createParty,
  updateParty,
  deleteParty,
  getPartyTransactions,
  createPartyTransaction,
  updatePartyTransaction,
  deletePartyTransaction
} from '../db';
import { Party, PartyTransaction } from '../types';
import { usePermissions } from '../utils/permissions';
import { useAutoRefresh } from '../hooks/useAutoRefresh';

const formatCurrency = (n: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n || 0);

const META_PREFIX = 'PARTY_PAY_V2::';

interface PartyPaymentMeta {
  cash_paid_amt: number;       // Paid in Cash / UPI / Bank (₹)
  metal_paid_amt: number;      // Paid in Fine Metal value (₹)
  metal_paid_wt: number;       // Metal Paid / Given (g) — deducts from Metal Balance (g)
  purchase_metal_wt: number;   // Metal Added / Purchased (g) — adds to Metal Balance (g)
  labour_added: number;        // Labour Charges Added (₹) — adds to Labour Balance (₹)
  labour_paid: number;         // Paid Labour (₹) — deducts from Labour Balance (₹)
  pay_via: 'cash' | 'metal' | 'both' | 'none';
  narration?: string;
}

const isSilverMetal = (m?: string) => (m || '').toLowerCase().includes('silver');

const parsePaymentMeta = (tx: PartyTransaction): PartyPaymentMeta => {
  const raw = tx.notes || '';
  if (raw.startsWith(META_PREFIX)) {
    try {
      const p = JSON.parse(raw.slice(META_PREFIX.length));
      return {
        cash_paid_amt: Number(p.cash_paid_amt || 0),
        metal_paid_amt: Number(p.metal_paid_amt || 0),
        metal_paid_wt: Number(p.metal_paid_wt || 0),
        purchase_metal_wt: Number(p.purchase_metal_wt || 0),
        labour_added: Number(p.labour_added || 0),
        labour_paid: Number(p.labour_paid || 0),
        pay_via: p.pay_via || 'cash',
        narration: p.narration || ''
      };
    } catch {}
  }

  // Backward compatibility for older rows saved before PARTY_PAY_V2
  const paidTotal = Number(tx.paid_amount || 0);
  const modeLower = (tx.payment_method || '').toLowerCase();
  const isMetalOnly = modeLower === 'fine_metal' || modeLower === 'metal';
  return {
    cash_paid_amt: isMetalOnly ? 0 : paidTotal,
    metal_paid_amt: isMetalOnly ? paidTotal : 0,
    metal_paid_wt: isMetalOnly ? Number(tx.metal_weight || 0) : 0,
    purchase_metal_wt: !isMetalOnly && tx.tx_type !== 'payment' ? Number(tx.metal_weight || 0) : 0,
    labour_added: 0,
    labour_paid: 0,
    pay_via: isMetalOnly ? 'metal' : paidTotal > 0 ? 'cash' : 'none',
    narration: raw.startsWith('METAL_LEDGER::') ? '' : raw
  };
};

export const Parties: React.FC = () => {
  const { canWrite, canExportData } = usePermissions();
  const [parties, setParties] = useState<Party[]>([]);
  const [transactions, setTransactions] = useState<PartyTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedPartyId, setSelectedPartyId] = useState<number | 'ALL'>('ALL');
  const [activeSection, setActiveSection] = useState<'all' | 'cash' | 'metal'>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Party Modal (with Bank Details)
  const [isPartyModalOpen, setIsPartyModalOpen] = useState(false);
  const [editingParty, setEditingParty] = useState<Party | null>(null);
  const emptyPartyForm = {
    name: '',
    phone: '',
    gstin: '',
    address: '',
    bank_holder_name: '',
    bank_name: '',
    bank_account_no: '',
    bank_ifsc: '',
    bank_branch: '',
    notes: ''
  };
  const [partyForm, setPartyForm] = useState(emptyPartyForm);

  // Summary Modals
  const [summaryParty, setSummaryParty] = useState<Party | null>(null);
  const [summaryTx, setSummaryTx] = useState<any | null>(null);

  // Transaction Modal (Create & Edit — Cash + Metal Added/Paid + Rate Tally + Labour Added/Paid)
  const [isTxModalOpen, setIsTxModalOpen] = useState(false);
  const [editingTxId, setEditingTxId] = useState<number | null>(null);
  const [txForm, setTxForm] = useState({
    party_id: '',
    tx_date: new Date().toISOString().split('T')[0],
    tx_type: 'purchase' as 'purchase' | 'payment' | 'return',
    pay_via: 'cash' as 'cash' | 'metal' | 'both',
    description: '',
    purchase_amount: '',
    purchase_metal_wt: '',
    cash_paid_amt: '',
    metal_paid_amt: '',
    metal_paid_wt: '',
    rate_per_gram: '',
    tally_cash_to_metal: false,
    labour_added: '',
    labour_paid: '',
    metal_type: 'Fine Gold',
    cash_mode: 'cash',
    reference_no: '',
    notes: ''
  });
  const [saving, setSaving] = useState(false);

  const fetchAll = async () => {
    setLoading(true);
    try {
      const [p, t] = await Promise.all([getParties(), getPartyTransactions()]);
      setParties(p || []);
      setTransactions(t || []);
    } catch (err: any) {
      toast({
        title: 'Database Migration Needed',
        description: err.message || 'Run schema_v2_migration.sql in Supabase SQL Editor to enable Parties Ledger.',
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

  // Per-party summary balances: Cash (₹), Metal (Gold g & Silver g), Labour (Added / Paid / Balance ₹)
  const partySummaries = useMemo(() => {
    const map: Record<
      number,
      {
        purchased: number;
        cashPaid: number;
        metalPaid: number;
        totalPaid: number;
        balance: number;
        goldAdded: number;
        goldPaid: number;
        goldBal: number;
        silverAdded: number;
        silverPaid: number;
        silverBal: number;
        labourAdded: number;
        labourPaid: number;
        labourBal: number;
        txCount: number;
      }
    > = {};
    parties.forEach(p => {
      map[p.id] = {
        purchased: 0,
        cashPaid: 0,
        metalPaid: 0,
        totalPaid: 0,
        balance: 0,
        goldAdded: 0,
        goldPaid: 0,
        goldBal: 0,
        silverAdded: 0,
        silverPaid: 0,
        silverBal: 0,
        labourAdded: 0,
        labourPaid: 0,
        labourBal: 0,
        txCount: 0
      };
    });

    transactions.forEach(tx => {
      if (!map[tx.party_id]) {
        map[tx.party_id] = {
          purchased: 0,
          cashPaid: 0,
          metalPaid: 0,
          totalPaid: 0,
          balance: 0,
          goldAdded: 0,
          goldPaid: 0,
          goldBal: 0,
          silverAdded: 0,
          silverPaid: 0,
          silverBal: 0,
          labourAdded: 0,
          labourPaid: 0,
          labourBal: 0,
          txCount: 0
        };
      }
      const pAmt = Number(tx.purchase_amount || 0);
      const meta = parsePaymentMeta(tx);
      const cPaid = tx.tx_type === 'return' ? 0 : meta.cash_paid_amt;
      const mPaid = tx.tx_type === 'return' ? 0 : meta.metal_paid_amt;
      const mAddedWt = tx.tx_type === 'payment' ? 0 : meta.purchase_metal_wt;
      const mPaidWt = tx.tx_type === 'return' ? mAddedWt : meta.metal_paid_wt;
      const lAdded = tx.tx_type === 'return' ? -meta.labour_added : meta.labour_added;
      const lPaid = tx.tx_type === 'return' ? 0 : meta.labour_paid;

      if (tx.tx_type === 'return') {
        map[tx.party_id].purchased -= pAmt;
      } else {
        map[tx.party_id].purchased += pAmt;
        map[tx.party_id].cashPaid += cPaid;
        map[tx.party_id].metalPaid += mPaid;
      }

      if (isSilverMetal(tx.metal_type)) {
        if (tx.tx_type !== 'return') map[tx.party_id].silverAdded = Number((map[tx.party_id].silverAdded + mAddedWt).toFixed(3));
        map[tx.party_id].silverPaid = Number((map[tx.party_id].silverPaid + mPaidWt).toFixed(3));
      } else {
        if (tx.tx_type !== 'return') map[tx.party_id].goldAdded = Number((map[tx.party_id].goldAdded + mAddedWt).toFixed(3));
        map[tx.party_id].goldPaid = Number((map[tx.party_id].goldPaid + mPaidWt).toFixed(3));
      }

      map[tx.party_id].labourAdded += lAdded;
      map[tx.party_id].labourPaid += lPaid;
      map[tx.party_id].txCount += 1;
    });

    Object.keys(map).forEach(k => {
      const id = Number(k);
      map[id].totalPaid = map[id].cashPaid + map[id].metalPaid;
      map[id].balance = map[id].purchased - map[id].totalPaid;
      map[id].goldBal = Number((map[id].goldAdded - map[id].goldPaid).toFixed(3));
      map[id].silverBal = Number((map[id].silverAdded - map[id].silverPaid).toFixed(3));
      map[id].labourBal = map[id].labourAdded - map[id].labourPaid;
    });
    return map;
  }, [parties, transactions]);

  const filteredParties = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return parties;
    return parties.filter(
      p =>
        p.name.toLowerCase().includes(q) ||
        (p.phone || '').toLowerCase().includes(q) ||
        (p.gstin || '').toLowerCase().includes(q)
    );
  }, [parties, searchTerm]);

  // Date-wise chronological ledger with Cash Balance (₹), Metal Balance (g), and Labour Balance (₹)
  const ledgerRows = useMemo(() => {
    const asc = [...transactions].sort((a, b) =>
      a.tx_date > b.tx_date ? 1 : a.tx_date < b.tx_date ? -1 : a.id - b.id
    );
    const runBal: Record<number, number> = {};
    const runGold: Record<number, number> = {};
    const runSilver: Record<number, number> = {};
    const runLabour: Record<number, number> = {};

    const withRunning = asc.map(tx => {
      const meta = parsePaymentMeta(tx);
      const pid = tx.party_id;

      // Cash running balance
      const prevBal = runBal[pid] || 0;
      const pAmt = Number(tx.purchase_amount || 0);
      const totalPaid = tx.tx_type === 'return' ? 0 : meta.cash_paid_amt + meta.metal_paid_amt;
      const nextBal = prevBal + (tx.tx_type === 'return' ? -pAmt : pAmt - totalPaid);
      runBal[pid] = nextBal;

      // Metal weight running balance (Gold / Silver)
      const silver = isSilverMetal(tx.metal_type);
      const metalAddedWt = tx.tx_type === 'purchase' ? meta.purchase_metal_wt : 0;
      const metalPaidWt = tx.tx_type === 'return' ? meta.purchase_metal_wt : meta.metal_paid_wt;
      const prevMetal = silver ? (runSilver[pid] || 0) : (runGold[pid] || 0);
      const nextMetal = Number((prevMetal + metalAddedWt - metalPaidWt).toFixed(3));
      if (silver) runSilver[pid] = nextMetal;
      else runGold[pid] = nextMetal;

      // Labour running balance
      const labourAdded = tx.tx_type === 'return' ? -meta.labour_added : meta.labour_added;
      const labourPaid = tx.tx_type === 'return' ? 0 : meta.labour_paid;
      const prevLabour = runLabour[pid] || 0;
      const nextLabour = prevLabour + labourAdded - labourPaid;
      runLabour[pid] = nextLabour;

      return {
        ...tx,
        cashPaid: tx.tx_type === 'return' ? 0 : meta.cash_paid_amt,
        metalPaid: tx.tx_type === 'return' ? 0 : meta.metal_paid_amt,
        metalAddedWt,
        metalPaidWt,
        isSilver: silver,
        labourAdded,
        labourPaid,
        running_balance: nextBal,
        running_metal_balance: nextMetal,
        running_labour_balance: nextLabour
      };
    });

    const filtered = withRunning.filter(tx => {
      const matchesParty = selectedPartyId === 'ALL' || tx.party_id === selectedPartyId;
      const matchesFrom = !fromDate || tx.tx_date >= fromDate;
      const matchesTo = !toDate || tx.tx_date <= toDate;
      const matchesSection =
        activeSection === 'all'
          ? true
          : activeSection === 'cash'
          ? Number(tx.purchase_amount || 0) > 0 || tx.cashPaid > 0 || tx.metalPaid > 0
          : tx.metalAddedWt > 0 || tx.metalPaidWt > 0 || tx.metalPaid > 0;
      return matchesParty && matchesFrom && matchesTo && matchesSection;
    });

    return filtered.reverse();
  }, [transactions, selectedPartyId, fromDate, toDate, activeSection]);

  const totals = useMemo(() => {
    const list = selectedPartyId === 'ALL' ? parties : parties.filter(p => p.id === selectedPartyId);
    return list.reduce(
      (acc, p) => {
        const s = partySummaries[p.id];
        if (!s) return acc;
        acc.purchased += s.purchased;
        acc.cashPaid += s.cashPaid;
        acc.metalPaid += s.metalPaid;
        acc.totalPaid += s.totalPaid;
        acc.balance += s.balance;
        acc.goldAdded = Number((acc.goldAdded + s.goldAdded).toFixed(3));
        acc.goldPaid = Number((acc.goldPaid + s.goldPaid).toFixed(3));
        acc.goldBal = Number((acc.goldBal + s.goldBal).toFixed(3));
        acc.silverAdded = Number((acc.silverAdded + s.silverAdded).toFixed(3));
        acc.silverPaid = Number((acc.silverPaid + s.silverPaid).toFixed(3));
        acc.silverBal = Number((acc.silverBal + s.silverBal).toFixed(3));
        acc.labourAdded += s.labourAdded;
        acc.labourPaid += s.labourPaid;
        acc.labourBal += s.labourBal;
        return acc;
      },
      {
        purchased: 0,
        cashPaid: 0,
        metalPaid: 0,
        totalPaid: 0,
        balance: 0,
        goldAdded: 0,
        goldPaid: 0,
        goldBal: 0,
        silverAdded: 0,
        silverPaid: 0,
        silverBal: 0,
        labourAdded: 0,
        labourPaid: 0,
        labourBal: 0
      }
    );
  }, [parties, partySummaries, selectedPartyId]);

  const handleSaveParty = async () => {
    if (!partyForm.name.trim()) {
      toast({ title: 'Name Required', description: 'Please enter the party / supplier name.', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      if (editingParty) {
        await updateParty(editingParty.id, { ...partyForm, name: partyForm.name.trim() });
        toast({ title: 'Party Updated', description: `${partyForm.name} updated.` });
      } else {
        const created = await createParty({ ...partyForm, name: partyForm.name.trim() });
        toast({ title: 'Party Added', description: `${partyForm.name} added to Parties Ledger.` });
        if (created?.id) setSelectedPartyId(created.id);
      }
      setIsPartyModalOpen(false);
      setEditingParty(null);
      setPartyForm(emptyPartyForm);
      fetchAll();
    } catch (err: any) {
      toast({ title: 'Save Failed', description: err.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteParty = async (p: Party) => {
    if (!window.confirm(`Delete party "${p.name}" and all its transaction history?`)) return;
    try {
      await deleteParty(p.id);
      if (selectedPartyId === p.id) setSelectedPartyId('ALL');
      toast({ title: 'Party Removed', description: `${p.name} deleted.` });
      fetchAll();
    } catch (err: any) {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    }
  };

  const openTxModal = (
    presetType: 'purchase' | 'payment' = 'purchase',
    partyId?: number,
    presetPayVia: 'cash' | 'metal' | 'both' = 'cash'
  ) => {
    setEditingTxId(null);
    const targetParty = partyId || (selectedPartyId !== 'ALL' ? selectedPartyId : parties[0]?.id);
    setTxForm({
      party_id: targetParty ? String(targetParty) : '',
      tx_date: new Date().toISOString().split('T')[0],
      tx_type: presetType,
      pay_via: presetPayVia,
      description:
        presetType === 'purchase'
          ? presetPayVia === 'metal'
            ? 'Metal Purchase / Metal Settlement'
            : 'Gold / Silver Cash Purchase'
          : presetPayVia === 'metal'
          ? 'Metal Payment / Rate Tally to Party'
          : 'Cash / UPI Payment to Party',
      purchase_amount: '',
      purchase_metal_wt: '',
      cash_paid_amt: '',
      metal_paid_amt: '',
      metal_paid_wt: '',
      rate_per_gram: '',
      tally_cash_to_metal: false,
      labour_added: '',
      labour_paid: '',
      metal_type: 'Fine Gold',
      cash_mode: 'cash',
      reference_no: '',
      notes: ''
    });
    setIsTxModalOpen(true);
  };

  const openEditTxModal = (tx: PartyTransaction) => {
    const meta = parsePaymentMeta(tx);
    setEditingTxId(tx.id);
    setTxForm({
      party_id: String(tx.party_id),
      tx_date: tx.tx_date || new Date().toISOString().split('T')[0],
      tx_type: tx.tx_type || 'purchase',
      pay_via: meta.pay_via === 'none' ? 'cash' : meta.pay_via,
      description: tx.description || '',
      purchase_amount: tx.purchase_amount ? String(tx.purchase_amount) : '',
      purchase_metal_wt: meta.purchase_metal_wt ? String(meta.purchase_metal_wt) : '',
      cash_paid_amt: meta.cash_paid_amt ? String(meta.cash_paid_amt) : '',
      metal_paid_amt: meta.metal_paid_amt ? String(meta.metal_paid_amt) : '',
      metal_paid_wt: meta.metal_paid_wt ? String(meta.metal_paid_wt) : '',
      rate_per_gram: '',
      tally_cash_to_metal: false,
      labour_added: meta.labour_added ? String(meta.labour_added) : '',
      labour_paid: meta.labour_paid ? String(meta.labour_paid) : '',
      metal_type: tx.metal_type || 'Fine Gold',
      cash_mode: (tx.payment_method || 'cash').toLowerCase().includes('upi')
        ? 'upi'
        : (tx.payment_method || 'cash').toLowerCase().includes('bank')
        ? 'bank_transfer'
        : (tx.payment_method || 'cash').toLowerCase().includes('cheque')
        ? 'cheque'
        : 'cash',
      reference_no: tx.reference_no || '',
      notes: meta.narration || ''
    });
    setIsTxModalOpen(true);
  };

  const modalCalc = useMemo(() => {
    const rate = parseFloat(txForm.rate_per_gram) || 0;
    const pAmt = txForm.tx_type === 'payment' ? 0 : parseFloat(txForm.purchase_amount) || 0;
    const mAddedWt = txForm.tx_type === 'payment' ? 0 : parseFloat(txForm.purchase_metal_wt) || 0;
    const cPaid =
      txForm.tx_type === 'return' || txForm.pay_via === 'metal'
        ? 0
        : parseFloat(txForm.cash_paid_amt) || 0;
    const rawMetalPaidWt =
      txForm.tx_type === 'return'
        ? mAddedWt
        : txForm.pay_via === 'cash'
        ? (txForm.tally_cash_to_metal && rate > 0 && cPaid > 0 ? Number((cPaid / rate).toFixed(3)) : 0)
        : parseFloat(txForm.metal_paid_wt) || 0;
    const explicitMetalAmt = parseFloat(txForm.metal_paid_amt) || 0;
    const mPaid =
      txForm.tx_type === 'return' || txForm.pay_via === 'cash'
        ? 0
        : explicitMetalAmt > 0
        ? explicitMetalAmt
        : rate > 0 && rawMetalPaidWt > 0
        ? Math.round(rawMetalPaidWt * rate)
        : 0;
    const mPaidWt = rawMetalPaidWt;
    const lAdded = txForm.tx_type === 'payment' ? 0 : parseFloat(txForm.labour_added) || 0;
    const lPaid = txForm.tx_type === 'return' ? 0 : parseFloat(txForm.labour_paid) || 0;
    const totalPaidNow = cPaid + mPaid;

    const pid = Number(txForm.party_id);
    const sum = pid ? partySummaries[pid] : undefined;
    const silver = isSilverMetal(txForm.metal_type);
    let oldBal = sum?.balance || 0;
    let oldMetalBal = sum ? (silver ? sum.silverBal : sum.goldBal) : 0;
    let oldLabourBal = sum?.labourBal || 0;

    // When editing an existing transaction, remove its prior impact before previewing the edited result
    if (editingTxId) {
      const orig = transactions.find(t => t.id === editingTxId);
      if (orig && orig.party_id === pid) {
        const origMeta = parsePaymentMeta(orig);
        const origPAmt = Number(orig.purchase_amount || 0);
        const origTotalPaid = orig.tx_type === 'return' ? 0 : origMeta.cash_paid_amt + origMeta.metal_paid_amt;
        oldBal -= orig.tx_type === 'return' ? -origPAmt : origPAmt - origTotalPaid;

        if (isSilverMetal(orig.metal_type) === silver) {
          const origMAdded = orig.tx_type === 'purchase' ? origMeta.purchase_metal_wt : 0;
          const origMPaid = orig.tx_type === 'return' ? origMeta.purchase_metal_wt : origMeta.metal_paid_wt;
          oldMetalBal = Number((oldMetalBal - (origMAdded - origMPaid)).toFixed(3));
        }

        const origLAdded = orig.tx_type === 'return' ? -origMeta.labour_added : origMeta.labour_added;
        const origLPaid = orig.tx_type === 'return' ? 0 : origMeta.labour_paid;
        oldLabourBal -= origLAdded - origLPaid;
      }
    }

    const newBal = oldBal + (txForm.tx_type === 'return' ? -pAmt : pAmt - totalPaidNow);
    const newMetalBal = Number(
      (oldMetalBal + (txForm.tx_type === 'purchase' ? mAddedWt : 0) - mPaidWt).toFixed(3)
    );
    const newLabourBal = oldLabourBal + (txForm.tx_type === 'return' ? -lAdded : lAdded) - lPaid;

    return {
      pAmt,
      mAddedWt,
      cPaid,
      mPaid,
      mPaidWt,
      lAdded,
      lPaid,
      totalPaidNow,
      oldBal,
      newBal,
      oldMetalBal,
      newMetalBal,
      oldLabourBal,
      newLabourBal
    };
  }, [txForm, partySummaries, editingTxId, transactions]);

  const handleSaveTx = async () => {
    if (!txForm.party_id) {
      toast({ title: 'Select Party', description: 'Please choose a party first (or add one).', variant: 'destructive' });
      return;
    }

    const { pAmt, mAddedWt, cPaid, mPaid, mPaidWt, lAdded, lPaid, totalPaidNow } = modalCalc;

    if (pAmt <= 0 && totalPaidNow <= 0 && mAddedWt <= 0 && mPaidWt <= 0 && lAdded <= 0 && lPaid <= 0) {
      toast({
        title: 'Entry Required',
        description: 'Enter Purchase/Cash Amount, Metal Weight (g), or Labour Amount (₹).',
        variant: 'destructive'
      });
      return;
    }

    const actualPayVia: 'cash' | 'metal' | 'both' | 'none' =
      cPaid > 0 && (mPaid > 0 || mPaidWt > 0)
        ? 'both'
        : mPaid > 0 || mPaidWt > 0
        ? 'metal'
        : cPaid > 0
        ? 'cash'
        : 'none';

    const modeParts: string[] = [];
    if (cPaid > 0) modeParts.push(txForm.cash_mode.toUpperCase());
    if (mPaid > 0 || mPaidWt > 0) modeParts.push(txForm.metal_type);
    if (lPaid > 0 && modeParts.length === 0) modeParts.push(`LABOUR (${txForm.cash_mode.toUpperCase()})`);
    const modeLabel = modeParts.length > 0 ? modeParts.join(' + ') : 'credit';

    const meta: PartyPaymentMeta = {
      cash_paid_amt: cPaid,
      metal_paid_amt: mPaid,
      metal_paid_wt: txForm.tx_type === 'return' ? 0 : mPaidWt,
      purchase_metal_wt: mAddedWt,
      labour_added: lAdded,
      labour_paid: lPaid,
      pay_via: actualPayVia,
      narration: txForm.notes.trim() || undefined
    };

    const autoDesc =
      txForm.description.trim() ||
      (lAdded > 0 && pAmt === 0 && mAddedWt === 0
        ? 'Labour Charges'
        : lPaid > 0 && totalPaidNow === 0 && mPaidWt === 0
        ? 'Paid Labour'
        : txForm.tx_type === 'purchase'
        ? `${txForm.metal_type} Purchase`
        : txForm.tx_type === 'payment'
        ? actualPayVia === 'metal'
          ? `Paid in ${txForm.metal_type}`
          : actualPayVia === 'both'
          ? `Paid in Cash + ${txForm.metal_type}`
          : `Paid in ${txForm.cash_mode.toUpperCase()}`
        : 'Purchase Return');

    setSaving(true);
    try {
      const payload = {
        party_id: Number(txForm.party_id),
        tx_date: txForm.tx_date,
        tx_type: txForm.tx_type,
        description: autoDesc,
        purchase_amount: pAmt,
        paid_amount: totalPaidNow,
        metal_weight: mPaidWt > 0 ? mPaidWt : mAddedWt,
        metal_type: txForm.metal_type,
        payment_method: modeLabel,
        reference_no: txForm.reference_no.trim() || null,
        notes: `${META_PREFIX}${JSON.stringify(meta)}`
      };

      if (editingTxId) {
        await updatePartyTransaction(editingTxId, payload);
        toast({ title: 'Entry Updated', description: 'Party ledger entry updated & balances recalculated.' });
      } else {
        await createPartyTransaction(payload);
        toast({
          title: 'Entry Recorded',
          description: `Cash Bal: ${formatCurrency(modalCalc.newBal)} • Metal Bal: ${modalCalc.newMetalBal.toFixed(3)}g • Labour Bal: ${formatCurrency(modalCalc.newLabourBal)}`
        });
      }
      setEditingTxId(null);
      setIsTxModalOpen(false);
      fetchAll();
    } catch (err: any) {
      toast({ title: 'Save Failed', description: err.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteTx = async (id: number) => {
    if (!canWrite) {
      toast({ title: 'Read-Only Access', description: 'Your role cannot delete party ledger entries.', variant: 'destructive' });
      return;
    }
    if (!window.confirm('Delete this ledger entry? Cash, Metal & Labour balances will recalculate automatically.')) return;
    try {
      await deletePartyTransaction(id);
      toast({ title: 'Entry Deleted', description: 'Balances recalculated.' });
      fetchAll();
    } catch (err: any) {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    }
  };

  const handleExport = () => {
    if (ledgerRows.length === 0) {
      toast({ title: 'No Records', description: 'No party ledger rows to export.', variant: 'destructive' });
      return;
    }
    const partyNameMap: Record<number, string> = {};
    parties.forEach(p => (partyNameMap[p.id] = p.name));
    exportToExcel(
      ledgerRows.map(r => ({
        Date: r.tx_date,
        Party: (r as any).parties?.name || partyNameMap[r.party_id] || '',
        Type: r.tx_type.toUpperCase(),
        Description: r.description || '',
        Metal: r.metal_type || 'Fine Gold',
        Purchased_INR: Number(r.purchase_amount || 0),
        Cash_Paid_INR: r.cashPaid,
        Metal_Paid_INR: r.metalPaid,
        Cash_Balance_INR: Number(r.running_balance || 0),
        Metal_Added_g: r.metalAddedWt,
        Metal_Paid_g: r.metalPaidWt,
        Metal_Balance_g: r.running_metal_balance,
        Labour_Added_INR: r.labourAdded,
        Labour_Paid_INR: r.labourPaid,
        Labour_Balance_INR: r.running_labour_balance,
        Mode: r.payment_method || '',
        Ref: r.reference_no || ''
      })),
      'Mayakka_Party_Ledger'
    );
    toast({ title: 'Exported', description: `${ledgerRows.length} party ledger entries exported.` });
  };

  const selectedPartyObj = selectedPartyId === 'ALL' ? null : parties.find(p => p.id === selectedPartyId) || null;
  const partyNameById = (id: number, fallback?: string) =>
    fallback || parties.find(p => p.id === id)?.name || 'Party';

  return (
    <div className="min-h-full lg:h-full flex flex-col bg-app-bg lg:overflow-hidden font-sans">
      {/* HEADER */}
      <div className="bg-white border-b border-app-border px-4 lg:px-8 py-4 flex flex-wrap justify-between items-center gap-3 shadow-sm shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-royal-900 text-gold-500 flex items-center justify-center shadow-md shrink-0">
            <Building2 size={20} />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-charcoal-900 tracking-tight leading-none">
              Party &amp; Supplier Ledger
            </h2>
            <p className="text-xs text-charcoal-500 font-medium mt-1">
              Track Cash Balance (₹), Metal Balance (g), and Labour Balance (₹) by Date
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
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setEditingParty(null);
                  setPartyForm(emptyPartyForm);
                  setIsPartyModalOpen(true);
                }}
              >
                <Plus size={15} /> Add Party
              </Button>
              <Button size="sm" onClick={() => openTxModal('purchase', undefined, 'cash')} className="btn-gold-gradient shadow-md">
                <Plus size={15} /> Record Purchase / Pay
              </Button>
            </>
          )}
        </div>
      </div>

      {/* KPI STRIP: 5 CLEAN CARDS — PURCHASED | CASH/METAL PAID | CASH BALANCE | METAL BALANCE (g) | LABOUR BALANCE (₹) */}
      <div className="px-4 lg:px-8 pt-4 pb-2 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 shrink-0">
        <Card className="!p-3.5 border-l-4 border-l-gold-500 flex items-center justify-between">
          <div className="min-w-0">
            <p className="text-[10px] font-bold text-charcoal-500 uppercase tracking-wider">Total Purchased</p>
            <h3 className="text-base sm:text-xl font-mono font-bold text-charcoal-900 mt-0.5 truncate">{formatCurrency(totals.purchased)}</h3>
            <p className="text-[10px] font-mono text-emerald-700 truncate">Paid: {formatCurrency(totals.totalPaid)}</p>
          </div>
          <div className="w-8 h-8 bg-gold-100 rounded-full flex items-center justify-center text-gold-700 shrink-0">
            <ArrowDownLeft size={16} />
          </div>
        </Card>

        <Card className="!p-3.5 border-l-4 border-l-emerald-600 flex items-center justify-between">
          <div className="min-w-0">
            <p className="text-[10px] font-bold text-charcoal-500 uppercase tracking-wider">Cash / Metal Paid</p>
            <h3 className="text-base sm:text-xl font-mono font-bold text-emerald-700 mt-0.5 truncate">{formatCurrency(totals.cashPaid)}</h3>
            <p className="text-[10px] font-mono text-amber-700 truncate">Metal ₹: {formatCurrency(totals.metalPaid)}</p>
          </div>
          <div className="w-8 h-8 bg-emerald-50 rounded-full flex items-center justify-center text-emerald-600 shrink-0">
            <ArrowUpRight size={16} />
          </div>
        </Card>

        <Card className="!p-3.5 border-l-4 border-l-rose-600 flex items-center justify-between">
          <div className="min-w-0">
            <p className="text-[10px] font-bold text-charcoal-500 uppercase tracking-wider">Cash Balance</p>
            <h3 className="text-base sm:text-xl font-mono font-bold text-rose-600 mt-0.5 truncate">{formatCurrency(totals.balance)}</h3>
            <p className="text-[10px] font-mono text-charcoal-500 truncate">Bill − Paid</p>
          </div>
          <div className="w-8 h-8 bg-rose-50 rounded-full flex items-center justify-center text-rose-600 shrink-0">
            <IndianRupee size={16} />
          </div>
        </Card>

        <Card className="!p-3.5 border-l-4 border-l-amber-600 flex items-center justify-between">
          <div className="min-w-0">
            <p className="text-[10px] font-bold text-charcoal-500 uppercase tracking-wider">Metal Balance (g)</p>
            <h3 className="text-base sm:text-lg font-mono font-bold text-amber-800 mt-0.5 truncate">
              Au: {totals.goldBal.toFixed(3)} g
            </h3>
            {Math.abs(totals.silverBal) > 0.0005 ? (
              <p className="text-[10px] font-mono font-bold text-slate-600 truncate">Ag: {totals.silverBal.toFixed(3)} g</p>
            ) : (
              <p className="text-[10px] font-mono text-charcoal-500 truncate">
                +{totals.goldAdded.toFixed(2)} / -{totals.goldPaid.toFixed(2)}g
              </p>
            )}
          </div>
          <div className="w-8 h-8 bg-amber-50 rounded-full flex items-center justify-center text-amber-700 shrink-0">
            <Scale size={16} />
          </div>
        </Card>

        <Card className="!p-3.5 border-l-4 border-l-indigo-600 flex items-center justify-between col-span-2 md:col-span-1">
          <div className="min-w-0">
            <p className="text-[10px] font-bold text-charcoal-500 uppercase tracking-wider">Labour Balance</p>
            <h3 className="text-base sm:text-xl font-mono font-bold text-indigo-700 mt-0.5 truncate">{formatCurrency(totals.labourBal)}</h3>
            <p className="text-[10px] font-mono text-charcoal-500 truncate">
              Add: {formatCurrency(totals.labourAdded)} • Paid: {formatCurrency(totals.labourPaid)}
            </p>
          </div>
          <div className="w-8 h-8 bg-indigo-50 rounded-full flex items-center justify-center text-indigo-700 shrink-0">
            <Wrench size={16} />
          </div>
        </Card>
      </div>

      {/* MAIN SPLIT: PARTY DIRECTORY (LEFT) + DATE-WISE LEDGER (RIGHT) */}
      <div className="flex-1 px-4 lg:px-8 py-3 pb-24 lg:pb-6 grid grid-cols-1 lg:grid-cols-12 gap-4 lg:overflow-hidden">
        {/* LEFT: PARTIES LIST */}
        <div className="lg:col-span-4 bg-white border border-app-border rounded-xl shadow-sm flex flex-col overflow-hidden max-h-[340px] lg:max-h-none">
          <div className="p-3 border-b border-app-border space-y-2 shrink-0 bg-app-card/50">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-royal-900">
                Parties ({parties.length})
              </span>
              {selectedPartyId !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setSelectedPartyId('ALL')}
                  className="text-[11px] font-bold text-gold-700 hover:underline cursor-pointer"
                >
                  Show All Parties
                </button>
              )}
            </div>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-charcoal-500" size={14} />
              <input
                type="text"
                placeholder="Search party name or phone..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-app-border rounded-lg focus:outline-none focus:border-gold-500"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-gray-100">
            <button
              type="button"
              onClick={() => setSelectedPartyId('ALL')}
              className={`w-full text-left px-4 py-3 flex items-center justify-between transition-colors cursor-pointer ${
                selectedPartyId === 'ALL' ? 'bg-gold-50/90 border-l-4 border-l-gold-500' : 'hover:bg-gray-50'
              }`}
            >
              <div>
                <p className="text-xs font-bold text-charcoal-900 uppercase">All Parties Combined</p>
                <p className="text-[11px] text-charcoal-500">{transactions.length} entries</p>
              </div>
              <ChevronRight size={15} className="text-gold-600" />
            </button>

            {filteredParties.length === 0 ? (
              <div className="p-8 text-center text-xs text-charcoal-500 italic">
                No parties added yet. Click "+ Add Party" to create your first supplier.
              </div>
            ) : (
              filteredParties.map(party => {
                const s = partySummaries[party.id] || {
                  purchased: 0,
                  cashPaid: 0,
                  metalPaid: 0,
                  totalPaid: 0,
                  balance: 0,
                  goldBal: 0,
                  silverBal: 0,
                  labourAdded: 0,
                  labourPaid: 0,
                  labourBal: 0,
                  txCount: 0
                };
                const active = selectedPartyId === party.id;
                return (
                  <div
                    key={party.id}
                    onClick={() => setSelectedPartyId(party.id)}
                    className={`px-4 py-3 cursor-pointer transition-colors flex items-center justify-between gap-2 ${
                      active ? 'bg-gold-50/90 border-l-4 border-l-gold-500' : 'hover:bg-gray-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-sm text-charcoal-900 truncate">{party.name}</p>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-charcoal-500 mt-0.5">
                        {party.phone && (
                          <span className="inline-flex items-center gap-1 font-mono">
                            <Phone size={10} /> {party.phone}
                          </span>
                        )}
                        {Math.abs(s.goldBal) > 0.0005 && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-mono font-bold text-[10px]">
                            Au: {s.goldBal.toFixed(3)}g
                          </span>
                        )}
                        {Math.abs(s.silverBal) > 0.0005 && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-300 text-slate-700 font-mono font-bold text-[10px]">
                            Ag: {s.silverBal.toFixed(3)}g
                          </span>
                        )}
                        {(s.labourAdded !== 0 || s.labourPaid !== 0) && (
                          <span className="px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-700 font-mono font-bold text-[10px]">
                            Lab: {formatCurrency(s.labourBal)}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p className={`font-mono font-bold text-xs ${s.balance > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                        {formatCurrency(s.balance)}
                      </p>
                      <span className="text-[9px] uppercase text-charcoal-400 font-bold">Cash Bal</span>
                      <div className="flex items-center justify-end gap-1 mt-0.5">
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            setSummaryParty(party);
                          }}
                          className="p-1 text-royal-800 hover:bg-royal-50 rounded cursor-pointer"
                          title="Party Summary & Bank Details"
                        >
                          <Eye size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            setEditingParty(party);
                            setPartyForm({
                              name: party.name,
                              phone: party.phone || '',
                              gstin: party.gstin || '',
                              address: party.address || '',
                              bank_holder_name: party.bank_holder_name || '',
                              bank_name: party.bank_name || '',
                              bank_account_no: party.bank_account_no || '',
                              bank_ifsc: party.bank_ifsc || '',
                              bank_branch: party.bank_branch || '',
                              notes: party.notes || ''
                            });
                            setIsPartyModalOpen(true);
                          }}
                          className="p-1 text-blue-600 hover:bg-blue-50 rounded cursor-pointer"
                          title="Edit Party"
                        >
                          <Edit2 size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            handleDeleteParty(party);
                          }}
                          className="p-1 text-rose-500 hover:bg-rose-50 rounded cursor-pointer"
                          title="Delete Party"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* RIGHT: DATE-WISE TRANSACTIONS LEDGER */}
        <div className="lg:col-span-8 bg-white border border-app-border rounded-xl shadow-sm flex flex-col overflow-hidden min-h-[380px]">
          <div className="p-3.5 border-b border-app-border flex flex-wrap items-center justify-between gap-2 bg-app-card/50 shrink-0">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-royal-900">
                {selectedPartyObj ? `${selectedPartyObj.name} — Running Ledger` : 'All Party Transactions (Date-Wise)'}
              </h3>
              {selectedPartyObj && (
                <div className="mt-0.5 space-y-0.5">
                  <p className="text-[11px] text-charcoal-600 font-mono">
                    Cash Bal: <strong className="text-rose-600">{formatCurrency(partySummaries[selectedPartyObj.id]?.balance || 0)}</strong>
                    {' • '}Metal Bal: <strong className="text-amber-700">{(partySummaries[selectedPartyObj.id]?.goldBal || 0).toFixed(3)}g Au</strong>
                    {Math.abs(partySummaries[selectedPartyObj.id]?.silverBal || 0) > 0.0005 && (
                      <> / <strong className="text-slate-700">{(partySummaries[selectedPartyObj.id]?.silverBal || 0).toFixed(3)}g Ag</strong></>
                    )}
                    {' • '}Labour Bal: <strong className="text-indigo-700">{formatCurrency(partySummaries[selectedPartyObj.id]?.labourBal || 0)}</strong>
                  </p>
                  {(selectedPartyObj.bank_account_no || selectedPartyObj.bank_name) && (
                    <p className="text-[10.5px] text-royal-800 font-mono flex items-center gap-1.5 flex-wrap">
                      <Landmark size={11} className="text-gold-600" />
                      <span><strong>{selectedPartyObj.bank_name || 'Bank'}</strong></span>
                      {selectedPartyObj.bank_account_no && <span>A/C: <strong>{selectedPartyObj.bank_account_no}</strong></span>}
                      {selectedPartyObj.bank_ifsc && <span>IFSC: <strong>{selectedPartyObj.bank_ifsc}</strong></span>}
                      <button
                        type="button"
                        onClick={() => setSummaryParty(selectedPartyObj)}
                        className="text-blue-700 underline font-sans font-bold cursor-pointer ml-1"
                      >
                        View Full Summary
                      </button>
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 bg-white border border-app-border rounded-lg px-2 py-1 text-xs">
                <Calendar size={12} className="text-gold-600" />
                <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} className="bg-transparent outline-none text-xs" />
                <span className="text-charcoal-500">-</span>
                <input type="date" value={toDate} onChange={e => setToDate(e.target.value)} className="bg-transparent outline-none text-xs" />
              </div>
              {selectedPartyObj && canWrite && (
                <Button size="sm" variant="secondary" onClick={() => openTxModal('payment', selectedPartyObj.id, 'cash')}>
                  Pay Party
                </Button>
              )}
            </div>
          </div>

          {/* DEDICATED SEPARATE SECTION TABS: ALL | CASH SECTION (₹) | METAL SECTION (g) */}
          <div className="px-3.5 py-2 border-b border-app-border bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1.5">
              {([
                { id: 'all', label: 'All Entries', icon: Building2 },
                { id: 'cash', label: 'Cash Section (₹)', icon: IndianRupee },
                { id: 'metal', label: 'Metal Section (g)', icon: Scale }
              ] as const).map(tab => {
                const TabIcon = tab.icon;
                const active = activeSection === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveSection(tab.id)}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer border ${
                      active
                        ? tab.id === 'cash'
                          ? 'bg-emerald-700 text-white border-emerald-700 shadow-sm'
                          : tab.id === 'metal'
                          ? 'bg-amber-600 text-white border-amber-600 shadow-sm'
                          : 'bg-royal-900 text-gold-400 border-royal-900 shadow-sm'
                        : 'bg-gray-50 text-charcoal-700 border-app-border hover:bg-gold-50'
                    }`}
                  >
                    <TabIcon size={13} />
                    {tab.label}
                  </button>
                );
              })}
            </div>
            <span className="text-[10.5px] font-mono text-charcoal-500">
              Showing {ledgerRows.length} {activeSection === 'all' ? 'total' : activeSection} record(s)
            </span>
          </div>

          {/* Mobile Card View (< md) */}
          <div className="md:hidden flex-1 overflow-y-auto p-3 space-y-2.5">
            {ledgerRows.length === 0 ? (
              <p className="text-center text-xs text-charcoal-500 py-12 italic">
                No transactions found. Click "Record Purchase / Pay" to add an entry.
              </p>
            ) : (
              ledgerRows.map(tx => (
                <div
                  key={tx.id}
                  onClick={() => setSummaryTx(tx)}
                  className="p-3.5 rounded-xl border border-app-border bg-app-bg/50 space-y-2 cursor-pointer active:bg-gold-50/40"
                >
                  <div className="flex justify-between items-start gap-2">
                    <div>
                      <span className="text-[10px] font-mono font-bold text-gold-700">{tx.tx_date}</span>
                      <p className="font-bold text-sm text-charcoal-900">{partyNameById(tx.party_id, (tx as any).parties?.name)}</p>
                      <p className="text-xs text-charcoal-500">{tx.description}</p>
                    </div>
                    {canWrite && (
                      <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                        <button type="button" onClick={() => openEditTxModal(tx)} className="text-blue-600 p-1">
                          <Edit2 size={14} />
                        </button>
                        <button type="button" onClick={() => handleDeleteTx(tx.id)} className="text-rose-500 p-1">
                          <Trash2 size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-app-border text-[11px] font-mono">
                    <div>
                      <span className="block text-[9px] uppercase text-charcoal-500 font-sans">Cash Bal</span>
                      <span className="font-bold text-rose-600">{formatCurrency(tx.running_balance)}</span>
                    </div>
                    <div>
                      <span className="block text-[9px] uppercase text-charcoal-500 font-sans">Metal Bal</span>
                      <span className="font-bold text-amber-800">{tx.running_metal_balance.toFixed(3)} g</span>
                    </div>
                    <div className="text-right">
                      <span className="block text-[9px] uppercase text-charcoal-500 font-sans">Labour Bal</span>
                      <span className="font-bold text-indigo-700">{formatCurrency(tx.running_labour_balance)}</span>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Desktop / Tablet Table View (md+) */}
          <div className="hidden md:block flex-1 overflow-auto">
            <table className="w-full min-w-[960px] text-left text-xs">
              <thead className="bg-gray-50 border-b border-gray-200 text-charcoal-700 font-bold uppercase text-[10px] tracking-wider sticky top-0 z-10">
                <tr>
                  <th className="py-3 px-3">Date</th>
                  <th className="py-3 px-3">Party</th>
                  <th className="py-3 px-3">Details / Mode</th>
                  <th className="py-3 px-3 text-right">Purchased / Paid (₹)</th>
                  <th className="py-3 px-3 text-right">Cash Bal (₹)</th>
                  <th className="py-3 px-3 text-right">Metal Add / Paid (g)</th>
                  <th className="py-3 px-3 text-right">Metal Bal (g)</th>
                  <th className="py-3 px-3 text-right">Labour Add / Paid</th>
                  <th className="py-3 px-3 text-right">Labour Bal (₹)</th>
                  <th className="py-3 px-3 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {ledgerRows.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-16 text-center text-charcoal-500 italic">
                      No transactions recorded yet. Click "Record Purchase / Pay" above to log your first entry.
                    </td>
                  </tr>
                ) : (
                  ledgerRows.map(tx => (
                    <tr
                      key={tx.id}
                      onClick={() => setSummaryTx(tx)}
                      className="hover:bg-gold-50/25 transition-colors cursor-pointer"
                    >
                      <td className="py-3 px-3 font-mono text-charcoal-700 whitespace-nowrap">{tx.tx_date}</td>
                      <td className="py-3 px-3 font-bold text-charcoal-900">
                        {partyNameById(tx.party_id, (tx as any).parties?.name)}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-block text-[9px] font-bold uppercase px-1.5 py-0.5 rounded mr-1.5 ${
                            tx.tx_type === 'purchase'
                              ? 'bg-amber-50 text-amber-800 border border-amber-200'
                              : tx.tx_type === 'payment'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-blue-50 text-blue-700 border border-blue-200'
                          }`}
                        >
                          {tx.tx_type}
                        </span>
                        <span className="text-charcoal-800 font-medium">{tx.description}</span>
                        <span className="block text-[10px] text-charcoal-500 uppercase mt-0.5">
                          Mode: {tx.payment_method || 'Cash'}
                          {tx.reference_no ? ` • Ref: ${tx.reference_no}` : ''}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono whitespace-nowrap">
                        {Number(tx.purchase_amount || 0) > 0 && (
                          <div className="font-bold text-charcoal-900">+{formatCurrency(tx.purchase_amount)}</div>
                        )}
                        {tx.cashPaid > 0 && (
                          <div className="font-bold text-emerald-700">-{formatCurrency(tx.cashPaid)} Cash</div>
                        )}
                        {tx.metalPaid > 0 && (
                          <div className="font-bold text-amber-700">-{formatCurrency(tx.metalPaid)} Metal</div>
                        )}
                        {!tx.purchase_amount && tx.cashPaid === 0 && tx.metalPaid === 0 && <span className="text-gray-400">-</span>}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold text-rose-600 whitespace-nowrap">
                        {formatCurrency(tx.running_balance)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono whitespace-nowrap">
                        {tx.metalAddedWt > 0 && <div className="font-bold text-charcoal-900">+{tx.metalAddedWt.toFixed(3)}g</div>}
                        {tx.metalPaidWt > 0 && <div className="font-bold text-emerald-700">-{tx.metalPaidWt.toFixed(3)}g</div>}
                        {tx.metalAddedWt === 0 && tx.metalPaidWt === 0 && <span className="text-gray-400">-</span>}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold text-amber-800 whitespace-nowrap">
                        {tx.running_metal_balance.toFixed(3)}g
                      </td>
                      <td className="py-3 px-3 text-right font-mono whitespace-nowrap">
                        {tx.labourAdded !== 0 && (
                          <div className="font-bold text-indigo-900">
                            {tx.labourAdded > 0 ? '+' : ''}{formatCurrency(tx.labourAdded)}
                          </div>
                        )}
                        {tx.labourPaid > 0 && (
                          <div className="font-bold text-emerald-700">-{formatCurrency(tx.labourPaid)} Paid</div>
                        )}
                        {tx.labourAdded === 0 && tx.labourPaid === 0 && <span className="text-gray-400">-</span>}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold text-indigo-700 whitespace-nowrap">
                        {formatCurrency(tx.running_labour_balance)}
                      </td>
                      <td className="py-3 px-3 text-center" onClick={e => e.stopPropagation()}>
                        <div className="flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() => setSummaryTx(tx)}
                            className="p-1 text-royal-800 hover:bg-royal-50 rounded cursor-pointer"
                            title="View Summary"
                          >
                            <Eye size={13} />
                          </button>
                          {canWrite && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditTxModal(tx)}
                                className="p-1 text-blue-600 hover:bg-blue-50 rounded cursor-pointer"
                                title="Edit Entry"
                              >
                                <Edit2 size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteTx(tx.id)}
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
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* ADD / EDIT PARTY MODAL (WITH BANK DETAILS) */}
      {isPartyModalOpen && (
        <div className="fixed inset-0 z-50 bg-charcoal-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-lg max-h-[92vh] rounded-xl shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="bg-royal-900 text-white px-5 py-4 flex justify-between items-center shrink-0">
              <h3 className="font-bold text-sm uppercase tracking-wider">
                {editingParty ? 'Edit Party / Supplier' : 'Add New Party / Supplier'}
              </h3>
              <button onClick={() => setIsPartyModalOpen(false)} className="text-gray-300 hover:text-white cursor-pointer">
                <X size={20} />
              </button>
            </div>
            <div className="p-5 space-y-3.5 overflow-y-auto">
              <Input label="Party Name *" placeholder="e.g. Sri Ganesh Bullion" value={partyForm.name} onChange={e => setPartyForm({ ...partyForm, name: e.target.value })} />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input label="Phone" placeholder="Mobile number" value={partyForm.phone} onChange={e => setPartyForm({ ...partyForm, phone: e.target.value })} />
                <Input label="GSTIN (Optional)" isMonospaced placeholder="29AAAAA0000A1Z5" value={partyForm.gstin} onChange={e => setPartyForm({ ...partyForm, gstin: e.target.value.toUpperCase() })} />
              </div>
              <Input label="Address" placeholder="City / Market address" value={partyForm.address} onChange={e => setPartyForm({ ...partyForm, address: e.target.value })} />

              {/* BANK DETAILS SECTION (#3) */}
              <div className="p-3.5 rounded-xl bg-royal-50/70 border border-royal-700/20 space-y-2.5">
                <p className="text-[10.5px] font-bold uppercase tracking-wider text-royal-900 flex items-center gap-1.5">
                  <Landmark size={13} className="text-gold-600" /> Party Bank Details (RTGS / NEFT / UPI)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <Input
                    label="Account Holder Name"
                    placeholder="e.g. Sri Ganesh Bullion Pvt Ltd"
                    value={partyForm.bank_holder_name}
                    onChange={e => setPartyForm({ ...partyForm, bank_holder_name: e.target.value })}
                  />
                  <Input
                    label="Bank Name"
                    placeholder="e.g. HDFC Bank / SBI"
                    value={partyForm.bank_name}
                    onChange={e => setPartyForm({ ...partyForm, bank_name: e.target.value })}
                  />
                  <Input
                    label="Account Number"
                    isMonospaced
                    placeholder="e.g. 50200012345678"
                    value={partyForm.bank_account_no}
                    onChange={e => setPartyForm({ ...partyForm, bank_account_no: e.target.value })}
                  />
                  <Input
                    label="IFSC Code"
                    isMonospaced
                    placeholder="e.g. HDFC0001234"
                    value={partyForm.bank_ifsc}
                    onChange={e => setPartyForm({ ...partyForm, bank_ifsc: e.target.value.toUpperCase() })}
                  />
                </div>
                <Input
                  label="Branch Name"
                  placeholder="e.g. Avenue Road, Bengaluru"
                  value={partyForm.bank_branch}
                  onChange={e => setPartyForm({ ...partyForm, bank_branch: e.target.value })}
                />
              </div>

              <Input label="Notes" placeholder="Settlement terms or remarks" value={partyForm.notes} onChange={e => setPartyForm({ ...partyForm, notes: e.target.value })} />
            </div>
            <div className="p-4 bg-gray-50 border-t border-app-border flex justify-end gap-2 shrink-0">
              <Button variant="outline" size="sm" onClick={() => setIsPartyModalOpen(false)}>Cancel</Button>
              <Button size="sm" onClick={handleSaveParty} disabled={saving} className="btn-gold-gradient">
                <Save size={14} /> {saving ? 'Saving...' : 'Save Party'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* CLICK-TO-VIEW PARTY SUMMARY & BANK DETAILS MODAL */}
      {summaryParty && (() => {
        const s = partySummaries[summaryParty.id] || {
          purchased: 0, cashPaid: 0, metalPaid: 0, totalPaid: 0, balance: 0,
          goldAdded: 0, goldPaid: 0, goldBal: 0, silverAdded: 0, silverPaid: 0, silverBal: 0,
          labourAdded: 0, labourPaid: 0, labourBal: 0, txCount: 0
        };
        return (
          <div className="fixed inset-0 z-50 bg-charcoal-900/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
            <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
              <div className="bg-royal-900 text-white px-5 py-4 flex justify-between items-center">
                <div>
                  <h3 className="font-bold text-base text-white">{summaryParty.name}</h3>
                  <p className="text-xs text-gold-400">{summaryParty.phone || 'No Phone'} {summaryParty.gstin ? `• GSTIN: ${summaryParty.gstin}` : ''}</p>
                </div>
                <button onClick={() => setSummaryParty(null)} className="text-gray-300 hover:text-white cursor-pointer">
                  <X size={20} />
                </button>
              </div>
              <div className="p-5 space-y-4 text-xs">
                <div className="grid grid-cols-3 gap-2.5 text-center font-mono">
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
                    <span className="block text-[9.5px] font-sans uppercase font-bold text-rose-700">Cash Balance</span>
                    <strong className="text-sm text-rose-700">{formatCurrency(s.balance)}</strong>
                  </div>
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
                    <span className="block text-[9.5px] font-sans uppercase font-bold text-amber-800">Metal Balance</span>
                    <strong className="text-sm text-amber-900">{s.goldBal.toFixed(3)} g Au</strong>
                    {Math.abs(s.silverBal) > 0.0005 && <span className="block text-[10px]">{s.silverBal.toFixed(3)} g Ag</span>}
                  </div>
                  <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200">
                    <span className="block text-[9.5px] font-sans uppercase font-bold text-indigo-800">Labour Balance</span>
                    <strong className="text-sm text-indigo-800">{formatCurrency(s.labourBal)}</strong>
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-royal-50 border border-royal-700/20 space-y-1.5">
                  <p className="font-bold uppercase text-[10px] tracking-wider text-royal-900 flex items-center gap-1.5">
                    <Landmark size={13} className="text-gold-600" /> Bank Details
                  </p>
                  {summaryParty.bank_account_no || summaryParty.bank_name ? (
                    <div className="grid grid-cols-2 gap-1.5">
                      <div><span className="text-charcoal-500">A/c Holder:</span> <strong>{summaryParty.bank_holder_name || summaryParty.name}</strong></div>
                      <div><span className="text-charcoal-500">Bank:</span> <strong>{summaryParty.bank_name || '—'}</strong></div>
                      <div><span className="text-charcoal-500">Account No:</span> <strong className="font-mono">{summaryParty.bank_account_no || '—'}</strong></div>
                      <div><span className="text-charcoal-500">IFSC:</span> <strong className="font-mono">{summaryParty.bank_ifsc || '—'}</strong></div>
                      <div className="col-span-2"><span className="text-charcoal-500">Branch:</span> <strong>{summaryParty.bank_branch || '—'}</strong></div>
                    </div>
                  ) : (
                    <p className="text-charcoal-500 italic">No bank details saved yet. Click Edit to add Bank A/c &amp; IFSC.</p>
                  )}
                </div>

                <div className="p-3 rounded-xl bg-gray-50 border border-gray-200 space-y-1">
                  <div><span className="text-charcoal-500">Address:</span> <strong>{summaryParty.address || '—'}</strong></div>
                  <div><span className="text-charcoal-500">Total Purchased:</span> <strong className="font-mono">{formatCurrency(s.purchased)}</strong> • <span className="text-charcoal-500">Paid:</span> <strong className="font-mono text-emerald-700">{formatCurrency(s.totalPaid)}</strong> ({s.txCount} entries)</div>
                  {summaryParty.notes && <div><span className="text-charcoal-500">Notes:</span> <strong>{summaryParty.notes}</strong></div>}
                </div>
              </div>
              <div className="p-4 bg-gray-50 border-t border-app-border flex justify-between items-center">
                {canWrite && (
                  <Button size="sm" onClick={() => { const id = summaryParty.id; setSummaryParty(null); openTxModal('payment', id, 'cash'); }} className="btn-gold-gradient">
                    Pay Party
                  </Button>
                )}
                <div className="flex gap-2 ml-auto">
                  {canWrite && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const p = summaryParty;
                        setSummaryParty(null);
                        setEditingParty(p);
                        setPartyForm({
                          name: p.name,
                          phone: p.phone || '',
                          gstin: p.gstin || '',
                          address: p.address || '',
                          bank_holder_name: p.bank_holder_name || '',
                          bank_name: p.bank_name || '',
                          bank_account_no: p.bank_account_no || '',
                          bank_ifsc: p.bank_ifsc || '',
                          bank_branch: p.bank_branch || '',
                          notes: p.notes || ''
                        });
                        setIsPartyModalOpen(true);
                      }}
                    >
                      <Edit2 size={13} /> Edit Party / Bank
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => setSummaryParty(null)}>Close</Button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* CLICK-TO-VIEW TRANSACTION SUMMARY MODAL */}
      {summaryTx && (
        <div className="fixed inset-0 z-50 bg-charcoal-900/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="bg-royal-900 text-white px-5 py-4 flex justify-between items-center">
              <div>
                <span className="text-[10px] font-mono uppercase text-gold-400">{summaryTx.tx_date} • {summaryTx.tx_type}</span>
                <h3 className="font-bold text-sm text-white">{partyNameById(summaryTx.party_id, summaryTx.parties?.name)}</h3>
              </div>
              <button onClick={() => setSummaryTx(null)} className="text-gray-300 hover:text-white cursor-pointer">
                <X size={19} />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="p-3 rounded-xl bg-gray-50 border border-gray-200 space-y-1.5">
                <div><span className="text-charcoal-500">Description:</span> <strong>{summaryTx.description || '—'}</strong></div>
                <div><span className="text-charcoal-500">Mode / Ref:</span> <strong>{summaryTx.payment_method || 'Cash'}</strong> {summaryTx.reference_no ? `• Ref: ${summaryTx.reference_no}` : ''}</div>
                <div><span className="text-charcoal-500">Metal Type:</span> <strong>{summaryTx.metal_type || 'Fine Gold'}</strong></div>
              </div>
              <div className="grid grid-cols-2 gap-2 font-mono">
                <div className="p-2.5 rounded-lg bg-gold-50 border border-gold-200">
                  <span className="block text-[9px] font-sans uppercase text-charcoal-500">Purchase / Cash Paid</span>
                  <strong>+{formatCurrency(summaryTx.purchase_amount)} / -{formatCurrency(summaryTx.cashPaid)}</strong>
                </div>
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200">
                  <span className="block text-[9px] font-sans uppercase text-charcoal-500">Running Cash Bal</span>
                  <strong className="text-rose-700">{formatCurrency(summaryTx.running_balance)}</strong>
                </div>
                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200">
                  <span className="block text-[9px] font-sans uppercase text-charcoal-500">Metal Add / Paid</span>
                  <strong>+{summaryTx.metalAddedWt.toFixed(3)}g / -{summaryTx.metalPaidWt.toFixed(3)}g</strong>
                </div>
                <div className="p-2.5 rounded-lg bg-indigo-50 border border-indigo-200">
                  <span className="block text-[9px] font-sans uppercase text-charcoal-500">Labour Add / Paid</span>
                  <strong>+{formatCurrency(summaryTx.labourAdded)} / -{formatCurrency(summaryTx.labourPaid)}</strong>
                </div>
              </div>
            </div>
            <div className="p-4 bg-gray-50 border-t border-app-border flex justify-between items-center">
              {canWrite && (
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => { const t = summaryTx; setSummaryTx(null); openEditTxModal(t); }}>
                    <Edit2 size={13} /> Edit
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => { const id = summaryTx.id; setSummaryTx(null); handleDeleteTx(id); }}>
                    <Trash2 size={13} /> Delete
                  </Button>
                </div>
              )}
              <Button size="sm" variant="outline" onClick={() => setSummaryTx(null)} className="ml-auto">Close</Button>
            </div>
          </div>
        </div>
      )}

      {/* RECORD PARTY TRANSACTION MODAL: CASH + METAL ADDED/PAID + LABOUR ADDED/PAID */}
      {isTxModalOpen && (
        <div className="fixed inset-0 z-50 bg-charcoal-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white w-full max-w-xl max-h-[93vh] rounded-xl shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="bg-royal-900 text-white px-5 py-4 flex justify-between items-center shrink-0">
              <h3 className="font-bold text-sm uppercase tracking-wider">
                {editingTxId ? 'Edit Party Transaction' : 'Record Party Transaction'}
              </h3>
              <button onClick={() => { setIsTxModalOpen(false); setEditingTxId(null); }} className="text-gray-300 hover:text-white cursor-pointer">
                <X size={20} />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Select
                  label="Select Party *"
                  value={txForm.party_id}
                  onChange={e => setTxForm({ ...txForm, party_id: e.target.value })}
                  options={[
                    { value: '', label: '-- Choose Party --' },
                    ...parties.map(p => ({ value: String(p.id), label: p.name }))
                  ]}
                />
                <Input
                  label="Date *"
                  type="date"
                  value={txForm.tx_date}
                  onChange={e => setTxForm({ ...txForm, tx_date: e.target.value })}
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                {(['purchase', 'payment', 'return'] as const).map(t => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTxForm({ ...txForm, tx_type: t })}
                    className={`py-2 rounded-lg text-xs font-bold uppercase border cursor-pointer transition-all ${
                      txForm.tx_type === t
                        ? 'bg-royal-900 text-gold-500 border-royal-900'
                        : 'bg-white text-charcoal-700 border-app-border'
                    }`}
                  >
                    {t === 'purchase' ? 'Buy + Pay' : t === 'payment' ? 'Payment Only' : 'Return'}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <Input
                    label="Description"
                    placeholder="e.g. 22K Gold Ornaments / Fine Silver Payal"
                    value={txForm.description}
                    onChange={e => setTxForm({ ...txForm, description: e.target.value })}
                  />
                </div>
                <Select
                  label="Metal Type"
                  value={txForm.metal_type}
                  onChange={e => setTxForm({ ...txForm, metal_type: e.target.value })}
                  options={[
                    { value: 'Fine Gold', label: 'Fine Gold (999)' },
                    { value: 'Fine Silver', label: 'Fine Silver (999)' },
                    { value: 'Gold 22K', label: 'Gold 22K' },
                    { value: 'Silver', label: 'Silver' }
                  ]}
                />
              </div>

              {/* 1. PURCHASE & METAL ADDED SECTION */}
              {txForm.tx_type !== 'payment' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl bg-gold-50/60 border border-gold-500/30">
                  <Input
                    label={txForm.tx_type === 'return' ? 'Return Cash Amount (₹)' : 'Purchase Bill Amount (₹)'}
                    type="number"
                    isMonospaced
                    placeholder="e.g. 300000"
                    value={txForm.purchase_amount}
                    onChange={e => setTxForm({ ...txForm, purchase_amount: e.target.value })}
                  />
                  <Input
                    label={txForm.tx_type === 'return' ? 'Metal Returned (g)' : `Metal Added (${txForm.metal_type} g)`}
                    type="number"
                    step="0.001"
                    isMonospaced
                    placeholder="e.g. 50.000"
                    value={txForm.purchase_metal_wt}
                    onChange={e => setTxForm({ ...txForm, purchase_metal_wt: e.target.value })}
                  />
                </div>
              )}

              {/* 2. PAYMENT SECTION: CASH / UPI OR FINE METAL OR BOTH */}
              {txForm.tx_type !== 'return' && (
                <div className="p-3.5 rounded-xl bg-emerald-50/50 border border-emerald-200 space-y-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-emerald-900 mb-1.5">
                      Payment Given Via (Cash / Metal)
                    </label>
                    <div className="grid grid-cols-3 gap-1.5">
                      {([
                        { id: 'cash', label: 'Cash / UPI' },
                        { id: 'metal', label: 'Fine Metal' },
                        { id: 'both', label: 'Cash + Metal' }
                      ] as const).map(opt => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setTxForm({ ...txForm, pay_via: opt.id })}
                          className={`py-2 px-2 rounded-lg text-[11px] font-bold uppercase border cursor-pointer transition-all ${
                            txForm.pay_via === opt.id
                              ? opt.id === 'metal'
                                ? 'bg-amber-600 text-white border-amber-700'
                                : 'bg-emerald-700 text-white border-emerald-800'
                              : 'bg-white text-charcoal-700 border-emerald-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* CASH / UPI INPUTS */}
                  {(txForm.pay_via === 'cash' || txForm.pay_via === 'both') && (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <Input
                          label="Paid in Cash / UPI (₹)"
                          type="number"
                          isMonospaced
                          placeholder="e.g. 100000"
                          value={txForm.cash_paid_amt}
                          onChange={e => setTxForm({ ...txForm, cash_paid_amt: e.target.value })}
                        />
                        <Select
                          label="Cash Mode"
                          value={txForm.cash_mode}
                          onChange={e => setTxForm({ ...txForm, cash_mode: e.target.value })}
                          options={[
                            { value: 'cash', label: 'Cash' },
                            { value: 'upi', label: 'UPI' },
                            { value: 'bank_transfer', label: 'RTGS / Bank' },
                            { value: 'cheque', label: 'Cheque' }
                          ]}
                        />
                      </div>
                      {txForm.pay_via === 'cash' && (
                        <div className="p-2.5 rounded-lg bg-white border border-emerald-200 space-y-2">
                          <label className="flex items-center gap-2 text-[11px] font-bold text-emerald-900 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={txForm.tally_cash_to_metal}
                              onChange={e => setTxForm({ ...txForm, tally_cash_to_metal: e.target.checked })}
                              className="rounded border-emerald-400"
                            />
                            Also Tally this Cash Payment against Metal Balance (using Rate/g)
                          </label>
                          {txForm.tally_cash_to_metal && (
                            <div className="grid grid-cols-2 gap-2 items-end">
                              <Input
                                label="Metal Rate (₹ / g)"
                                type="number"
                                isMonospaced
                                placeholder="e.g. 7800"
                                value={txForm.rate_per_gram}
                                onChange={e => setTxForm({ ...txForm, rate_per_gram: e.target.value })}
                              />
                              <div className="p-2 rounded bg-amber-50 border border-amber-200 text-xs font-mono">
                                <span className="block text-[9px] uppercase text-amber-800 font-sans font-bold">Auto Metal Tallied</span>
                                <strong className="text-amber-900">{modalCalc.mPaidWt.toFixed(3)} g</strong>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* FINE METAL PAID INPUTS WITH AUTO RATE TALLY (WEIGHT × RATE = CASH VALUE ₹) */}
                  {(txForm.pay_via === 'metal' || txForm.pay_via === 'both') && (
                    <div className="space-y-2 pt-1">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <Input
                          label={`Metal Given (${txForm.metal_type} g)`}
                          type="number"
                          step="0.001"
                          isMonospaced
                          placeholder="e.g. 20.000"
                          value={txForm.metal_paid_wt}
                          onChange={e => setTxForm({ ...txForm, metal_paid_wt: e.target.value })}
                        />
                        <Input
                          label="Rate / Gram (₹/g) Tally"
                          type="number"
                          isMonospaced
                          placeholder="e.g. 7850"
                          value={txForm.rate_per_gram}
                          onChange={e => {
                            const r = parseFloat(e.target.value) || 0;
                            const w = parseFloat(txForm.metal_paid_wt) || 0;
                            setTxForm({
                              ...txForm,
                              rate_per_gram: e.target.value,
                              metal_paid_amt: r > 0 && w > 0 ? String(Math.round(r * w)) : txForm.metal_paid_amt
                            });
                          }}
                        />
                        <Input
                          label="Cash Equivalent (₹)"
                          type="number"
                          isMonospaced
                          placeholder="Auto: Wt × Rate"
                          value={txForm.metal_paid_amt}
                          onChange={e => setTxForm({ ...txForm, metal_paid_amt: e.target.value })}
                        />
                      </div>
                      <p className="text-[10px] text-amber-900 bg-amber-50 border border-amber-200 rounded px-2.5 py-1">
                        <strong>Cash ↔ Metal Tally:</strong> Enter Metal Weight + Rate/g to automatically deduct the Cash Value (<strong>{formatCurrency(modalCalc.mPaid)}</strong>) from Cash Balance while updating Metal Balance!
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* 3. DEDICATED LABOUR SECTION: ADD LABOUR & PAID LABOUR */}
              <div className="p-3.5 rounded-xl bg-indigo-50/60 border border-indigo-200 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-indigo-900 flex items-center gap-1.5">
                    <Wrench size={13} /> Labour Section (Add Labour &amp; Paid Labour)
                  </span>
                  <span className="text-[10.5px] font-mono font-bold text-indigo-700">
                    Labour Bal: {formatCurrency(modalCalc.newLabourBal)}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {txForm.tx_type !== 'payment' && (
                    <Input
                      label={txForm.tx_type === 'return' ? 'Return Labour (₹)' : 'Add Labour Charges (₹)'}
                      type="number"
                      isMonospaced
                      placeholder="e.g. 5000"
                      value={txForm.labour_added}
                      onChange={e => setTxForm({ ...txForm, labour_added: e.target.value })}
                    />
                  )}
                  {txForm.tx_type !== 'return' && (
                    <Input
                      label="Paid Labour (₹)"
                      type="number"
                      isMonospaced
                      placeholder="e.g. 2000"
                      value={txForm.labour_paid}
                      onChange={e => setTxForm({ ...txForm, labour_paid: e.target.value })}
                    />
                  )}
                </div>
              </div>

              <Input
                label="Invoice / Ref No (Optional)"
                placeholder="Bill # or UTR number"
                value={txForm.reference_no}
                onChange={e => setTxForm({ ...txForm, reference_no: e.target.value })}
              />

              {/* LIVE 3-BALANCE PREVIEW: CASH BAL | METAL BAL (g) | LABOUR BAL (₹) */}
              <div className="p-3.5 rounded-xl bg-royal-900 text-white grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono">
                <div className="space-y-0.5">
                  <span className="block text-[9.5px] font-sans uppercase tracking-wider text-stone-300">Cash Balance</span>
                  <span className="block text-[10px] text-stone-400">Old: {formatCurrency(modalCalc.oldBal)}</span>
                  <span className="block text-sm font-bold text-gold-400">New: {formatCurrency(modalCalc.newBal)}</span>
                </div>
                <div className="space-y-0.5 sm:border-l sm:border-white/15 sm:pl-3">
                  <span className="block text-[9.5px] font-sans uppercase tracking-wider text-amber-300">
                    Metal Balance ({isSilverMetal(txForm.metal_type) ? 'Ag' : 'Au'})
                  </span>
                  <span className="block text-[10px] text-stone-400">Old: {modalCalc.oldMetalBal.toFixed(3)} g</span>
                  <span className="block text-sm font-bold text-amber-300">New: {modalCalc.newMetalBal.toFixed(3)} g</span>
                </div>
                <div className="space-y-0.5 sm:border-l sm:border-white/15 sm:pl-3">
                  <span className="block text-[9.5px] font-sans uppercase tracking-wider text-indigo-300">Labour Balance</span>
                  <span className="block text-[10px] text-stone-400">Old: {formatCurrency(modalCalc.oldLabourBal)}</span>
                  <span className="block text-sm font-bold text-indigo-300">New: {formatCurrency(modalCalc.newLabourBal)}</span>
                </div>
              </div>
            </div>

            <div className="p-4 bg-gray-50 border-t border-app-border flex justify-end gap-2 shrink-0">
              <Button variant="outline" size="sm" onClick={() => setIsTxModalOpen(false)}>Cancel</Button>
              <Button size="sm" onClick={handleSaveTx} disabled={saving} className="btn-gold-gradient">
                <Save size={14} /> {saving ? 'Saving...' : 'Save Ledger Entry'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
