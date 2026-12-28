'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  FileCheck2,
  Download,
  RefreshCw,
  FileSpreadsheet,
  Calendar,
  Printer,
  ShieldCheck,
  Receipt,
  Coins,
  Building2,
  Package,
  Landmark,
  CheckSquare,
  Trash2
} from 'lucide-react';
import { Button, Card, toast } from '../components/UIComponents';
import { exportToExcel, exportMultiSheetExcel } from '../components/exportUtils';
import { supabase } from '../supabaseClient';
import {
  getExchanges,
  getInventoryItems,
  getPartyTransactions,
  getCustomerWalletTransactions,
  getAdvanceBookings,
  getExpenses,
  getGirviLoans,
  deleteBill,
  deleteExchange,
  deletePartyTransaction,
  deleteExpense,
  deleteInventoryItem,
  deleteGirviLoan
} from '../db';
import { useAppSettings } from '../utils/appSettings';
import { usePermissions } from '../utils/permissions';
import { calculateLoanMonthlySummary, formatDateDDMMYYYY } from '../utils/girviCalc';
import { useAutoRefresh } from '../hooks/useAutoRefresh';

const formatCurrency = (n: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n || 0);

type SheetKey =
  | 'summary'
  | 'gstr1'
  | 'hsn'
  | 'urd'
  | 'parties'
  | 'advances'
  | 'expenses'
  | 'stock'
  | 'girvi';

const ALL_SHEETS: { key: SheetKey; label: string }[] = [
  { key: 'summary', label: 'Executive Summary' },
  { key: 'gstr1', label: 'GSTR-1 Sales Bills' },
  { key: 'hsn', label: 'HSN Summary' },
  { key: 'urd', label: 'URD Old Gold' },
  { key: 'parties', label: 'Party Ledger' },
  { key: 'advances', label: 'Advances & Savings' },
  { key: 'expenses', label: 'Shop Expenses' },
  { key: 'stock', label: 'Closing Stock' },
  { key: 'girvi', label: 'Girvi (Pledge & Release)' }
];

export const AuditorExport: React.FC = () => {
  const { settings } = useAppSettings();
  const { canExportData, canEditBills, canWrite } = usePermissions();
  const canDeleteRecords = canEditBills || canWrite;
  const hideNonGst = !!settings.hide_nongst;

  const [loading, setLoading] = useState(true);
  const [scope, setScope] = useState<'gst_only' | 'complete'>('gst_only');
  const [activeTab, setActiveTab] = useState<'gstr1' | 'hsn' | 'urd' | 'parties' | 'expenses' | 'stock' | 'girvi'>('gstr1');

  // Checkboxes for choosing which modules to export (#9)
  const [selectedSheets, setSelectedSheets] = useState<Record<SheetKey, boolean>>({
    summary: true,
    gstr1: true,
    hsn: true,
    urd: true,
    parties: true,
    advances: true,
    expenses: true,
    stock: true,
    girvi: true
  });

  // Particular Girvi selection checkboxes (#10)
  const [selectedGirviIds, setSelectedGirviIds] = useState<number[]>([]);

  // Default: Current Financial Year (Apr 1 - Today)
  const now = new Date();
  const fyStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  const [fromDate, setFromDate] = useState(`${fyStartYear}-04-01`);
  const [toDate, setToDate] = useState(now.toISOString().split('T')[0]);

  const [bills, setBills] = useState<any[]>([]);
  const [billItems, setBillItems] = useState<any[]>([]);
  const [exchanges, setExchanges] = useState<any[]>([]);
  const [partyTx, setPartyTx] = useState<any[]>([]);
  const [walletTx, setWalletTx] = useState<any[]>([]);
  const [bookings, setBookings] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [inventory, setInventory] = useState<any[]>([]);
  const [girviLoans, setGirviLoans] = useState<any[]>([]);

  useEffect(() => {
    if (hideNonGst) setScope('gst_only');
  }, [hideNonGst]);

  const fetchAll = async () => {
    setLoading(true);
    try {
      const [bRes, biRes, uRes, pRes, wRes, bkRes, eRes, invRes, gRes] = await Promise.allSettled([
        supabase.from('bills').select('*, customers(name, phone, address)').order('bill_date', { ascending: false }),
        supabase.from('bill_items').select('*'),
        getExchanges(),
        getPartyTransactions(),
        getCustomerWalletTransactions(),
        getAdvanceBookings(),
        getExpenses(),
        getInventoryItems(),
        getGirviLoans()
      ]);

      const rawBills = bRes.status === 'fulfilled' ? (bRes.value.data || []) : [];
      setBills(rawBills.filter((b: any) => b.bill_status !== 'draft' && b.bill_status !== 'advance_booking' && !String(b.bill_no || '').startsWith('BK-')));
      setBillItems(biRes.status === 'fulfilled' ? (biRes.value.data || []) : []);
      setExchanges(uRes.status === 'fulfilled' ? (uRes.value || []) : []);
      setPartyTx(pRes.status === 'fulfilled' ? (pRes.value || []) : []);
      setWalletTx(wRes.status === 'fulfilled' ? (wRes.value || []) : []);
      setBookings(bkRes.status === 'fulfilled' ? (bkRes.value || []) : []);
      setExpenses(eRes.status === 'fulfilled' ? (eRes.value || []) : []);
      setInventory(invRes.status === 'fulfilled' ? (invRes.value || []) : []);
      setGirviLoans(gRes.status === 'fulfilled' ? (gRes.value || []) : []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
  }, []);

  useAutoRefresh(fetchAll);

  const inRange = (d?: string | null) => {
    if (!d) return false;
    const clean = String(d).split('T')[0];
    if (fromDate && clean < fromDate) return false;
    if (toDate && clean > toDate) return false;
    return true;
  };

  const setPreset = (preset: 'today' | 'this_month' | 'last_month' | 'this_fy') => {
    const d = new Date();
    const todayStr = d.toISOString().split('T')[0];
    if (preset === 'today') {
      setFromDate(todayStr);
      setToDate(todayStr);
    } else if (preset === 'this_month') {
      setFromDate(new Date(d.getFullYear(), d.getMonth(), 1).toISOString().split('T')[0]);
      setToDate(todayStr);
    } else if (preset === 'last_month') {
      const first = new Date(d.getFullYear(), d.getMonth() - 1, 1);
      const last = new Date(d.getFullYear(), d.getMonth(), 0);
      setFromDate(first.toISOString().split('T')[0]);
      setToDate(last.toISOString().split('T')[0]);
    } else {
      const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
      setFromDate(`${y}-04-01`);
      setToDate(todayStr);
    }
  };

  const effectiveScope = hideNonGst ? 'gst_only' : scope;

  // 1. Filtered Sales Register (keep _recordId for Delete)
  const salesEntries = useMemo(() => {
    return bills
      .filter(b => {
        if (!inRange(b.bill_date)) return false;
        const raw = (b.sale_type || '').toUpperCase();
        const isGst = raw === 'GST';
        if (effectiveScope === 'gst_only' && !isGst) return false;
        return true;
      })
      .map(b => {
        const gstAmt = Number(Number(b.gst_amount || 0).toFixed(2));
        const grand = Number(Number(b.grand_total || 0).toFixed(2));
        const disc = Number(Number(b.discount || 0).toFixed(2));
        const taxable = Number(Math.max(0, grand + disc - gstAmt).toFixed(2));
        const cgst = Number((gstAmt / 2).toFixed(2));
        const sgst = Number((gstAmt - cgst).toFixed(2));
        return {
          id: b.id,
          label: b.bill_no,
          row: {
            Invoice_No: b.bill_no,
            Invoice_Date: b.bill_date,
            Customer_Name: b.customers?.name || 'Walk-in Customer',
            Phone: b.customers?.phone || '',
            Sale_Type: (b.sale_type || 'gst').toUpperCase(),
            Taxable_Value: taxable,
            CGST_1_5_Pct: cgst,
            SGST_1_5_Pct: sgst,
            Total_GST: gstAmt,
            Discount: disc,
            Old_Gold_Ded: Number(b.old_gold_amount || 0),
            Invoice_Total: grand
          }
        };
      });
  }, [bills, fromDate, toDate, effectiveScope]);
  const salesRows = useMemo(() => salesEntries.map(e => e.row), [salesEntries]);

  // 2. HSN Summary grouped across filtered bills
  const hsnRows = useMemo(() => {
    const validBillIds = new Set(
      bills
        .filter(b => {
          if (!inRange(b.bill_date)) return false;
          const isGst = (b.sale_type || '').toUpperCase() === 'GST';
          return effectiveScope === 'gst_only' ? isGst : true;
        })
        .map(b => b.id)
    );
    const billIsGst: Record<number, boolean> = {};
    bills.forEach(b => (billIsGst[b.id] = (b.sale_type || '').toUpperCase() === 'GST'));

    const map: Record<string, { hsn: string; qty: number; weight: number; taxable: number; gst: number }> = {};
    billItems
      .filter(it => validBillIds.has(it.bill_id) && it.item_name !== 'Value Added / MC')
      .forEach(it => {
        const hsn = (it.hsn_code || '711319').trim();
        if (!map[hsn]) map[hsn] = { hsn, qty: 0, weight: 0, taxable: 0, gst: 0 };
        const lineVal = Number(it.line_total || 0);
        map[hsn].qty += 1;
        map[hsn].weight += Number(it.net_weight || it.weight || 0);
        map[hsn].taxable += lineVal;
        if (billIsGst[it.bill_id]) {
          map[hsn].gst += lineVal * ((Number(settings.gst_rate) || 3) / 100);
        }
      });

    return Object.values(map).map(r => ({
      HSN_Code: r.hsn,
      UQC: 'GMS',
      Total_Pcs: r.qty,
      Total_Net_Weight_g: Number(r.weight.toFixed(3)),
      Taxable_Value: Number(r.taxable.toFixed(2)),
      CGST: Number((r.gst / 2).toFixed(2)),
      SGST: Number((r.gst / 2).toFixed(2)),
      Total_Tax: Number(r.gst.toFixed(2)),
      Total_Value: Number((r.taxable + r.gst).toFixed(2))
    }));
  }, [bills, billItems, fromDate, toDate, effectiveScope, settings.gst_rate]);

  // 3. URD Register
  const urdEntries = useMemo(
    () =>
      exchanges
        .filter(e => inRange(e.date || e.created_at))
        .map(e => ({
          id: e.id,
          label: e.reference_no || `URD-${e.id}`,
          row: {
            Voucher_No: e.reference_no,
            Date: (e.date || e.created_at || '').split('T')[0],
            Customer: e.customer_name || 'Walk-in',
            Phone: e.customer_phone || '',
            Particulars: e.particulars || e.description || '',
            HSN: e.hsn_code || '7113',
            Weight_g: Number(e.weight || 0),
            Purity: e.purity || '',
            Rate: Number(e.rate || 0),
            GST_Amt: Number(e.gst_amount || 0),
            Total_Value: Number(Number(e.total_value ?? e.total ?? 0).toFixed(2))
          }
        })),
    [exchanges, fromDate, toDate]
  );
  const urdRows = useMemo(() => urdEntries.map(e => e.row), [urdEntries]);

  // 4. Party Ledger
  const partyEntries = useMemo(
    () =>
      partyTx
        .filter(t => inRange(t.tx_date))
        .map(t => ({
          id: t.id,
          label: `${t.parties?.name || 'Party'} (${t.tx_date})`,
          row: {
            Date: t.tx_date,
            Party: t.parties?.name || '',
            Type: (t.tx_type || '').toUpperCase(),
            Description: t.description || '',
            Metal: t.metal_type || 'Gold',
            Weight_g: Number(t.metal_weight || 0),
            Purchase_Amt: Number(Number(t.purchase_amount || 0).toFixed(2)),
            Paid_Amt: Number(Number(t.paid_amount || 0).toFixed(2)),
            Mode: t.payment_method || '',
            Ref_No: t.reference_no || ''
          }
        })),
    [partyTx, fromDate, toDate]
  );
  const partyRows = useMemo(() => partyEntries.map(e => e.row), [partyEntries]);

  // 5. Expenses
  const expenseEntries = useMemo(
    () =>
      expenses
        .filter(e => inRange(e.expense_date))
        .map(e => ({
          id: e.id,
          label: `${e.category} (${e.expense_date})`,
          row: {
            Date: e.expense_date,
            Type: (e.tx_type || 'expense').toUpperCase(),
            Category: e.category,
            Description: e.description || '',
            Mode: e.payment_method || 'cash',
            Ref_No: e.reference_no || '',
            Amount_INR: Number(Number(e.amount || 0).toFixed(2))
          }
        })),
    [expenses, fromDate, toDate]
  );
  const expenseRows = useMemo(() => expenseEntries.map(e => e.row), [expenseEntries]);

  // 6. Closing Stock
  const stockEntries = useMemo(
    () =>
      inventory
        .filter(i => i.stock_status !== 'sold')
        .map(i => ({
          id: i.id,
          label: `${i.item_name} (${i.barcode || i.id})`,
          row: {
            Barcode: i.barcode || '',
            Item_Name: i.item_name,
            Category: i.category || '',
            HUID: i.huid || '',
            Metal: i.metal_type || 'Gold',
            Purity: i.purity || '22K (916)',
            Gross_Weight_g: Number((i.gross_weight || i.net_weight || i.weight || 0).toFixed(3)),
            Net_Weight_g: Number((i.net_weight || i.weight || i.gross_weight || 0).toFixed(3)),
            Making_Charges_INR: Number(i.making_charges || 0),
            Quantity: Number(i.quantity || 1),
            Total_Net_Weight_g: Number(((i.net_weight || i.weight || 0) * (i.quantity || 1)).toFixed(3)),
            Location: i.location || ''
          }
        })),
    [inventory]
  );
  const stockRows = useMemo(() => stockEntries.map(e => e.row), [stockEntries]);

  // 7. Advances & Customer Deposits
  const liabilityRows = useMemo(() => {
    const bkRows = bookings
      .filter(b => inRange(b.booking_date))
      .map(b => ({
        Source: 'ORDER_BOOKING',
        Date: b.booking_date,
        Ref: b.bills?.bill_no || `BK-${b.id}`,
        Customer: b.bills?.customers?.name || 'Customer',
        Status: (b.booking_status || '').toUpperCase(),
        Total_Order: Number(Number(b.total_amount || 0).toFixed(2)),
        Amount_Held: Number(Number(b.advance_amount || 0).toFixed(2)),
        Balance: Number(Math.max(0, Number(b.total_amount || 0) - Number(b.advance_amount || 0)).toFixed(2))
      }));
    const wRows = walletTx
      .filter(w => inRange(w.tx_date))
      .map(w => ({
        Source: `WALLET_${(w.tx_type || '').toUpperCase()}`,
        Date: w.tx_date,
        Ref: w.bill_no || `WL-${w.id}`,
        Customer: w.customers?.name || 'Customer',
        Status: w.payment_method || 'CASH',
        Total_Order: 0,
        Amount_Held: w.tx_type === 'deposit' ? Number(Number(w.amount || 0).toFixed(2)) : -Number(Number(w.amount || 0).toFixed(2)),
        Balance: 0
      }));
    return [...bkRows, ...wRows];
  }, [bookings, walletTx, fromDate, toDate]);

  // 8. Girvi Pledge & Release Register (Mandatory Pledged Date, Release Date, Principal, 14% Interest & Total with exact Paise!)
  const girviEntries = useMemo(() => {
    return girviLoans
      .filter(g => inRange(g.loan_date) || (g.release_date && inRange(g.release_date)) || (g.closed_date && inRange(g.closed_date)))
      .map(g => {
        const calc = calculateLoanMonthlySummary(g);
        const principal = Number(Number(g.principal_amount || 0).toFixed(2));
        const interest14 = Number(
          (g.status === 'redeemed' ? (g.release_interest_amount ?? calc.accruedInterest) : calc.accruedInterest).toFixed(2)
        );
        const totalWithPaise = Number(
          (g.status === 'redeemed' ? (g.release_total_amount ?? (principal + interest14)) : (principal + interest14)).toFixed(2)
        );
        const releaseDate = g.release_date || g.closed_date || '';
        return {
          id: g.id,
          row: {
            Ticket_No: g.ticket_no,
            Pawner_Name: g.pawner_name,
            Phone: g.phone || '',
            Aadhaar_No: g.aadhaar_no || '',
            PAN_No: g.pan_no || '',
            Pledged_Date: formatDateDDMMYYYY(g.loan_date),
            Release_Date: releaseDate ? formatDateDDMMYYYY(releaseDate) : 'ACTIVE',
            Billable_Months: g.billable_months ?? calc.billableMonths,
            Net_Weight_g: Number(Number(g.net_weight || 0).toFixed(3)),
            Principal_Amount_Rs: principal.toFixed(2),
            Interest_Rate_PA: `${Number(g.interest_rate || 14)}%`,
            Interest_14Pct_With_Paise: interest14.toFixed(2),
            Release_Amount_With_Paise: g.status === 'redeemed' ? totalWithPaise.toFixed(2) : '0.00',
            Total_Amount_With_Interest_Paise: totalWithPaise.toFixed(2),
            Status: g.status === 'redeemed' ? 'RELEASED' : (g.status || 'active').toUpperCase()
          }
        };
      });
  }, [girviLoans, fromDate, toDate]);

  const girviRows = useMemo(() => girviEntries.map(e => e.row), [girviEntries]);

  // Summary figures
  const summary = useMemo(() => {
    const totalSales = salesRows.reduce((s, r) => s + r.Invoice_Total, 0);
    const totalTaxable = salesRows.reduce((s, r) => s + r.Taxable_Value, 0);
    const totalGst = salesRows.reduce((s, r) => s + r.Total_GST, 0);
    const totalUrd = urdRows.reduce((s, r) => s + r.Total_Value, 0);
    const totalPartyPurchased = partyRows.reduce((s, r) => s + r.Purchase_Amt, 0);
    const totalPartyPaid = partyRows.reduce((s, r) => s + r.Paid_Amt, 0);
    const totalExpenses = expenseRows.filter(e => e.Type === 'EXPENSE').reduce((s, r) => s + r.Amount_INR, 0);
    const totalStockWt = stockRows.reduce((s, r) => s + r.Total_Net_Weight_g, 0);
    const totalGirviPrincipal = girviRows.reduce((s, r) => s + parseFloat(r.Principal_Amount_Rs || '0'), 0);
    const totalGirviInterest = girviRows.reduce((s, r) => s + parseFloat(r.Interest_14Pct_With_Paise || '0'), 0);
    return {
      totalSales,
      totalTaxable,
      totalGst,
      totalUrd,
      totalPartyPurchased,
      totalPartyPaid,
      totalExpenses,
      totalStockWt,
      totalGirviPrincipal,
      totalGirviInterest
    };
  }, [salesRows, urdRows, partyRows, expenseRows, stockRows, girviRows]);

  const selectedSheetCount = Object.values(selectedSheets).filter(Boolean).length;

  const toggleAllSheets = (checked: boolean) => {
    const next = { ...selectedSheets };
    ALL_SHEETS.forEach(s => (next[s.key] = checked));
    setSelectedSheets(next);
  };

  // Delete handler inside Auditor Export (#6)
  const handleDeleteRow = async (tab: string, id: any, label: string) => {
    if (!canDeleteRecords) {
      toast({ title: 'Permission Denied', description: 'Your role cannot delete records.', variant: 'destructive' });
      return;
    }
    if (!window.confirm(`Delete "${label}" permanently?`)) return;
    try {
      if (tab === 'gstr1') await deleteBill(Number(id));
      else if (tab === 'urd') await deleteExchange(String(id));
      else if (tab === 'parties') await deletePartyTransaction(Number(id));
      else if (tab === 'expenses') await deleteExpense(Number(id));
      else if (tab === 'stock') await deleteInventoryItem(String(id));
      else if (tab === 'girvi') {
        await deleteGirviLoan(Number(id));
        setSelectedGirviIds(prev => prev.filter(x => x !== Number(id)));
      }
      toast({ title: 'Deleted', description: `"${label}" has been removed.` });
      fetchAll();
    } catch (err: any) {
      toast({ title: 'Delete Failed', description: err.message || 'Could not delete record.', variant: 'destructive' });
    }
  };

  const handleBulkDeleteGirvi = async () => {
    if (!canDeleteRecords || selectedGirviIds.length === 0) return;
    if (!window.confirm(`Delete ${selectedGirviIds.length} selected Girvi record(s) permanently?`)) return;
    try {
      for (const id of selectedGirviIds) {
        await deleteGirviLoan(id);
      }
      toast({ title: 'Deleted', description: `${selectedGirviIds.length} Girvi record(s) deleted.` });
      setSelectedGirviIds([]);
      fetchAll();
    } catch (err: any) {
      toast({ title: 'Delete Failed', description: err.message, variant: 'destructive' });
    }
  };

  const handleDownloadSelectedAuditorPack = () => {
    if (selectedSheetCount === 0) {
      toast({ title: 'Select at least 1 section', description: 'Check one or more boxes above to export to Excel.', variant: 'destructive' });
      return;
    }

    const executiveSheet = [
      { Field: 'Showroom Name', Value: settings.shop_name },
      { Field: 'GSTIN', Value: settings.gstin },
      { Field: 'Address', Value: settings.address },
      { Field: 'Contact', Value: `${settings.phone} | ${settings.email}` },
      { Field: 'Audit Period', Value: `${fromDate} to ${toDate}` },
      { Field: 'Report Scope', Value: effectiveScope === 'gst_only' ? 'GST-Only Official Filing' : 'Complete Books (All Records)' },
      { Field: 'Total Sales Invoices', Value: salesRows.length },
      { Field: 'Total Taxable Sales (INR)', Value: Number(summary.totalTaxable.toFixed(2)) },
      { Field: 'Total CGST 1.5% (INR)', Value: Number((summary.totalGst / 2).toFixed(2)) },
      { Field: 'Total SGST 1.5% (INR)', Value: Number((summary.totalGst / 2).toFixed(2)) },
      { Field: 'Total GST Collected (INR)', Value: Number(summary.totalGst.toFixed(2)) },
      { Field: 'Gross Sales Value (INR)', Value: Number(summary.totalSales.toFixed(2)) },
      { Field: 'Total URD Old Gold Purchases (INR)', Value: Number(summary.totalUrd.toFixed(2)) },
      { Field: 'Party Bullion/Gold Purchases (INR)', Value: Number(summary.totalPartyPurchased.toFixed(2)) },
      { Field: 'Party Payments Made (INR)', Value: Number(summary.totalPartyPaid.toFixed(2)) },
      { Field: 'Operating Shop Expenses (INR)', Value: Number(summary.totalExpenses.toFixed(2)) },
      { Field: 'Girvi Loans Count', Value: girviRows.length },
      { Field: 'Girvi Principal Total (INR)', Value: Number(summary.totalGirviPrincipal.toFixed(2)) },
      { Field: 'Girvi 14% Interest Total (INR)', Value: Number(summary.totalGirviInterest.toFixed(2)) },
      { Field: 'Closing Inventory Pieces', Value: stockRows.reduce((s, r) => s + r.Quantity, 0) },
      { Field: 'Closing Inventory Net Weight (g)', Value: Number(summary.totalStockWt.toFixed(3)) }
    ];

    const girviExportRows =
      selectedGirviIds.length > 0
        ? girviEntries.filter(e => selectedGirviIds.includes(e.id)).map(e => e.row)
        : girviRows;

    const sheetsToExport: { name: string; rows: Record<string, any>[] }[] = [];
    if (selectedSheets.summary) sheetsToExport.push({ name: '01_Executive_Summary', rows: executiveSheet });
    if (selectedSheets.gstr1) sheetsToExport.push({ name: '02_GSTR1_Sales', rows: salesRows });
    if (selectedSheets.hsn) sheetsToExport.push({ name: '03_HSN_Summary', rows: hsnRows });
    if (selectedSheets.urd) sheetsToExport.push({ name: '04_URD_Old_Gold', rows: urdRows });
    if (selectedSheets.parties) sheetsToExport.push({ name: '05_Party_Ledger', rows: partyRows });
    if (selectedSheets.advances) sheetsToExport.push({ name: '06_Advances_Deposits', rows: liabilityRows });
    if (selectedSheets.expenses) sheetsToExport.push({ name: '07_Expenses', rows: expenseRows });
    if (selectedSheets.stock) sheetsToExport.push({ name: '08_Closing_Stock', rows: stockRows });
    if (selectedSheets.girvi) sheetsToExport.push({ name: '09_Girvi_Pledge_Release', rows: girviExportRows });

    exportMultiSheetExcel(sheetsToExport, `Mayakka_Auditor_Excel_${fromDate}_to_${toDate}`);

    toast({
      title: 'Excel (.xlsx) Pack Downloaded!',
      description: `${sheetsToExport.length} selected sheet(s) exported with exact paise (0.00).`
    });
  };

  const handleExportSingleGirvi = (entry: { id: number; row: Record<string, any> }) => {
    exportToExcel([entry.row], `Mayakka_Girvi_Ticket_${entry.row.Ticket_No}`);
    toast({
      title: `Girvi #${entry.row.Ticket_No} Exported (.xlsx)`,
      description: `Pledged Date, Release Date, 14% Interest & Total with Paise downloaded.`
    });
  };

  const handleExportSelectedGirvis = () => {
    const chosen =
      selectedGirviIds.length > 0
        ? girviEntries.filter(e => selectedGirviIds.includes(e.id)).map(e => e.row)
        : girviRows;
    if (chosen.length === 0) {
      toast({ title: 'No Girvi Records', description: 'No Girvi records in selected date range.', variant: 'destructive' });
      return;
    }
    exportToExcel(chosen, `Mayakka_Girvi_Auditor_${fromDate}_to_${toDate}`);
    toast({
      title: 'Girvi Excel Exported (.xlsx)',
      description: `${chosen.length} Girvi record(s) exported with Pledged Date, Release Date & exact paise.`
    });
  };

  return (
    <div className="min-h-full lg:h-full flex flex-col bg-app-bg lg:overflow-hidden font-sans">
      {/* HEADER */}
      <div className="bg-white border-b border-app-border px-4 lg:px-8 py-4 flex flex-wrap justify-between items-center gap-3 shadow-sm shrink-0 print:hidden">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-royal-900 text-gold-400 flex items-center justify-center shadow-md shrink-0">
            <FileCheck2 size={20} />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-charcoal-900 tracking-tight leading-none">
              Auditor Export Center (Excel .xlsx)
            </h2>
            <p className="text-xs text-charcoal-500 font-medium mt-1">
              Filter by Date • Choose Sheets • Export Sales, URD, Parties, Stock &amp; Girvi (with Paise) to Excel
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={fetchAll} className="bg-white">
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </Button>
          <Button variant="outline" size="sm" onClick={() => window.print()} className="bg-white">
            <Printer size={14} /> Print
          </Button>
          {canExportData && (
            <Button onClick={handleDownloadSelectedAuditorPack} className="btn-gold-gradient shadow-lg text-xs px-5">
              <Download size={16} /> Export Selected Excel ({selectedSheetCount} Sheets)
            </Button>
          )}
        </div>
      </div>

      {/* PROMINENT FROM DATE / TO DATE FILTER + SCOPE BAR */}
      <div className="px-4 lg:px-8 pt-3 pb-2 flex flex-wrap items-center justify-between gap-3 shrink-0 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-2 bg-white border-2 border-royal-900/20 rounded-xl px-3 py-1.5 shadow-sm">
            <Calendar size={14} className="text-gold-600 shrink-0" />
            <label className="text-[10px] font-bold uppercase text-charcoal-500">From:</label>
            <input
              type="date"
              value={fromDate}
              onChange={e => setFromDate(e.target.value)}
              className="bg-transparent outline-none text-xs font-mono font-bold text-royal-900"
            />
            <span className="text-charcoal-400 font-bold">→</span>
            <label className="text-[10px] font-bold uppercase text-charcoal-500">To:</label>
            <input
              type="date"
              value={toDate}
              onChange={e => setToDate(e.target.value)}
              className="bg-transparent outline-none text-xs font-mono font-bold text-royal-900"
            />
          </div>
          <button type="button" onClick={() => setPreset('today')} className="px-2.5 py-1.5 rounded-lg bg-white border border-app-border text-xs font-bold hover:border-gold-500 cursor-pointer">
            Today
          </button>
          <button type="button" onClick={() => setPreset('this_month')} className="px-2.5 py-1.5 rounded-lg bg-white border border-app-border text-xs font-bold hover:border-gold-500 cursor-pointer">
            This Month
          </button>
          <button type="button" onClick={() => setPreset('last_month')} className="px-2.5 py-1.5 rounded-lg bg-white border border-app-border text-xs font-bold hover:border-gold-500 cursor-pointer">
            Last Month
          </button>
          <button type="button" onClick={() => setPreset('this_fy')} className="px-2.5 py-1.5 rounded-lg bg-royal-900 text-gold-400 text-xs font-bold cursor-pointer">
            FY {fyStartYear}-{String(fyStartYear + 1).slice(-2)}
          </button>
        </div>

        {!hideNonGst && (
          <div className="inline-flex bg-white border border-app-border rounded-lg p-1 shadow-sm">
            <button
              type="button"
              onClick={() => setScope('gst_only')}
              className={`px-3 py-1 rounded text-xs font-bold cursor-pointer ${
                effectiveScope === 'gst_only' ? 'bg-emerald-600 text-white' : 'text-charcoal-700'
              }`}
            >
              GST Filing Only
            </button>
            <button
              type="button"
              onClick={() => setScope('complete')}
              className={`px-3 py-1 rounded text-xs font-bold cursor-pointer ${
                effectiveScope === 'complete' ? 'bg-royal-900 text-gold-400' : 'text-charcoal-700'
              }`}
            >
              Complete Books
            </button>
          </div>
        )}
      </div>

      {/* MODULE EXPORT CHECKBOX SELECTOR PANEL */}
      <div className="px-4 lg:px-8 pb-2 shrink-0 print:hidden">
        <div className="bg-white border border-app-border rounded-xl p-3 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-royal-900 flex items-center gap-1.5">
              <CheckSquare size={14} className="text-gold-600" /> Choose Sheets to Include in Excel (.xlsx)
            </span>
            <div className="flex items-center gap-2 text-[11px] font-bold">
              <button type="button" onClick={() => toggleAllSheets(true)} className="text-emerald-700 hover:underline cursor-pointer">
                Select All
              </button>
              <span className="text-gray-300">|</span>
              <button type="button" onClick={() => toggleAllSheets(false)} className="text-rose-600 hover:underline cursor-pointer">
                Clear All
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {ALL_SHEETS.map(sh => {
              const checked = selectedSheets[sh.key];
              return (
                <label
                  key={sh.key}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-all select-none ${
                    checked
                      ? 'bg-royal-900 text-gold-400 border-royal-900 shadow-xs'
                      : 'bg-gray-50 text-charcoal-600 border-app-border hover:bg-gold-50'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={e => setSelectedSheets(prev => ({ ...prev, [sh.key]: e.target.checked }))}
                    className="accent-gold-500 w-3.5 h-3.5 cursor-pointer"
                  />
                  {sh.label}
                </label>
              );
            })}
          </div>
        </div>
      </div>

      {/* KPI STRIP */}
      <div className="px-4 lg:px-8 py-1.5 grid grid-cols-2 lg:grid-cols-5 gap-2.5 shrink-0">
        <Card className="!p-3 border-l-4 border-l-gold-500 flex items-center justify-between">
          <div className="min-w-0">
            <p className="text-[10px] font-bold text-charcoal-500 uppercase">Sales ({salesRows.length})</p>
            <h3 className="text-sm sm:text-base font-mono font-bold text-charcoal-900 mt-0.5 truncate">{formatCurrency(summary.totalSales)}</h3>
          </div>
          <Receipt size={16} className="text-gold-600 shrink-0" />
        </Card>
        <Card className="!p-3 border-l-4 border-l-emerald-600 flex items-center justify-between">
          <div className="min-w-0">
            <p className="text-[10px] font-bold text-charcoal-500 uppercase">Total GST</p>
            <h3 className="text-sm sm:text-base font-mono font-bold text-emerald-700 mt-0.5 truncate">{formatCurrency(summary.totalGst)}</h3>
          </div>
          <ShieldCheck size={16} className="text-emerald-600 shrink-0" />
        </Card>
        <Card className="!p-3 border-l-4 border-l-pink-600 flex items-center justify-between">
          <div className="min-w-0">
            <p className="text-[10px] font-bold text-charcoal-500 uppercase">URD &amp; Parties</p>
            <h3 className="text-sm sm:text-base font-mono font-bold text-pink-700 mt-0.5 truncate">
              {formatCurrency(summary.totalUrd + summary.totalPartyPurchased)}
            </h3>
          </div>
          <Building2 size={16} className="text-pink-600 shrink-0" />
        </Card>
        <Card className="!p-3 border-l-4 border-l-amber-600 flex items-center justify-between">
          <div className="min-w-0">
            <p className="text-[10px] font-bold text-charcoal-500 uppercase">Girvi ({girviRows.length})</p>
            <h3 className="text-sm sm:text-base font-mono font-bold text-amber-800 mt-0.5 truncate">{formatCurrency(summary.totalGirviPrincipal)}</h3>
            <p className="text-[9.5px] font-mono text-emerald-700 truncate">14% Int: {formatCurrency(summary.totalGirviInterest)}</p>
          </div>
          <Landmark size={16} className="text-amber-600 shrink-0" />
        </Card>
        <Card className="!p-3 border-l-4 border-l-royal-800 flex items-center justify-between col-span-2 lg:col-span-1">
          <div className="min-w-0">
            <p className="text-[10px] font-bold text-charcoal-500 uppercase">Closing Stock</p>
            <h3 className="text-sm sm:text-base font-mono font-bold text-royal-800 mt-0.5 truncate">{summary.totalStockWt.toFixed(3)} g</h3>
          </div>
          <Package size={16} className="text-royal-800 shrink-0" />
        </Card>
      </div>

      {/* SHEET PREVIEW TABS */}
      <div className="px-4 lg:px-8 pt-1.5 pb-1.5 shrink-0 overflow-x-auto print:hidden">
        <div className="inline-flex gap-1.5 bg-white border border-app-border p-1 rounded-xl shadow-sm min-w-max">
          {[
            { id: 'gstr1', label: `GSTR-1 Sales (${salesRows.length})` },
            { id: 'hsn', label: `HSN Summary (${hsnRows.length})` },
            { id: 'urd', label: `URD Purchases (${urdRows.length})` },
            { id: 'parties', label: `Party Ledger (${partyRows.length})` },
            { id: 'girvi', label: `Girvi Pledge & Release (${girviRows.length})` },
            { id: 'expenses', label: `Expenses (${expenseRows.length})` },
            { id: 'stock', label: `Closing Stock (${stockRows.length})` }
          ].map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id as any)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                activeTab === t.id ? 'bg-royal-900 text-gold-400' : 'text-charcoal-700 hover:bg-gray-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* TABLE PREVIEW */}
      <div className="flex-1 px-4 lg:px-8 pb-24 lg:pb-6 lg:overflow-hidden flex flex-col">
        <div className="bg-white border border-app-border rounded-xl shadow-sm flex flex-col overflow-hidden min-h-[320px] lg:min-h-0 lg:h-full">
          <div className="px-4 py-2.5 bg-app-card/50 border-b border-app-border flex flex-wrap justify-between items-center gap-2 shrink-0 print:hidden">
            <span className="text-xs font-bold uppercase tracking-wider text-royal-900 flex items-center gap-1.5">
              <Coins size={14} className="text-gold-600" /> Live Preview ({fromDate} to {toDate}) — GSTIN: {settings.gstin}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {activeTab === 'girvi' && selectedGirviIds.length > 0 && canDeleteRecords && (
                <button
                  type="button"
                  onClick={handleBulkDeleteGirvi}
                  className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <Trash2 size={13} /> Delete Selected ({selectedGirviIds.length})
                </button>
              )}
              {activeTab === 'girvi' && canExportData && (
                <button
                  type="button"
                  onClick={handleExportSelectedGirvis}
                  className="px-3 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <FileSpreadsheet size={13} />
                  {selectedGirviIds.length > 0
                    ? `Export Selected (${selectedGirviIds.length}) Girvi (.xlsx)`
                    : `Export All Girvi (${girviRows.length}) (.xlsx)`}
                </button>
              )}
              {activeTab !== 'girvi' && canExportData && (
                <button
                  type="button"
                  onClick={() => {
                    const map: Record<string, { rows: any[]; name: string }> = {
                      gstr1: { rows: salesRows, name: 'GSTR1_Sales_Register' },
                      hsn: { rows: hsnRows, name: 'HSN_Summary' },
                      urd: { rows: urdRows, name: 'URD_Purchase_Register' },
                      parties: { rows: partyRows, name: 'Party_Supplier_Ledger' },
                      expenses: { rows: expenseRows, name: 'Shop_Expenses_Register' },
                      stock: { rows: stockRows, name: 'Closing_Stock_Valuation' }
                    };
                    const target = map[activeTab];
                    if (!target.rows.length) {
                      toast({ title: 'Empty Sheet', description: 'No rows in this section for the selected dates.', variant: 'destructive' });
                      return;
                    }
                    exportToExcel(target.rows, `${target.name}_${fromDate}_to_${toDate}`);
                    toast({ title: 'Excel Exported (.xlsx)', description: `${target.name} downloaded in Excel format.` });
                  }}
                  className="px-3 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <FileSpreadsheet size={13} /> Download Excel (.xlsx)
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-auto">
            {activeTab === 'girvi' ? (
              girviEntries.length === 0 ? (
                <div className="py-16 text-center text-xs text-charcoal-500 italic">
                  No Girvi pledges or releases found between {fromDate} and {toDate}.
                </div>
              ) : (
                <table className="w-full min-w-[1140px] text-left text-xs">
                  <thead className="bg-gray-50 border-b border-gray-200 text-charcoal-700 font-bold uppercase text-[10px] sticky top-0 z-10">
                    <tr>
                      <th className="py-3 px-3 text-center w-10">
                        <input
                          type="checkbox"
                          checked={girviEntries.length > 0 && girviEntries.every(e => selectedGirviIds.includes(e.id))}
                          onChange={e =>
                            setSelectedGirviIds(e.target.checked ? girviEntries.map(x => x.id) : [])
                          }
                          className="w-4 h-4 accent-royal-900 cursor-pointer"
                          title="Select all Girvi rows"
                        />
                      </th>
                      <th className="py-3 px-3">Ticket No.</th>
                      <th className="py-3 px-3">Pawner</th>
                      <th className="py-3 px-3">Pledged Date</th>
                      <th className="py-3 px-3">Release Date</th>
                      <th className="py-3 px-3 text-right">Months</th>
                      <th className="py-3 px-3 text-right">Principal (₹)</th>
                      <th className="py-3 px-3 text-right">14% Interest (Paise)</th>
                      <th className="py-3 px-3 text-right">Total w/ Interest &amp; Paise</th>
                      <th className="py-3 px-3 text-center">Status</th>
                      <th className="py-3 px-3 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 font-mono">
                    {girviEntries.map(entry => {
                      const r = entry.row;
                      const isSel = selectedGirviIds.includes(entry.id);
                      return (
                        <tr key={entry.id} className={`hover:bg-gold-50/20 ${isSel ? 'bg-gold-50/35' : ''}`}>
                          <td className="py-2.5 px-3 text-center">
                            <input
                              type="checkbox"
                              checked={isSel}
                              onChange={e =>
                                setSelectedGirviIds(prev =>
                                  e.target.checked ? [...prev, entry.id] : prev.filter(id => id !== entry.id)
                                )
                              }
                              className="w-4 h-4 accent-royal-900 cursor-pointer"
                            />
                          </td>
                          <td className="py-2.5 px-3 font-bold text-rose-700 whitespace-nowrap">
                            #{r.Ticket_No}
                          </td>
                          <td className="py-2.5 px-3 font-sans font-bold text-charcoal-900 whitespace-nowrap">
                            {r.Pawner_Name}
                            {r.Phone && <span className="block text-[10px] font-mono text-gray-500">{r.Phone}</span>}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">{r.Pledged_Date}</td>
                          <td className="py-2.5 px-3 whitespace-nowrap font-bold text-emerald-700">{r.Release_Date}</td>
                          <td className="py-2.5 px-3 text-right">{r.Billable_Months}</td>
                          <td className="py-2.5 px-3 text-right font-bold">₹{r.Principal_Amount_Rs}</td>
                          <td className="py-2.5 px-3 text-right font-bold text-rose-700">₹{r.Interest_14Pct_With_Paise}</td>
                          <td className="py-2.5 px-3 text-right font-black text-royal-900">₹{r.Total_Amount_With_Interest_Paise}</td>
                          <td className="py-2.5 px-3 text-center font-sans">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[9.5px] font-bold uppercase ${
                                r.Status === 'RELEASED'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {r.Status}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <div className="flex items-center justify-center gap-1.5">
                              {canExportData && (
                                <button
                                  type="button"
                                  onClick={() => handleExportSingleGirvi(entry)}
                                  className="px-2.5 py-1 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-sans font-bold text-[10.5px] inline-flex items-center gap-1 cursor-pointer"
                                  title={`Export Girvi #${r.Ticket_No} to Excel`}
                                >
                                  <FileSpreadsheet size={12} /> Excel
                                </button>
                              )}
                              {canDeleteRecords && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteRow('girvi', entry.id, `Girvi Ticket #${r.Ticket_No} (${r.Pawner_Name})`)}
                                  className="p-1.5 rounded text-rose-500 hover:bg-rose-50 cursor-pointer"
                                  title="Delete Girvi Record"
                                >
                                  <Trash2 size={14} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )
            ) : (() => {
              const deletableMap: Record<string, { id: any; label: string; row: Record<string, any> }[]> = {
                gstr1: salesEntries,
                urd: urdEntries,
                parties: partyEntries,
                expenses: expenseEntries,
                stock: stockEntries
              };
              const isDeletable = activeTab !== 'hsn';
              const rowsWithMeta = isDeletable
                ? deletableMap[activeTab] || []
                : hsnRows.map((row, idx) => ({ id: idx, label: row.HSN_Code, row }));

              if (rowsWithMeta.length === 0) {
                return (
                  <div className="py-16 text-center text-xs text-charcoal-500 italic">
                    No records found in this section for {fromDate} to {toDate}.
                  </div>
                );
              }

              const cols = Object.keys(rowsWithMeta[0].row);
              return (
                <table className="w-full min-w-[780px] text-left text-xs">
                  <thead className="bg-gray-50 border-b border-gray-200 text-charcoal-700 font-bold uppercase text-[10px] sticky top-0 z-10">
                    <tr>
                      {cols.map(c => (
                        <th key={c} className="py-3 px-4 whitespace-nowrap">
                          {c.replace(/_/g, ' ')}
                        </th>
                      ))}
                      {isDeletable && canDeleteRecords && (
                        <th className="py-3 px-3 text-center whitespace-nowrap">Delete</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 font-mono">
                    {rowsWithMeta.map((entry, idx) => (
                      <tr key={entry.id ?? idx} className="hover:bg-gold-50/15">
                        {cols.map(c => (
                          <td key={c} className="py-2.5 px-4 whitespace-nowrap text-charcoal-800">
                            {typeof (entry.row as any)[c] === 'number'
                              ? (entry.row as any)[c].toLocaleString('en-IN')
                              : String((entry.row as any)[c] ?? '-')}
                          </td>
                        ))}
                        {isDeletable && canDeleteRecords && (
                          <td className="py-2.5 px-3 text-center">
                            <button
                              type="button"
                              onClick={() => handleDeleteRow(activeTab, entry.id, entry.label)}
                              className="p-1.5 rounded text-rose-500 hover:bg-rose-50 cursor-pointer"
                              title={`Delete ${entry.label}`}
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              );
            })()}
          </div>
        </div>
      </div>
    </div>
  );
};
