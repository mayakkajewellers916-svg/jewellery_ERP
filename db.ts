import { supabase } from './supabaseClient';

// --- BILLS ---

export const generateBillNo = async () => {
  const [{ data: bills }, { data: exchanges }] = await Promise.all([
    supabase.from('bills').select('bill_no').order('id', { ascending: false }).limit(200),
    supabase.from('gold_exchanges').select('reference_no').order('id', { ascending: false }).limit(200)
  ]);

  let maxNum = 0;

  const extractNumber = (str: string) => {
    if (!str) return;
    const match = str.match(/MJ-(\d+)/i) || str.match(/(\d+)/);
    if (match) {
      const num = parseInt(match[1], 10);
      if (!isNaN(num) && num > maxNum && num < 1000000) maxNum = num;
    }
  };

  bills?.forEach(b => extractNumber(b.bill_no));
  exchanges?.forEach(e => extractNumber(e.reference_no));

  const nextNum = maxNum + 1;
  const padded = nextNum.toString().padStart(Math.max(4, nextNum.toString().length), '0');
  return `MJ-${padded}`;
};

export const restoreInventoryStock = async (billItems: any[]) => {
  if (!billItems || billItems.length === 0) return;

  for (const item of billItems) {
    if (item.item_name === 'Value Added / MC') continue;
    if (!item.inventory_item_id && !item.barcode && !item.item_name) continue;

    let existingItem: any = null;

    if (item.inventory_item_id) {
      const targetId = (typeof item.inventory_item_id === 'string' && !isNaN(Number(item.inventory_item_id)))
        ? Number(item.inventory_item_id)
        : item.inventory_item_id;

      const { data: byId } = await supabase
        .from('items')
        .select('*')
        .eq('id', targetId)
        .limit(1);

      if (byId && byId.length > 0) {
        existingItem = byId[0];
      }
    }

    if (!existingItem && item.barcode) {
      const { data: byBarcode } = await supabase
        .from('items')
        .select('*')
        .eq('barcode', item.barcode)
        .order('created_at', { ascending: false });

      if (byBarcode && byBarcode.length > 0) {
        const cleanName = (item.item_name || '').replace(/\[.*?\]/g, '').trim().toLowerCase();
        const billWt = item.net_weight || item.weight || 0;
        existingItem = byBarcode.find(i => {
          const matchCat = item.category && i.category && i.category.toLowerCase() === item.category.toLowerCase();
          const matchWt = billWt > 0 && Math.abs((i.net_weight || i.weight || 0) - billWt) < 0.005;
          const matchName = cleanName && (i.item_name || '').toLowerCase() === cleanName;
          return (matchCat && matchWt) || (matchName && matchWt);
        }) || byBarcode[0];
      }
    }

    if (existingItem) {
      const currentQty = existingItem.quantity !== undefined && existingItem.quantity !== null ? Number(existingItem.quantity) : 1;
      await supabase
        .from('items')
        .update({
          quantity: currentQty + 1,
          stock_status: 'in_stock'
        })
        .eq('id', existingItem.id);
    } else if (item.barcode) {
      let category = item.category || '';
      let cleanName = item.item_name || '';
      if (!category && cleanName.includes('[') && cleanName.includes(']')) {
        const match = cleanName.match(/^(.*?)\s*\[(.*?)\]$/);
        if (match) {
          cleanName = match[1].trim();
          category = match[2].trim();
        }
      }
      const wt = Number(item.net_weight || item.weight || item.gross_weight || 0);
      await supabase.from('items').insert([{
        barcode: item.barcode,
        item_name: cleanName || 'Restored Item',
        category: category || 'General',
        gross_weight: item.gross_weight || wt,
        net_weight: item.net_weight || wt,
        weight: wt,
        purity: item.purity || '22K (916)',
        metal_type: item.metal_type || 'Gold',
        making_charges: item.making_charges || 0,
        hsn_code: item.hsn_code || '711319',
        huid: item.huid || null,
        quantity: 1,
        stock_status: 'in_stock'
      }]);
    }
  }
};

export const deleteBill = async (id: number) => {
  const { data: billItems } = await supabase
    .from('bill_items')
    .select('*')
    .eq('bill_id', id);

  if (billItems && billItems.length > 0) {
    try {
      await restoreInventoryStock(billItems);
    } catch (restoreErr) {
      console.error('Error restoring inventory stock on bill deletion:', restoreErr);
    }
  }

  const { error: itemsError } = await supabase
    .from('bill_items')
    .delete()
    .eq('bill_id', id);

  if (itemsError) throw itemsError;

  const { error } = await supabase
    .from('bills')
    .delete()
    .eq('id', id);

  if (error) throw error;
};

export const getCustomerHistory = async (customerId: number) => {
  const { data, error } = await supabase
    .from('bills')
    .select('*, bill_items(*)')
    .eq('customer_id', customerId)
    .order('bill_date', { ascending: false });

  if (error) throw error;
  return data;
};

export const getCustomerBookings = async (customerId: number) => {
  const { data, error } = await supabase
    .from('advance_bookings')
    .select('*, bills(*)')
    .eq('bills.customer_id', customerId)
    .order('booking_date', { ascending: false });

  if (error) throw error;
  return data;
};

export const getCustomerLayaways = async (customerId: number) => {
  const { data, error } = await supabase
    .from('layaway_transactions')
    .select('*, bills(*)')
    .eq('bills.customer_id', customerId)
    .order('payment_date', { ascending: false });

  if (error) throw error;
  return data;
};

const stripOptionalBillColumns = (payload: any) => {
  const {
    old_gold_amount: _og,
    old_silver_amount: _os,
    wallet_deduction: _wd,
    ...rest
  } = payload;
  return rest;
};

export const createBill = async (billData: any) => {
  let attempts = 0;
  let currentBillData = { ...billData };

  while (attempts < 5) {
    let { data, error } = await supabase
      .from('bills')
      .insert(currentBillData)
      .select()
      .single();

    if (error && (
      error.message?.includes('old_silver_amount') ||
      error.message?.includes('old_gold_amount') ||
      error.message?.includes('wallet_deduction') ||
      error.message?.includes('schema cache')
    )) {
      currentBillData = stripOptionalBillColumns(currentBillData);
      const retry = await supabase.from('bills').insert(currentBillData).select().single();
      data = retry.data;
      error = retry.error;
    }

    if (!error) return data;

    if (error.code === '23505' || error.message?.includes('bills_bill_no_key') || error.message?.includes('unique constraint')) {
      attempts++;
      const freshNo = await generateBillNo();
      const match = freshNo.match(/MJ-(\d+)/i);
      const baseSeq = match ? parseInt(match[1], 10) : 1;
      const forcedSeq = baseSeq + (attempts - 1);
      const prefix = String(currentBillData.bill_no || '').startsWith('BK-') ? 'BK-MJ-' : 'MJ-';
      currentBillData.bill_no = `${prefix}${forcedSeq.toString().padStart(4, '0')}`;
    } else {
      throw error;
    }
  }

  throw new Error('Failed to save bill after multiple unique bill number retries.');
};

export const updateBill = async (id: number, billData: any) => {
  let { data, error } = await supabase
    .from('bills')
    .update(billData)
    .eq('id', id)
    .select()
    .single();

  if (error && (
    error.message?.includes('old_silver_amount') ||
    error.message?.includes('old_gold_amount') ||
    error.message?.includes('wallet_deduction') ||
    error.message?.includes('schema cache')
  )) {
    const retry = await supabase.from('bills').update(stripOptionalBillColumns(billData)).eq('id', id).select().single();
    data = retry.data;
    error = retry.error;
  }

  if (error) throw error;
  return data;
};

export const getBillById = async (id: number) => {
  const { data, error } = await supabase
    .from('bills')
    .select('*, customers(*)')
    .eq('id', id)
    .single();

  if (error) throw error;
  return data;
};

// --- BILL ITEMS ---

export const createBillItems = async (billId: number, items: any[]) => {
  const itemsWithBillId = items.map(item => {
    let invId = item.inventory_item_id;
    if (invId === '' || invId === undefined || invId === null || isNaN(Number(invId))) {
      invId = null;
    } else {
      invId = Number(invId);
    }
    return {
      ...item,
      bill_id: billId,
      inventory_item_id: invId
    };
  });

  const { data, error } = await supabase
    .from('bill_items')
    .insert(itemsWithBillId)
    .select();

  if (error) {
    const errText = `${error.message || ''} ${error.details || ''} ${error.hint || ''}`.toLowerCase();
    if (
      errText.includes('column') ||
      errText.includes('schema cache') ||
      errText.includes('purity') ||
      errText.includes('making_charges_type') ||
      errText.includes('inventory_item_id') ||
      errText.includes('category')
    ) {
      const sanitizedItems = itemsWithBillId.map(({
        purity: _p,
        making_charges_type: _mct,
        making_charges_input: _mci,
        inventory_item_id: _inv,
        category: _cat,
        ...rest
      }) => rest);
      const retry = await supabase
        .from('bill_items')
        .insert(sanitizedItems)
        .select();
      if (retry.error) throw retry.error;
      return retry.data;
    }
    throw error;
  }
  return data;
};

export const getBillItems = async (billId: number) => {
  const { data, error } = await supabase
    .from('bill_items')
    .select('*')
    .eq('bill_id', billId)
    .order('sl_no', { ascending: true });

  if (error) throw error;
  return data;
};

// --- CUSTOMERS ---
const KYC_MARKER = '\n<!--KYC_JSON:';
const KYC_END = '-->';

const hydrateCustomer = (row: any) => {
  if (!row) return row;
  const rawNotes: string = row.notes || '';
  const startIdx = rawNotes.indexOf(KYC_MARKER);
  if (startIdx !== -1) {
    const endIdx = rawNotes.indexOf(KYC_END, startIdx);
    if (endIdx !== -1) {
      try {
        const meta = JSON.parse(rawNotes.slice(startIdx + KYC_MARKER.length, endIdx));
        const cleanNotes = rawNotes.slice(0, startIdx).trim();
        return {
          ...meta,
          ...row,
          guardian_name: row.guardian_name || meta.guardian_name || '',
          alt_phone: row.alt_phone || meta.alt_phone || '',
          city: row.city || meta.city || '',
          pincode: row.pincode || meta.pincode || '',
          aadhaar: row.aadhaar || meta.aadhaar || '',
          pan: row.pan || meta.pan || '',
          gstin: row.gstin || meta.gstin || '',
          dob: row.dob || meta.dob || '',
          anniversary: row.anniversary || meta.anniversary || '',
          customer_type: row.customer_type || meta.customer_type || 'Retail',
          notes: cleanNotes
        };
      } catch {}
    }
  }
  return row;
};

const buildCustomerFallbackPayload = (customerData: any) => {
  const {
    id: _id,
    created_at: _ca,
    guardian_name,
    alt_phone,
    city,
    pincode,
    aadhaar,
    pan,
    gstin,
    dob,
    anniversary,
    customer_type,
    notes,
    ...baseFields
  } = customerData;
  const kycMeta: Record<string, any> = {};
  if (guardian_name) kycMeta.guardian_name = guardian_name;
  if (alt_phone) kycMeta.alt_phone = alt_phone;
  if (city) kycMeta.city = city;
  if (pincode) kycMeta.pincode = pincode;
  if (aadhaar) kycMeta.aadhaar = aadhaar;
  if (pan) kycMeta.pan = pan;
  if (gstin) kycMeta.gstin = gstin;
  if (dob) kycMeta.dob = dob;
  if (anniversary) kycMeta.anniversary = anniversary;
  if (customer_type) kycMeta.customer_type = customer_type;

  const cleanNotes = (notes || '').split(KYC_MARKER)[0].trim();
  const packedNotes =
    Object.keys(kycMeta).length > 0
      ? `${cleanNotes}${KYC_MARKER}${JSON.stringify(kycMeta)}${KYC_END}`
      : cleanNotes;

  return {
    ...baseFields,
    notes: packedNotes
  };
};

export const searchCustomers = async (searchTerm: string) => {
  const { data, error } = await supabase
    .from('customers')
    .select('*')
    .or(`phone.ilike.%${searchTerm}%,name.ilike.%${searchTerm}%`)
    .limit(10);

  if (error) throw error;
  return (data || []).map(hydrateCustomer);
};

export const getCustomers = async () => {
  const { data, error } = await supabase
    .from('customers')
    .select('*')
    .order('name', { ascending: true });

  if (error) throw error;
  return (data || []).map(hydrateCustomer);
};

export const createCustomer = async (customerData: any) => {
  const { id: _id, created_at: _ca, ...payload } = customerData;
  const { data, error } = await supabase
    .from('customers')
    .insert(payload)
    .select()
    .single();

  if (error) {
    const msg = `${error.message || ''} ${error.details || ''}`.toLowerCase();
    if (msg.includes('column') || msg.includes('schema cache')) {
      const retry = await supabase
        .from('customers')
        .insert(buildCustomerFallbackPayload(customerData))
        .select()
        .single();
      if (retry.error) throw retry.error;
      return hydrateCustomer(retry.data);
    }
    throw error;
  }
  return hydrateCustomer(data);
};

export const updateCustomer = async (id: number, customerData: any) => {
  const { id: _id, created_at: _ca, ...payload } = customerData;
  const { data, error } = await supabase
    .from('customers')
    .update(payload)
    .eq('id', id)
    .select()
    .single();

  if (error) {
    const msg = `${error.message || ''} ${error.details || ''}`.toLowerCase();
    if (msg.includes('column') || msg.includes('schema cache')) {
      const retry = await supabase
        .from('customers')
        .update(buildCustomerFallbackPayload(customerData))
        .eq('id', id)
        .select()
        .single();
      if (retry.error) throw retry.error;
      return hydrateCustomer(retry.data);
    }
    throw error;
  }
  return hydrateCustomer(data);
};

export const deleteCustomer = async (id: number) => {
  const { error: unlinkError } = await supabase
    .from('bills')
    .update({ customer_id: null })
    .eq('customer_id', id);

  if (unlinkError) {
    console.error('Error unlinking bills for customer:', unlinkError);
  }

  const { error } = await supabase
    .from('customers')
    .delete()
    .eq('id', id);

  if (error) throw error;
};

// --- ITEMS (INVENTORY) ---
const INV_META_MARKER = '\n<!--INV_META_JSON:';
const INV_META_END = '-->';

export const hydrateInventoryItem = (row: any) => {
  if (!row) return row;
  const rawRemarks: string = row.remarks || '';
  const startIdx = rawRemarks.indexOf(INV_META_MARKER);
  if (startIdx !== -1) {
    const endIdx = rawRemarks.indexOf(INV_META_END, startIdx);
    if (endIdx !== -1) {
      try {
        const meta = JSON.parse(rawRemarks.slice(startIdx + INV_META_MARKER.length, endIdx));
        const cleanRemarks = rawRemarks.slice(0, startIdx).trim();
        return {
          ...meta,
          ...row,
          making_charges_type: row.making_charges_type || meta.making_charges_type || 'amt',
          remarks: cleanRemarks
        };
      } catch {}
    }
  }
  return {
    ...row,
    making_charges_type: row.making_charges_type || 'amt'
  };
};

const buildInventoryFallbackPayload = (itemData: any) => {
  const { id: _id, created_at: _ca, making_charges_type, remarks, ...baseFields } = itemData;
  const cleanRemarks = String(remarks || '').split(INV_META_MARKER)[0].trim();
  const meta: Record<string, any> = {};
  if (making_charges_type && making_charges_type !== 'amt') {
    meta.making_charges_type = making_charges_type;
  }
  const packedRemarks =
    Object.keys(meta).length > 0
      ? `${cleanRemarks}${INV_META_MARKER}${JSON.stringify(meta)}${INV_META_END}`
      : cleanRemarks;
  return {
    ...baseFields,
    remarks: packedRemarks
  };
};

export const getInventoryItems = async () => {
  let allItems: any[] = [];
  let page = 0;
  const pageSize = 1000;
  let hasMore = true;

  while (hasMore) {
    const from = page * pageSize;
    const to = from + pageSize - 1;

    const { data, error } = await supabase
      .from('items')
      .select('*')
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) throw error;

    if (data && data.length > 0) {
      allItems = [...allItems, ...data.map(hydrateInventoryItem)];
      if (data.length < pageSize) {
        hasMore = false;
      } else {
        page++;
      }
    } else {
      hasMore = false;
    }
  }

  return allItems;
};

export const createInventoryItem = async (itemData: any) => {
  const { id: _id, created_at: _created_at, ...cleanData } = itemData;

  const { data, error } = await supabase
    .from('items')
    .insert(cleanData)
    .select();

  if (error) {
    const msg = `${error.message || ''} ${error.details || ''}`.toLowerCase();
    if (msg.includes('making_charges_type') || msg.includes('schema cache') || msg.includes('column')) {
      const retry = await supabase
        .from('items')
        .insert(buildInventoryFallbackPayload(itemData))
        .select();
      if (retry.error) throw retry.error;
      return retry.data && retry.data.length > 0 ? hydrateInventoryItem(retry.data[0]) : null;
    }
    throw error;
  }
  return data && data.length > 0 ? hydrateInventoryItem(data[0]) : null;
};

export const updateInventoryItem = async (id: string | number, itemData: any) => {
  const { id: _id, created_at: _created_at, ...cleanData } = itemData;
  const targetId = (typeof id === 'string' && !isNaN(Number(id))) ? Number(id) : id;

  const { data, error } = await supabase
    .from('items')
    .update(cleanData)
    .eq('id', targetId)
    .select();

  if (error) {
    const msg = `${error.message || ''} ${error.details || ''}`.toLowerCase();
    if (msg.includes('making_charges_type') || msg.includes('schema cache') || msg.includes('column')) {
      const retry = await supabase
        .from('items')
        .update(buildInventoryFallbackPayload(itemData))
        .eq('id', targetId)
        .select();
      if (retry.error) throw retry.error;
      return retry.data && retry.data.length > 0 ? hydrateInventoryItem(retry.data[0]) : null;
    }
    throw error;
  }
  return data && data.length > 0 ? hydrateInventoryItem(data[0]) : null;
};

export const deleteInventoryItem = async (id: string | number) => {
  const targetId = (typeof id === 'string' && !isNaN(Number(id))) ? Number(id) : id;

  const { error } = await supabase
    .from('items')
    .delete()
    .eq('id', targetId);

  if (error) throw error;
};

export const getItemByBarcode = async (barcode: string) => {
  const { data, error } = await supabase
    .from('items')
    .select('*')
    .eq('barcode', barcode)
    .limit(1);

  if (error) throw error;
  return data && data.length > 0 ? hydrateInventoryItem(data[0]) : null;
};

export const deductInventoryStock = async (billItems: any[]) => {
  for (const billItem of billItems) {
    if (billItem.item_name === 'Value Added / MC') continue;
    if (!billItem.barcode && !billItem.inventory_item_id) continue;

    let targetItem: any = null;

    if (billItem.inventory_item_id) {
      const targetId = (typeof billItem.inventory_item_id === 'string' && !isNaN(Number(billItem.inventory_item_id)))
        ? Number(billItem.inventory_item_id)
        : billItem.inventory_item_id;

      const { data: byId } = await supabase
        .from('items')
        .select('*')
        .eq('id', targetId)
        .limit(1);

      if (byId && byId.length > 0) {
        targetItem = byId[0];
      }
    }

    if (!targetItem && billItem.barcode) {
      const { data: matchedItems } = await supabase
        .from('items')
        .select('*')
        .eq('barcode', billItem.barcode)
        .order('created_at', { ascending: false });

      if (matchedItems && matchedItems.length > 0) {
        targetItem = matchedItems.find(i => {
          const matchCategory = billItem.category && i.category && i.category.toLowerCase().trim() === billItem.category.toLowerCase().trim();
          const matchWeight = (billItem.net_weight || billItem.weight) &&
            (Math.abs((i.net_weight || i.weight || 0) - (billItem.net_weight || billItem.weight || 0)) < 0.005);
          return matchCategory || matchWeight;
        }) || matchedItems[0];
      }
    }

    if (!targetItem) continue;

    const soldQty = 1;
    const currentQty = targetItem.quantity !== undefined && targetItem.quantity !== null ? Number(targetItem.quantity) : 1;
    const newQty = Math.max(0, currentQty - soldQty);

    if (newQty <= 0) {
      await supabase.from('items').delete().eq('id', targetItem.id);
    } else {
      await supabase
        .from('items')
        .update({ quantity: newQty, stock_status: 'in_stock' })
        .eq('id', targetItem.id);
    }
  }
};

// --- GOLD RATES ---

export const getDailyRates = async (date: string) => {
  const { data, error } = await supabase
    .from('gold_rates')
    .select('*')
    .eq('effective_date', date);

  if (error) throw error;
  return data;
};

// --- LAYAWAY TRANSACTIONS ---

export const getLayawayTransactions = async (billId?: number) => {
  let query = supabase
    .from('layaway_transactions')
    .select('*')
    .order('payment_date', { ascending: false });

  if (billId) {
    query = query.eq('bill_id', billId);
  }

  const { data, error } = await query;
  if (error) throw error;
  return data as any[];
};

export const getLayawayTransactionById = async (id: number) => {
  const { data, error } = await supabase
    .from('layaway_transactions')
    .select('*')
    .eq('id', id)
    .single();

  if (error) throw error;
  return data;
};

export const createLayawayTransaction = async (transaction: any) => {
  const { data, error } = await supabase
    .from('layaway_transactions')
    .insert(transaction)
    .select()
    .single();

  if (error) throw error;
  return data;
};

export const updateLayawayTransaction = async (id: number, updates: any) => {
  const { data, error } = await supabase
    .from('layaway_transactions')
    .update(updates)
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  return data;
};

export const deleteLayawayTransaction = async (id: number) => {
  const { error } = await supabase
    .from('layaway_transactions')
    .delete()
    .eq('id', id);

  if (error) throw error;
};

// --- ADVANCE BOOKINGS ---

export const getAdvanceBookings = async () => {
  const { data, error } = await supabase
    .from('advance_bookings')
    .select(`
      *,
      bills (
        *,
        customers (*)
      )
    `)
    .order('booking_date', { ascending: false });

  if (error) throw error;
  return data as any[];
};

export const getAdvanceBookingById = async (id: number) => {
  const { data, error } = await supabase
    .from('advance_bookings')
    .select(`
      *,
      bills (
        *,
        customers (*)
      )
    `)
    .eq('id', id)
    .single();

  if (error) throw error;
  return data;
};

export const createAdvanceBooking = async (booking: any) => {
  const payload = {
    booking_date: new Date().toISOString().split('T')[0],
    ...booking
  };
  const { data, error } = await supabase
    .from('advance_bookings')
    .insert(payload)
    .select()
    .single();

  if (error) throw error;
  return data;
};

export const updateAdvanceBooking = async (id: number, updates: any) => {
  const { data, error } = await supabase
    .from('advance_bookings')
    .update(updates)
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  return data;
};

export const deleteAdvanceBooking = async (id: number) => {
  const { data: booking } = await supabase
    .from('advance_bookings')
    .select('bill_id')
    .eq('id', id)
    .maybeSingle();

  const { error } = await supabase
    .from('advance_bookings')
    .delete()
    .eq('id', id);

  if (error) throw error;

  if (booking?.bill_id) {
    await supabase.from('bill_items').delete().eq('bill_id', booking.bill_id);
    await supabase
      .from('bills')
      .delete()
      .eq('id', booking.bill_id)
      .eq('bill_status', 'draft');
  }
};

// --- GOLD EXCHANGES (URD) ---

export const getExchanges = async () => {
  const { data, error } = await supabase
    .from('gold_exchanges')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    if (isMissingTableError(error)) {
      return readLocalTable('gold_exchanges').sort((a: any, b: any) =>
        (b.created_at || '') > (a.created_at || '') ? 1 : -1
      );
    }
    throw error;
  }
  return await mergeOrSyncWithLocal('gold_exchanges', data);
};

export const generateURDNo = async () => {
  const { data: exchanges, error } = await supabase
    .from('gold_exchanges')
    .select('reference_no')
    .order('id', { ascending: false })
    .limit(200);

  const list = error && isMissingTableError(error) ? readLocalTable('gold_exchanges') : (exchanges || []);
  let maxNum = 0;
  list.forEach((e: any) => {
    if (!e.reference_no) return;
    const match = e.reference_no.match(/URD-(\d+)/i) || e.reference_no.match(/MJ-(\d+)/i) || e.reference_no.match(/(\d+)/);
    if (match) {
      const num = parseInt(match[1], 10);
      if (!isNaN(num) && num > maxNum && num < 1000000) maxNum = num;
    }
  });

  const nextNum = maxNum + 1;
  const padded = nextNum.toString().padStart(Math.max(4, nextNum.toString().length), '0');
  return `MJ-URD-${padded}`;
};

export const createExchange = async (exchangeData: any) => {
  let attempts = 0;
  let currentData = { ...exchangeData };

  if (!currentData.reference_no) {
    currentData.reference_no = await generateURDNo();
  }

  while (attempts < 5) {
    let { data, error } = await supabase
      .from('gold_exchanges')
      .insert(currentData)
      .select()
      .single();

    if (!error) return data;

    if (isMissingTableError(error)) {
      const rows = readLocalTable('gold_exchanges');
      const created = { id: String(nextLocalId(rows)), created_at: new Date().toISOString(), ...currentData };
      writeLocalTable('gold_exchanges', [created, ...rows]);
      return created;
    }

    if (error.message?.includes('gst_amount') || error.message?.includes('gst_rate') || error.message?.includes('column')) {
      const { gst_rate: _gr, gst_amount: _ga, particulars: _p, total: _t, total_amount: _ta, ...cleanData } = currentData;
      currentData = cleanData;
      const retry = await supabase
        .from('gold_exchanges')
        .insert(currentData)
        .select()
        .single();
      if (!retry.error) return retry.data;
      error = retry.error;
    }

    if (error.code === '23505' || error.message?.includes('unique constraint')) {
      attempts++;
      const freshNo = await generateURDNo();
      const match = freshNo.match(/URD-(\d+)/i);
      const baseSeq = match ? parseInt(match[1], 10) : 1;
      currentData.reference_no = `MJ-URD-${(baseSeq + attempts - 1).toString().padStart(4, '0')}`;
    } else {
      throw error;
    }
  }

  throw new Error('Failed to save URD purchase voucher after retries.');
};

export const updateExchange = async (id: string, exchangeData: any) => {
  let { data, error } = await supabase
    .from('gold_exchanges')
    .update(exchangeData)
    .eq('id', id)
    .select()
    .single();

  if (error && isMissingTableError(error)) {
    const rows = readLocalTable('gold_exchanges');
    const updated = rows.map((r: any) => (String(r.id) === String(id) ? { ...r, ...exchangeData } : r));
    writeLocalTable('gold_exchanges', updated);
    return updated.find((r: any) => String(r.id) === String(id)) || null;
  }

  if (error && (error.message?.includes('gst_amount') || error.message?.includes('gst_rate'))) {
    const { gst_rate: _gr, gst_amount: _ga, ...cleanData } = exchangeData;
    const retry = await supabase
      .from('gold_exchanges')
      .update(cleanData)
      .eq('id', id)
      .select()
      .single();
    if (!retry.error) return retry.data;
    throw retry.error;
  }

  if (error) throw error;
  return data;
};

export const deleteExchange = async (id: string) => {
  const { error } = await supabase
    .from('gold_exchanges')
    .delete()
    .eq('id', id);

  if (error) {
    if (isMissingTableError(error)) {
      writeLocalTable('gold_exchanges', readLocalTable('gold_exchanges').filter((r: any) => String(r.id) !== String(id)));
      return;
    }
    throw error;
  }
};

// --- SEAMLESS LOCAL FALLBACK HELPER FOR V2 TABLES (HANDLES MISSING TABLES & RLS 42501) ---

const isMissingTableError = (error: any): boolean => {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    code === '42501' ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache') ||
    msg.includes('does not exist') ||
    msg.includes('row-level security') ||
    msg.includes('permission denied')
  );
};

const readLocalTable = <T = any>(key: string): T[] => {
  try {
    const raw = localStorage.getItem(`mayakka_v2_${key}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const writeLocalTable = <T = any>(key: string, rows: T[]) => {
  try {
    localStorage.setItem(`mayakka_v2_${key}`, JSON.stringify(rows));
  } catch {}
};

const mergeOrSyncWithLocal = async <T extends { id?: any }>(
  tableName: string,
  dbRows: T[] | null | undefined
): Promise<T[]> => {
  const remote = dbRows || [];
  const local = readLocalTable<T>(tableName);
  if (local.length === 0) return remote;

  const remainingLocal: T[] = [];
  const syncedRemote: T[] = [...remote];
  for (const row of local) {
    const { id: _localId, parties: _p, customers: _c, ...cleanPayload } = row as any;
    const { data: inserted, error } = await supabase.from(tableName).insert(cleanPayload).select().maybeSingle();
    if (!error && inserted) {
      syncedRemote.push(inserted as T);
    } else {
      remainingLocal.push(row);
    }
  }
  writeLocalTable(tableName, remainingLocal);
  return [...syncedRemote, ...remainingLocal];
};

const nextLocalId = (rows: any[]): number => {
  const maxId = rows.reduce((m, r) => Math.max(m, Number(r?.id) || 0), 0);
  return maxId + 1;
};

// --- ADVANCE BOOKING MULTI-INSTALLMENT PAYMENTS ---

export const getBookingPayments = async (bookingId?: number) => {
  let query = supabase
    .from('advance_booking_payments')
    .select('*')
    .order('payment_date', { ascending: true })
    .order('id', { ascending: true });
  if (bookingId) query = query.eq('booking_id', bookingId);
  const { data, error } = await query;
  if (error) {
    if (isMissingTableError(error)) {
      const local = readLocalTable('advance_booking_payments');
      return bookingId ? local.filter((p: any) => Number(p.booking_id) === Number(bookingId)) : local;
    }
    throw error;
  }
  const merged = await mergeOrSyncWithLocal('advance_booking_payments', data);
  return bookingId ? merged.filter((p: any) => Number(p.booking_id) === Number(bookingId)) : merged;
};

export const createBookingPayment = async (payment: any) => {
  const { data, error } = await supabase
    .from('advance_booking_payments')
    .insert(payment)
    .select()
    .single();
  if (error) {
    if (isMissingTableError(error)) {
      const rows = readLocalTable('advance_booking_payments');
      const created = { id: nextLocalId(rows), created_at: new Date().toISOString(), ...payment };
      writeLocalTable('advance_booking_payments', [...rows, created]);
      return created;
    }
    throw error;
  }
  return data;
};

export const deleteBookingPayment = async (id: number) => {
  const { error } = await supabase
    .from('advance_booking_payments')
    .delete()
    .eq('id', id);
  if (error) {
    if (isMissingTableError(error)) {
      const rows = readLocalTable('advance_booking_payments').filter((r: any) => Number(r.id) !== Number(id));
      writeLocalTable('advance_booking_payments', rows);
      return;
    }
    throw error;
  }
};

// --- PARTIES / SUPPLIERS LEDGER ---
const PARTY_BANK_MARKER = '\n<!--PARTY_BANK_JSON:';
const PARTY_BANK_END = '-->';

const hydrateParty = (row: any) => {
  if (!row) return row;
  const rawNotes: string = row.notes || '';
  const startIdx = rawNotes.indexOf(PARTY_BANK_MARKER);
  if (startIdx !== -1) {
    const endIdx = rawNotes.indexOf(PARTY_BANK_END, startIdx);
    if (endIdx !== -1) {
      try {
        const meta = JSON.parse(rawNotes.slice(startIdx + PARTY_BANK_MARKER.length, endIdx));
        const cleanNotes = rawNotes.slice(0, startIdx).trim();
        return {
          ...meta,
          ...row,
          bank_holder_name: row.bank_holder_name || meta.bank_holder_name || '',
          bank_name: row.bank_name || meta.bank_name || '',
          bank_account_no: row.bank_account_no || meta.bank_account_no || '',
          bank_ifsc: row.bank_ifsc || meta.bank_ifsc || '',
          bank_branch: row.bank_branch || meta.bank_branch || '',
          notes: cleanNotes
        };
      } catch {}
    }
  }
  return row;
};

const buildPartyFallbackPayload = (partyData: any) => {
  const {
    id: _id,
    created_at: _ca,
    bank_holder_name,
    bank_name,
    bank_account_no,
    bank_ifsc,
    bank_branch,
    notes,
    ...baseFields
  } = partyData;
  const bankMeta: Record<string, any> = {};
  if (bank_holder_name) bankMeta.bank_holder_name = bank_holder_name;
  if (bank_name) bankMeta.bank_name = bank_name;
  if (bank_account_no) bankMeta.bank_account_no = bank_account_no;
  if (bank_ifsc) bankMeta.bank_ifsc = bank_ifsc;
  if (bank_branch) bankMeta.bank_branch = bank_branch;

  const cleanNotes = (notes || '').split(PARTY_BANK_MARKER)[0].trim();
  const packedNotes =
    Object.keys(bankMeta).length > 0
      ? `${cleanNotes}${PARTY_BANK_MARKER}${JSON.stringify(bankMeta)}${PARTY_BANK_END}`
      : cleanNotes;

  return {
    ...baseFields,
    notes: packedNotes
  };
};

export const getParties = async () => {
  const { data, error } = await supabase
    .from('parties')
    .select('*')
    .order('name', { ascending: true });
  if (error) {
    if (isMissingTableError(error)) {
      return readLocalTable('parties').map(hydrateParty).sort((a: any, b: any) => (a.name || '').localeCompare(b.name || ''));
    }
    throw error;
  }
  const merged = await mergeOrSyncWithLocal('parties', data);
  return merged.map(hydrateParty).sort((a: any, b: any) => (a.name || '').localeCompare(b.name || ''));
};

export const createParty = async (party: any) => {
  const { id: _id, created_at: _ca, ...payload } = party;
  const { data, error } = await supabase
    .from('parties')
    .insert(payload)
    .select()
    .single();
  if (error) {
    const msg = `${error.message || ''} ${error.details || ''}`.toLowerCase();
    if (msg.includes('column') || msg.includes('schema cache')) {
      const retry = await supabase
        .from('parties')
        .insert(buildPartyFallbackPayload(party))
        .select()
        .single();
      if (!retry.error) return hydrateParty(retry.data);
      if (isMissingTableError(retry.error)) {
        const rows = readLocalTable('parties');
        const created = { id: nextLocalId(rows), created_at: new Date().toISOString(), ...party };
        writeLocalTable('parties', [...rows, created]);
        return hydrateParty(created);
      }
      throw retry.error;
    }
    if (isMissingTableError(error)) {
      const rows = readLocalTable('parties');
      const created = { id: nextLocalId(rows), created_at: new Date().toISOString(), ...party };
      writeLocalTable('parties', [...rows, created]);
      return hydrateParty(created);
    }
    throw error;
  }
  return hydrateParty(data);
};

export const updateParty = async (id: number, updates: any) => {
  const { id: _id, created_at: _ca, ...payload } = updates;
  const { data, error } = await supabase
    .from('parties')
    .update(payload)
    .eq('id', id)
    .select()
    .single();
  if (error) {
    const msg = `${error.message || ''} ${error.details || ''}`.toLowerCase();
    if (msg.includes('column') || msg.includes('schema cache')) {
      const retry = await supabase
        .from('parties')
        .update(buildPartyFallbackPayload(updates))
        .eq('id', id)
        .select()
        .single();
      if (!retry.error) return hydrateParty(retry.data);
      if (isMissingTableError(retry.error)) {
        const rows = readLocalTable('parties');
        const updatedRows = rows.map((r: any) => (Number(r.id) === Number(id) ? { ...r, ...updates } : r));
        writeLocalTable('parties', updatedRows);
        return hydrateParty(updatedRows.find((r: any) => Number(r.id) === Number(id)) || null);
      }
      throw retry.error;
    }
    if (isMissingTableError(error)) {
      const rows = readLocalTable('parties');
      const updatedRows = rows.map((r: any) => (Number(r.id) === Number(id) ? { ...r, ...updates } : r));
      writeLocalTable('parties', updatedRows);
      return hydrateParty(updatedRows.find((r: any) => Number(r.id) === Number(id)) || null);
    }
    throw error;
  }
  return hydrateParty(data);
};

export const deleteParty = async (id: number) => {
  const { error } = await supabase
    .from('parties')
    .delete()
    .eq('id', id);
  if (error) {
    if (isMissingTableError(error)) {
      writeLocalTable('parties', readLocalTable('parties').filter((r: any) => Number(r.id) !== Number(id)));
      writeLocalTable('party_transactions', readLocalTable('party_transactions').filter((t: any) => Number(t.party_id) !== Number(id)));
      return;
    }
    throw error;
  }
};

export const getPartyTransactions = async (partyId?: number) => {
  let query = supabase
    .from('party_transactions')
    .select('*, parties(name, phone)')
    .order('tx_date', { ascending: false })
    .order('id', { ascending: false });
  if (partyId) query = query.eq('party_id', partyId);
  const { data, error } = await query;
  if (error) {
    if (isMissingTableError(error)) {
      const parties = readLocalTable('parties');
      const partyMap: Record<number, any> = {};
      parties.forEach((p: any) => (partyMap[Number(p.id)] = { name: p.name, phone: p.phone }));
      return readLocalTable('party_transactions')
        .filter((t: any) => (!partyId ? true : Number(t.party_id) === Number(partyId)))
        .map((t: any) => ({ ...t, parties: partyMap[Number(t.party_id)] || null }))
        .sort((a: any, b: any) => (b.tx_date > a.tx_date ? 1 : b.tx_date < a.tx_date ? -1 : b.id - a.id));
    }
    throw error;
  }
  const merged = await mergeOrSyncWithLocal<any>('party_transactions', data);
  if (readLocalTable('party_transactions').length > 0) {
    const parties = await getParties();
    const partyMap: Record<number, any> = {};
    parties.forEach((p: any) => (partyMap[Number(p.id)] = { name: p.name, phone: p.phone }));
    return merged
      .filter((t: any) => (!partyId ? true : Number(t.party_id) === Number(partyId)))
      .map((t: any) => ({ ...t, parties: t.parties || partyMap[Number(t.party_id)] || null }))
      .sort((a: any, b: any) => (b.tx_date > a.tx_date ? 1 : b.tx_date < a.tx_date ? -1 : b.id - a.id));
  }
  return merged;
};

export const createPartyTransaction = async (tx: any) => {
  const { data, error } = await supabase
    .from('party_transactions')
    .insert(tx)
    .select()
    .single();
  if (error) {
    if (isMissingTableError(error)) {
      const rows = readLocalTable('party_transactions');
      const created = { id: nextLocalId(rows), created_at: new Date().toISOString(), ...tx };
      writeLocalTable('party_transactions', [...rows, created]);
      return created;
    }
    throw error;
  }
  return data;
};

export const updatePartyTransaction = async (id: number, updates: any) => {
  const { id: _id, created_at: _ca, parties: _p, ...payload } = updates;
  const { data, error } = await supabase
    .from('party_transactions')
    .update(payload)
    .eq('id', id)
    .select()
    .single();
  if (error) {
    if (isMissingTableError(error)) {
      const rows = readLocalTable('party_transactions');
      const updatedRows = rows.map((r: any) => (Number(r.id) === Number(id) ? { ...r, ...payload } : r));
      writeLocalTable('party_transactions', updatedRows);
      return updatedRows.find((r: any) => Number(r.id) === Number(id)) || null;
    }
    throw error;
  }
  return data;
};

export const deletePartyTransaction = async (id: number) => {
  const { error } = await supabase
    .from('party_transactions')
    .delete()
    .eq('id', id);
  if (error) {
    if (isMissingTableError(error)) {
      writeLocalTable('party_transactions', readLocalTable('party_transactions').filter((r: any) => Number(r.id) !== Number(id)));
      return;
    }
    throw error;
  }
};

// --- CUSTOMER SAVINGS / DEPOSIT WALLET ---

export const getCustomerWalletTransactions = async (customerId?: number) => {
  let query = supabase
    .from('customer_wallet_transactions')
    .select('*, customers(id, name, phone, address)')
    .order('tx_date', { ascending: false })
    .order('id', { ascending: false });
  if (customerId) query = query.eq('customer_id', customerId);
  const { data, error } = await query;
  if (error) {
    if (isMissingTableError(error)) {
      let custList: any[] = [];
      try {
        custList = (await getCustomers()) || [];
      } catch {}
      const cMap: Record<number, any> = {};
      custList.forEach(c => (cMap[Number(c.id)] = c));
      return readLocalTable('customer_wallet_transactions')
        .filter((t: any) => (!customerId ? true : Number(t.customer_id) === Number(customerId)))
        .map((t: any) => ({ ...t, customers: cMap[Number(t.customer_id)] || null }))
        .sort((a: any, b: any) => (b.tx_date > a.tx_date ? 1 : b.tx_date < a.tx_date ? -1 : b.id - a.id));
    }
    throw error;
  }
  const merged = await mergeOrSyncWithLocal<any>('customer_wallet_transactions', data);
  if (readLocalTable('customer_wallet_transactions').length > 0) {
    let custList: any[] = [];
    try {
      custList = (await getCustomers()) || [];
    } catch {}
    const cMap: Record<number, any> = {};
    custList.forEach(c => (cMap[Number(c.id)] = c));
    return merged
      .filter((t: any) => (!customerId ? true : Number(t.customer_id) === Number(customerId)))
      .map((t: any) => ({ ...t, customers: t.customers || cMap[Number(t.customer_id)] || null }))
      .sort((a: any, b: any) => (b.tx_date > a.tx_date ? 1 : b.tx_date < a.tx_date ? -1 : b.id - a.id));
  }
  return merged;
};

export const getCustomerWalletBalance = async (customerId: number): Promise<number> => {
  const rows = await getCustomerWalletTransactions(customerId);
  return (rows || []).reduce((bal, row: any) => {
    const amt = Number(row.amount || 0);
    return row.tx_type === 'deposit' ? bal + amt : bal - amt;
  }, 0);
};

export const createCustomerWalletTransaction = async (tx: any) => {
  const { data, error } = await supabase
    .from('customer_wallet_transactions')
    .insert(tx)
    .select()
    .single();
  if (error) {
    if (isMissingTableError(error)) {
      const rows = readLocalTable('customer_wallet_transactions');
      const created = { id: nextLocalId(rows), created_at: new Date().toISOString(), ...tx };
      writeLocalTable('customer_wallet_transactions', [...rows, created]);
      return created;
    }
    throw error;
  }
  return data;
};

export const updateCustomerWalletTransaction = async (id: number, updates: any) => {
  const { id: _id, created_at: _ca, customers: _c, ...payload } = updates;
  const { data, error } = await supabase
    .from('customer_wallet_transactions')
    .update(payload)
    .eq('id', id)
    .select()
    .single();
  if (error) {
    if (isMissingTableError(error)) {
      const rows = readLocalTable('customer_wallet_transactions');
      const updated = rows.map((r: any) => (Number(r.id) === Number(id) ? { ...r, ...payload } : r));
      writeLocalTable('customer_wallet_transactions', updated);
      return updated.find((r: any) => Number(r.id) === Number(id)) || null;
    }
    throw error;
  }
  return data;
};

export const deleteCustomerWalletTransaction = async (id: number) => {
  const { error } = await supabase
    .from('customer_wallet_transactions')
    .delete()
    .eq('id', id);
  if (error) {
    if (isMissingTableError(error)) {
      writeLocalTable('customer_wallet_transactions', readLocalTable('customer_wallet_transactions').filter((r: any) => Number(r.id) !== Number(id)));
      return;
    }
    throw error;
  }
};

// --- EXPENSES & BALANCE SHEET ---

export const getExpenses = async () => {
  const { data, error } = await supabase
    .from('expenses')
    .select('*')
    .order('expense_date', { ascending: false })
    .order('id', { ascending: false });
  if (error) {
    if (isMissingTableError(error)) {
      return readLocalTable('expenses').sort((a: any, b: any) =>
        b.expense_date > a.expense_date ? 1 : b.expense_date < a.expense_date ? -1 : b.id - a.id
      );
    }
    throw error;
  }
  const merged = await mergeOrSyncWithLocal<any>('expenses', data);
  return merged.sort((a: any, b: any) =>
    b.expense_date > a.expense_date ? 1 : b.expense_date < a.expense_date ? -1 : b.id - a.id
  );
};

export const createExpense = async (expense: any) => {
  const { data, error } = await supabase
    .from('expenses')
    .insert(expense)
    .select()
    .single();
  if (error) {
    if (isMissingTableError(error)) {
      const rows = readLocalTable('expenses');
      const created = { id: nextLocalId(rows), created_at: new Date().toISOString(), ...expense };
      writeLocalTable('expenses', [...rows, created]);
      return created;
    }
    throw error;
  }
  return data;
};

export const updateExpense = async (id: number, updates: any) => {
  const { data, error } = await supabase
    .from('expenses')
    .update(updates)
    .eq('id', id)
    .select()
    .single();
  if (error) {
    if (isMissingTableError(error)) {
      const rows = readLocalTable('expenses');
      const updated = rows.map((r: any) => (Number(r.id) === Number(id) ? { ...r, ...updates } : r));
      writeLocalTable('expenses', updated);
      return updated.find((r: any) => Number(r.id) === Number(id)) || null;
    }
    throw error;
  }
  return data;
};

export const deleteExpense = async (id: number) => {
  const { error } = await supabase
    .from('expenses')
    .delete()
    .eq('id', id);
  if (error) {
    if (isMissingTableError(error)) {
      writeLocalTable('expenses', readLocalTable('expenses').filter((r: any) => Number(r.id) !== Number(id)));
      return;
    }
    throw error;
  }
};

// --- GIRVI (GOLD LOAN / PAWN BROKING — MAYAKKA BANKERS) ---
const GIRVI_REL_MARKER = '\n<!--GIRVI_REL_JSON:';
const GIRVI_REL_END = '-->';

const hydrateGirviLoan = (row: any) => {
  if (!row) return row;
  const rawNotes: string = row.notes || '';
  const startIdx = rawNotes.indexOf(GIRVI_REL_MARKER);
  if (startIdx !== -1) {
    const endIdx = rawNotes.indexOf(GIRVI_REL_END, startIdx);
    if (endIdx !== -1) {
      try {
        const meta = JSON.parse(rawNotes.slice(startIdx + GIRVI_REL_MARKER.length, endIdx));
        const cleanNotes = rawNotes.slice(0, startIdx).trim();
        return {
          ...meta,
          ...row,
          release_receipt_no: row.release_receipt_no || meta.release_receipt_no || '',
          release_date: row.release_date || meta.release_date || row.closed_date || null,
          release_interest_amount:
            row.release_interest_amount !== undefined && row.release_interest_amount !== null
              ? Number(row.release_interest_amount)
              : meta.release_interest_amount !== undefined
              ? Number(meta.release_interest_amount)
              : undefined,
          release_total_amount:
            row.release_total_amount !== undefined && row.release_total_amount !== null
              ? Number(row.release_total_amount)
              : meta.release_total_amount !== undefined
              ? Number(meta.release_total_amount)
              : undefined,
          billable_months:
            row.billable_months !== undefined && row.billable_months !== null
              ? Number(row.billable_months)
              : meta.billable_months !== undefined
              ? Number(meta.billable_months)
              : undefined,
          release_payment_method: row.release_payment_method || meta.release_payment_method || '',
          release_notes: row.release_notes || meta.release_notes || '',
          notes: cleanNotes
        };
      } catch {}
    }
  }
  return {
    ...row,
    release_date: row.release_date || row.closed_date || null
  };
};

const buildGirviFallbackPayload = (loanData: any, existingRow?: any) => {
  const merged = { ...(existingRow || {}), ...loanData };
  const {
    id: _id,
    created_at: _ca,
    release_receipt_no,
    release_date,
    release_interest_amount,
    release_total_amount,
    billable_months,
    release_payment_method,
    release_notes,
    notes,
    ...baseFields
  } = loanData;

  const relMeta: Record<string, any> = {};
  if (merged.release_receipt_no) relMeta.release_receipt_no = merged.release_receipt_no;
  if (merged.release_date) relMeta.release_date = merged.release_date;
  if (merged.release_interest_amount !== undefined && merged.release_interest_amount !== null)
    relMeta.release_interest_amount = Number(merged.release_interest_amount);
  if (merged.release_total_amount !== undefined && merged.release_total_amount !== null)
    relMeta.release_total_amount = Number(merged.release_total_amount);
  if (merged.billable_months !== undefined && merged.billable_months !== null)
    relMeta.billable_months = Number(merged.billable_months);
  if (merged.release_payment_method) relMeta.release_payment_method = merged.release_payment_method;
  if (merged.release_notes) relMeta.release_notes = merged.release_notes;

  const cleanNotes = String(notes !== undefined ? notes : existingRow?.notes || '')
    .split(GIRVI_REL_MARKER)[0]
    .trim();

  const packedNotes =
    Object.keys(relMeta).length > 0
      ? `${cleanNotes}${GIRVI_REL_MARKER}${JSON.stringify(relMeta)}${GIRVI_REL_END}`
      : cleanNotes;

  const fallback: Record<string, any> = {
    ...baseFields,
    notes: packedNotes
  };
  if (release_date && !fallback.closed_date) {
    fallback.closed_date = release_date;
  }
  return fallback;
};

export const getGirviLoans = async () => {
  const { data, error } = await supabase
    .from('girvi_loans')
    .select('*')
    .order('loan_date', { ascending: false })
    .order('id', { ascending: false });
  if (error) {
    if (isMissingTableError(error)) {
      return readLocalTable('girvi_loans')
        .map(hydrateGirviLoan)
        .sort((a: any, b: any) =>
          b.loan_date > a.loan_date ? 1 : b.loan_date < a.loan_date ? -1 : Number(b.id) - Number(a.id)
        );
    }
    throw error;
  }
  const merged = await mergeOrSyncWithLocal<any>('girvi_loans', data);
  return merged
    .map(hydrateGirviLoan)
    .sort((a: any, b: any) =>
      b.loan_date > a.loan_date ? 1 : b.loan_date < a.loan_date ? -1 : Number(b.id) - Number(a.id)
    );
};

export const generateGirviTicketNo = async (): Promise<string> => {
  const loans = await getGirviLoans();
  let maxNum = 100;
  loans.forEach((l: any) => {
    const match = String(l.ticket_no || '').match(/(\d+)/);
    if (match) {
      const n = parseInt(match[1], 10);
      if (!isNaN(n) && n > maxNum && n < 1000000) maxNum = n;
    }
  });
  return String(maxNum + 1);
};

export const generateGirviReleaseReceiptNo = async (): Promise<string> => {
  const loans = await getGirviLoans();
  let maxNum = 100;
  loans.forEach((l: any) => {
    const match = String(l.release_receipt_no || '').match(/(\d+)/);
    if (match) {
      const n = parseInt(match[1], 10);
      if (!isNaN(n) && n > maxNum && n < 1000000) maxNum = n;
    }
  });
  return String(maxNum + 1);
};

export const createGirviLoan = async (loanData: any) => {
  const { id: _id, created_at: _ca, ...payload } = loanData;
  const { data, error } = await supabase
    .from('girvi_loans')
    .insert(payload)
    .select()
    .single();
  if (error) {
    const msg = `${error.message || ''} ${error.details || ''}`.toLowerCase();
    if (msg.includes('column') || msg.includes('schema cache')) {
      const retry = await supabase
        .from('girvi_loans')
        .insert(buildGirviFallbackPayload(loanData))
        .select()
        .single();
      if (!retry.error) return hydrateGirviLoan(retry.data);
      if (isMissingTableError(retry.error)) {
        const rows = readLocalTable('girvi_loans');
        const created = { id: nextLocalId(rows), created_at: new Date().toISOString(), ...payload };
        writeLocalTable('girvi_loans', [created, ...rows]);
        return hydrateGirviLoan(created);
      }
      throw retry.error;
    }
    if (isMissingTableError(error)) {
      const rows = readLocalTable('girvi_loans');
      const created = { id: nextLocalId(rows), created_at: new Date().toISOString(), ...payload };
      writeLocalTable('girvi_loans', [created, ...rows]);
      return hydrateGirviLoan(created);
    }
    throw error;
  }
  return hydrateGirviLoan(data);
};

export const updateGirviLoan = async (id: number, updates: any) => {
  const { id: _id, created_at: _ca, ...payload } = updates;
  const { data, error } = await supabase
    .from('girvi_loans')
    .update(payload)
    .eq('id', id)
    .select()
    .single();
  if (error) {
    const msg = `${error.message || ''} ${error.details || ''}`.toLowerCase();
    if (msg.includes('column') || msg.includes('schema cache')) {
      const { data: existing } = await supabase.from('girvi_loans').select('*').eq('id', id).maybeSingle();
      const hydratedExisting = existing ? hydrateGirviLoan(existing) : undefined;
      const retry = await supabase
        .from('girvi_loans')
        .update(buildGirviFallbackPayload(updates, hydratedExisting))
        .eq('id', id)
        .select()
        .single();
      if (!retry.error) return hydrateGirviLoan(retry.data);
      if (isMissingTableError(retry.error)) {
        const rows = readLocalTable('girvi_loans');
        const updated = rows.map((r: any) => (Number(r.id) === Number(id) ? { ...r, ...payload } : r));
        writeLocalTable('girvi_loans', updated);
        return hydrateGirviLoan(updated.find((r: any) => Number(r.id) === Number(id)) || null);
      }
      throw retry.error;
    }
    if (isMissingTableError(error)) {
      const rows = readLocalTable('girvi_loans');
      const updated = rows.map((r: any) => (Number(r.id) === Number(id) ? { ...r, ...payload } : r));
      writeLocalTable('girvi_loans', updated);
      return hydrateGirviLoan(updated.find((r: any) => Number(r.id) === Number(id)) || null);
    }
    throw error;
  }
  return hydrateGirviLoan(data);
};

export const deleteGirviLoan = async (id: number) => {
  const { error } = await supabase
    .from('girvi_loans')
    .delete()
    .eq('id', id);
  if (error) {
    if (isMissingTableError(error)) {
      writeLocalTable('girvi_loans', readLocalTable('girvi_loans').filter((r: any) => Number(r.id) !== Number(id)));
      writeLocalTable('girvi_payments', readLocalTable('girvi_payments').filter((r: any) => Number(r.loan_id) !== Number(id)));
      return;
    }
    throw error;
  }
};

export const getGirviPayments = async (loanId?: number) => {
  let query = supabase
    .from('girvi_payments')
    .select('*')
    .order('payment_date', { ascending: false })
    .order('id', { ascending: false });
  if (loanId) query = query.eq('loan_id', loanId);
  const { data, error } = await query;
  if (error) {
    if (isMissingTableError(error)) {
      const all = readLocalTable('girvi_payments');
      const filtered = loanId ? all.filter((r: any) => Number(r.loan_id) === Number(loanId)) : all;
      return filtered.sort((a: any, b: any) =>
        b.payment_date > a.payment_date ? 1 : b.payment_date < a.payment_date ? -1 : Number(b.id) - Number(a.id)
      );
    }
    throw error;
  }
  const merged = await mergeOrSyncWithLocal<any>('girvi_payments', data);
  const filtered = loanId ? merged.filter((r: any) => Number(r.loan_id) === Number(loanId)) : merged;
  return filtered.sort((a: any, b: any) =>
    b.payment_date > a.payment_date ? 1 : b.payment_date < a.payment_date ? -1 : Number(b.id) - Number(a.id)
  );
};

export const createGirviPayment = async (payment: any) => {
  const { id: _id, created_at: _ca, ...payload } = payment;
  const { data, error } = await supabase
    .from('girvi_payments')
    .insert(payload)
    .select()
    .single();
  if (error) {
    if (isMissingTableError(error)) {
      const rows = readLocalTable('girvi_payments');
      const created = { id: nextLocalId(rows), created_at: new Date().toISOString(), ...payload };
      writeLocalTable('girvi_payments', [created, ...rows]);
      return created;
    }
    throw error;
  }
  return data;
};

export const deleteGirviPayment = async (id: number) => {
  const { error } = await supabase
    .from('girvi_payments')
    .delete()
    .eq('id', id);
  if (error) {
    if (isMissingTableError(error)) {
      writeLocalTable('girvi_payments', readLocalTable('girvi_payments').filter((r: any) => Number(r.id) !== Number(id)));
      return;
    }
    throw error;
  }
};
