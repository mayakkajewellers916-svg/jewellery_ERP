
import React, { useState, useEffect, useMemo } from 'react';
import {
  Search,
  Download,
  RefreshCw,
  Eye,
  Printer,
  Calendar,
  DollarSign,
  FileText,
  TrendingUp,
  ChevronLeft,
  ChevronRight,
  X,
  Edit2,
  Trash2,
  ArrowRightLeft
} from 'lucide-react';
import { Button, Card, toast } from '../components/UIComponents';
import { supabase } from '../supabaseClient';
import { deleteBill } from '../db';
import { InvoicePrint } from '../components/InvoicePrint';
import { exportToExcel } from '../components/exportUtils';
import { useAppSettings } from '../utils/appSettings';
import { usePermissions } from '../utils/permissions';
import { FileSpreadsheet } from 'lucide-react';
import { useAutoRefresh } from '../hooks/useAutoRefresh';

// --- HELPERS ---

const formatCurrency = (amount: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0 }).format(amount);

const formatDate = (dateStr: string) => {
  if (!dateStr) return '-';
  return new Date(dateStr).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

// --- COMPONENT ---

interface AllSalesProps {
  onEdit?: (billId: string) => void;
}

export const AllSales: React.FC<AllSalesProps> = ({ onEdit }) => {
  const [sales, setSales] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 9;

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'GST' | 'NON GST'>('ALL');

  // Select & Print State
  const [selectedBillIds, setSelectedBillIds] = useState<string[]>([]);
  const [selectedBillForPrint, setSelectedBillForPrint] = useState<any>(null);
  const [showPrintModal, setShowPrintModal] = useState(false);
  const [printFormat, setPrintFormat] = useState<'invoice' | 'silver' | 'nosepin'>('invoice');
  const [summarySale, setSummarySale] = useState<any>(null);
  const [summarySaleItems, setSummarySaleItems] = useState<any[]>([]);
  const [loadingSummaryItems, setLoadingSummaryItems] = useState(false);

  const handleOpenSaleSummary = async (sale: any) => {
    setSummarySale(sale);
    setSummarySaleItems([]);
    setLoadingSummaryItems(true);
    try {
      const { data } = await supabase.from('bill_items').select('*').eq('bill_id', sale.id).order('sl_no', { ascending: true });
      setSummarySaleItems(data || []);
    } finally {
      setLoadingSummaryItems(false);
    }
  };

  // Convert Non-GST to GST Modal State (#9)
  const [convertTargetSale, setConvertTargetSale] = useState<any>(null);
  const [convertMode, setConvertMode] = useState<'inclusive' | 'exclusive'>('inclusive');
  const [convertBillNo, setConvertBillNo] = useState('');
  const [converting, setConverting] = useState(false);

  // Master GST-Only Control (#9) & Role Permissions (#4)
  const { settings } = useAppSettings();
  const { canEditBills, canExportData } = usePermissions();
  const hideNonGst = !!settings.hide_nongst;

  useEffect(() => {
    if (hideNonGst && typeFilter === 'NON GST') {
      setTypeFilter('ALL');
    }
  }, [hideNonGst, typeFilter]);

  const openConvertToGstModal = (sale: any) => {
    if (!canEditBills) {
      toast({ title: 'Permission Denied', description: 'Your role cannot convert bills to GST.', variant: 'destructive' });
      return;
    }
    const existingNo = String(sale.bill_no || '');
    const suggestedNo = existingNo
      .replace(/^EST-/i, 'GST-')
      .replace(/^NGST-/i, 'GST-')
      .replace(/^NON[-_]?GST-/i, 'GST-');
    setConvertTargetSale(sale);
    setConvertMode('inclusive');
    setConvertBillNo(suggestedNo !== existingNo ? suggestedNo : existingNo);
  };

  const handleConfirmConvertToGst = async () => {
    if (!convertTargetSale) return;
    setConverting(true);
    try {
      const gstRatePct = Number(settings.gst_rate) || 3;
      const currentGrand = Number(convertTargetSale.grand_total || convertTargetSale.subtotal || 0);
      const oldGoldDed = Number(convertTargetSale.old_gold_amount || 0);
      const discountAmt = Number(convertTargetSale.discount || 0);

      let newSubtotal = 0;
      let newGstAmount = 0;
      let newGrandTotal = 0;

      if (convertMode === 'inclusive') {
        // Keep exact Grand Total; extract 3% GST inclusively inside it
        newGrandTotal = Number(currentGrand.toFixed(2));
        const taxableBase = Number((newGrandTotal / (1 + gstRatePct / 100)).toFixed(2));
        newGstAmount = Number((newGrandTotal - taxableBase).toFixed(2));
        newSubtotal = Number((taxableBase + oldGoldDed + discountAmt).toFixed(2));
      } else {
        // Add +3% GST on top of current amount
        const taxableBase = Number(currentGrand.toFixed(2));
        newGstAmount = Number((taxableBase * (gstRatePct / 100)).toFixed(2));
        newGrandTotal = Number((taxableBase + newGstAmount).toFixed(2));
        newSubtotal = Number((taxableBase + oldGoldDed + discountAmt).toFixed(2));
      }

      const nextBillNo = convertBillNo.trim() || convertTargetSale.bill_no;
      const { error: billErr } = await supabase
        .from('bills')
        .update({
          sale_type: 'gst',
          bill_no: nextBillNo,
          subtotal: newSubtotal,
          gst_amount: newGstAmount,
          grand_total: newGrandTotal
        })
        .eq('id', convertTargetSale.id);

      if (billErr) throw billErr;

      // Keep bill_items in sync so Auditor Export HSN Summary matches GSTR-1 exactly
      try {
        const { data: itemRows } = await supabase
          .from('bill_items')
          .select('id, line_total')
          .eq('bill_id', convertTargetSale.id);
        if (itemRows && itemRows.length > 0) {
          for (const it of itemRows) {
            const origTotal = Number(it.line_total || 0);
            const updatedLine =
              convertMode === 'inclusive'
                ? Number((origTotal / (1 + gstRatePct / 100)).toFixed(2))
                : origTotal;
            await supabase
              .from('bill_items')
              .update({ gst_rate: gstRatePct, line_total: updatedLine })
              .eq('id', it.id);
          }
        }
      } catch (itemSyncErr) {
        console.warn('Bill item GST sync skipped:', itemSyncErr);
      }

      toast({
        title: 'Converted to GST Invoice',
        description: `${nextBillNo} is now a GST bill (Tax: ${formatCurrency(newGstAmount)}) and will appear in Auditor Export.`
      });
      setConvertTargetSale(null);
      fetchSales();
    } catch (err: any) {
      toast({
        title: 'Conversion Failed',
        description: err.message || 'Could not convert bill to GST.',
        variant: 'destructive'
      });
    } finally {
      setConverting(false);
    }
  };

  const handleSelectAll = (checked: boolean) => {
    if (checked) {
      const allIds = paginatedSales.map(s => s.id.toString());
      setSelectedBillIds(allIds);
    } else {
      setSelectedBillIds([]);
    }
  };

  const handleSelectOne = (id: string, checked: boolean) => {
    if (checked) {
      setSelectedBillIds(prev => [...prev, id]);
    } else {
      setSelectedBillIds(prev => prev.filter(item => item !== id));
    }
  };

  const handleBulkDelete = async () => {
    if (!canEditBills) {
      toast({ title: 'Permission Denied', description: 'Your role does not allow deleting sales bills.', variant: 'destructive' });
      return;
    }
    if (selectedBillIds.length === 0) return;
    if (!confirm(`Are you sure you want to delete ${selectedBillIds.length} selected bills?`)) return;

    try {
      setLoading(true);
      for (const id of selectedBillIds) {
        await deleteBill(parseInt(id, 10));
      }
      toast({ title: "Bulk Delete Complete", description: `${selectedBillIds.length} bills deleted successfully.` });
      setSelectedBillIds([]);
      fetchSales();
    } catch (error) {
      console.error('Error during bulk delete:', error);
      toast({ title: "Error", description: "Failed to delete selected bills.", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const handleExportSelectedExcel = () => {
    const selectedSales = sales.filter(s => selectedBillIds.includes(s.id.toString()));
    if (selectedSales.length === 0) {
      toast({ title: "No Selection", description: "Please select bills to export.", variant: "destructive" });
      return;
    }
    const exportData = selectedSales.map(s => ({
      Bill_No: s.bill_no,
      Bill_Date: formatDate(s.bill_date),
      Customer_Name: s.customers?.name || 'Walk-in',
      Customer_Phone: s.customers?.phone || '-',
      Sale_Type: s.sale_type === 'nongst' ? 'NON GST' : 'GST',
      Subtotal: s.subtotal || 0,
      GST_Amount: s.gst_amount || 0,
      Grand_Total: s.grand_total || 0,
      Status: s.bill_status
    }));
    exportToExcel(exportData, `Selected_Sales_Report_${selectedSales.length}_bills`);
    toast({ title: "Exported", description: `${selectedSales.length} selected sales exported to Excel.` });
  };

  const fetchSales = async () => {
    setLoading(true);
    try {
      let query = supabase
        .from('bills')
        .select('*, customers(name, phone, address)')
        .order('created_at', { ascending: false });

      if (fromDate) {
        query = query.gte('bill_date', fromDate);
      }
      if (toDate) {
        query = query.lte('bill_date', toDate);
      }

      const { data, error } = await query;

      if (error) throw error;
      const onlySales = (data || []).filter(
        b => b.bill_status !== 'draft' && b.bill_status !== 'advance_booking' && !String(b.bill_no || '').startsWith('BK-')
      );
      setSales(onlySales);
    } catch (err: any) {
      console.error('Error fetching sales:', err);
      toast({ title: 'Error', description: 'Failed to load sales history.', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSales();
  }, [fromDate, toDate]);

  useAutoRefresh(fetchSales);

  // Reset pagination when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, typeFilter, fromDate, toDate]);

  // --- DERIVED STATE ---

  const filteredSales = useMemo(() => {
    return sales.filter(sale => {
      const term = searchTerm.toLowerCase();
      const customerName = sale.customers?.name?.toLowerCase() || '';
      const customerPhone = sale.customers?.phone || '';
      const billNo = sale.bill_no?.toLowerCase() || '';

      const matchesSearch = customerName.includes(term) || customerPhone.includes(term) || billNo.includes(term);

      // Normalize database type for matching
      const rawType = (sale.sale_type || '').toUpperCase();
      const normalizedSaleType = (rawType === 'NOGST' || rawType === 'NONGST' || rawType === 'NON_GST' || rawType === 'NON GST') ? 'NON GST' : 'GST';

      // When Hide Non-GST (GST-Only Mode) is ON (#9), completely hide all Non-GST bills
      if (hideNonGst && normalizedSaleType === 'NON GST') {
        return false;
      }

      const matchesType = typeFilter === 'ALL' || normalizedSaleType === typeFilter;

      return matchesSearch && matchesType;
    });
  }, [sales, searchTerm, typeFilter, hideNonGst]);

  const stats = useMemo(() => {
    const totalRevenue = filteredSales.reduce((sum, s) => sum + (s.grand_total || 0), 0);
    const count = filteredSales.length;
    const avgValue = count > 0 ? totalRevenue / count : 0;

    return { totalRevenue, count, avgValue };
  }, [filteredSales]);

  // Pagination Logic
  const totalPages = Math.ceil(filteredSales.length / itemsPerPage);
  const paginatedSales = filteredSales.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  const handleDelete = async (id: number) => {
    if (!canEditBills) {
      toast({ title: 'Permission Denied', description: 'Your role does not allow deleting sales bills.', variant: 'destructive' });
      return;
    }
    if (!window.confirm('Are you sure you want to delete this bill? This cannot be undone.')) return;
    try {
      await deleteBill(id);
      toast({ title: 'Bill Deleted', description: 'The record has been permanently removed.' });
      fetchSales();
    } catch (err) {
      console.error('Delete error:', err);
      toast({ title: 'Error', description: 'Failed to delete the bill.', variant: 'destructive' });
    }
  };

  const handlePrint = (sale: any) => {
    const preparePrint = async () => {
      const { data: items, error } = await supabase
        .from('bill_items')
        .select('*')
        .eq('bill_id', sale.id);

      if (error) {
        toast({ title: 'Error', description: 'Failed to load bill items for printing.' });
        return;
      }

      let pmList: any[] = [];
      if (sale.payment_method) {
        try {
          const parsed = JSON.parse(sale.payment_method);
          if (Array.isArray(parsed)) pmList = parsed;
        } catch (e) {}
      }

      const rawItems = items || [];
      const mcRow = rawItems.find(i => i.item_name === 'Value Added / MC');
      const productItems = rawItems.filter(i => i.item_name !== 'Value Added / MC');
      const mcTotal = Number(mcRow?.line_total || 0);
      const oldGoldAmt = Number(sale.old_gold_amount || 0);
      const oldSilverAmt = Number(sale.old_silver_amount || 0);
      const savedDiscount = Number(sale.discount || 0);
      const savedGrandTotal = Number(sale.grand_total || 0);
      const savedSubtotal = Number(sale.subtotal || 0);
      const savedGst = Number(sale.gst_amount || 0);
      const baseTaxable = Math.max(0, savedSubtotal + mcTotal - oldGoldAmt - oldSilverAmt);

      // bills.grand_total is stored post-discount; pass pre-discount grandTotal so print templates subtract discount exactly once
      const preDiscountGrandTotal = savedGrandTotal + savedDiscount;

      const printObj = {
        ...sale,
        paymentMethods: pmList,
        items: productItems.map(item => ({
          ...item,
          weight: item.weight || 0,
          line_total: item.line_total || 0,
          purity: item.purity || 'Standard'
        })),
        mcValueAdded: {
          weight: Number(mcRow?.weight || 0),
          rate: Number(mcRow?.rate || 0),
          total: mcTotal
        },
        oldGold: {
          weight: 0,
          purity: 0,
          rate: 0,
          total: oldGoldAmt
        },
        oldSilver: {
          weight: 0,
          purity: '',
          rate: 0,
          total: oldSilverAmt
        },
        totals: {
          itemsSubtotal: savedSubtotal,
          baseTaxable,
          gstAmount: savedGst,
          grandTotal: preDiscountGrandTotal,
          discount: savedDiscount,
          exactNetPayable: savedGrandTotal
        },
        discount: savedDiscount
      };

      // All sales bills use the unified Gold Bill format per showroom requirement (#1)
      setPrintFormat('invoice');
      setSelectedBillForPrint(printObj);
      setShowPrintModal(true);
    };
    preparePrint();
  };

  const handleExportExcel = () => {
    if (!filteredSales || filteredSales.length === 0) {
      toast({ title: 'Export Warning', description: 'No sales records available to export.', variant: 'destructive' });
      return;
    }
    const exportData = filteredSales.map(s => ({
      Bill_No: s.bill_no,
      Date: formatDate(s.bill_date),
      Customer_Name: s.customers?.name || 'Walk-in Customer',
      Customer_Phone: s.customers?.phone || '',
      Type: s.sale_type?.toUpperCase() || 'GST',
      Subtotal: s.subtotal || 0,
      GST_Amount: s.gst_amount || 0,
      Grand_Total: s.grand_total || 0,
      Status: s.bill_status || 'final'
    }));
    exportToExcel(exportData, 'Sales_History_Report');
    toast({ title: 'Excel Exported', description: `${exportData.length} sales records downloaded to Excel.` });
  };

  // --- RENDER ---

  return (
    <div className="min-h-full lg:h-full flex flex-col bg-app-bg lg:overflow-hidden relative">

      {/* 1. DASHBOARD HEADER (KPIs) */}
      <div className="p-4 lg:p-6 pb-2 grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4 lg:gap-6 print:hidden">
        <Card className="border-l-4 border-l-gold-500 !p-4 flex items-center justify-between shadow-sm">
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Total Revenue</p>
            <h3 className="text-2xl font-bold text-charcoal-900 mt-1">{formatCurrency(stats.totalRevenue)}</h3>
          </div>
          <div className="w-10 h-10 bg-gold-100 rounded-full flex items-center justify-center text-gold-600">
            <DollarSign size={20} />
          </div>
        </Card>

        <Card className="border-l-4 border-l-charcoal-700 !p-4 flex items-center justify-between shadow-sm">
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Bills Generated</p>
            <h3 className="text-2xl font-bold text-charcoal-900 mt-1">{stats.count}</h3>
          </div>
          <div className="w-10 h-10 bg-gray-100 rounded-full flex items-center justify-center text-charcoal-700">
            <FileText size={20} />
          </div>
        </Card>

        <Card className="border-l-4 border-l-green-500 !p-4 flex items-center justify-between shadow-sm">
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Avg. Bill Value</p>
            <h3 className="text-2xl font-bold text-charcoal-900 mt-1">{formatCurrency(stats.avgValue)}</h3>
          </div>
          <div className="w-10 h-10 bg-green-50 rounded-full flex items-center justify-center text-green-600">
            <TrendingUp size={20} />
          </div>
        </Card>
      </div>

      {/* 2. FILTERS & ACTIONS */}
      <div className="px-4 lg:px-6 py-3 lg:py-4 flex flex-col lg:flex-row lg:justify-between lg:items-center gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          {/* Search */}
          <div className="relative w-full sm:w-72">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
            <input
              type="text"
              placeholder="Search Bill No, Customer..."
              className="w-full pl-9 pr-4 py-2 bg-white border border-gray-300 rounded-md text-sm focus:outline-none focus:border-gold-500 focus:ring-1 focus:ring-gold-500 transition-all shadow-sm"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>

          {/* Date Picker Range */}
          <div className="flex flex-wrap items-center gap-2 bg-white border border-gray-300 rounded-md p-1.5 shadow-sm w-full sm:w-auto">
            <div className="flex items-center gap-1.5 px-2 sm:border-r border-gray-200 flex-1 sm:flex-initial min-w-[140px]">
              <Calendar size={14} className="text-gray-400 shrink-0" />
              <span className="text-[10px] font-bold text-gray-400 uppercase">From</span>
              <input
                type="date"
                className="bg-transparent border-none text-xs text-charcoal-700 focus:ring-0 p-0 w-full sm:w-auto"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </div>
            <div className="flex items-center gap-1.5 px-2 flex-1 sm:flex-initial min-w-[140px]">
              <span className="text-[10px] font-bold text-gray-400 uppercase">To</span>
              <input
                type="date"
                className="bg-transparent border-none text-xs text-charcoal-700 focus:ring-0 p-0 w-full sm:w-auto"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            </div>
            {(fromDate || toDate) && (
              <button
                onClick={() => { setFromDate(''); setToDate(''); }}
                className="p-1 text-red-500 hover:bg-red-50 rounded"
                title="Clear Dates"
              >
                <X size={14} />
              </button>
            )}
          </div>

          {/* Type Filter — hides Non-GST button completely when Hide Non-GST Mode is ON (#9) */}
          {!hideNonGst && (
            <div className="flex bg-white rounded-md border border-gray-300 p-1 shadow-sm">
              {(['ALL', 'GST', 'NON GST'] as const).map(type => (
                <button
                  key={type}
                  onClick={() => setTypeFilter(type)}
                  className={`px-3 py-1 text-xs font-bold rounded transition-colors cursor-pointer ${
                    typeFilter === type
                      ? 'bg-charcoal-900 text-white'
                      : 'text-gray-500 hover:bg-gray-100'
                  }`}
                >
                  {type === 'NON GST' ? 'Non-GST' : type}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex gap-3">
          <Button variant="outline" size="sm" onClick={fetchSales} className="bg-white hover:bg-gray-50">
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          </Button>
          {canExportData && (
            <Button onClick={handleExportExcel} variant="secondary" size="sm" className="shadow-sm border-green-600 text-green-700 hover:bg-green-50">
              <FileSpreadsheet size={16} className="mr-2 text-green-600" /> Export Excel
            </Button>
          )}
        </div>
      </div>

      {/* BULK SELECTION ACTION BAR */}
      {selectedBillIds.length > 0 && (canExportData || canEditBills) && (
        <div className="mx-4 lg:mx-6 mb-3 p-3 bg-charcoal-900 text-white rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg border border-gold-500/30">
          <div className="flex items-center gap-3 text-xs font-bold">
            <span className="bg-gold-500 text-charcoal-900 px-2.5 py-0.5 rounded-full font-mono">
              {selectedBillIds.length} Selected
            </span>
            <span className="text-gray-300">Choose action for selected bills:</span>
          </div>
          <div className="flex items-center gap-3">
            {canExportData && (
              <Button onClick={handleExportSelectedExcel} size="sm" className="bg-green-600 hover:bg-green-700 text-white text-xs gap-1.5">
                <FileSpreadsheet size={14} /> Export Selected to Excel
              </Button>
            )}
            {canEditBills && (
              <Button onClick={handleBulkDelete} size="sm" className="bg-red-600 hover:bg-red-700 text-white text-xs gap-1.5">
                <Trash2 size={14} /> Delete Selected ({selectedBillIds.length})
              </Button>
            )}
            <button onClick={() => setSelectedBillIds([])} className="text-xs text-gray-400 hover:text-white underline ml-2">
              Deselect All
            </button>
          </div>
        </div>
      )}

      {/* 3. TABLE & MOBILE CARDS AREA */}
      <div className="flex-1 px-4 lg:px-6 pb-24 lg:pb-6 lg:overflow-hidden flex flex-col print:hidden">
        <div className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden flex-col flex min-h-[380px] lg:min-h-0 lg:h-full">
          {/* Mobile Card List (< md) */}
          <div className="md:hidden divide-y divide-gray-100 overflow-y-auto flex-1">
            {loading ? (
              <div className="py-16 text-center text-gray-400">
                <RefreshCw className="animate-spin text-gold-500 mx-auto mb-2" size={24} />
                <span className="text-xs font-bold uppercase">Retrieving Records...</span>
              </div>
            ) : paginatedSales.length === 0 ? (
              <div className="py-16 text-center text-gray-400 text-sm italic">
                No sales records found matching your filters.
              </div>
            ) : (
              paginatedSales.map(sale => (
                <div
                  key={sale.id}
                  onClick={() => handleOpenSaleSummary(sale)}
                  className="p-3.5 space-y-2 cursor-pointer active:bg-gold-50/40"
                >
                  <div className="flex justify-between items-start gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-xs text-royal-900">{sale.bill_no}</span>
                        {!hideNonGst && (
                          <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold uppercase border ${sale.sale_type === 'gst' ? 'bg-purple-50 text-purple-700 border-purple-200' : 'bg-gray-100 text-gray-600 border-gray-200'}`}>
                            {sale.sale_type}
                          </span>
                        )}
                      </div>
                      <p className="font-bold text-sm text-charcoal-900 truncate mt-0.5">{sale.customers?.name || 'Walk-in Customer'}</p>
                      <p className="text-[11px] text-gray-500 font-mono">{formatDate(sale.bill_date)} • {sale.customers?.phone || '-'}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono font-bold text-base text-charcoal-900">{formatCurrency(sale.grand_total)}</p>
                      {sale.gst_amount > 0 && (
                        <p className="text-[10px] text-gray-400 font-mono">GST: {formatCurrency(sale.gst_amount)}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-gray-100" onClick={e => e.stopPropagation()}>
                    <button onClick={() => handlePrint(sale)} className="px-3 py-1 bg-gold-50 text-gold-700 border border-gold-500/30 rounded-md text-xs font-bold inline-flex items-center gap-1">
                      <Printer size={13} /> Print
                    </button>
                    {canEditBills && (sale.sale_type || '').toLowerCase() !== 'gst' && (
                      <button
                        onClick={() => openConvertToGstModal(sale)}
                        className="px-2.5 py-1 bg-purple-50 text-purple-700 border border-purple-200 rounded-md text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <ArrowRightLeft size={12} /> To GST
                      </button>
                    )}
                    {canEditBills && (
                      <>
                        <button onClick={() => onEdit?.(sale.id)} className="px-2.5 py-1 bg-blue-50 text-blue-600 rounded-md text-xs font-bold inline-flex items-center gap-1">
                          <Edit2 size={13} /> Edit
                        </button>
                        <button onClick={() => handleDelete(sale.id)} className="p-1.5 bg-red-50 text-red-500 rounded-md">
                          <Trash2 size={14} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Desktop / Tablet Table (md+) */}
          <div className="hidden md:block overflow-auto flex-1">
            <table className="w-full min-w-[780px] text-left text-sm">
              <thead className="bg-gray-50 border-b border-gray-200 text-charcoal-700 font-bold uppercase text-[11px] tracking-wider sticky top-0 z-10">
                <tr>
                  <th className="py-3 px-4 text-center w-10">
                    <input 
                      type="checkbox"
                      className="rounded border-gray-300 text-gold-600 focus:ring-gold-500 cursor-pointer"
                      checked={paginatedSales.length > 0 && paginatedSales.every(s => selectedBillIds.includes(s.id.toString()))}
                      onChange={(e) => handleSelectAll(e.target.checked)}
                    />
                  </th>
                  <th className="py-3 px-6">Bill No</th>
                  <th className="py-3 px-6">Date</th>
                  <th className="py-3 px-6">Customer Details</th>
                  <th className="py-3 px-6 text-right">Subtotal</th>
                  <th className="py-3 px-6 text-right">Tax</th>
                  <th className="py-3 px-6 text-right">Grand Total</th>
                  {!hideNonGst && <th className="py-3 px-6 text-center">Type</th>}
                  <th className="py-3 px-6 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {loading ? (
                  <tr>
                    <td colSpan={9} className="py-20 text-center text-gray-400">
                      <div className="flex flex-col items-center gap-2">
                        <RefreshCw className="animate-spin text-gold-500" size={24} />
                        <span className="text-xs uppercase font-bold tracking-wide">Retrieving Records...</span>
                      </div>
                    </td>
                  </tr>
                ) : filteredSales.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-20 text-center text-gray-400">
                      No sales records found matching your filters.
                    </td>
                  </tr>
                ) : (
                  paginatedSales.map((sale) => {
                    const isSelected = selectedBillIds.includes(sale.id.toString());
                    return (
                      <tr
                        key={sale.id}
                        onClick={() => handleOpenSaleSummary(sale)}
                        className={`hover:bg-gold-50/25 transition-colors group cursor-pointer ${isSelected ? 'bg-gold-50/40' : ''}`}
                      >
                        <td className="py-4 px-4 text-center" onClick={e => e.stopPropagation()}>
                          <input 
                            type="checkbox"
                            className="rounded border-gray-300 text-gold-600 focus:ring-gold-500 cursor-pointer"
                            checked={isSelected}
                            onChange={(e) => handleSelectOne(sale.id.toString(), e.target.checked)}
                          />
                        </td>
                        <td className="py-4 px-6 font-bold text-charcoal-900 font-mono text-xs">{sale.bill_no}</td>
                        <td className="py-4 px-6 text-gray-600 text-xs">{formatDate(sale.bill_date)}</td>
                        <td className="py-4 px-6">
                          <div className="font-bold text-charcoal-800 text-sm">{sale.customers?.name || 'Walk-in Customer'}</div>
                          <div className="text-[10px] text-gray-400 font-mono uppercase tracking-wide">{sale.customers?.phone || '-'}</div>
                        </td>
                        <td className="py-4 px-6 text-right font-mono text-gray-500 text-xs">
                          {formatCurrency(sale.subtotal)}
                        </td>
                        <td className="py-4 px-6 text-right font-mono text-gray-500 text-xs">
                          {formatCurrency(sale.gst_amount)}
                        </td>
                        <td className="py-4 px-6 text-right font-mono font-bold text-charcoal-900 text-sm">
                          {formatCurrency(sale.grand_total)}
                        </td>
                      {!hideNonGst && (
                        <td className="py-4 px-6 text-center">
                          <span className={`text-[10px] px-2 py-0.5 rounded font-bold uppercase border ${sale.sale_type === 'gst'
                            ? 'bg-purple-50 text-purple-700 border-purple-100'
                            : 'bg-gray-100 text-gray-600 border-gray-200'
                            }`}>
                            {sale.sale_type}
                          </span>
                        </td>
                      )}
                      <td className="py-4 px-6 text-center" onClick={e => e.stopPropagation()}>
                        <div className="flex items-center justify-center gap-2">
                          <button
                            className="p-1.5 hover:bg-royal-50 rounded text-royal-800 transition-colors cursor-pointer"
                            title="View Bill Summary"
                            onClick={() => handleOpenSaleSummary(sale)}
                          >
                            <Eye size={16} />
                          </button>
                          <button
                            className="p-1.5 hover:bg-gold-50 rounded text-gold-600 transition-colors cursor-pointer"
                            title="Print Bill"
                            onClick={() => handlePrint(sale)}
                          >
                            <Printer size={16} />
                          </button>
                          {canEditBills && (sale.sale_type || '').toLowerCase() !== 'gst' && (
                            <button
                              className="px-2 py-1 bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-200 rounded text-[10px] font-bold uppercase inline-flex items-center gap-1 transition-colors cursor-pointer"
                              title="Convert Non-GST Bill to GST (Shows in Auditor Export)"
                              onClick={() => openConvertToGstModal(sale)}
                            >
                              <ArrowRightLeft size={12} /> To GST
                            </button>
                          )}
                          {canEditBills && (
                            <>
                              <button
                                className="p-1.5 hover:bg-blue-50 rounded text-blue-600 transition-colors"
                                title="Edit Bill"
                                onClick={() => onEdit?.(sale.id)}
                              >
                                <Edit2 size={16} />
                              </button>
                              <button
                                className="p-1.5 hover:bg-red-50 rounded text-red-500 transition-colors"
                                title="Delete Bill"
                                onClick={() => handleDelete(sale.id)}
                              >
                                <Trash2 size={16} />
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

          {/* PAGINATION FOOTER */}
          <div className="bg-gray-50 border-t border-gray-200 p-3 px-4 sm:px-6 flex flex-wrap justify-between items-center gap-2 text-xs">
            <div className="text-gray-500">
              Showing <span className="font-bold">{paginatedSales.length > 0 ? (currentPage - 1) * itemsPerPage + 1 : 0}</span> to <span className="font-bold">{Math.min(currentPage * itemsPerPage, filteredSales.length)}</span> of <span className="font-bold">{filteredSales.length}</span> records
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                disabled={currentPage === 1}
                className="p-1.5 rounded hover:bg-gray-200 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              >
                <ChevronLeft size={16} />
              </button>

              <span className="font-mono font-bold text-charcoal-700">
                Page {currentPage} / {totalPages || 1}
              </span>

              <button
                onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                disabled={currentPage === totalPages || totalPages === 0}
                className="p-1.5 rounded hover:bg-gray-200 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 4. PRINT PREVIEW (HIDDEN ON SCREEN) */}
      <div className="hidden print:block">
        {selectedBillForPrint && (
          <InvoicePrint
            billNo={selectedBillForPrint.bill_no}
            billDate={selectedBillForPrint.bill_date}
            saleType={selectedBillForPrint.sale_type.toUpperCase() === 'GST' ? 'GST' : 'NON GST'}
            customer={selectedBillForPrint.customers}
            items={selectedBillForPrint.items}
            allMetalRates={{}}
            totals={selectedBillForPrint.totals}
            oldGold={selectedBillForPrint.oldGold || { weight: 0, purity: 0, rate: 0, total: 0 }}
            oldSilver={selectedBillForPrint.oldSilver}
            mcValueAdded={selectedBillForPrint.mcValueAdded || { weight: 0, rate: 0, total: 0 }}
            paymentMethods={selectedBillForPrint.paymentMethods || []}
            discount={selectedBillForPrint.discount || 0}
          />
        )}
      </div>

      {/* 5. ON-SCREEN PRINT MODAL */}
      {showPrintModal && selectedBillForPrint && (
        <div className="fixed inset-0 z-[100] bg-charcoal-900/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-6 lg:p-8 print:hidden">
          <div className="bg-gray-100 w-full max-w-[1000px] h-full rounded-xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 border border-white/20">
            <div className="bg-charcoal-900 px-4 sm:px-8 py-3 sm:py-4 flex flex-wrap justify-between items-center gap-3 text-white shrink-0 shadow-lg">
              <div className="flex items-center gap-4">
                <div className="w-10 h-10 rounded-full bg-gold-500 text-charcoal-900 flex items-center justify-center font-bold shrink-0">
                  <Eye size={20} />
                </div>
                <div>
                  <h3 className="font-bold text-sm sm:text-base tracking-wide uppercase">Print Bill - {selectedBillForPrint.bill_no}</h3>
                  <p className="text-[11px] text-gold-400 font-bold uppercase tracking-wider mt-0.5">
                    {selectedBillForPrint.sale_type.toUpperCase() === 'GST' ? 'Mayakka Tax Invoice (A5)' : 'Mayakka Estimate (A5)'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <Button
                  onClick={() => window.print()}
                  variant="secondary"
                  className="bg-gold-500 text-charcoal-900 border-none hover:bg-gold-600 shadow-xl font-bold"
                >
                  <Printer size={18} className="mr-2" /> Send to Printer
                </Button>
                <button
                  onClick={() => setShowPrintModal(false)}
                  className="p-2 text-gray-400 hover:text-white transition-colors bg-white/10 rounded-full cursor-pointer"
                >
                  <X size={24} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto bg-gray-200 p-2 sm:p-6 lg:p-8 custom-scrollbar">
              <div className="w-full flex justify-start sm:justify-center">
                <div className="shrink-0">
                  <InvoicePrint
                  isScreenPreview
                  billNo={selectedBillForPrint.bill_no}
                  billDate={selectedBillForPrint.bill_date}
                  saleType={selectedBillForPrint.sale_type.toUpperCase() === 'GST' ? 'GST' : 'NON GST'}
                  customer={selectedBillForPrint.customers}
                  items={selectedBillForPrint.items}
                  allMetalRates={{}}
                  totals={selectedBillForPrint.totals}
                  oldGold={selectedBillForPrint.oldGold || { weight: 0, purity: 0, rate: 0, total: 0 }}
                  oldSilver={selectedBillForPrint.oldSilver}
                  mcValueAdded={selectedBillForPrint.mcValueAdded || { weight: 0, rate: 0, total: 0 }}
                  paymentMethods={selectedBillForPrint.paymentMethods || []}
                  discount={selectedBillForPrint.discount || 0}
                />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 5B. CLICK-TO-VIEW BILL SUMMARY MODAL */}
      {summarySale && (
        <div className="fixed inset-0 z-50 bg-charcoal-900/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 print:hidden">
          <div className="bg-white w-full max-w-xl max-h-[90vh] rounded-2xl shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="bg-royal-900 text-white px-5 py-4 flex justify-between items-center shrink-0">
              <div>
                <span className="text-[10px] font-mono uppercase text-gold-400">
                  {formatDate(summarySale.bill_date)} • {(summarySale.sale_type || 'GST').toUpperCase()}
                </span>
                <h3 className="font-bold text-base text-white">Invoice {summarySale.bill_no}</h3>
              </div>
              <button onClick={() => setSummarySale(null)} className="text-gray-300 hover:text-white cursor-pointer">
                <X size={20} />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-2 p-3 rounded-xl bg-gray-50 border border-gray-200">
                <div><span className="text-gray-500">Customer:</span> <strong>{summarySale.customers?.name || 'Walk-in Customer'}</strong></div>
                <div><span className="text-gray-500">Phone:</span> <strong className="font-mono">{summarySale.customers?.phone || '—'}</strong></div>
                <div><span className="text-gray-500">Subtotal:</span> <strong className="font-mono">{formatCurrency(summarySale.subtotal || 0)}</strong></div>
                <div><span className="text-gray-500">GST Tax:</span> <strong className="font-mono">{formatCurrency(summarySale.gst_amount || 0)}</strong></div>
                {Number(summarySale.old_gold_amount || 0) > 0 && (
                  <div><span className="text-gray-500">Old Gold Ded:</span> <strong className="font-mono text-amber-700">-{formatCurrency(summarySale.old_gold_amount)}</strong></div>
                )}
                {Number(summarySale.discount || 0) > 0 && (
                  <div><span className="text-gray-500">Discount:</span> <strong className="font-mono text-rose-600">-{formatCurrency(summarySale.discount)}</strong></div>
                )}
                <div className="col-span-2 pt-2 border-t border-gray-200 flex justify-between text-sm font-mono">
                  <span className="font-sans font-bold text-royal-900">Grand Total</span>
                  <strong className="text-royal-900">{formatCurrency(summarySale.grand_total || 0)}</strong>
                </div>
              </div>

              <div className="border border-gray-200 rounded-xl overflow-hidden">
                <div className="bg-gray-50 px-3 py-2 font-bold uppercase text-[10px] text-royal-900 border-b border-gray-200">
                  Billed Items ({summarySaleItems.length})
                </div>
                {loadingSummaryItems ? (
                  <p className="p-4 text-center text-gray-400">Loading items...</p>
                ) : summarySaleItems.length === 0 ? (
                  <p className="p-4 text-center text-gray-400 italic">No line items stored.</p>
                ) : (
                  <div className="divide-y divide-gray-100">
                    {summarySaleItems.map((it, idx) => (
                      <div key={it.id || idx} className="px-3 py-2 flex justify-between items-center gap-2">
                        <div>
                          <p className="font-bold text-charcoal-900">{it.item_name}</p>
                          <p className="text-[10px] font-mono text-gray-500">
                            GW: {Number(it.gross_weight || it.weight || 0).toFixed(3)}g • NW: {Number(it.net_weight || it.weight || 0).toFixed(3)}g • Rate: ₹{Number(it.rate || 0).toLocaleString('en-IN')}
                            {Number(it.making_charges || 0) > 0 ? ` • MC: ₹${Number(it.making_charges).toLocaleString('en-IN')}` : ''}
                          </p>
                        </div>
                        <strong className="font-mono text-charcoal-900">{formatCurrency(it.line_total || 0)}</strong>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <div className="p-4 bg-gray-50 border-t border-gray-200 flex flex-wrap justify-between items-center gap-2 shrink-0">
              <Button size="sm" onClick={() => { const s = summarySale; setSummarySale(null); handlePrint(s); }} className="btn-gold-gradient">
                <Printer size={13} /> Print A5 Bill
              </Button>
              {canEditBills && (
                <div className="flex gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => { const id = summarySale.id; setSummarySale(null); onEdit?.(id); }}>
                    <Edit2 size={13} /> Edit Bill
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => { const id = summarySale.id; setSummarySale(null); handleDelete(id); }}>
                    <Trash2 size={13} /> Delete
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 6. CONVERT NON-GST TO GST MODAL (#9) */}
      {convertTargetSale && (() => {
        const rate = Number(settings.gst_rate) || 3;
        const origTotal = Number(convertTargetSale.grand_total || convertTargetSale.subtotal || 0);
        const previewTaxable = convertMode === 'inclusive'
          ? Number((origTotal / (1 + rate / 100)).toFixed(2))
          : Number(origTotal.toFixed(2));
        const previewGst = convertMode === 'inclusive'
          ? Number((origTotal - previewTaxable).toFixed(2))
          : Number((previewTaxable * (rate / 100)).toFixed(2));
        const previewGrand = convertMode === 'inclusive'
          ? origTotal
          : Number((previewTaxable + previewGst).toFixed(2));
        return (
          <div className="fixed inset-0 z-[110] bg-charcoal-900/75 backdrop-blur-sm flex items-center justify-center p-4 print:hidden">
            <div className="bg-white w-full max-w-md rounded-xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
              <div className="bg-purple-800 text-white px-5 py-4 flex justify-between items-center">
                <div>
                  <h3 className="font-bold text-sm uppercase tracking-wider flex items-center gap-2">
                    <ArrowRightLeft size={16} /> Convert Non-GST Bill to GST
                  </h3>
                  <p className="text-[11px] text-purple-200 mt-0.5">
                    Converted bill will automatically appear in Auditor Export (GSTR-1 &amp; HSN)
                  </p>
                </div>
                <button onClick={() => setConvertTargetSale(null)} className="text-purple-200 hover:text-white cursor-pointer">
                  <X size={20} />
                </button>
              </div>

              <div className="p-5 space-y-4">
                <div className="p-3 rounded-lg bg-gray-50 border border-gray-200 text-xs flex justify-between items-center">
                  <div>
                    <p className="font-bold text-charcoal-900">{convertTargetSale.customers?.name || 'Walk-in Customer'}</p>
                    <p className="font-mono text-[11px] text-gray-500">Original: {convertTargetSale.bill_no} • {formatDate(convertTargetSale.bill_date)}</p>
                  </div>
                  <div className="text-right font-mono font-bold text-sm text-charcoal-900">
                    {formatCurrency(origTotal)}
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-charcoal-600 mb-1">
                    GST Invoice Number
                  </label>
                  <input
                    type="text"
                    value={convertBillNo}
                    onChange={e => setConvertBillNo(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono font-bold border border-gray-300 rounded-lg focus:outline-none focus:border-purple-600"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-charcoal-600 mb-1.5">
                    How should {rate}% GST be applied?
                  </label>
                  <div className="grid grid-cols-1 gap-2">
                    <button
                      type="button"
                      onClick={() => setConvertMode('inclusive')}
                      className={`p-3 rounded-lg border text-left transition-all cursor-pointer ${
                        convertMode === 'inclusive'
                          ? 'border-purple-600 bg-purple-50 ring-1 ring-purple-500'
                          : 'border-gray-200 hover:bg-gray-50'
                      }`}
                    >
                      <p className="text-xs font-bold text-charcoal-900">Inclusive ({rate}% inside current total)</p>
                      <p className="text-[11px] text-gray-500 mt-0.5">
                        Grand Total stays {formatCurrency(origTotal)} — splits into Taxable + CGST ({rate / 2}%) + SGST ({rate / 2}%).
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => setConvertMode('exclusive')}
                      className={`p-3 rounded-lg border text-left transition-all cursor-pointer ${
                        convertMode === 'exclusive'
                          ? 'border-purple-600 bg-purple-50 ring-1 ring-purple-500'
                          : 'border-gray-200 hover:bg-gray-50'
                      }`}
                    >
                      <p className="text-xs font-bold text-charcoal-900">Exclusive (Add +{rate}% GST on top)</p>
                      <p className="text-[11px] text-gray-500 mt-0.5">
                        Taxable = {formatCurrency(origTotal)} + {rate}% GST → New Grand Total = {formatCurrency(origTotal * (1 + rate / 100))}.
                      </p>
                    </button>
                  </div>
                </div>

                <div className="p-3.5 rounded-lg bg-purple-950 text-white text-xs font-mono space-y-1">
                  <div className="flex justify-between text-purple-200">
                    <span>Taxable Value:</span>
                    <span>₹ {previewTaxable.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                  </div>
                  <div className="flex justify-between text-purple-200">
                    <span>CGST ({rate / 2}%) + SGST ({rate / 2}%):</span>
                    <span>₹ {previewGst.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                  </div>
                  <div className="flex justify-between font-bold text-gold-400 border-t border-white/15 pt-1 text-sm">
                    <span>Final GST Invoice Total:</span>
                    <span>₹ {previewGrand.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                  </div>
                </div>
              </div>

              <div className="p-4 bg-gray-50 border-t border-gray-200 flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setConvertTargetSale(null)}>Cancel</Button>
                <Button
                  size="sm"
                  onClick={handleConfirmConvertToGst}
                  disabled={converting}
                  className="bg-purple-700 hover:bg-purple-800 text-white border-none font-bold"
                >
                  <ArrowRightLeft size={14} /> {converting ? 'Converting...' : 'Confirm Convert to GST'}
                </Button>
              </div>
            </div>
          </div>
        );
      })()}

    </div>
  );
};
