
import React, { useState, useEffect, useRef } from 'react';
import {
  Plus,
  Trash2,
  Search,
  ScanLine,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Printer,
  X,
  FileText,
  Eye,
  CheckCircle,
  RefreshCw,
  Tag,
  Sparkles,
  Wallet
} from 'lucide-react';
import { Input, Button, Select, Card, toast } from '../components/UIComponents';
import { BillItem, PaymentRecord, Customer, InventoryItem } from '../types';
import { supabase } from '../supabaseClient';
import {
  generateBillNo,
  generateURDNo,
  createBill,
  createBillItems,
  updateBill,
  createCustomer,
  searchCustomers,
  deductInventoryStock,
  restoreInventoryStock,
  getCustomerWalletBalance,
  createCustomerWalletTransaction,
  hydrateInventoryItem
} from '../db';
import { useAppSettings } from '../utils/appSettings';
import { usePermissions } from '../utils/permissions';
import { InvoicePrint } from '../components/InvoicePrint';
import { ExchangePrint } from '../components/ExchangePrint';

// --- HELPERS ---

const formatCurrency = (amount: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 }).format(amount);

const numberToWords = (num: number): string => {
  const n = Math.round(Math.abs(num || 0));
  if (n === 0) return 'Zero Rupees Only';
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const toTwoDigits = (v: number) => (v < 20 ? ones[v] : `${tens[Math.floor(v / 10)]}${v % 10 ? ' ' + ones[v % 10] : ''}`);
  const toThreeDigits = (v: number) => {
    const h = Math.floor(v / 100);
    const rem = v % 100;
    return `${h ? ones[h] + ' Hundred' : ''}${h && rem ? ' ' : ''}${rem ? toTwoDigits(rem) : ''}`;
  };
  let rem = n;
  const parts: string[] = [];
  const crore = Math.floor(rem / 10000000); rem %= 10000000;
  const lakh = Math.floor(rem / 100000); rem %= 100000;
  const thousand = Math.floor(rem / 1000); rem %= 1000;
  if (crore) parts.push(`${toThreeDigits(crore)} Crore`);
  if (lakh) parts.push(`${toTwoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${toTwoDigits(thousand)} Thousand`);
  if (rem) parts.push(toThreeDigits(rem));
  return `Rupees ${parts.join(' ')} Only`;
};

const roundToWhole = (num: number) => Math.round(num);

interface SalesBillProps {
  billId?: string;
  onClearEdit?: () => void;
}

export const SalesBill: React.FC<SalesBillProps> = ({ billId, onClearEdit }) => {
  const { settings } = useAppSettings();
  const { session, isReadOnly, canAuthorizeNonGst } = usePermissions();
  const hideNonGst = !!settings.hide_nongst;
  const forceGstOnly = hideNonGst || !canAuthorizeNonGst;

  // --- AUTH / CONTEXT STATE ---
  const [staffId, setStaffId] = useState<string>(() => session.id || 'counter');
  const [loading, setLoading] = useState(false);

  // --- CUSTOMER SAVINGS WALLET STATE (#4) ---
  const [customerWalletBalance, setCustomerWalletBalance] = useState<number>(0);
  const [walletDeductInput, setWalletDeductInput] = useState<string>('');

  useEffect(() => {
    setStaffId(session.id || 'counter');
  }, [session.id]);

  const resetForm = () => {
    setBillNo('');
    setVoucherNo('');
    setBillDate(new Date().toISOString().split('T')[0]);
    setCustomer(null);
    setItems([]);
    setOldGoldExchange({
      weight: 0, weightInput: '', purity: '', rate: 0, rateInput: '', amountInput: '', total: 0, hsn_code: '7113', particulars: ''
    });
    setOldSilverExchange({
      particulars: '', weight: 0, weightInput: '', purity: '', rate: 0, rateInput: '', amountInput: '', total: 0
    });
    setDiscountInput('');
    setMcValueAdded({ weight: 0, weightInput: '', rate: 0, rateInput: '', total: 0 });
    setPaymentMethods([]);
    setAmountPayableInput('');
    setIsOldGoldOpen(false);
    setIsOldSilverOpen(false);
  };

  useEffect(() => {
    const loadBillData = async () => {
      if (!billId) {
        resetForm();
        try {
          const [nextNo, nextVNo] = await Promise.all([generateBillNo(), generateURDNo()]);
          setBillNo(nextNo);
          setVoucherNo(nextVNo);
        } catch (err) {
          console.error("Error fetching bill number:", err);
        }
        return;
      }

      try {
        setLoading(true);
        // Load bill
        const { data: bill, error: billError } = await supabase
          .from('bills')
          .select('*, customers(*)')
          .eq('id', billId)
          .single();

        if (billError) throw billError;

        // Load items
        const { data: billItems, error: itemsError } = await supabase
          .from('bill_items')
          .select('*')
          .eq('bill_id', billId)
          .order('sl_no', { ascending: true });

        if (itemsError) throw itemsError;

        // Set state
        setBillNo(bill.bill_no);
        setBillDate(bill.bill_date);

        // Normalize sale type for UI compatibility
        const rawType = (bill.sale_type || '').toUpperCase();
        const normalizedType = (rawType === 'NOGST' || rawType === 'NONGST' || rawType === 'NON_GST') ? 'NON GST' : rawType;
        setSaleType(normalizedType as 'GST' | 'NON GST');

        setCustomer(bill.customers as Customer);

        // Handle items
        const formattedItems: BillItem[] = (billItems || [])
          .filter(item => item.item_name !== 'Value Added / MC')
          .map(item => ({
            id: item.id,
            inventory_item_id: item.inventory_item_id || null,
            category: item.category || '',
            barcode: item.barcode || '',
            item_name: item.item_name,
            weight: item.weight,
            gross_weight: item.gross_weight || item.weight,
            net_weight: item.net_weight || item.weight,
            huid: item.huid || '',
            rate: item.rate,
            making_charges: item.making_charges,
            making_charges_type: item.making_charges_type || 'amt',
            making_charges_input: item.making_charges_input || '',
            gst_rate: 0,
            line_total: item.line_total,
            metal_type: item.metal_type,
            hsn_code: item.hsn_code || '711319',
            purity: item.purity || 'Standard'
          }));
        setItems(formattedItems);

        // Restore saved discount, old gold & old silver deductions on edit
        setDiscountInput(bill.discount && Number(bill.discount) > 0 ? String(bill.discount) : '');
        if (bill.old_gold_amount && Number(bill.old_gold_amount) > 0) {
          setOldGoldExchange({
            particulars: 'Old Gold Exchange',
            hsn_code: '7113',
            weight: 0,
            weightInput: '',
            purity: '',
            rate: 0,
            rateInput: '',
            amountInput: String(bill.old_gold_amount),
            total: Number(bill.old_gold_amount)
          });
          setIsOldGoldOpen(true);
        } else {
          setOldGoldExchange({
            particulars: '', hsn_code: '7113', weight: 0, weightInput: '', purity: '', rate: 0, rateInput: '', amountInput: '', total: 0
          });
          setIsOldGoldOpen(false);
        }
        if (bill.old_silver_amount && Number(bill.old_silver_amount) > 0) {
          setOldSilverExchange({
            particulars: 'URD Silver Exchange',
            weight: 0,
            weightInput: '',
            purity: '',
            rate: 0,
            rateInput: '',
            amountInput: String(bill.old_silver_amount),
            total: Number(bill.old_silver_amount)
          });
          setIsOldSilverOpen(true);
        } else {
          setOldSilverExchange({
            particulars: '', weight: 0, weightInput: '', purity: '', rate: 0, rateInput: '', amountInput: '', total: 0
          });
          setIsOldSilverOpen(false);
        }

        // Handle Value Added / MC
        const mcItem = billItems?.find(item => item.item_name === 'Value Added / MC');
        if (mcItem) {
          setMcValueAdded({
            weight: mcItem.weight,
            weightInput: mcItem.weight?.toString() || '',
            rate: mcItem.rate,
            rateInput: mcItem.rate?.toString() || '',
            total: mcItem.line_total
          });
        }

        // Handle Payments
        if (bill.payment_method) {
          try {
            const payments = JSON.parse(bill.payment_method);
            setPaymentMethods(payments);
          } catch (e) {
            console.error("Error parsing payments", e);
          }
        }

        toast({ title: "Bill Loaded", description: `Editing ${bill.bill_no}` });
      } catch (err: any) {
        console.error("Error loading bill:", err);
        toast({ title: "Error", description: "Failed to load bill data", variant: 'destructive' });
      } finally {
        setLoading(false);
      }
    };

    loadBillData();
  }, [billId]);

  // --- PRINT / PREVIEW STATE ---
  const [billMode, setBillMode] = useState<'gold' | 'silver' | 'nosepin'>('gold');
  const [activePrintView, setActivePrintView] = useState<'invoice' | 'exchange' | 'silver' | 'nosepin'>('invoice');
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [exchangeValuePct, setExchangeValuePct] = useState<string>('40%');
  const [returnValuePct, setReturnValuePct] = useState<string>('50%');

  // --- DUPLICATE BARCODE CATEGORY SELECTOR STATE ---
  const [duplicateBarcodeMatches, setDuplicateBarcodeMatches] = useState<any[]>([]);
  const [showDuplicateBarcodeModal, setShowDuplicateBarcodeModal] = useState(false);

  // --- CUSTOMER STATE ---
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerMatches, setCustomerMatches] = useState<Customer[]>([]);
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [showAddCustomerForm, setShowAddCustomerForm] = useState(false);
  const [newCustomerData, setNewCustomerData] = useState({ name: '', phone: '', address: '' });

  // --- METAL RATES STATE ---
  const [dailyGoldRate, setDailyGoldRate] = useState(0);
  const [allMetalRates, setAllMetalRates] = useState<Record<string, number>>({
    gold: 0,
    gold_916: 0,
    gold_750: 0,
    silver_92: 0,
    silver_70: 0,
    selam_silver: 0,
    nose_pin: 0,
  });

  const getDefaultPurity = (metalType: string) => {
    if (metalType === 'other') return '';
    if (metalType === 'gold_750') return '18K 750';
    if (metalType === 'silver_92') return '92.5 Silver';
    if (metalType === 'silver_70') return '70 Silver';
    if (metalType === 'selam_silver') return 'Selam Silver';
    return '22K 916';
  };

  // --- PRINT SNAPSHOT & AUTO-REFRESH STATE ---
  const [savedPrintData, setSavedPrintData] = useState<any>(null);
  const [billJustSaved, setBillJustSaved] = useState<boolean>(false);

  // --- BILL ITEM STATE ---
  const [items, setItems] = useState<BillItem[]>([]);
  const [newItem, setNewItem] = useState({
    barcode: '',
    inventory_item_id: '',
    category: '',
    item_name: '',
    huid: '',
    gross_weight: 0,
    grossWeightInput: '',
    net_weight: 0,
    netWeightInput: '',
    weight: 0,
    weightInput: '',
    rate: 0,
    rateInput: '',
    making_charges: 0,
    makingChargesInput: '',
    makingChargesAmount: '',
    makingChargesPercentage: '',
    purity: '22K 916',
    hsn_code: '711319',
    metal_type: 'gold',
  });

  // --- DEDICATED NOSE PIN SECTION STATE (Collapsed by default on mobile to keep POS clean!) ---
  const [isRatesExpandedMobile, setIsRatesExpandedMobile] = useState(false);
  const [isNosePinSectionOpen, setIsNosePinSectionOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [nosePinItem, setNosePinItem] = useState<{
    item_name: string;
    weightInput: string;
    amountInput: string;
    rateInput?: string;
  }>({
    item_name: 'Plain Nose Pin',
    weightInput: '',
    amountInput: '',
  });

  const [inventoryMatches, setInventoryMatches] = useState<any[]>([]);
  const [showInventoryDropdown, setShowInventoryDropdown] = useState(false);

  // --- BILL META STATE ---
  const [billDate, setBillDate] = useState(new Date().toISOString().split('T')[0]);
  const [billNo, setBillNo] = useState('');
  const [voucherNo, setVoucherNo] = useState('');
  const [saleType, setSaleType] = useState<'GST' | 'NON GST'>(() =>
    settings.hide_nongst || !canAuthorizeNonGst ? 'GST' : settings.default_sale_type || 'GST'
  );
  const GST_RATE = (Number(settings.gst_rate) || 3) / 100;

  useEffect(() => {
    if (forceGstOnly && saleType !== 'GST') {
      setSaleType('GST');
    }
  }, [forceGstOnly, saleType]);

  // Fetch Customer Savings Wallet Balance whenever customer changes (#4)
  useEffect(() => {
    const loadWallet = async () => {
      if (!customer?.id) {
        setCustomerWalletBalance(0);
        setWalletDeductInput('');
        return;
      }
      try {
        const bal = await getCustomerWalletBalance(customer.id);
        setCustomerWalletBalance(Math.max(0, bal));
      } catch {
        setCustomerWalletBalance(0);
      }
    };
    loadWallet();
  }, [customer?.id]);

  // --- OLD GOLD / URD GOLD STATE ---
  const [isOldGoldOpen, setIsOldGoldOpen] = useState(false);
  const [oldGoldExchange, setOldGoldExchange] = useState({
    particulars: '',
    hsn_code: '7113',
    weight: 0,
    weightInput: '',
    purity: '',
    rate: 0,
    rateInput: '',
    amountInput: '',
    total: 0,
  });

  // --- URD SILVER / OLD SILVER STATE ---
  const [isOldSilverOpen, setIsOldSilverOpen] = useState(false);
  const [oldSilverExchange, setOldSilverExchange] = useState({
    particulars: '',
    weight: 0,
    weightInput: '',
    purity: '',
    rate: 0,
    rateInput: '',
    amountInput: '',
    total: 0,
  });

  // --- DISCOUNT STATE ---
  const [discountInput, setDiscountInput] = useState<string>('');

  // --- VALUE ADDED / MC STATE ---
  const [mcValueAdded, setMcValueAdded] = useState({
    weight: 0,
    weightInput: '',
    rate: 0,
    rateInput: '',
    total: 0
  });

  // --- PAYMENT STATE ---
  const [paymentMethods, setPaymentMethods] = useState<PaymentRecord[]>([]);
  const [currentPayment, setCurrentPayment] = useState<{ type: string, amount: string, reference: string }>({
    type: 'cash', amount: '', reference: ''
  });

  // --- TOTALS STATE ---
  const [amountPayableInput, setAmountPayableInput] = useState<string>('');
  const [calculatedTotals, setCalculatedTotals] = useState({
    goldSubtotal: 0,
    silverSubtotal: 0,
    itemsSubtotal: 0,
    baseTaxable: 0,
    gstAmount: 0,
    grandTotal: 0,
    discount: 0
  });

  const isReverseCalculating = useRef(false);

  // --- EFFECTS ---

  // 1. Sync initial rate when rates are loaded or metal_type changes (do NOT depend on rateInput so backspace works cleanly)
  useEffect(() => {
    const currentTypeRate = (newItem.metal_type && newItem.metal_type !== 'other') ? (allMetalRates[newItem.metal_type] || (newItem.metal_type === 'gold' ? dailyGoldRate : 0)) : 0;
    if (currentTypeRate > 0 && !newItem.rateInput) {
      setNewItem(prev => ({
        ...prev,
        rateInput: currentTypeRate.toString(),
        rate: currentTypeRate
      }));
    }

    const currentNosePinRate = allMetalRates['nose_pin'] || allMetalRates['gold_750'] || 0;
    if (currentNosePinRate > 0 && !nosePinItem.rateInput) {
      setNosePinItem(prev => ({
        ...prev,
        rateInput: currentNosePinRate.toString(),
        rate: currentNosePinRate
      }));
    }
  }, [allMetalRates, newItem.metal_type]);

  useEffect(() => {
    const fetchRates = async () => {
      try {
        const { data } = await supabase
          .from('gold_rates')
          .select('*')
          .eq('effective_date', billDate);

        const ratesMap: Record<string, number> = {
          gold: 0, gold_916: 0, gold_750: 0,
          silver_92: 0, silver_70: 0, selam_silver: 0,
          nose_pin: 0
        };

        if (data && data.length > 0) {
          data.forEach(item => {
            ratesMap[item.metal_type] = parseFloat(item.rate_per_gram) || 0;
          });
          setAllMetalRates(ratesMap);
          setDailyGoldRate(ratesMap['gold'] || 0);
        } else {
          setAllMetalRates(ratesMap);
          setDailyGoldRate(0);
        }
      } catch (err) {
        console.error('Error fetching rates:', err);
      }
    };
    fetchRates();
  }, [billDate]);

  useEffect(() => {
    if (!customerSearch.trim()) {
      setCustomerMatches([]);
      setShowCustomerDropdown(false);
      return;
    }
    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const data = await searchCustomers(customerSearch);
        setCustomerMatches(data || []);
        setShowCustomerDropdown(true);
      } catch (err) {
        console.error(err);
      } finally {
        setIsSearching(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [customerSearch]);

  const lastAutoLookedUpRef = useRef<string>('');

  const populateSelectedItem = (item: any) => {
    const rawMetal = (item.metal_type || 'gold').toLowerCase();
    const rawPurity = (item.purity || '').toLowerCase();

    let mType = 'gold_916';
    let mappedPurity = '22K 916';

    if (rawPurity.includes('payal') || rawMetal.includes('selam')) {
      mType = 'selam_silver';
      mappedPurity = 'Selam Silver';
    } else if (rawPurity.includes('70') || rawMetal === 'silver_70') {
      mType = 'silver_70';
      mappedPurity = '70 Silver';
    } else if (rawMetal.includes('silver') || rawPurity.includes('925') || rawPurity.includes('92.5')) {
      mType = 'silver_92';
      mappedPurity = '92.5 Silver';
    } else if (rawPurity.includes('750') || rawPurity.includes('18k') || rawMetal === 'gold_750') {
      mType = 'gold_750';
      mappedPurity = '18K 750';
    } else if (rawPurity.includes('999') || rawPurity.includes('24k') || rawPurity.includes('pure')) {
      mType = 'gold';
      mappedPurity = '24K 999';
    } else {
      mType = allMetalRates.gold_916 > 0 ? 'gold_916' : 'gold';
      mappedPurity = '22K 916';
    }

    const applicableRate =
      allMetalRates[mType] ||
      (mType.startsWith('gold') ? allMetalRates.gold_916 || allMetalRates.gold || dailyGoldRate : allMetalRates.silver_92) ||
      Number(item.price_per_gram) ||
      0;

    const itemBarcode = (item.barcode || '').trim().toUpperCase();
    if (itemBarcode) {
      lastAutoLookedUpRef.current = itemBarcode;
    }

    const hydrated = hydrateInventoryItem(item);
    const mcVal = Number(hydrated.making_charges) || 0;
    const mcIsPct = hydrated.making_charges_type === 'pct';

    setNewItem(prev => ({
      ...prev,
      barcode: hydrated.barcode || prev.barcode || '',
      inventory_item_id: String(hydrated.id),
      category: hydrated.category || '',
      item_name: hydrated.category ? `${hydrated.item_name} [${hydrated.category}]` : hydrated.item_name,
      huid: hydrated.huid || '',
      gross_weight: hydrated.gross_weight || hydrated.weight || 0,
      grossWeightInput: (hydrated.gross_weight || hydrated.weight)?.toString() || '',
      net_weight: hydrated.net_weight || hydrated.weight || 0,
      netWeightInput: (hydrated.net_weight || hydrated.weight)?.toString() || '',
      weight: hydrated.net_weight || hydrated.weight || 0,
      weightInput: (hydrated.net_weight || hydrated.weight)?.toString() || '',
      rate: applicableRate,
      rateInput: applicableRate > 0 ? applicableRate.toString() : '',
      making_charges: mcVal,
      makingChargesInput: mcVal > 0 ? (mcIsPct ? `${mcVal}%` : mcVal.toString()) : '',
      makingChargesAmount: mcVal > 0 && !mcIsPct ? mcVal.toString() : '',
      makingChargesPercentage: mcVal > 0 && mcIsPct ? mcVal.toString() : '',
      metal_type: mType,
      purity: mappedPurity,
      hsn_code: hydrated.hsn_code || '711319'
    }));
    setShowInventoryDropdown(false);
    setShowDuplicateBarcodeModal(false);
    setDuplicateBarcodeMatches([]);
    toast({
      title: 'Barcode Scanned — Details Filled',
      description: `${hydrated.item_name} (${hydrated.category || 'General'}) • GW: ${Number(hydrated.gross_weight || hydrated.weight || 0).toFixed(3)}g • NW: ${Number(hydrated.net_weight || hydrated.weight || 0).toFixed(3)}g${mcVal > 0 ? ` • MC: ${mcIsPct ? `${mcVal}%` : `₹${mcVal}`}` : ''}`
    });
  };

  const lookupBarcodeInInventory = async (
    rawCode: string,
    options: { silentNotFound?: boolean } = {}
  ) => {
    const trimmed = rawCode.trim();
    if (!trimmed) return;

    const cleaned = trimmed.toUpperCase();
    const digitsOnly = cleaned.replace(/[^0-9]/g, '');
    const candidates = Array.from(
      new Set([
        cleaned,
        ...(digitsOnly ? [`MJ${digitsOnly}`, digitsOnly] : [])
      ])
    );

    try {
      const { data } = await supabase
        .from('items')
        .select('*')
        .in('barcode', candidates)
        .eq('stock_status', 'in_stock');

      if (!data || data.length === 0) {
        if (!options.silentNotFound) {
          toast({
            title: 'Barcode Not Found',
            description: `No in-stock item matches "${cleaned}".`,
            variant: 'destructive'
          });
        }
        return;
      }

      lastAutoLookedUpRef.current = cleaned;
      if (data.length === 1) {
        populateSelectedItem(data[0]);
      } else {
        setDuplicateBarcodeMatches(data);
        setShowDuplicateBarcodeModal(true);
      }
    } catch (err) {
      console.error('Barcode lookup error:', err);
    }
  };

  // Instant Barcode / 2D QR Lookup when scanning with Gobbler MJ2818C or typing inside Barcode / Scan input
  useEffect(() => {
    const raw = (newItem.barcode || '').trim();
    if (!raw) {
      lastAutoLookedUpRef.current = '';
      return;
    }
    const codeUpper = raw.toUpperCase();
    if (codeUpper.length < 4 || newItem.inventory_item_id || lastAutoLookedUpRef.current === codeUpper) {
      return;
    }
    // Wait slightly longer (280ms) if a long 2D QR payload is actively streaming from the USB HID scanner
    const isQrStream = raw.includes('|') || raw.includes(':') || raw.length > 16;
    const timer = setTimeout(() => {
      lookupBarcodeInInventory(raw, { silentNotFound: true });
    }, isQrStream ? 280 : 150);
    return () => clearTimeout(timer);
  }, [newItem.barcode, newItem.inventory_item_id, allMetalRates, dailyGoldRate]);

  // Global Hardware Barcode Scanner Listener — auto-populates WITHOUT needing Enter (#7)
  const scanBufferRef = useRef('');
  const lastScanKeyTimeRef = useRef(0);
  const scanBurstTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const flushScannedBuffer = (rawBuffer: string) => {
      const trimmed = rawBuffer.trim();
      if (trimmed.length < 4) return;
      const displayCode = trimmed.toUpperCase();
      lastAutoLookedUpRef.current = displayCode;
      setNewItem(prev => ({ ...prev, barcode: displayCode, inventory_item_id: '' }));
      lookupBarcodeInInventory(trimmed, { silentNotFound: false });
    };

    const handleScannerKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTypingInInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
      if (isTypingInInput) return;

      const now = Date.now();
      if (now - lastScanKeyTimeRef.current > 180) {
        scanBufferRef.current = '';
      }
      lastScanKeyTimeRef.current = now;

      if ((e.key === 'Enter' || e.key === 'Tab') && scanBufferRef.current.length >= 4) {
        e.preventDefault();
        scanBufferRef.current += '\n';
        if (scanBurstTimerRef.current) clearTimeout(scanBurstTimerRef.current);
        scanBurstTimerRef.current = setTimeout(() => {
          const code = scanBufferRef.current;
          scanBufferRef.current = '';
          flushScannedBuffer(code);
        }, 140);
      } else if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
        scanBufferRef.current += e.key;
        if (scanBurstTimerRef.current) clearTimeout(scanBurstTimerRef.current);
        // Auto-fire 160ms after rapid scanner burst ends (handles both 1D barcodes & multi-line 2D QR codes!)
        if (scanBufferRef.current.length >= 5) {
          scanBurstTimerRef.current = setTimeout(() => {
            const code = scanBufferRef.current;
            scanBufferRef.current = '';
            flushScannedBuffer(code);
          }, 160);
        }
      }
    };

    window.addEventListener('keydown', handleScannerKeyDown);
    return () => {
      window.removeEventListener('keydown', handleScannerKeyDown);
      if (scanBurstTimerRef.current) clearTimeout(scanBurstTimerRef.current);
    };
  }, [allMetalRates, dailyGoldRate]);

  useEffect(() => {
    const q = newItem.item_name.replace(/\[.*?\]/g, '').trim();
    if (!q || q.length < 2 || newItem.inventory_item_id) {
      setInventoryMatches([]);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        const { data } = await supabase
          .from('items')
          .select('*')
          .eq('stock_status', 'in_stock')
          .or(`item_name.ilike.%${q}%,category.ilike.%${q}%,huid.ilike.%${q}%`)
          .limit(8);

        setInventoryMatches(data || []);
      } catch (err) {
        console.log("Inventory lookup error", err);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [newItem.item_name, newItem.inventory_item_id]);

  useEffect(() => {
    const directAmt = parseFloat(oldGoldExchange.amountInput);
    const weight = parseFloat(oldGoldExchange.weightInput) || 0;
    const typedRate = parseFloat(oldGoldExchange.rateInput) || 0;

    if (!isNaN(directAmt) && directAmt > 0) {
      setOldGoldExchange(prev => ({
        ...prev,
        weight,
        rate: typedRate,
        total: Math.round(directAmt)
      }));
    } else if (weight > 0) {
      const effectiveRate = typedRate > 0 ? typedRate : (dailyGoldRate || 0);
      const total = Math.round(weight * effectiveRate);
      if (!oldGoldExchange.rateInput && dailyGoldRate > 0) {
        setOldGoldExchange(prev => ({ ...prev, weight, rate: effectiveRate, rateInput: dailyGoldRate.toString(), total }));
      } else {
        setOldGoldExchange(prev => ({ ...prev, weight, rate: effectiveRate, total }));
      }
    } else if (typedRate > 0) {
      // All other fields optional: allow user to directly write down the Rate/Value without weight
      setOldGoldExchange(prev => ({
        ...prev,
        weight: 0,
        rate: typedRate,
        total: Math.round(typedRate)
      }));
    } else {
      setOldGoldExchange(prev => ({ ...prev, weight: 0, rate: 0, total: 0 }));
    }
  }, [oldGoldExchange.amountInput, oldGoldExchange.weightInput, oldGoldExchange.rateInput, dailyGoldRate]);

  useEffect(() => {
    const directAmt = parseFloat(oldSilverExchange.amountInput);
    const wt = parseFloat(oldSilverExchange.weightInput) || 0;
    const rt = parseFloat(oldSilverExchange.rateInput) || 0;

    if (!isNaN(directAmt) && directAmt > 0) {
      setOldSilverExchange(prev => ({
        ...prev,
        weight: wt,
        rate: rt,
        total: Math.round(directAmt)
      }));
    } else if (wt > 0 && rt > 0) {
      setOldSilverExchange(prev => ({
        ...prev,
        weight: wt,
        rate: rt,
        total: Math.round(wt * rt)
      }));
    } else if (wt === 0 && rt > 0) {
      // All other fields optional: allow user to directly write down the Rate/Value without weight
      setOldSilverExchange(prev => ({
        ...prev,
        weight: 0,
        rate: rt,
        total: Math.round(rt)
      }));
    } else {
      setOldSilverExchange(prev => ({ ...prev, weight: wt, rate: rt, total: 0 }));
    }
  }, [oldSilverExchange.amountInput, oldSilverExchange.weightInput, oldSilverExchange.rateInput]);

  // --- CALCULATION ---

  useEffect(() => {
    if (isReverseCalculating.current) return;
    // Clear any stale saved snapshot whenever live bill inputs change so Print ALWAYS matches software screen
    setSavedPrintData(null);

    const goldItems = items.filter(i => ['gold', 'gold_916', 'gold_750'].includes(i.metal_type || ''));
    const silverItems = items.filter(i => ['silver_92', 'silver_70', 'selam_silver'].includes(i.metal_type || ''));

    const goldSubtotal = Number(goldItems.reduce((sum, item) => sum + Number(item.line_total || 0), 0).toFixed(2));
    const silverSubtotal = Number(silverItems.reduce((sum, item) => sum + Number(item.line_total || 0), 0).toFixed(2));
    const itemsSubtotal = Number(items.reduce((sum, item) => sum + Number(item.line_total || 0), 0).toFixed(2));

    const oldGoldValue = Number((oldGoldExchange.total || 0).toFixed(2));
    const oldSilverValue = Number((oldSilverExchange.total || 0).toFixed(2));
    const valueAddedMC = Number((mcValueAdded.total || 0).toFixed(2));

    const baseTaxableWithoutMc = itemsSubtotal - oldGoldValue - oldSilverValue;
    const preGstTotal = Number(Math.max(0, baseTaxableWithoutMc + valueAddedMC).toFixed(2));

    const gstRaw = saleType === 'GST' ? preGstTotal * GST_RATE : 0;
    const gstAmount = roundToWhole(gstRaw);

    const grandTotalBeforeDiscount = Number((saleType === 'GST' ? preGstTotal + gstAmount : preGstTotal).toFixed(2));

    // Strictly use ONLY explicit user-entered discount
    const effectiveDiscount = Math.max(0, parseFloat(discountInput) || 0);
    const exactRawNet = Math.max(0, grandTotalBeforeDiscount - effectiveDiscount);
    // Round Net Payable cleanly to whole rupee so Software Screen === Print Bill === Saved DB Total!
    const exactRoundedNet = Math.round(exactRawNet);
    const roundOff = Number((exactRoundedNet - exactRawNet).toFixed(2));

    setCalculatedTotals({
      goldSubtotal,
      silverSubtotal,
      itemsSubtotal,
      baseTaxable: preGstTotal,
      gstAmount,
      grandTotal: exactRoundedNet + effectiveDiscount,
      discount: effectiveDiscount,
      exactNetPayable: exactRoundedNet,
      roundOff
    } as any);

    setAmountPayableInput(exactRoundedNet > 0 ? String(exactRoundedNet) : '');
  }, [items, oldGoldExchange.total, oldSilverExchange.total, mcValueAdded.total, saleType, discountInput, GST_RATE]);

  const handleAmountPayableChange = (val: string) => {
    setAmountPayableInput(val);
    setSavedPrintData(null);
    const targetAmount = parseFloat(val);

    if (isNaN(targetAmount) || targetAmount < 0) return;

    isReverseCalculating.current = true;

    const itemsSubtotal = Number(items.reduce((sum, item) => sum + Number(item.line_total || 0), 0).toFixed(2));
    const oldGoldValue = Number((oldGoldExchange.total || 0).toFixed(2));
    const oldSilverValue = Number((oldSilverExchange.total || 0).toFixed(2));
    const baseTaxableWithoutMc = Number(Math.max(0, itemsSubtotal - oldGoldValue - oldSilverValue).toFixed(2));
    const gstOnBase = saleType === 'GST' ? roundToWhole(baseTaxableWithoutMc * GST_RATE) : 0;
    const baseGrandTotal = Number((baseTaxableWithoutMc + gstOnBase).toFixed(2));

    let newMcState = { ...mcValueAdded, total: 0 };
    let effectiveDiscount = 0;

    if (targetAmount < baseGrandTotal) {
      effectiveDiscount = Number((baseGrandTotal - targetAmount).toFixed(2));
      setDiscountInput(effectiveDiscount > 0 ? String(effectiveDiscount) : '');
      newMcState.total = 0;
    } else if (targetAmount > baseGrandTotal) {
      setDiscountInput('');
      const targetTaxable = saleType === 'GST' ? targetAmount / (1 + GST_RATE) : targetAmount;
      const requiredMcTotal = Math.max(0, targetTaxable - baseTaxableWithoutMc);
      newMcState.total = roundToWhole(requiredMcTotal);
      const currentWeight = parseFloat(mcValueAdded.weightInput) || 0;
      const currentRate = parseFloat(mcValueAdded.rateInput) || 0;

      if (currentWeight > 0) {
        const derivedRate = requiredMcTotal / currentWeight;
        newMcState.rate = derivedRate;
        newMcState.rateInput = derivedRate.toFixed(2);
      } else if (currentRate > 0) {
        const derivedWeight = requiredMcTotal / currentRate;
        newMcState.weight = derivedWeight;
        newMcState.weightInput = derivedWeight.toFixed(3);
      }
    } else {
      setDiscountInput('');
    }

    setMcValueAdded(newMcState);

    const preGstTotal = Number((baseTaxableWithoutMc + newMcState.total).toFixed(2));
    const gstRaw = saleType === 'GST' ? preGstTotal * GST_RATE : 0;
    const gstAmount = roundToWhole(gstRaw);
    const exactRawAfter = Number((preGstTotal + gstAmount - effectiveDiscount).toFixed(2));
    const roundOff = Number((targetAmount - exactRawAfter).toFixed(2));

    setCalculatedTotals(prev => ({
      ...prev,
      baseTaxable: preGstTotal,
      gstAmount,
      grandTotal: targetAmount + effectiveDiscount,
      discount: effectiveDiscount,
      exactNetPayable: targetAmount,
      roundOff
    } as any));

    setTimeout(() => {
      isReverseCalculating.current = false;
    }, 100);
  };

  // --- ACTIONS ---

  const handleSelectCustomer = (cust: Customer) => {
    setCustomer(cust);
    setCustomerSearch('');
    setShowCustomerDropdown(false);
  };

  const handleAddNewCustomer = async () => {
    if (!newCustomerData.name?.trim()) {
      toast({ title: "Validation Error", description: "Customer name is required", variant: 'destructive' });
      return;
    }
    try {
      const data = await createCustomer({
        name: newCustomerData.name.trim(),
        phone: newCustomerData.phone?.trim() || null,
        address: newCustomerData.address?.trim() || null
      });
      if (data) {
        setCustomer(data as Customer);
        setShowAddCustomerForm(false);
        setNewCustomerData({ name: '', phone: '', address: '' });
        toast({ title: "Customer Added", description: data.name });
      }
    } catch (err) {
      toast({ title: "Error", description: "Failed to add customer", variant: 'destructive' });
    }
  };

  const handleRateUpdate = async (metalKey: string, value: string) => {
    // 1. Update UI
    const numValue = parseFloat(value);
    const rate = isNaN(numValue) ? 0 : numValue;

    setAllMetalRates(prev => ({ ...prev, [metalKey]: rate }));
    if (metalKey === 'gold') setDailyGoldRate(rate);

    // Auto-sync rate into active item form if metalKey matches currently selected metal_type
    if (metalKey === newItem.metal_type) {
      setNewItem(prev => ({
        ...prev,
        rateInput: value,
        rate: rate
      }));
    }
    if (metalKey === 'nose_pin') {
      setNosePinItem(prev => ({
        ...prev,
        rateInput: value,
        rate: rate
      }));
    }

    // 2. Persist to DB
    if (!isNaN(numValue) && numValue > 0) {
      const { error } = await supabase
        .from('gold_rates')
        .upsert({
          effective_date: billDate,
          metal_type: metalKey,
          rate_per_gram: rate
        }, {
          onConflict: 'effective_date, metal_type'
        });

      if (error) {
        console.error("Failed to save rate:", error);
      }
    }
  };

  const handleAddItem = () => {
    const grossWeight = parseFloat(newItem.grossWeightInput) || 0;
    const netWeight = parseFloat(newItem.netWeightInput) || 0;
    if (!newItem.item_name || netWeight <= 0) {
      toast({ title: "Invalid Item", description: "Name and Net Weight are required", variant: 'destructive' });
      return;
    }
    const customRate = parseFloat(newItem.rateInput) || 0;
    const currentMetalRate = (newItem.metal_type && newItem.metal_type !== 'other') ? (allMetalRates[newItem.metal_type] || 0) : 0;
    const defaultRate = newItem.metal_type === 'other'
      ? 0
      : (currentMetalRate > 0 ? currentMetalRate : (newItem.metal_type.includes('gold') ? (allMetalRates['gold'] || dailyGoldRate) : 0));
    const finalRate = customRate > 0 ? customRate : (defaultRate > 0 ? defaultRate : newItem.rate);

    if (finalRate <= 0) {
      toast({ title: "Rate Missing", description: "Please enter a rate", variant: 'destructive' });
      return;
    }

    let making = 0;
    let mcType = 'amt';
    let mcInput = '';
    if (newItem.makingChargesAmount) {
      making = parseFloat(newItem.makingChargesAmount) || 0;
      mcType = 'amt';
      mcInput = newItem.makingChargesAmount;
    } else if (newItem.makingChargesPercentage) {
      making = (netWeight * finalRate) * (parseFloat(newItem.makingChargesPercentage) / 100);
      mcType = 'pct';
      mcInput = newItem.makingChargesPercentage;
    } else if (newItem.makingChargesInput) {
      if (newItem.makingChargesInput.includes('%')) {
        making = (netWeight * finalRate) * (parseFloat(newItem.makingChargesInput.replace('%', '')) / 100);
        mcType = 'pct';
        mcInput = newItem.makingChargesInput.replace('%', '');
      } else {
        making = parseFloat(newItem.makingChargesInput) || 0;
        mcType = 'amt';
        mcInput = newItem.makingChargesInput;
      }
    }

    making = Number(making.toFixed(2));
    const lineTotal = Number(((netWeight * finalRate) + making).toFixed(2));
    setItems([...items, {
      id: Date.now().toString(),
      inventory_item_id: newItem.inventory_item_id,
      barcode: newItem.barcode,
      category: newItem.category,
      item_name: newItem.item_name,
      huid: newItem.huid,
      gross_weight: grossWeight,
      net_weight: netWeight,
      weight: netWeight, // Sync weight with net_weight
      rate: finalRate,
      making_charges: making,
      making_charges_type: mcType,
      making_charges_input: mcInput,
      gst_rate: 0, line_total: lineTotal,
      metal_type: newItem.metal_type,
      hsn_code: newItem.hsn_code,
      purity: newItem.purity || (newItem.metal_type === 'other' ? 'Custom' : getDefaultPurity(newItem.metal_type))
    }]);

    const nextMetalType = newItem.metal_type || 'gold';
    const nextRate = nextMetalType !== 'other' ? (allMetalRates[nextMetalType] || (nextMetalType === 'gold' ? dailyGoldRate : 0)) : 0;

    setNewItem({
      barcode: '', inventory_item_id: '', category: '', item_name: '', huid: '', gross_weight: 0, grossWeightInput: '',
      net_weight: 0, netWeightInput: '', weight: 0, weightInput: '',
      rate: nextRate,
      rateInput: nextRate > 0 ? nextRate.toString() : '',
      making_charges: 0, makingChargesInput: '', makingChargesAmount: '',
      makingChargesPercentage: '',
      purity: nextMetalType === 'other' ? '' : getDefaultPurity(nextMetalType),
      hsn_code: '711319',
      metal_type: nextMetalType
    });
  };

  const handleAddNosePinItem = () => {
    const weight = parseFloat(nosePinItem.weightInput) || 0;
    const directAmt = parseFloat(nosePinItem.amountInput);
    const fallbackRate = allMetalRates['nose_pin'] || allMetalRates['gold_750'] || dailyGoldRate || 0;

    let lineTotal = 0;
    let finalRate = fallbackRate;

    if (!isNaN(directAmt) && directAmt > 0) {
      lineTotal = directAmt;
      finalRate = weight > 0 ? Math.round(directAmt / weight) : fallbackRate;
    } else if (weight > 0 && fallbackRate > 0) {
      lineTotal = Math.round(weight * fallbackRate);
      finalRate = fallbackRate;
    } else {
      toast({
        title: "Validation Error",
        description: "Please enter Amount (Amt) or Weight for the Nose Pin",
        variant: 'destructive'
      });
      return;
    }

    const itemName = nosePinItem.item_name?.trim() || 'Plain Nose Pin';

    setItems(prev => [...prev, {
      id: Date.now().toString(),
      barcode: '',
      category: 'Nose Pin',
      item_name: itemName,
      huid: '',
      gross_weight: weight,
      net_weight: weight,
      weight: weight,
      rate: finalRate,
      making_charges: 0,
      making_charges_type: 'amt',
      making_charges_input: '',
      gst_rate: 0,
      line_total: lineTotal,
      metal_type: 'gold_750',
      hsn_code: '711319',
      purity: '750'
    }]);

    toast({
      title: "Nose Pin Added",
      description: `${itemName} - ₹${lineTotal.toLocaleString()} ${weight > 0 ? `• ${weight.toFixed(3)}g` : ''}`
    });

    setNosePinItem({
      item_name: 'Plain Nose Pin',
      weightInput: '',
      amountInput: ''
    });
  };

  const handleRemoveItem = (id: string) => setItems(items.filter(i => i.id !== id));

  const handleAddPayment = () => {
    const amt = parseFloat(currentPayment.amount);
    if (isNaN(amt) || amt <= 0) {
      toast({ title: "Invalid Amount", description: "Please enter a valid payment amount", variant: 'destructive' });
      return;
    }
    setPaymentMethods([...paymentMethods, {
      id: Date.now().toString(),
      type: currentPayment.type as any,
      amount: currentPayment.amount,
      reference: currentPayment.reference
    }]);
    setCurrentPayment({ ...currentPayment, amount: '', reference: '' });
  };

  const handleRemovePayment = (id: string) => setPaymentMethods(paymentMethods.filter(p => p.id !== id));

  // --- PRINT / PREVIEW LOGIC & AUTO REFRESH ---

  const startFreshBill = async () => {
    resetForm();
    if (onClearEdit) onClearEdit();
    try {
      const [nextNo, nextVNo] = await Promise.all([generateBillNo(), generateURDNo()]);
      setBillNo(nextNo);
      setVoucherNo(nextVNo);
      const initialMetalRate = allMetalRates['gold'] || dailyGoldRate || 0;
      setNewItem({
        barcode: '', inventory_item_id: '', category: '', item_name: '', huid: '', gross_weight: 0, grossWeightInput: '',
        net_weight: 0, netWeightInput: '', weight: 0, weightInput: '',
        rate: initialMetalRate,
        rateInput: initialMetalRate > 0 ? initialMetalRate.toString() : '',
        making_charges: 0, makingChargesInput: '', makingChargesAmount: '',
        makingChargesPercentage: '',
        purity: '22K 916',
        hsn_code: '711319',
        metal_type: 'gold'
      });
      setBillJustSaved(false);
      setSavedPrintData(null);
      toast({ title: "New Bill Ready", description: `Refreshed automatically. Next Bill No: ${nextNo}` });
    } catch (err) {
      console.error("Error generating bill number for new bill:", err);
    }
  };

  useEffect(() => {
    const handleAfterPrint = () => {
      if (billJustSaved) {
        startFreshBill();
      }
    };
    window.addEventListener('afterprint', handleAfterPrint);
    return () => window.removeEventListener('afterprint', handleAfterPrint);
  }, [billJustSaved, allMetalRates, dailyGoldRate]);

  const handleOpenPreview = (type: 'invoice' | 'exchange' | 'silver' | 'nosepin') => {
    setActivePrintView(type);
    setShowPreviewModal(true);
  };

  const handleActualPrint = () => {
    setShowPreviewModal(false);
    setTimeout(() => {
      window.print();
    }, 180);
  };

  const handleClosePreview = () => {
    setShowPreviewModal(false);
    if (billJustSaved) {
      startFreshBill();
    }
  };

  const handleSaveBill = async () => {
    if (isReadOnly) {
      toast({
        title: 'Read-Only Access',
        description: 'Your role cannot create or update sales bills.',
        variant: 'destructive'
      });
      return;
    }
    const effectiveStaffId = staffId || session.id || 'counter';
    if (!customer || items.length === 0) {
      toast({
        title: 'Missing Details',
        description: 'Please select a customer and add at least one item to the bill.',
        variant: 'destructive'
      });
      return;
    }
    setLoading(true);
    try {
      const parsedUserPayable = parseFloat(amountPayableInput);
      const netGrandTotal =
        !isNaN(parsedUserPayable) && parsedUserPayable >= 0 && amountPayableInput.trim() !== ''
          ? parsedUserPayable
          : Math.max(0, calculatedTotals.grandTotal - (calculatedTotals.discount || 0));
      const exactDiscount = calculatedTotals.discount || 0;
      const snapshotTotals = {
        ...calculatedTotals,
        grandTotal: netGrandTotal + exactDiscount,
        exactNetPayable: netGrandTotal
      };
      const customBillNo = billNo.trim();
      const finalBillNo = customBillNo || await generateBillNo();

      if (customBillNo) {
        let checkQuery = supabase.from('bills').select('id').eq('bill_no', customBillNo);
        if (billId) {
          checkQuery = checkQuery.neq('id', billId);
        }
        const { data: existingBill } = await checkQuery.maybeSingle();
        if (existingBill) {
          toast({
            title: "Duplicate Bill Number",
            description: `Bill number "${customBillNo}" already exists. Please choose a different bill number.`,
            variant: 'destructive'
          });
          setLoading(false);
          return;
        }
      }

      if (!billNo.trim()) {
        setBillNo(finalBillNo);
      }

      const billData = {
        bill_no: finalBillNo,
        bill_date: billDate,
        customer_id: customer.id,
        staff_id: effectiveStaffId,
        sale_type: saleType === 'NON GST' ? 'nongst' : 'gst',
        subtotal: calculatedTotals.itemsSubtotal,
        gst_amount: calculatedTotals.gstAmount,
        grand_total: netGrandTotal,
        discount: calculatedTotals.discount || 0,
        old_gold_amount: oldGoldExchange.total || 0,
        old_silver_amount: oldSilverExchange.total || 0,
        payment_method: JSON.stringify(paymentMethods),
        bill_status: 'final'
      };

      let savedBill;
      if (billId) {
        // Restore previously deducted inventory stock before replacing bill items
        const { data: prevItems } = await supabase.from('bill_items').select('*').eq('bill_id', billId);
        if (prevItems && prevItems.length > 0) {
          await restoreInventoryStock(prevItems);
        }
        savedBill = await updateBill(parseInt(billId), billData);
        // Delete old items before re-inserting
        await supabase.from('bill_items').delete().eq('bill_id', billId);
      } else {
        savedBill = await createBill(billData);
        if (savedBill?.bill_no) setBillNo(savedBill.bill_no);
      }

      const billItems = items.map((item, idx) => ({
        bill_id: savedBill.id,
        inventory_item_id: (item.inventory_item_id && !isNaN(Number(item.inventory_item_id))) ? Number(item.inventory_item_id) : null,
        category: item.category || null,
        barcode: item.barcode || null,
        item_name: item.item_name,
        huid: item.huid || null,
        gross_weight: item.gross_weight,
        net_weight: item.net_weight,
        weight: item.weight, rate: item.rate, making_charges: item.making_charges,
        making_charges_type: item.making_charges_type || 'amt',
        making_charges_input: item.making_charges_input || '',
        line_total: item.line_total, sl_no: idx + 1, metal_type: item.metal_type,
        purity: item.purity || null
      }));

      if (mcValueAdded.total > 0) {
        billItems.push({
          bill_id: savedBill.id,
          inventory_item_id: null,
          category: 'Service',
          barcode: '',
          item_name: 'Value Added / MC',
          huid: '',
          gross_weight: parseFloat(mcValueAdded.weightInput) || 0,
          net_weight: parseFloat(mcValueAdded.weightInput) || 0,
          weight: parseFloat(mcValueAdded.weightInput) || 0,
          rate: parseFloat(mcValueAdded.rateInput) || 0,
          making_charges: 0,
          making_charges_type: 'amt',
          making_charges_input: '',
          line_total: mcValueAdded.total,
          sl_no: billItems.length + 1,
          metal_type: 'service',
          purity: null
        });
      }
      await createBillItems(savedBill.id, billItems);
      await deductInventoryStock(billItems);

      // If Savings Wallet payments were used on this bill, record automatic wallet deduction (#4)
      const walletPayments = paymentMethods.filter(p => p.reference === 'Savings Wallet');
      const totalWalletUsed = walletPayments.reduce((s, p) => s + (parseFloat(p.amount) || 0), 0);
      if (!billId && customer?.id && totalWalletUsed > 0) {
        const totalGoldWt = items.reduce((s, i) => s + (Number(i.net_weight || i.weight) || 0), 0);
        try {
          await createCustomerWalletTransaction({
            customer_id: customer.id,
            tx_date: billDate,
            tx_type: 'redemption',
            amount: totalWalletUsed,
            payment_method: 'wallet',
            bill_id: savedBill.id,
            bill_no: finalBillNo,
            gold_weight: totalGoldWt,
            notes: `Redeemed against Sales Bill ${finalBillNo}`
          });
          setCustomerWalletBalance(prev => Math.max(0, prev - totalWalletUsed));
        } catch (wErr) {
          console.warn('Wallet redemption log skipped:', wErr);
        }
      }

      // Snapshot current bill for printing/previewing (exact 1:1 match with software Net Payable)
      setSavedPrintData({
        billNo: finalBillNo,
        billDate,
        saleType,
        customer,
        items: [...items],
        allMetalRates: { ...allMetalRates },
        totals: snapshotTotals,
        mcValueAdded: { ...mcValueAdded },
        paymentMethods: [...paymentMethods],
        discount: exactDiscount,
        oldGold: {
          weight: parseFloat(oldGoldExchange.weightInput) || 0,
          rate: parseFloat(oldGoldExchange.rateInput) || 0,
          total: oldGoldExchange.total,
          purity: oldGoldExchange.purity,
          description: oldGoldExchange.particulars
        },
        oldSilver: {
          weight: parseFloat(oldSilverExchange.weightInput) || 0,
          rate: parseFloat(oldSilverExchange.rateInput) || 0,
          total: oldSilverExchange.total,
          purity: oldSilverExchange.purity,
          description: oldSilverExchange.particulars
        },
        voucherNo
      });
      setBillJustSaved(true);

      toast({ title: "Success", description: billId ? "Bill updated successfully!" : "Bill saved successfully!" });
      handleOpenPreview('invoice');
    } catch (err: any) {
      toast({ title: "Error Saving", description: err.message, variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  const totalPaid = paymentMethods.reduce((sum, p) => sum + (parseFloat(p.amount) || 0), 0);
  const parsedPayableBox = parseFloat(amountPayableInput);
  const finalPayable =
    !isNaN(parsedPayableBox) && amountPayableInput.trim() !== ''
      ? Math.max(0, parsedPayableBox)
      : Math.max(0, calculatedTotals.grandTotal - (calculatedTotals.discount || 0));
  const balanceDue = finalPayable - totalPaid;

  const activePrintData = savedPrintData || {
    billNo,
    billDate,
    saleType,
    customer,
    items,
    allMetalRates,
    totals: {
      ...calculatedTotals,
      grandTotal: finalPayable + (calculatedTotals.discount || 0),
      exactNetPayable: finalPayable
    },
    mcValueAdded,
    paymentMethods,
    discount: calculatedTotals.discount,
    oldGold: {
      weight: parseFloat(oldGoldExchange.weightInput) || 0,
      rate: parseFloat(oldGoldExchange.rateInput) || 0,
      total: oldGoldExchange.total,
      purity: oldGoldExchange.purity,
      description: oldGoldExchange.particulars
    },
    oldSilver: {
      weight: parseFloat(oldSilverExchange.weightInput) || 0,
      rate: parseFloat(oldSilverExchange.rateInput) || 0,
      total: oldSilverExchange.total,
      purity: oldSilverExchange.purity,
      description: oldSilverExchange.particulars
    },
    voucherNo
  };

  return (
    <div className="flex flex-col xl:flex-row min-h-full xl:h-full bg-app-bg relative print:block print:h-auto print:min-h-0 print:bg-white">

      {/* 1. PRINT COMPONENTS (STRICTLY FOR PRINTER — ALL SALES BILLS USE GOLD FORMAT EXCEPT URD) */}
      <div className="print-block">
        {activePrintView !== 'exchange' ? (
          <InvoicePrint
            billNo={activePrintData.billNo} billDate={activePrintData.billDate} saleType={activePrintData.saleType}
            customer={activePrintData.customer} items={activePrintData.items} allMetalRates={activePrintData.allMetalRates}
            totals={activePrintData.totals} mcValueAdded={activePrintData.mcValueAdded} paymentMethods={activePrintData.paymentMethods}
            discount={activePrintData.discount}
            oldGold={activePrintData.oldGold}
            oldSilver={activePrintData.oldSilver}
          />
        ) : (
          <ExchangePrint
            voucherNo={activePrintData.voucherNo} date={activePrintData.billDate} customer={activePrintData.customer}
            exchangeData={{
              particulars: activePrintData.oldGold.description, weight: activePrintData.oldGold.weight,
              rate: activePrintData.oldGold.rate, purity: activePrintData.oldGold.purity,
              hsn_code: '7113', total: activePrintData.oldGold.total
            }}
          />
        )}
      </div>

      {/* 2. ON-SCREEN PREVIEW MODAL */}
      {showPreviewModal && (
        <div className="fixed inset-0 z-[100] bg-charcoal-900/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-6 lg:p-8 print:hidden">
          <div className="bg-gray-100 w-full max-w-[1000px] h-full rounded-xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 border border-white/20">
            <div className="bg-charcoal-900 px-4 sm:px-8 py-3 sm:py-4 flex flex-wrap justify-between items-center gap-3 text-white shrink-0 shadow-lg">
              <div className="flex items-center gap-3 sm:gap-4">
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-gold-500 text-charcoal-900 flex items-center justify-center font-bold shrink-0">
                  <Eye size={18} />
                </div>
                <div>
                  <h3 className="font-bold text-sm sm:text-base tracking-wide uppercase">Print Format Preview</h3>
                  <div className="flex flex-wrap gap-1.5 sm:gap-2 mt-1">
                    <button
                      onClick={() => setActivePrintView('invoice')}
                      className={`px-3 py-1 rounded text-xs font-bold transition-all cursor-pointer ${activePrintView !== 'exchange' ? 'bg-gold-500 text-charcoal-900' : 'bg-charcoal-800 text-gray-300 hover:text-white'}`}
                    >
                      {saleType === 'GST' ? 'Sales Tax Invoice' : 'Sales Estimate'}
                    </button>
                    <button
                      onClick={() => setActivePrintView('exchange')}
                      className={`px-3 py-1 rounded text-xs font-bold transition-all cursor-pointer ${activePrintView === 'exchange' ? 'bg-pink-500 text-white' : 'bg-charcoal-800 text-gray-300 hover:text-white'}`}
                    >
                      URD Old Gold Voucher
                    </button>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                <Button
                  onClick={handleActualPrint}
                  variant="secondary"
                  size="sm"
                  className="bg-gold-500 text-charcoal-900 border-none hover:bg-gold-600 shadow-xl"
                >
                  <Printer size={16} className="mr-1.5" /> Print
                </Button>
                <button onClick={handleClosePreview} className="p-2 text-gray-400 hover:text-white transition-colors bg-white/10 rounded-full cursor-pointer">
                  <X size={20} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto bg-gray-200 p-2 sm:p-6 lg:p-8 custom-scrollbar">
              <div className="min-w-fit flex justify-center scale-[0.58] sm:scale-90 origin-top">
                {activePrintView !== 'exchange' ? (
                  <InvoicePrint
                    isScreenPreview
                    billNo={activePrintData.billNo} billDate={activePrintData.billDate} saleType={activePrintData.saleType}
                    customer={activePrintData.customer} items={activePrintData.items} allMetalRates={activePrintData.allMetalRates}
                    totals={activePrintData.totals} mcValueAdded={activePrintData.mcValueAdded} paymentMethods={activePrintData.paymentMethods}
                    discount={activePrintData.discount}
                    oldGold={activePrintData.oldGold}
                    oldSilver={activePrintData.oldSilver}
                  />
                ) : (
                  <ExchangePrint
                    isScreenPreview
                    voucherNo={activePrintData.voucherNo} date={activePrintData.billDate} customer={activePrintData.customer}
                    exchangeData={{
                      particulars: activePrintData.oldGold.description, weight: activePrintData.oldGold.weight,
                      rate: activePrintData.oldGold.rate, purity: activePrintData.oldGold.purity,
                      hsn_code: '7113', total: activePrintData.oldGold.total
                    }}
                  />
                )}
              </div>
            </div>
            <div className="p-4 bg-white border-t border-gray-200 text-center">
              <p className="text-[10px] text-gray-400 font-bold uppercase tracking-[0.2em] flex items-center justify-center gap-2">
                <CheckCircle size={12} className="text-green-500" /> Final verification check required before sealing the bill
              </p>
            </div>
          </div>
        </div>
      )}

      {/* 2B. DUPLICATE BARCODE CATEGORY SELECTOR MODAL */}
      {showDuplicateBarcodeModal && duplicateBarcodeMatches.length > 0 && (
        <div className="fixed inset-0 z-[110] bg-charcoal-900/70 backdrop-blur-sm flex items-center justify-center p-4 print:hidden">
          <div className="bg-white w-full max-w-lg rounded-xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="bg-royal-900 text-white px-5 py-4 flex justify-between items-center">
              <div className="flex items-center gap-2.5">
                <ScanLine size={18} className="text-gold-500" />
                <div>
                  <h3 className="font-bold text-sm uppercase tracking-wider">Multiple Items Match Barcode</h3>
                  <p className="text-[11px] text-gold-200 font-mono">{duplicateBarcodeMatches[0]?.barcode}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowDuplicateBarcodeModal(false)}
                className="text-gray-300 hover:text-white cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>
            <div className="p-4 space-y-2 max-h-80 overflow-y-auto">
              {duplicateBarcodeMatches.map(match => {
                const wt = match.net_weight || match.weight || match.gross_weight || 0;
                return (
                  <button
                    key={match.id}
                    type="button"
                    onClick={() => populateSelectedItem(match)}
                    className="w-full text-left p-3 rounded-lg border border-gray-200 hover:border-gold-500 hover:bg-gold-50/40 transition-all flex justify-between items-center cursor-pointer"
                  >
                    <div>
                      <p className="font-bold text-sm text-charcoal-900">{match.item_name}</p>
                      <p className="text-xs text-gray-500">
                        Category: <strong className="text-royal-900">{match.category || 'General'}</strong> • {match.purity || '22K'}
                      </p>
                    </div>
                    <div className="text-right font-mono">
                      <p className="text-xs font-bold text-gold-700">{wt.toFixed(3)} g</p>
                      {match.huid && <p className="text-[10px] text-gray-400">HUID: {match.huid}</p>}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 3. MAIN WORKSPACE */}
      <div className="flex-1 p-3 sm:p-5 lg:p-6 xl:overflow-y-auto xl:pb-32 space-y-4 sm:space-y-6 print:hidden min-w-0">
        {/* Metal Rates (Compact 1-line collapsible ticker on mobile; full 7-rate strip on md+) */}
        <div className="bg-gradient-to-r from-white via-[#FFFDF9] to-gold-50/40 px-3.5 sm:px-5 py-2.5 sm:py-3.5 rounded-xl shadow-sm border border-gold-500/25 flex flex-col md:flex-row md:items-center gap-2.5 md:gap-5 transition-all hover:shadow-luxury">
          <div
            onClick={() => setIsRatesExpandedMobile(prev => !prev)}
            className="flex items-center justify-between md:justify-start gap-2 md:border-r border-gold-500/20 md:pr-5 shrink-0 cursor-pointer md:cursor-default select-none"
          >
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-royal-700 animate-pulse"></span>
              <span className="text-royal-800 font-bold uppercase text-xs tracking-wider">Live Rates (₹/g)</span>
            </div>
            <div className="flex items-center gap-2 md:hidden text-[11px] font-mono font-bold text-charcoal-700">
              <span>22K: ₹{allMetalRates.gold_916 || allMetalRates.gold || 0}</span>
              <span className="text-gold-600">•</span>
              <span>Ag: ₹{allMetalRates.silver_92 || 0}</span>
              {isRatesExpandedMobile ? <ChevronUp size={15} className="text-royal-800" /> : <ChevronDown size={15} className="text-royal-800" />}
            </div>
          </div>
          <div className={`${isRatesExpandedMobile ? 'grid' : 'hidden md:grid'} flex-1 grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 sm:gap-3`}>
            {Object.entries({
              [settings.rate_labels.gold || 'Gold (Std)']: 'gold',
              [settings.rate_labels.gold_916 || 'Gold (22k)']: 'gold_916',
              [settings.rate_labels.gold_750 || 'Gold (18k)']: 'gold_750',
              [settings.rate_labels.silver_92 || 'Silver (925)']: 'silver_92',
              [settings.rate_labels.silver_70 || 'Silver (70)']: 'silver_70',
              [settings.rate_labels.selam_silver || 'Selam Silver']: 'selam_silver',
              [settings.rate_labels.nose_pin || 'Nose Pin']: 'nose_pin'
            }).map(([label, key]) => (
              <div key={key} className="text-center bg-gold-50/60 rounded-lg p-1.5 border border-gold-500/20">
                <label className="block text-[10px] uppercase text-royal-900 font-bold mb-1 tracking-wider truncate">{label}</label>
                <input
                  type="number"
                  className="w-full text-center font-mono font-bold text-charcoal-900 bg-white rounded border border-gold-500/25 outline-none focus:border-gold-500 focus:ring-1 focus:ring-gold-500/30 py-1.5 sm:py-1 text-xs shadow-sm transition-all"
                  value={allMetalRates[key] || ''}
                  onChange={(e) => handleRateUpdate(key, e.target.value)}
                  placeholder="Rate"
                />
              </div>
            ))}
          </div>
        </div>

        {/* Info Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
          <Card className="shadow-sm">
            {!showAddCustomerForm ? (
              <div className="flex items-end gap-3 relative">
                <div className="flex-1 relative">
                  <Input
                    label="Search Customer"
                    icon={isSearching ? <div className="animate-spin w-4 h-4 border-2 border-gold-500 rounded-full border-t-transparent" /> : <Search size={16} />}
                    placeholder="Phone or Name..."
                    value={customerSearch}
                    onChange={(e) => setCustomerSearch(e.target.value)}
                    onFocus={() => setShowCustomerDropdown(true)}
                  />
                  {showCustomerDropdown && customerMatches.length > 0 && (
                    <div className="absolute top-full left-0 w-full bg-white border border-gray-200 shadow-lg rounded-md mt-1 z-50 max-h-48 overflow-auto">
                      {customerMatches.map(cust => (
                        <div key={cust.id} className="p-3 hover:bg-gray-50 cursor-pointer border-b border-gray-100 last:border-0" onClick={() => handleSelectCustomer(cust)}>
                          <div className="flex justify-between items-center">
                            <p className="font-bold text-sm text-charcoal-900">{cust.name}</p>
                            {cust.customer_code && <span className="text-[10px] bg-charcoal-900 text-gold-500 px-1.5 py-0.5 rounded font-bold">{cust.customer_code}</span>}
                          </div>
                          <p className="text-xs text-gray-500">{cust.phone}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <Button variant="secondary" onClick={() => setShowAddCustomerForm(true)} className="mb-[1px]">+ New</Button>
              </div>
            ) : (
              <div className="space-y-3 p-1">
                <h4 className="text-xs font-bold uppercase text-gold-600">Add New Customer</h4>
                <div className="flex flex-col sm:flex-row gap-2">
                  <Input placeholder="Name *" value={newCustomerData.name} onChange={e => setNewCustomerData({ ...newCustomerData, name: e.target.value })} className="flex-1" />
                  <Input placeholder="Phone (Optional)" value={newCustomerData.phone} onChange={e => setNewCustomerData({ ...newCustomerData, phone: e.target.value })} className="flex-1" />
                </div>
                <Input placeholder="Address (Optional)" value={newCustomerData.address} onChange={e => setNewCustomerData({ ...newCustomerData, address: e.target.value })} />
                <div className="flex gap-2">
                  <Button size="sm" onClick={handleAddNewCustomer}>Save</Button>
                  <Button size="sm" variant="ghost" onClick={() => setShowAddCustomerForm(false)}>Cancel</Button>
                </div>
              </div>
            )}
            {customer && !showAddCustomerForm && (
              <div className="mt-3 space-y-2">
                <div className="p-3 bg-gold-100/50 rounded border border-gold-500/20 flex justify-between items-center">
                  <div>
                    <p className="font-bold text-charcoal-900">{customer.name}</p>
                    <p className="text-xs text-gray-600 font-mono">{customer.phone || customer.address || 'Walk-in / No phone'}</p>
                  </div>
                  <button onClick={() => setCustomer(null)} className="text-xs text-red-500 hover:underline cursor-pointer">Change</button>
                </div>

                {/* Live Customer Savings Wallet Banner (#4) */}
                {customerWalletBalance > 0 && (
                  <div className="p-3 rounded-lg bg-emerald-50/90 border border-emerald-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Wallet size={16} className="text-emerald-700 shrink-0" />
                      <div className="text-xs">
                        <span className="font-bold text-emerald-900 block">
                          Savings Wallet Balance: <span className="font-mono text-sm">₹{customerWalletBalance.toLocaleString('en-IN')}</span>
                        </span>
                        <span className="text-[10px] text-emerald-700">Deduct directly for this gold purchase</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        placeholder={String(Math.min(customerWalletBalance, Math.round(finalPayable || customerWalletBalance)))}
                        value={walletDeductInput}
                        onChange={e => setWalletDeductInput(e.target.value)}
                        className="w-24 px-2 py-1 text-xs font-mono font-bold bg-white border border-emerald-400 rounded outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const alreadyUsed = paymentMethods
                            .filter(p => p.reference === 'Savings Wallet')
                            .reduce((s, p) => s + (parseFloat(p.amount) || 0), 0);
                          const remainingWallet = Math.max(0, customerWalletBalance - alreadyUsed);
                          const reqAmt = parseFloat(walletDeductInput) || Math.min(remainingWallet, Math.round(balanceDue > 0 ? balanceDue : remainingWallet));
                          if (reqAmt <= 0 || reqAmt > remainingWallet) {
                            toast({
                              title: 'Invalid Wallet Amount',
                              description: `Available to redeem: ₹${remainingWallet.toLocaleString('en-IN')}`,
                              variant: 'destructive'
                            });
                            return;
                          }
                          setPaymentMethods(prev => [
                            ...prev,
                            { id: `wallet-${Date.now()}`, type: 'other', amount: String(reqAmt), reference: 'Savings Wallet' }
                          ]);
                          setWalletDeductInput('');
                          toast({
                            title: 'Savings Wallet Applied',
                            description: `₹${reqAmt.toLocaleString('en-IN')} deducted from wallet (Remaining: ₹${(remainingWallet - reqAmt).toLocaleString('en-IN')}).`
                          });
                        }}
                        className="px-2.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-[10px] font-bold uppercase rounded cursor-pointer whitespace-nowrap"
                      >
                        Use Wallet
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </Card>
          <Card className="shadow-sm">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-3">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-charcoal-800 uppercase tracking-wide">
                    Bill No.
                  </label>
                  {!billId && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const nextNo = await generateBillNo();
                          setBillNo(nextNo);
                          toast({ title: "Bill No. Refreshed", description: nextNo });
                        } catch (err) {
                          console.error("Failed to generate bill no:", err);
                        }
                      }}
                      title="Generate next sequential bill number"
                      className="text-[10px] text-gold-700 hover:text-gold-900 flex items-center gap-1 font-semibold hover:underline"
                    >
                      <RefreshCw size={10} /> Auto
                    </button>
                  )}
                </div>
                <Input
                  value={billNo}
                  isMonospaced
                  placeholder="e.g. MJ-0001"
                  onChange={(e) => setBillNo(e.target.value)}
                />
              </div>
              <div className="sm:col-span-5">
                <Input
                  type="date"
                  label="Bill Date"
                  value={billDate}
                  isMonospaced
                  onChange={(e) => setBillDate(e.target.value)}
                />
              </div>
              <div className="sm:col-span-4">
                <Select
                  label="Sale Type"
                  value={forceGstOnly ? 'GST' : saleType}
                  disabled={forceGstOnly}
                  onChange={(e) => setSaleType(e.target.value as any)}
                  options={
                    forceGstOnly
                      ? [{ value: 'GST', label: `GST (${settings.gst_rate || 3}%)` }]
                      : [{ value: 'GST', label: `GST (${settings.gst_rate || 3}%)` }, { value: 'NON GST', label: 'Non-GST (0%)' }]
                  }
                />
              </div>
            </div>
          </Card>
        </div>

        {/* Dedicated Nose Pin Section */}
        <div className={`rounded-xl border transition-all duration-200 overflow-hidden ${isNosePinSectionOpen ? 'border-amber-300 ring-1 ring-amber-200 bg-white' : 'border-gray-300 bg-white'}`}>
          <div
            onClick={() => setIsNosePinSectionOpen(!isNosePinSectionOpen)}
            className={`flex items-center justify-between p-4 cursor-pointer select-none ${isNosePinSectionOpen ? 'bg-gradient-to-r from-amber-50 to-orange-50/50 border-b border-amber-200' : 'bg-white hover:bg-gray-50'}`}
          >
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-amber-500 text-white flex items-center justify-center font-bold shadow-sm">
                <Sparkles size={16} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-extrabold uppercase tracking-wide text-sm text-charcoal-900">Nose Pin Section</h3>
                  <span className="px-2 py-0.5 bg-amber-100 text-amber-800 text-[10px] font-bold rounded-full border border-amber-300 uppercase">Dedicated Section</span>
                </div>
                <p className="text-[11px] text-gray-500 font-medium">Distinct Item Name, Metal Type, Purity & Daily Rate for Nose Pins</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="text-right hidden sm:block">
                <span className="text-[10px] uppercase font-bold text-gray-400 block">Nose Pin Rate</span>
                <span className="text-xs font-mono font-bold text-amber-800">
                  ₹{(allMetalRates['nose_pin'] || allMetalRates['gold_750'] || dailyGoldRate || 0).toLocaleString()}/g
                </span>
              </div>
              {isNosePinSectionOpen ? <ChevronUp size={20} className="text-amber-700" /> : <ChevronDown size={20} className="text-gray-500" />}
            </div>
          </div>

          {isNosePinSectionOpen && (
            <div className="p-5 space-y-4">
              {/* Quick Fill Chips for Item Name */}
              <div className="flex flex-wrap items-center gap-2 pb-2 border-b border-amber-100">
                <span className="text-[11px] font-bold text-charcoal-600 uppercase">Quick Item:</span>
                {['Plain Nose Pin', 'Stone Nose Pin', 'Diamond Nose Pin', 'Screw Nose Pin', 'Pressing Nose Pin', 'Mukku Pudaka'].map(name => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => setNosePinItem(prev => ({ ...prev, item_name: name }))}
                    className={`px-2.5 py-0.5 text-[11px] font-bold rounded border transition-all cursor-pointer ${
                      nosePinItem.item_name === name
                        ? 'bg-amber-500 text-charcoal-950 border-amber-600 shadow-sm'
                        : 'bg-white text-gray-700 border-gray-300 hover:bg-amber-50'
                    }`}
                  >
                    {name}
                  </button>
                ))}
              </div>

              {/* ONLY 3 USER-ENTERED FIELDS: ITEM NAME, WEIGHT, AND AMT */}
              <div className="grid grid-cols-12 gap-3 items-end">
                {/* 1. Item Name - Entered by user */}
                <div className="col-span-12 sm:col-span-5">
                  <Input
                    label="Item Name"
                    placeholder="Enter item name..."
                    value={nosePinItem.item_name}
                    onChange={e => setNosePinItem({ ...nosePinItem, item_name: e.target.value })}
                  />
                </div>

                {/* 2. Weight (g) - Entered by user */}
                <div className="col-span-6 sm:col-span-2">
                  <Input
                    label="Weight (g)"
                    type="number"
                    isMonospaced
                    placeholder="0.000"
                    value={nosePinItem.weightInput}
                    onChange={e => setNosePinItem({ ...nosePinItem, weightInput: e.target.value })}
                  />
                </div>

                {/* 3. Amt (₹) - Entered by user */}
                <div className="col-span-6 sm:col-span-3">
                  <Input
                    label="Amt (₹)"
                    type="number"
                    isMonospaced
                    placeholder="Enter amount"
                    value={nosePinItem.amountInput}
                    onChange={e => setNosePinItem({ ...nosePinItem, amountInput: e.target.value })}
                  />
                </div>

                {/* 4. Add Button */}
                <div className="col-span-12 sm:col-span-2 flex items-end">
                  <Button
                    type="button"
                    onClick={handleAddNosePinItem}
                    className="w-full bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs uppercase tracking-wider py-2.5 shadow-sm flex items-center justify-center gap-1.5"
                  >
                    <Plus size={16} />
                    <span>Add to Bill</span>
                  </Button>
                </div>

                {/* Computed Preview Hint */}
                <div className="col-span-12 flex justify-between items-center text-xs text-gray-500 pt-1 border-t border-amber-100">
                  <span>
                    Item: <strong>{nosePinItem.item_name || 'Plain Nose Pin'}</strong>
                    {nosePinItem.weightInput ? ` • Weight: ${parseFloat(nosePinItem.weightInput).toFixed(3)}g` : ''}
                  </span>
                  <span className="font-bold text-amber-800 font-mono text-sm">
                    {(() => {
                      const direct = parseFloat(nosePinItem.amountInput);
                      if (!isNaN(direct) && direct > 0) return `Total: ₹${direct.toLocaleString()}`;
                      const wt = parseFloat(nosePinItem.weightInput) || 0;
                      const rt = allMetalRates['nose_pin'] || allMetalRates['gold_750'] || dailyGoldRate || 0;
                      if (wt > 0 && rt > 0) return `Est: ₹${Math.round(wt * rt).toLocaleString()}`;
                      return 'Enter Amt';
                    })()}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Add Items (Barcode Scan + Inventory Search + Direct Entry) */}
        <Card title="Add New Item">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-12 gap-3 items-end mb-6">
            <div className="col-span-2 sm:col-span-2 lg:col-span-3">
              <Input
                label="Barcode / Scan (Auto-Fill)"
                icon={<ScanLine size={15} />}
                isMonospaced
                placeholder="Scan MJ... (instant)"
                value={newItem.barcode}
                onChange={(e) => {
                  const val = e.target.value.toUpperCase();
                  if (val !== lastAutoLookedUpRef.current) {
                    lastAutoLookedUpRef.current = '';
                  }
                  setNewItem({ ...newItem, barcode: val, inventory_item_id: '' });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newItem.barcode.trim()) {
                    e.preventDefault();
                    lookupBarcodeInInventory(newItem.barcode, { silentNotFound: false });
                  }
                }}
              />
            </div>
            <div className="col-span-2 sm:col-span-2 lg:col-span-4 relative">
              <Input
                label="Item Name"
                icon={<Search size={15} />}
                placeholder="Search stock or type..."
                value={newItem.item_name}
                onFocus={() => setShowInventoryDropdown(true)}
                onBlur={() => setTimeout(() => setShowInventoryDropdown(false), 180)}
                onChange={(e) => {
                  setNewItem({ ...newItem, inventory_item_id: '', item_name: e.target.value });
                  setShowInventoryDropdown(true);
                }}
              />
              {showInventoryDropdown && inventoryMatches.length > 0 && (
                <div className="absolute top-full left-0 w-full bg-white border border-gray-200 shadow-xl rounded-md mt-1 z-50 max-h-52 overflow-auto">
                  {inventoryMatches.map(inv => {
                    const wt = inv.net_weight || inv.weight || inv.gross_weight || 0;
                    return (
                      <div
                        key={inv.id}
                        className="p-2.5 hover:bg-gold-50 cursor-pointer border-b border-gray-100 last:border-0"
                        onMouseDown={() => populateSelectedItem(inv)}
                      >
                        <div className="flex justify-between items-center">
                          <span className="font-bold text-xs text-charcoal-900">{inv.item_name}</span>
                          <span className="text-[10px] font-mono font-bold text-gold-700">{wt.toFixed(3)}g</span>
                        </div>
                        <div className="text-[10px] text-gray-500 flex justify-between mt-0.5">
                          <span>{inv.barcode ? `${inv.barcode} • ` : ''}{inv.category || 'General'} • {inv.purity || '22K'}</span>
                          {inv.huid && <span className="font-mono">HUID: {inv.huid}</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="col-span-1 sm:col-span-2 lg:col-span-2"><Input label="HUID" isMonospaced value={newItem.huid} onChange={(e) => setNewItem({ ...newItem, huid: e.target.value })} /></div>
            <div className="col-span-1 sm:col-span-2 lg:col-span-3">
              <Select
                label="Metal"
                value={newItem.metal_type}
                options={[
                  { value: 'gold', label: 'Gold (Std)' },
                  { value: 'gold_916', label: 'Gold (22k)' },
                  { value: 'gold_750', label: 'Gold (18k)' },
                  { value: 'silver_92', label: 'Silver (92.5)' },
                  { value: 'silver_70', label: 'Silver (70)' },
                  { value: 'selam_silver', label: 'Selam Silver' },
                  { value: 'other', label: 'Other' },
                ]}
                onChange={e => {
                  const val = e.target.value;
                  const isOther = val === 'other';
                  const chosenRate = isOther ? 0 : (allMetalRates[val] || (val === 'gold' ? dailyGoldRate : 0));
                  setNewItem({
                    ...newItem,
                    metal_type: val,
                    purity: isOther ? '' : getDefaultPurity(val),
                    rate: chosenRate,
                    rateInput: chosenRate > 0 ? chosenRate.toString() : ''
                  });
                }}
              />
            </div>
            <div className="col-span-2 sm:col-span-2 lg:col-span-3">
              {newItem.metal_type === 'other' ? (
                <Input
                  label="Purity"
                  placeholder="Type purity..."
                  value={newItem.purity}
                  onChange={e => setNewItem({ ...newItem, purity: e.target.value })}
                />
              ) : (
                <Select
                  label="Purity"
                  value={newItem.purity}
                  options={[
                    { value: '22K 916', label: '22K 916' },
                    { value: '18K 750', label: '18K 750' },
                    { value: '24K 999', label: '24K 999' },
                    { value: '92.5 Silver', label: '92.5 Silver' },
                    { value: '70 Silver', label: '70 Silver' },
                    { value: 'Selam Silver', label: 'Selam Silver' },
                  ]}
                  onChange={e => setNewItem({ ...newItem, purity: e.target.value })}
                />
              )}
            </div>
            <div className="col-span-1 sm:col-span-1 lg:col-span-2"><Input label="Gross Wt" type="number" isMonospaced value={newItem.grossWeightInput} onChange={(e) => setNewItem({ ...newItem, grossWeightInput: e.target.value })} /></div>
            <div className="col-span-1 sm:col-span-1 lg:col-span-2"><Input label="Net Wt" type="number" isMonospaced value={newItem.netWeightInput} onChange={(e) => setNewItem({ ...newItem, netWeightInput: e.target.value })} /></div>
            <div className="col-span-1 sm:col-span-2 lg:col-span-2">
              <Input
                label="Rate/Gm"
                type="number"
                isMonospaced
                placeholder={((allMetalRates[newItem.metal_type] || (newItem.metal_type === 'gold' ? dailyGoldRate : 0)) || '').toString()}
                value={newItem.rateInput}
                onChange={(e) => setNewItem({ ...newItem, rateInput: e.target.value })}
              />
            </div>
            <div className="col-span-1 sm:col-span-2 lg:col-span-2">
              <label className="block text-xs font-bold text-charcoal-800 mb-1.5 uppercase">MC</label>
              <div className="flex gap-1">
                <input type="number" placeholder="Amt" className="w-1/2 bg-white border border-app-border rounded-lg focus:border-gold-500 outline-none py-2.5 px-2 text-sm font-mono" value={newItem.makingChargesAmount} onChange={e => setNewItem({ ...newItem, makingChargesAmount: e.target.value, makingChargesPercentage: '' })} />
                <input type="number" placeholder="%" className="w-1/2 bg-white border border-app-border rounded-lg focus:border-gold-500 outline-none py-2.5 px-2 text-sm font-mono" value={newItem.makingChargesPercentage} onChange={e => setNewItem({ ...newItem, makingChargesPercentage: e.target.value, makingChargesAmount: '' })} />
              </div>
            </div>
            <div className="col-span-2 sm:col-span-4 lg:col-span-1 flex justify-end">
              <Button onClick={handleAddItem} className="w-full !px-3 h-[42px] bg-royal-900 text-gold-400 hover:bg-royal-800">
                <Plus size={20} />
                <span className="lg:hidden ml-1 text-xs">Add</span>
              </Button>
            </div>
          </div>
          {/* Mobile Item Cards (< md) */}
          <div className="md:hidden space-y-2.5">
            {items.length === 0 ? (
              <div className="p-4 text-center text-xs text-gray-400 italic border border-dashed border-gray-300 rounded-xl">
                No items added to this bill yet.
              </div>
            ) : (
              items.map((item, idx) => (
                <div key={item.id} className="p-3.5 rounded-xl border border-app-border bg-app-bg/60 space-y-2">
                  <div className="flex justify-between items-start gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-mono text-gray-400">#{idx + 1}</span>
                        <span className="font-bold text-sm text-charcoal-900 truncate">{item.item_name}</span>
                      </div>
                      <p className="text-[11px] text-gray-500 mt-0.5">
                        <span className="bg-gold-50 text-royal-900 px-1.5 py-0.5 rounded font-bold mr-1.5">{item.purity || 'Standard'}</span>
                        {item.huid && <span className="font-mono">HUID: {item.huid}</span>}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveItem(item.id)}
                      className="p-1.5 rounded-lg bg-red-50 text-red-500 shrink-0"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-app-border text-[11px] font-mono">
                    <div>
                      <span className="block text-[9px] font-sans uppercase text-gray-400">Net Wt</span>
                      <span className="font-bold text-charcoal-900">{(item.net_weight || 0).toFixed(3)}g</span>
                    </div>
                    <div>
                      <span className="block text-[9px] font-sans uppercase text-gray-400">Rate</span>
                      <span>₹{item.rate.toLocaleString()}</span>
                    </div>
                    <div>
                      <span className="block text-[9px] font-sans uppercase text-gray-400">MC</span>
                      <span>₹{Math.round(item.making_charges).toLocaleString()}</span>
                    </div>
                    <div className="sm:text-right">
                      <span className="block text-[9px] font-sans uppercase text-gray-400">Total</span>
                      <span className="font-bold text-royal-900">₹{Math.round(item.line_total).toLocaleString()}</span>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Desktop / Tablet Items Table (md+) */}
          <div className="hidden md:block border border-gray-200 rounded-md overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-sm">
              <thead className="bg-charcoal-900 text-white font-bold uppercase text-xs">
                <tr>
                  <th className="py-3 px-4">Item</th>
                  <th className="py-3 px-4">HUID</th>
                  <th className="py-3 px-4">Purity</th>
                  <th className="py-3 px-4 text-right">Gross Wt</th>
                  <th className="py-3 px-4 text-right">Net Wt</th>
                  <th className="py-3 px-4 text-right">Rate</th>
                  <th className="py-3 px-4 text-right">Making</th>
                  <th className="py-3 px-4 text-right">Total</th>
                  <th className="py-3 px-4 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 bg-white">
                {items.map((item) => (
                  <tr key={item.id} className="hover:bg-gray-50 transition-colors text-charcoal-900 font-medium">
                    <td className="py-3 px-4">{item.item_name}</td>
                    <td className="py-3 px-4 font-mono text-xs">{item.huid || '-'}</td>
                    <td className="py-3 px-4 font-mono text-xs"><span className="bg-gray-100 text-charcoal-900 px-1.5 py-0.5 rounded font-bold">{item.purity || 'Standard'}</span></td>
                    <td className="py-3 px-4 text-right font-mono text-gray-400">{item.gross_weight?.toFixed(3) || '0.000'}</td>
                    <td className="py-3 px-4 text-right font-mono font-bold">{item.net_weight?.toFixed(3) || '0.000'}</td>
                    <td className="py-3 px-4 text-right font-mono">{item.rate.toLocaleString()}</td>
                    <td className="py-3 px-4 text-right font-mono text-gray-600">{item.making_charges.toLocaleString()}</td>
                    <td className="py-3 px-4 text-right font-mono font-bold">{item.line_total.toLocaleString()}</td>
                    <td className="py-3 px-4 text-center"><button onClick={() => handleRemoveItem(item.id)} className="text-gray-400 hover:text-red-600 p-1"><Trash2 size={16} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Old Gold Section */}
        <div className={`rounded-lg border transition-all duration-200 overflow-hidden ${isOldGoldOpen ? 'border-pink-300 ring-1 ring-pink-200' : 'border-gray-300'}`}>
          <div onClick={() => setIsOldGoldOpen(!isOldGoldOpen)} className={`flex items-center justify-between p-4 cursor-pointer ${isOldGoldOpen ? 'bg-pink-50' : 'bg-white hover:bg-gray-50'}`}>
            <div className="flex items-center gap-4">
              <h3 className={`font-bold uppercase tracking-wide text-sm ${isOldGoldOpen ? 'text-pink-700' : 'text-charcoal-700'}`}>URD / Old Gold Exchange (Deduction)</h3>
              {oldGoldExchange.total > 0 && (
                <div className="flex items-center gap-2">
                  <span className="px-3 py-1 bg-pink-700 text-white text-[10px] font-bold uppercase rounded-full shadow-sm">
                    - ₹ {oldGoldExchange.total.toLocaleString()}
                  </span>
                  <button onClick={(e) => { e.stopPropagation(); handleOpenPreview('exchange'); }} className="flex items-center gap-1.5 px-3 py-1 bg-pink-600 text-white text-[10px] font-bold uppercase rounded-full shadow-sm hover:bg-pink-700 transition-colors">
                    <Eye size={12} /> Preview Exchange
                  </button>
                </div>
              )}
            </div>
            {isOldGoldOpen ? <ChevronUp size={20} className="text-pink-600" /> : <ChevronDown size={20} className="text-gray-500" />}
          </div>
          {isOldGoldOpen && (
            <div className="p-4 sm:p-5 bg-white border-t border-pink-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 sm:gap-4">
              <div className="sm:col-span-2 lg:col-span-4">
                <Input
                  label="Particulars (Optional)"
                  placeholder="e.g. Old Chain / Scrap Gold"
                  value={oldGoldExchange.particulars}
                  onChange={e => setOldGoldExchange({ ...oldGoldExchange, particulars: e.target.value })}
                />
              </div>
              <div className="lg:col-span-2">
                <Input
                  label="Wt (g) (Optional)"
                  type="number"
                  isMonospaced
                  placeholder="0.000"
                  value={oldGoldExchange.weightInput}
                  onChange={e => setOldGoldExchange({ ...oldGoldExchange, weightInput: e.target.value })}
                />
              </div>
              <div className="lg:col-span-2">
                <Input
                  label="Purity % (Optional)"
                  placeholder="e.g. 91.6%"
                  value={oldGoldExchange.purity}
                  onChange={e => setOldGoldExchange({ ...oldGoldExchange, purity: e.target.value })}
                />
              </div>
              <div className="lg:col-span-2">
                <Input
                  label="Rate (Optional)"
                  type="number"
                  isMonospaced
                  placeholder="Rate/g"
                  value={oldGoldExchange.rateInput}
                  onChange={e => setOldGoldExchange({ ...oldGoldExchange, rateInput: e.target.value })}
                />
              </div>
              <div className="lg:col-span-2">
                <Input
                  label="Amount (Optional)"
                  type="number"
                  isMonospaced
                  placeholder="Enter direct ₹"
                  value={oldGoldExchange.amountInput}
                  onChange={e => setOldGoldExchange({ ...oldGoldExchange, amountInput: e.target.value })}
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-12 flex flex-col sm:flex-row justify-between sm:items-center gap-2 mt-2 pt-2 border-t border-pink-100">
                <span className="text-xs text-gray-500 italic">* All fields are optional — directly write down Rate or Amount (or Weight × Rate).</span>
                <div className="bg-pink-50 px-4 py-2 rounded text-pink-700 font-bold border border-pink-200">
                  Old Gold Value: - {formatCurrency(oldGoldExchange.total)}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* URD Silver Section */}
        <div className={`rounded-lg border transition-all duration-200 overflow-hidden ${isOldSilverOpen ? 'border-slate-400 ring-1 ring-slate-300' : 'border-gray-300'}`}>
          <div onClick={() => setIsOldSilverOpen(!isOldSilverOpen)} className={`flex items-center justify-between p-4 cursor-pointer ${isOldSilverOpen ? 'bg-slate-100' : 'bg-white hover:bg-gray-50'}`}>
            <div className="flex items-center gap-4">
              <h3 className={`font-bold uppercase tracking-wide text-sm ${isOldSilverOpen ? 'text-slate-800' : 'text-charcoal-700'}`}>URD Silver Exchange (Deduction)</h3>
              {oldSilverExchange.total > 0 && (
                <span className="px-3 py-1 bg-slate-700 text-white text-[10px] font-bold uppercase rounded-full shadow-sm">
                  - ₹ {oldSilverExchange.total.toLocaleString()}
                </span>
              )}
            </div>
            {isOldSilverOpen ? <ChevronUp size={20} className="text-slate-800" /> : <ChevronDown size={20} className="text-gray-500" />}
          </div>
          {isOldSilverOpen && (
            <div className="p-4 sm:p-5 bg-white border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 sm:gap-4">
              <div className="sm:col-span-2 lg:col-span-4">
                <Input
                  label="Particulars (Optional)"
                  placeholder="e.g. Old Payal / Silver Coins"
                  value={oldSilverExchange.particulars}
                  onChange={e => setOldSilverExchange({ ...oldSilverExchange, particulars: e.target.value })}
                />
              </div>
              <div className="lg:col-span-2">
                <Input
                  label="Wt (g) (Optional)"
                  type="number"
                  isMonospaced
                  placeholder="0.000"
                  value={oldSilverExchange.weightInput}
                  onChange={e => setOldSilverExchange({ ...oldSilverExchange, weightInput: e.target.value })}
                />
              </div>
              <div className="lg:col-span-2">
                <Input
                  label="Purity (Optional)"
                  placeholder="e.g. 70%"
                  value={oldSilverExchange.purity}
                  onChange={e => setOldSilverExchange({ ...oldSilverExchange, purity: e.target.value })}
                />
              </div>
              <div className="lg:col-span-2">
                <Input
                  label="Rate (Optional)"
                  type="number"
                  isMonospaced
                  placeholder="Rate/g"
                  value={oldSilverExchange.rateInput}
                  onChange={e => setOldSilverExchange({ ...oldSilverExchange, rateInput: e.target.value })}
                />
              </div>
              <div className="lg:col-span-2">
                <Input
                  label="Amount (Optional)"
                  type="number"
                  isMonospaced
                  placeholder="Enter direct ₹"
                  value={oldSilverExchange.amountInput}
                  onChange={e => setOldSilverExchange({ ...oldSilverExchange, amountInput: e.target.value })}
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-12 flex flex-col sm:flex-row justify-between sm:items-center gap-2 mt-2 pt-2 border-t border-slate-100">
                <span className="text-xs text-gray-500 italic">* All fields are optional — directly write down Rate or Amount (or Weight × Rate).</span>
                <div className="bg-slate-100 px-4 py-2 rounded text-slate-800 font-bold border border-slate-300">
                  URD Silver Value: - {formatCurrency(oldSilverExchange.total)}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Action Panel (Stacks cleanly below on tablets/phones; pinned 420px right column on xl+ desktops) */}
      <div id="sales-summary-panel" className="w-full xl:w-[420px] bg-white border-t xl:border-t-0 xl:border-l border-gold-500/25 flex flex-col z-30 xl:h-full shadow-lg print:hidden shrink-0 scroll-mt-4 pb-36 lg:pb-20 xl:pb-0">
        <div className="p-4 sm:p-5 border-b border-royal-800 bg-gradient-to-r from-royal-900 to-royal-800 text-white font-bold uppercase tracking-wider text-sm flex justify-between items-center">
          <span className="text-gold-100">{billId ? `Editing Bill: ${billNo}` : (billNo ? `Bill: ${billNo}` : 'Summary')}</span>
          {billId && (
            <button
              onClick={onClearEdit}
              className="text-[10px] bg-red-500 hover:bg-red-600 text-white px-2 py-1 rounded transition-colors"
            >
              Cancel Edit
            </button>
          )}
        </div>
        <div className="flex-1 p-4 sm:p-6 space-y-5 sm:space-y-6 xl:overflow-y-auto">
          <div className="space-y-3 pb-6 border-b border-gray-200 text-sm">
            <div className="flex justify-between items-center"><span className="text-gray-500 font-medium">Subtotal</span><span className="font-mono font-bold">{formatCurrency(calculatedTotals.itemsSubtotal)}</span></div>
            {oldGoldExchange.total > 0 && <div className="flex justify-between items-center py-2 bg-pink-50 px-2 rounded -mx-2 font-bold text-pink-700"><span>Less: Old Gold</span><span className="font-mono">- {formatCurrency(oldGoldExchange.total)}</span></div>}
            {oldSilverExchange.total > 0 && (
              <div className="flex justify-between items-center py-2 bg-slate-100 px-2 rounded -mx-2 font-bold text-slate-800">
                <span>Less: URD Silver{oldSilverExchange.weightInput ? ` (${oldSilverExchange.weightInput}g)` : ''}</span>
                <span className="font-mono">- {formatCurrency(oldSilverExchange.total)}</span>
              </div>
            )}
            <div className="bg-gold-50/50 border border-gold-100 rounded p-3 my-2">
              <span className="text-[10px] font-bold text-gold-600 uppercase mb-2 block">Value Added (MC)</span>
              <div className="grid grid-cols-3 gap-2">
                <Input placeholder="Wt" isMonospaced className="!py-1 text-xs" value={mcValueAdded.weightInput} onChange={e => setMcValueAdded({ ...mcValueAdded, weightInput: e.target.value, weight: parseFloat(e.target.value) || 0, total: roundToWhole((parseFloat(e.target.value) || 0) * (mcValueAdded.rate)) })} />
                <Input placeholder="Rate" isMonospaced className="!py-1 text-xs" value={mcValueAdded.rateInput} onChange={e => setMcValueAdded({ ...mcValueAdded, rateInput: e.target.value, rate: parseFloat(e.target.value) || 0, total: roundToWhole((mcValueAdded.weight) * (parseFloat(e.target.value) || 0)) })} />
                <div className="flex items-center justify-end font-mono font-bold text-sm">{formatCurrency(mcValueAdded.total)}</div>
              </div>
            </div>
            <div className="border-t border-dashed border-gray-300 pt-2 mt-2">
              <div className="flex justify-between items-center text-xs text-gray-400"><span>{saleType === 'GST' ? 'Taxable' : 'Amount'}</span><span className="font-mono">{formatCurrency(calculatedTotals.baseTaxable)}</span></div>
              <div className="flex justify-between items-center font-bold"><span>GST ({saleType === 'GST' ? '3%' : '0%'})</span><span className="font-mono">{formatCurrency(calculatedTotals.gstAmount)}</span></div>
            </div>
            <div className="flex justify-between items-center py-1 bg-red-50/60 px-2 rounded -mx-2">
              <span className="text-red-700 font-bold text-xs uppercase">Discount (₹)</span>
              <input
                type="number"
                placeholder="0"
                className="w-24 text-right font-mono font-bold text-red-600 border border-red-300 rounded px-2 py-0.5 text-xs bg-white outline-none focus:border-red-500 focus:ring-1 focus:ring-red-300"
                value={discountInput}
                onChange={e => setDiscountInput(e.target.value)}
              />
            </div>
          </div>
          <div className="bg-gradient-to-br from-royal-900 via-royal-800 to-charcoal-900 rounded-xl p-6 text-center shadow-luxury border border-gold-500/30">
            <p className="text-xs text-gold-500 font-bold uppercase tracking-widest mb-4">Net Payable</p>
            <div className="inline-flex items-center border-b border-gold-500/30 pb-2 px-3 sm:px-4 gap-2 sm:gap-3 max-w-full"><span className="text-2xl text-gold-500 opacity-80">₹</span><input type="number" className="bg-transparent text-center text-3xl sm:text-4xl text-white font-bold outline-none w-44 sm:w-56" value={amountPayableInput} onChange={e => handleAmountPayableChange(e.target.value)} /></div>
            <p className="text-[10px] text-gold-100/70 mt-4 uppercase tracking-wider">{numberToWords(finalPayable)}</p>
          </div>
          <div className="bg-gray-50 p-4 rounded border border-gray-200">
            <h4 className="text-xs font-bold uppercase mb-3 flex items-center gap-2"><CreditCard size={14} /> Add Payment</h4>
            <div className="grid grid-cols-2 gap-3 mb-3">
              <Select value={currentPayment.type} onChange={e => setCurrentPayment({ ...currentPayment, type: e.target.value })} options={[{ value: 'cash', label: 'Cash' }, { value: 'upi', label: 'UPI' }, { value: 'card', label: 'Card' }]} />
              <Input type="number" placeholder="Amount" value={currentPayment.amount} onChange={e => setCurrentPayment({ ...currentPayment, amount: e.target.value })} />
            </div>
            <Button onClick={handleAddPayment} className="w-full bg-gold-500 text-white shadow-md">Add Payment</Button>
          </div>
          {paymentMethods.length > 0 && (
            <div className="border border-gray-200 rounded overflow-hidden">
              <table className="w-full text-xs divide-y divide-gray-100">
                {paymentMethods.map(p => (<tr key={p.id} className="bg-white"><td className="p-2 font-bold uppercase">{p.type}</td><td className="p-2 text-right font-mono font-bold">{formatCurrency(parseFloat(p.amount))}</td><td className="p-2 text-center w-8"><button onClick={() => handleRemovePayment(p.id)} className="text-gray-400 hover:text-red-500"><X size={14} /></button></td></tr>))}
                <tr className="bg-gray-50 font-bold border-t"> <td className="p-2">Paid:</td><td className="p-2 text-right">{formatCurrency(totalPaid)}</td><td></td></tr>
              </table>
            </div>
          )}
          <div className={`p-3 rounded border flex justify-between items-center font-bold uppercase text-xs ${balanceDue > 0.5 ? 'bg-red-50 text-red-600 border-red-200' : 'bg-green-50 text-green-600 border-green-200'}`}>
            <span>{balanceDue > 0.5 ? 'Balance Due' : 'Complete'}</span><span className="font-mono text-sm">{formatCurrency(Math.max(0, balanceDue))}</span>
          </div>
        </div>
        <div className="p-4 sm:p-6 bg-white border-t border-gray-200 space-y-3">
          <div className="grid grid-cols-2 gap-2 mb-2">
            <Button variant="secondary" size="sm" onClick={() => handleOpenPreview('invoice')} className="text-xs border-gold-500/30 text-gold-700 bg-gold-50/40 hover:bg-gold-100/60">
              <Eye size={14} className="mr-1" /> {saleType === 'GST' ? 'Tax Invoice (A5)' : 'Estimate (A5)'}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => handleOpenPreview('exchange')} className="text-xs border-pink-200 text-pink-600 hover:bg-pink-50">
              <Eye size={14} className="mr-1" /> URD Bill (A4)
            </Button>
          </div>
          <Button fullWidth onClick={handleSaveBill} className="h-12 sm:h-14 text-sm sm:text-base shadow-lg" disabled={loading || isReadOnly}>
            {loading ? <RefreshCw className="animate-spin mr-2" size={20} /> : <Printer size={20} className="mr-2" />}
            {isReadOnly ? 'READ-ONLY ACCESS' : billId ? 'UPDATE & PRINT' : 'SAVE & PRINT BILL'}
          </Button>
        </div>
      </div>

      {/* Mobile & Tablet Floating Quick Pay Pill (compact, non-intrusive above Mobile Bottom Dock) */}
      <button
        type="button"
        onClick={() => document.getElementById('sales-summary-panel')?.scrollIntoView({ behavior: 'smooth' })}
        className="xl:hidden fixed bottom-[72px] lg:bottom-5 right-3 z-30 bg-royal-900/95 backdrop-blur-md text-white border border-gold-500/60 pl-3.5 pr-2.5 py-2 rounded-full flex items-center gap-2.5 shadow-2xl print:hidden cursor-pointer active:scale-95 transition-transform"
      >
        <div className="text-left leading-tight">
          <span className="block text-[9px] uppercase tracking-wider text-gold-400 font-bold">
            {items.length} {items.length === 1 ? 'item' : 'items'}
            {balanceDue > 0.5 && totalPaid > 0 ? ` • Bal ₹${Math.round(balanceDue).toLocaleString('en-IN')}` : ''}
          </span>
          <span className="text-sm font-mono font-bold text-white">₹{Math.round(finalPayable).toLocaleString('en-IN')}</span>
        </div>
        <span className="px-3 py-1.5 rounded-full btn-gold-gradient text-[11px] font-bold uppercase tracking-wider">
          Pay & Print ↓
        </span>
      </button>
    </div>
  );
};
