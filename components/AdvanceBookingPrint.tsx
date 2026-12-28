import React from 'react';
import { getCachedSettings } from '../utils/appSettings';

interface BookingItem {
  id: string;
  name: string;
  metalType: string;
  weight: number;
  purity: string;
  rate: number;
  makingCharges: number;
  lineTotal: number;
}

interface BookingUrdDetails {
  metal?: string;
  particulars?: string;
  hsnCode?: string;
  weight?: number;
  purity?: string;
  rate?: number;
  amount?: number;
}

interface BookingAdvanceMetal {
  enabled?: boolean;
  metal?: string;
  purity?: string;
  weight?: number;
  rate?: number;
  value?: number;
  notes?: string;
}

interface AdvanceBookingPrintProps {
  bookingNo: string;
  bookingDate: string;
  deliveryDate: string;
  customerName: string;
  customerPhone: string;
  customerAddress?: string;
  saleType?: string;
  subtotal?: number;
  gstAmount?: number;
  oldGoldAmount?: number;
  urdDetails?: BookingUrdDetails | null;
  advanceMetal?: BookingAdvanceMetal | null;
  items: BookingItem[];
  itemDescription?: string;
  totalAmount: number;
  advanceAmount: number;
  balanceDue: number;
  notes?: string;
  isScreenPreview?: boolean;
}

const formatDate = (dateStr: string) => {
  if (!dateStr) return '-';
  return new Date(dateStr).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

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

// Unified to match the exact Gold Bill format (InvoicePrint.tsx) per requirement (#1)
export const AdvanceBookingPrint: React.FC<AdvanceBookingPrintProps> = ({
  bookingNo,
  bookingDate,
  deliveryDate,
  customerName,
  customerPhone,
  customerAddress,
  saleType = 'GST',
  subtotal = 0,
  gstAmount = 0,
  oldGoldAmount = 0,
  urdDetails = null,
  advanceMetal = null,
  items,
  itemDescription,
  totalAmount,
  advanceAmount,
  balanceDue,
  notes,
  isScreenPreview = false
}) => {
  const shop = getCachedSettings();
  const isGst = saleType.toUpperCase() === 'GST';
  const gstRatePct = Number(shop.gst_rate) || 3;
  const gstHalfPct = gstRatePct / 2;
  const calcSubtotal = subtotal || items.reduce((s, i) => s + (i.lineTotal || 0), 0);
  const taxableAfterUrd = Math.max(0, calcSubtotal - Number(oldGoldAmount || 0));
  const calcGst = gstAmount || (isGst ? Math.round(taxableAfterUrd * (gstRatePct / 100)) : 0);
  const cgst = isGst ? Number((calcGst / 2).toFixed(2)) : 0;
  const sgst = isGst ? Number((calcGst - cgst).toFixed(2)) : 0;
  const bookingTermsLines = (shop.terms_booking || shop.terms_gold || '').split('\n').filter(Boolean);

  return (
    <div className={`print-paper-preserve a5-bill-sheet ${isScreenPreview ? 'block w-[148mm] min-h-[196mm] mx-auto shadow-2xl p-3 my-6' : 'hidden print:flex w-full max-w-[138mm] min-h-[186mm] max-h-[190mm] mx-auto p-2'} bg-white text-charcoal-900 font-sans font-bold flex flex-col border-2 border-charcoal-900 box-border relative`}>
      {/* BRAND WATERMARK LOGO */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-0 opacity-[0.05] select-none">
        <img src="/logo.png" alt="" className="w-64 h-64 object-contain" />
      </div>
      <style>{`
        @media print {
          @page { size: A5 portrait; margin: 5mm 5mm 12mm 5mm; }
          body { margin: 0; padding: 0; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; font-weight: bold !important; }
          .no-print { display: none !important; }
          * { font-weight: bold !important; }
        }
      `}</style>

      {/* HEADER TOP BAR (EXACT GOLD BILL FORMAT) */}
      <div className="flex justify-between items-center px-1.5 py-1 border-b border-charcoal-900 text-[8.5px] font-extrabold relative z-10 gap-1">
        {isGst ? <div className="whitespace-nowrap">GSTIN : {shop.gstin}</div> : <div></div>}
        <div className="border border-charcoal-900 px-2 py-[1px] text-[10px] font-black whitespace-nowrap">ORDER BOOKING</div>
        <div className="flex items-center gap-1 whitespace-nowrap">
          <span>📞 {shop.phone}</span>
        </div>
      </div>

      {/* BRAND SECTION (WITH STORE LOGO & BIS HALLMARK — SAFE A5 138MM CLEARANCE) */}
      <div className="text-center py-1.5 relative flex flex-col items-center justify-center border-b-2 border-charcoal-900 z-10 px-20">
        <div className="absolute left-1.5 top-0 bottom-0 w-20 h-full flex items-center justify-center py-1">
          <img src="/logo.png" alt="Logo" className="w-full h-full object-contain" />
        </div>
        <h1 className="font-serif text-xl font-black text-charcoal-900 uppercase tracking-tight m-0 leading-tight">
          {shop.shop_name}
        </h1>
        <div className="text-[8px] font-bold uppercase tracking-[0.12em] text-charcoal-800 border-y border-charcoal-800 py-[1.5px] mt-0.5 inline-block px-2 mb-0.5">
          {shop.tagline}
        </div>
        <div className="text-[8px] font-extrabold leading-tight text-charcoal-900 mt-0.5">
          {shop.address}
        </div>
        <div className="text-[7.5px] font-extrabold leading-tight text-charcoal-900 mt-[1px]">
          Email : {shop.email}
        </div>

        <div className="absolute right-1.5 top-0 bottom-0 w-20 h-full flex flex-col items-center justify-center">
          <img src="/BIS_PNG.png" alt="BIS Hallmark" className="w-16 h-12 object-contain" />
          <span className="text-[6.5px] font-black tracking-wider text-charcoal-900 mt-0.5 leading-none uppercase">BIS HALLMARKED</span>
        </div>
      </div>

      {/* BILL INFO BAR */}
      <div className="print-invert-bar flex justify-between items-center bg-charcoal-900 text-white px-2.5 py-1 mb-1.5 rounded-sm relative z-10">
        <h3 className="text-[11px] font-bold tracking-widest uppercase">ORDER BOOKING ({isGst ? 'GST' : 'ESTIMATE'})</h3>
        <div className="flex gap-3 font-mono text-[9.5px]">
          <p>NO: {bookingNo}</p>
          <p>DATE: {formatDate(bookingDate)}</p>
        </div>
      </div>

      {/* CUSTOMER & DELIVERY INFO (EXACT GOLD BILL BORDERED BOX) */}
      <div className="grid grid-cols-2 gap-2 mb-2 border border-charcoal-900 p-1.5 rounded-sm">
        <div>
          <h3 className="text-[8px] font-bold text-charcoal-900 uppercase tracking-widest mb-0.5">Customer Details</h3>
          <div className="text-xs">
            <p className="font-bold text-charcoal-900">{customerName || 'Walk-in Customer'}</p>
            <p className="font-mono text-[10px] text-charcoal-700">{customerPhone}</p>
            {customerAddress && <p className="text-[9px] text-charcoal-700 truncate">{customerAddress}</p>}
          </div>
        </div>
        <div className="flex flex-col items-end justify-center">
          <span className="text-[7px] text-charcoal-900 uppercase tracking-wider block">EXPECTED DELIVERY DATE</span>
          <span className="font-mono text-[11px] font-extrabold text-charcoal-900">{formatDate(deliveryDate)}</span>
        </div>
      </div>

      {/* ITEMS TABLE (EXACT GOLD BILL BORDERED TABLE) */}
      <div className="flex-1 mb-2.5 relative z-10">
        {items && items.length > 0 ? (
          <table className="w-full text-left text-[8.5px] border-collapse border border-charcoal-900">
            <thead>
              <tr className="bg-white">
                <th className="py-1 px-1 font-bold uppercase w-8 border border-charcoal-900">Sn</th>
                <th className="py-1 px-1 font-bold uppercase border border-charcoal-900">Description</th>
                <th className="py-1 px-1 font-bold uppercase text-right border border-charcoal-900">Gross Wt</th>
                <th className="py-1 px-1 font-bold uppercase text-right border border-charcoal-900">Net Wt</th>
                <th className="py-1 px-1 font-bold uppercase text-right border border-charcoal-900">Rate</th>
                <th className="py-1 px-1 font-bold uppercase text-right border border-charcoal-900">MC</th>
                <th className="py-1 px-1 font-bold uppercase text-right border border-charcoal-900">Total</th>
              </tr>
            </thead>
            <tbody className="font-bold">
              {items.map((item, idx) => (
                <tr key={item.id || idx}>
                  <td className="py-1 px-1 border border-charcoal-900">{idx + 1}</td>
                  <td className="py-1 px-1 uppercase border border-charcoal-900">
                    <div>{item.name}</div>
                    {(item.metalType || item.purity) && (
                      <div className="text-[7.5px] font-mono text-charcoal-700 tracking-wider">
                        {[item.metalType, item.purity].filter(Boolean).join(' • ')}
                      </div>
                    )}
                  </td>
                  <td className="py-1 px-1 text-right border border-charcoal-900">{item.weight > 0 ? item.weight.toFixed(3) : '-'}</td>
                  <td className="py-1 px-1 text-right border border-charcoal-900">{item.weight > 0 ? item.weight.toFixed(3) : '-'}</td>
                  <td className="py-1 px-1 text-right border border-charcoal-900">{item.rate > 0 ? item.rate.toLocaleString() : '-'}</td>
                  <td className="py-1 px-1 text-right border border-charcoal-900">
                    {(item as any).makingChargesType === 'pct'
                      ? `${(item as any).makingChargesInput}%`
                      : item.makingCharges > 0
                      ? `₹${item.makingCharges.toLocaleString()}`
                      : '-'}
                  </td>
                  <td className="py-1 px-1 text-right border border-charcoal-900">{(item.lineTotal || 0).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="p-3 border border-charcoal-900 text-[10px] text-charcoal-900">
            {itemDescription || 'Custom Jewellery Order'}
          </div>
        )}
        {urdDetails && (Number(urdDetails.amount || 0) > 0 || Number(urdDetails.weight || 0) > 0) && (
          <div className="mt-2 p-1.5 border border-charcoal-900 bg-gray-50/70 text-[8px] text-charcoal-900">
            <div className="flex justify-between items-center font-extrabold uppercase border-b border-charcoal-900/30 pb-0.5 mb-0.5">
              <span>URD EXCHANGE ({urdDetails.metal || 'OLD GOLD'})</span>
              <span className="font-mono">- ₹ {Number(urdDetails.amount || oldGoldAmount || 0).toLocaleString('en-IN')}</span>
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[7.5px]">
              {urdDetails.particulars && <span>Item: <strong>{urdDetails.particulars}</strong></span>}
              {Number(urdDetails.weight || 0) > 0 && <span>Wt: <strong>{Number(urdDetails.weight).toFixed(3)} g</strong></span>}
              {urdDetails.purity && <span>Purity: <strong>{urdDetails.purity}</strong></span>}
              {Number(urdDetails.rate || 0) > 0 && <span>Rate: <strong>₹{Number(urdDetails.rate).toLocaleString('en-IN')}/g</strong></span>}
            </div>
          </div>
        )}
        {notes && (
          <div className="mt-2 p-1.5 border border-charcoal-900 text-[8.5px] text-charcoal-900">
            <span className="uppercase">Notes: </span>{notes}
          </div>
        )}
      </div>

      {/* TOTALS SECTION (EXACT GOLD BILL 2-COLUMN SPLIT) */}
      <div className="grid grid-cols-2 gap-4 mb-3">
        <div className="flex flex-col justify-end gap-2">
          <div className="bg-white border border-charcoal-900 p-2 rounded-sm w-full">
            <p className="text-[8px] font-bold text-charcoal-900 uppercase tracking-widest mb-1.5 border-b border-charcoal-900 pb-1">
              Advance Summary
            </p>
            <div className="space-y-1 text-[10px]">
              <div className="flex justify-between items-center">
                <span>Advance Paid</span>
                <span className="font-mono font-bold">₹ {advanceAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
              </div>
              {advanceMetal && (Number(advanceMetal.weight || 0) > 0 || Number(advanceMetal.value || 0) > 0) && (
                <div className="flex justify-between items-center text-[9px] text-charcoal-900 border-t border-dotted border-charcoal-900/50 pt-0.5">
                  <span>
                    Adv. Metal ({advanceMetal.metal || 'Gold'}{advanceMetal.purity ? ` ${advanceMetal.purity}` : ''})
                  </span>
                  <span className="font-mono font-bold">
                    {Number(advanceMetal.weight || 0).toFixed(3)} g
                    {Number(advanceMetal.value || 0) > 0 ? ` (₹${Number(advanceMetal.value).toLocaleString('en-IN')})` : ''}
                  </span>
                </div>
              )}
              <div className="flex justify-between items-center border-t border-charcoal-900 pt-1 text-red-700 font-extrabold">
                <span className="uppercase">Balance Due</span>
                <span className="font-mono">₹ {balanceDue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
              </div>
            </div>
          </div>
          <div className="text-[8px] text-charcoal-800 uppercase tracking-wide">
            In Words: {numberToWords(totalAmount)}
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex justify-between text-[10px] items-center">
            <span className="font-bold text-charcoal-900 uppercase tracking-widest">Subtotal</span>
            <span className="font-mono font-bold text-charcoal-900 text-[11px]">₹ {calcSubtotal.toLocaleString()}</span>
          </div>
          {oldGoldAmount > 0 && (
            <div className="flex justify-between text-[9px] text-charcoal-900 bg-white py-1 px-2 rounded border border-charcoal-900">
              <span className="font-bold uppercase tracking-widest">
                Less: URD ({urdDetails?.metal || 'Old Gold'})
              </span>
              <span className="font-mono font-bold text-[11px]">- ₹ {oldGoldAmount.toLocaleString()}</span>
            </div>
          )}
          {isGst && (
            <div className="space-y-0.5 text-[10px] bg-white p-1 rounded border border-charcoal-900 mt-1">
              <div className="flex justify-between text-charcoal-900">
                <span>CGST ({gstHalfPct}%)</span>
                <span className="font-mono font-bold">₹ {cgst.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-charcoal-900 border-t border-charcoal-900 pt-0.5">
                <span>SGST ({gstHalfPct}%)</span>
                <span className="font-mono font-bold">₹ {sgst.toFixed(2)}</span>
              </div>
            </div>
          )}
          <div className="flex justify-between items-center pt-1.5 mt-1 border-t-2 border-charcoal-900">
            <span className="font-serif font-bold text-base uppercase">Order Total</span>
            <span className="font-serif font-bold text-lg text-charcoal-900">₹ {totalAmount.toLocaleString()}</span>
          </div>
          <div className="flex justify-between items-center text-[10px] text-red-700 font-extrabold border-t border-dashed border-charcoal-900 pt-1">
            <span className="uppercase tracking-wider">Balance Due</span>
            <span className="font-mono text-xs">₹ {balanceDue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
          </div>
        </div>
      </div>

      {/* FOOTER: TERMS & SIGNATURES (EXACT GOLD BILL FORMAT) */}
      <div className="border-t border-charcoal-900 pt-2">
        <p className="font-bold text-[8px] uppercase tracking-wider text-center mb-1">TERMS AND CONDITIONS</p>
        <div className="text-[7.5px] text-charcoal-900 leading-[1.35] text-justify space-y-0.5 border-t border-b border-charcoal-900 py-1.5 font-medium">
          {bookingTermsLines.map((line, i) => (
            <p key={i}>{line}</p>
          ))}
        </div>
        <div className="flex justify-between items-end mt-4">
          <div className="text-center w-36 border-t border-charcoal-900 pt-1">
            <p className="text-[8.5px] uppercase font-bold text-charcoal-900">Customer's Signature</p>
          </div>
          <div className="text-center w-40 border-t border-charcoal-900 pt-1">
            <p className="text-[9px] uppercase font-bold text-charcoal-900">For {shop.shop_name.toUpperCase()}</p>
          </div>
        </div>
      </div>

      <div className="mt-2 text-center text-[8px] text-gray-400 uppercase tracking-[0.3em] font-medium">
        {shop.shop_name} • {shop.address}
      </div>
    </div>
  );
};
