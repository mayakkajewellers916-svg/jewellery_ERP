export interface MetalRates {
  goldStd: number;
  gold22k: number;
  gold18k: number;
  silver925: number;
  silver70: number;
  selamSilver: number;
}

export type StockStatus = 'in_stock' | 'out_of_stock' | 'sold';

export interface InventoryItem {
  id: string;
  barcode: string;
  item_name: string;
  category?: string;
  weight?: number;
  purity?: string;
  making_charges?: number;
  making_charges_type?: 'amt' | 'pct';
  stone_type?: string;
  hsn_code?: string;
  gst_rate?: number;
  price_per_gram?: number;
  net_price?: number;
  stock_status?: StockStatus;
  location?: string;
  remarks?: string;
  created_at?: string;
  metal_type?: string;
  huid?: string;
  gross_weight?: number;
  net_weight?: number;
  quantity?: number;
}

export interface BillItem {
  id: string;
  inventory_item_id?: string | number;
  barcode: string;
  category?: string;
  item_name: string;
  gross_weight: number;
  net_weight: number;
  weight: number;
  huid?: string;
  rate: number;
  making_charges: number;
  gst_rate: number;
  line_total: number;
  purity?: string;
  hsn_code?: string;
  sl_no?: number;
  metal_type?: string;
  weightInput?: string;
  grossWeightInput?: string;
  netWeightInput?: string;
  makingChargesInput?: string;
  makingChargesPercentage?: string;
  makingChargesAmount?: string;
  making_charges_type?: string;
  making_charges_input?: string;
}

export type Item = InventoryItem;

export interface OldGoldExchange {
  description: string;
  hsnCode: string;
  weight: number;
  purity: number;
  rate: number;
  total_value?: number;
}

export type PaymentMethodType = 'cash' | 'card' | 'upi' | 'cheque' | 'bank_transfer' | 'other';

export interface PaymentRecord {
  id: string;
  type: PaymentMethodType;
  amount: string;
  reference: string;
}

export interface Customer {
  id: number;
  customer_code?: string;
  name: string;
  guardian_name?: string;
  phone?: string;
  alt_phone?: string;
  email?: string;
  address?: string;
  city?: string;
  pincode?: string;
  aadhaar?: string;
  gstin?: string;
  pan?: string;
  dob?: string;
  anniversary?: string;
  customer_type?: 'Retail' | 'Wholesale' | 'VIP' | 'Girvi';
  notes?: string;
  created_at?: string;
}

export interface GirviItem {
  description: string;
  purity: string;
  pcs: number;
  gross_weight: number;
  net_weight: number;
  present_value: number;
}

export interface GirviLoan {
  id: number;
  ticket_no: string;
  loan_date: string;
  redemption_due_date: string;
  customer_id?: number | null;
  pawner_name: string;
  guardian_name?: string;
  phone?: string;
  address?: string;
  aadhaar_no?: string;
  pan_no?: string;
  monthly_income?: string;
  income_source?: string;
  principal_amount: number;
  interest_rate: number;
  interest_cycle?: string;
  total_pcs: number;
  gross_weight: number;
  net_weight: number;
  present_value: number;
  items_json?: string;
  status: 'active' | 'redeemed' | 'overdue';
  total_interest_paid?: number;
  principal_paid?: number;
  closed_date?: string | null;
  release_receipt_no?: string;
  release_date?: string | null;
  release_interest_amount?: number;
  release_total_amount?: number;
  billable_months?: number;
  release_payment_method?: string;
  release_notes?: string;
  notes?: string;
  created_at?: string;
}

export interface GirviPayment {
  id: number;
  loan_id: number;
  payment_date: string;
  payment_type: 'interest' | 'principal' | 'redemption';
  amount: number;
  payment_method?: string;
  notes?: string;
  created_at?: string;
}

export interface LayawayTransaction {
  id: number;
  bill_id: number;
  payment_date: string;
  amount: number;
  payment_method: string;
  reference_number?: string;
  notes?: string;
  created_at?: string;
  updated_at?: string;
}

export interface AdvanceBooking {
  id: number;
  bill_id: number;
  booking_date: string;
  delivery_date: string;
  advance_amount: number;
  total_amount: number;
  remaining_amount?: number;
  item_description: string;
  customer_notes: string;
  booking_status: 'active' | 'delivered' | 'cancelled' | 'completed';
  created_at: string;
  updated_at: string;
}

export interface AdvanceBookingPayment {
  id: number;
  booking_id: number;
  payment_date: string;
  amount: number;
  payment_method: string;
  installment_no: number;
  notes?: string;
  created_at?: string;
}

export interface Party {
  id: number;
  name: string;
  phone?: string;
  gstin?: string;
  address?: string;
  bank_holder_name?: string;
  bank_name?: string;
  bank_account_no?: string;
  bank_ifsc?: string;
  bank_branch?: string;
  notes?: string;
  created_at?: string;
}

export interface PartyTransaction {
  id: number;
  party_id: number;
  tx_date: string;
  tx_type: 'purchase' | 'payment' | 'return';
  description?: string;
  purchase_amount: number;
  paid_amount: number;
  metal_weight: number;
  metal_type?: string;
  payment_method?: string;
  reference_no?: string;
  notes?: string;
  created_at?: string;
}

export interface CustomerWalletTransaction {
  id: number;
  customer_id: number;
  tx_date: string;
  tx_type: 'deposit' | 'redemption' | 'refund';
  amount: number;
  payment_method?: string;
  bill_id?: number | null;
  bill_no?: string | null;
  gold_weight?: number;
  notes?: string;
  created_at?: string;
  customers?: Customer;
}

export interface ExpenseRecord {
  id: number;
  expense_date: string;
  category: string;
  description?: string;
  amount: number;
  tx_type: 'expense' | 'income' | 'capital' | 'drawing';
  payment_method?: string;
  reference_no?: string;
  notes?: string;
  created_at?: string;
}

export interface AppSettings {
  id: string;
  shop_name: string;
  proprietor_name?: string;
  tagline: string;
  address: string;
  state_name?: string;
  state_code?: string;
  gstin: string;
  phone: string;
  email: string;
  girvi_banker_name?: string;
  girvi_license_no?: string;
  girvi_default_interest?: number;
  bank_account_holder?: string;
  bank_name?: string;
  bank_account_no?: string;
  bank_ifsc?: string;
  bank_branch?: string;
  default_sale_type: 'GST' | 'NON GST';
  gst_rate: number;
  hide_nongst: boolean;
  show_staff_name?: boolean;
  theme_mode: 'light' | 'dark';
  categories: string[];
  rate_labels: Record<string, string>;
  terms_gold: string;
  terms_silver: string;
  terms_nosepin: string;
  terms_booking: string;
}
