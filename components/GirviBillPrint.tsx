import React from 'react';
import { GirviItem, GirviLoan } from '../types';
import { getCachedSettings } from '../utils/appSettings';

interface GirviBillPrintProps {
  loan: GirviLoan;
  isScreenPreview?: boolean;
}

const formatDate = (dateStr?: string | null) => {
  if (!dateStr) return '-';
  const clean = String(dateStr).split('T')[0];
  const parts = clean.split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
};

const numberToWords = (num: number): string => {
  const n = Math.round(Math.abs(num || 0));
  if (n === 0) return 'Zero Rupees Only';
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const toTwo = (v: number) => (v < 20 ? ones[v] : `${tens[Math.floor(v / 10)]}${v % 10 ? ' ' + ones[v % 10] : ''}`);
  const toThree = (v: number) => {
    const h = Math.floor(v / 100);
    const r = v % 100;
    return `${h ? ones[h] + ' Hundred' : ''}${h && r ? ' ' : ''}${r ? toTwo(r) : ''}`;
  };
  let rem = n;
  const parts: string[] = [];
  const crore = Math.floor(rem / 10000000); rem %= 10000000;
  const lakh = Math.floor(rem / 100000); rem %= 100000;
  const thousand = Math.floor(rem / 1000); rem %= 1000;
  if (crore) parts.push(`${toThree(crore)} Crore`);
  if (lakh) parts.push(`${toTwo(lakh)} Lakh`);
  if (thousand) parts.push(`${toTwo(thousand)} Thousand`);
  if (rem) parts.push(toThree(rem));
  return `${parts.join(' ')} Rupees Only`;
};

const splitGramsMg = (wt: number) => {
  const safe = Math.max(0, Number(wt || 0));
  const gms = Math.floor(safe);
  const mg = Math.round((safe - gms) * 1000);
  return { gms: String(gms), mg: String(mg).padStart(3, '0') };
};

/**
 * Exact Form 'F' (See Rule 12) PAWN TICKET matching Mayakka Bankers physical book.
 * Locked strictly to 1 single A5 Portrait page with HP DeskJet 5135 safe bottom margins (no cutting out).
 */
export const GirviBillPrint: React.FC<GirviBillPrintProps> = ({ loan, isScreenPreview = false }) => {
  const shop = getCachedSettings();
  const bankerName = shop.girvi_banker_name || 'Mayakka Bankers';
  const licenseNo = shop.girvi_license_no || 'PBL / KARNATAKA';
  const primaryMobile = (shop.phone || '99009 54791').split('/')[0].trim();

  let items: GirviItem[] = [];
  try {
    if (loan.items_json) {
      const parsed = JSON.parse(loan.items_json);
      if (Array.isArray(parsed)) items = parsed;
    }
  } catch {}
  if (items.length === 0) {
    items = [
      {
        description: 'Pledged Gold Ornaments',
        purity: '22K / 916',
        pcs: loan.total_pcs || 1,
        gross_weight: loan.gross_weight || loan.net_weight || 0,
        net_weight: loan.net_weight || 0,
        present_value: loan.present_value || loan.principal_amount || 0
      }
    ];
  }

  const netSplit = splitGramsMg(loan.net_weight);
  const grossSplit = splitGramsMg(loan.gross_weight);
  const totalPresentValue =
    items.reduce((s, it) => s + Number(it.present_value || 0), 0) ||
    Number(loan.present_value || loan.principal_amount || 0);
  const interestRateNum = Number(loan.interest_rate || 14);
  const rateText = interestRateNum === 14 ? 'Fourteen%' : `${interestRateNum}%`;

  // Per requirement #7: NEVER print >15 / <15 or half-month rules on the bill — show clean "Monthly."
  const cleanInterestCycle = (() => {
    const raw = (loan.interest_cycle || '').trim();
    if (!raw || /15|30|half/i.test(raw)) return 'Monthly.';
    return raw.endsWith('.') ? raw : `${raw}.`;
  })();

  return (
    <div
      className={`print-paper-preserve a5-bill-sheet ${
        isScreenPreview
          ? 'block w-[144mm] max-w-full min-h-[192mm] mx-auto shadow-2xl p-3 my-3'
          : 'hidden print:flex w-full max-w-[136mm] h-[186mm] max-h-[188mm] mx-auto p-2 overflow-hidden'
      } bg-white text-[#102050] font-sans flex flex-col border-2 border-[#102050] box-border relative`}
    >
      <style>{`
        @media print {
          @page { size: A5 portrait; margin: 5mm 5mm 12mm 5mm; }
          body { margin: 0; padding: 0; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
          .no-print { display: none !important; }
        }
      `}</style>

      {/* WATERMARK */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-0 opacity-[0.04] select-none">
        <img src="/logo.png" alt="" className="w-52 h-52 object-contain" />
      </div>

      {/* TOP STATUTORY BAR: FORM 'F' | PAWN TICKET | PBL LICENSE */}
      <div className="relative z-10 flex justify-between items-center text-[9.5px] font-bold border-b border-[#102050] pb-1">
        <span>Form &apos;F&apos; (See Rule 12)</span>
        <span className="text-[10.5px] font-black tracking-widest uppercase">PAWN TICKET</span>
        <span className="font-mono font-extrabold">{licenseNo}</span>
      </div>

      {/* BANKER HEADER */}
      <div className="relative z-10 flex items-center justify-center py-1.5 border-b-2 border-[#102050] px-12 text-center">
        <div className="absolute left-0.5 top-0.5 bottom-0.5 w-12 flex items-center justify-center">
          <img src="/logo.png" alt="Mayakka Bankers" className="w-full h-full object-contain" />
        </div>
        <div>
          <h1 className="font-serif text-[18px] font-black uppercase tracking-wide text-[#0A1D5E] leading-tight">
            {bankerName}
          </h1>
          <p className="text-[8.5px] font-bold text-[#102050] leading-tight mt-0.5">{shop.address}</p>
          <p className="text-[9px] font-extrabold text-[#102050] mt-0.5">Mob : {primaryMobile}</p>
        </div>
      </div>

      {/* TICKET NO / DATE / MOBILE ROW */}
      <div className="relative z-10 grid grid-cols-12 gap-1.5 items-baseline py-1 text-[10px]">
        <div className="col-span-4 flex items-baseline gap-1">
          <span className="font-bold">No.</span>
          <span className="font-mono text-[14px] font-black text-rose-700 tracking-wider">{loan.ticket_no}</span>
        </div>
        <div className="col-span-4 flex items-baseline gap-1">
          <span className="font-bold">Date :</span>
          <span className="font-mono font-bold border-b border-dotted border-[#102050] flex-1 text-center">{formatDate(loan.loan_date)}</span>
        </div>
        <div className="col-span-4 flex items-baseline gap-1">
          <span className="font-bold">Mobile :</span>
          <span className="font-mono font-bold border-b border-dotted border-[#102050] flex-1 text-center">{loan.phone || '-'}</span>
        </div>
      </div>

      {/* PAWNER KYC DETAILS LINES (MATCHING FORM 'F' EXACTLY) */}
      <div className="relative z-10 space-y-1 text-[9.5px] leading-snug">
        <div className="flex items-baseline gap-1.5">
          <span className="font-bold whitespace-nowrap">Name of the Pawner</span>
          <span className="border-b border-dotted border-[#102050] flex-1 font-extrabold uppercase px-1 truncate">{loan.pawner_name}</span>
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="font-bold whitespace-nowrap">Wife / Son / Daughter of</span>
          <span className="border-b border-dotted border-[#102050] flex-1 font-bold uppercase px-1 truncate">{loan.guardian_name || '-'}</span>
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="font-bold whitespace-nowrap">Address</span>
          <span className="border-b border-dotted border-[#102050] flex-1 font-semibold px-1 truncate">{loan.address || '-'}</span>
          <span className="font-bold">Bangalore.</span>
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="font-bold whitespace-nowrap">Monthly Income</span>
          <span className="border-b border-dotted border-[#102050] w-24 font-mono font-bold px-1 text-center">{loan.monthly_income || '-'}</span>
          <span className="text-[9px] font-semibold truncate">
            by <strong className="underline">{loan.income_source || 'Salary / Business'}</strong>
          </span>
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="font-bold whitespace-nowrap">Amount of Principal of Loan Rs.</span>
          <span className="border-b border-dotted border-[#102050] flex-1 font-mono text-[11.5px] font-black px-1">
            ₹ {Number(loan.principal_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </span>
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="font-bold whitespace-nowrap">Rupees (in words)</span>
          <span className="border-b border-dotted border-[#102050] flex-1 font-bold italic px-1 text-[9px] leading-tight">
            {numberToWords(loan.principal_amount)}
          </span>
        </div>
      </div>

      {/* INTEREST & REDEMPTION STATUTORY LINE */}
      <div className="relative z-10 text-center text-[9px] font-extrabold py-1 mt-1 border-t border-[#102050]">
        Rate of Interest {rateText} per annum. Time of redemption one year Seven Days.
        {loan.redemption_due_date && (
          <span className="ml-1 font-mono text-[8.5px] font-bold">(Due: {formatDate(loan.redemption_due_date)})</span>
        )}
      </div>

      {/* PLEDGED ARTICLES TABLE (MATCHING PHYSICAL FORM 'F' NO. 206 EXACTLY — WITH TODAY'S PRESENT VALUE) */}
      <div className="relative z-10 flex-1 flex flex-col min-h-0">
        <table className="w-full border-collapse border border-[#102050] text-[9px] flex-1">
          <thead>
            <tr className="bg-blue-50/40">
              <th rowSpan={2} className="border border-[#102050] p-1 text-center font-bold w-[47%]">
                The following detailed description of articles is/are pawned with us.
              </th>
              <th rowSpan={2} className="border border-[#102050] p-1 text-center font-bold w-[11%]">Purity</th>
              <th colSpan={2} className="border border-[#102050] p-0.5 text-center font-bold w-[21%]">Weight</th>
              <th rowSpan={2} className="border border-[#102050] p-1 text-center font-bold w-[21%]">Present Value</th>
            </tr>
            <tr className="bg-blue-50/40">
              <th className="border border-[#102050] p-0.5 text-center font-bold">Gms.</th>
              <th className="border border-[#102050] p-0.5 text-center font-bold">Mg.</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it, idx) => {
              const sp = splitGramsMg(it.gross_weight || it.net_weight);
              return (
                <tr key={idx} className="align-top">
                  <td className="border-x border-b border-[#102050]/40 p-1 font-bold uppercase">
                    {idx + 1}. {it.description} {it.pcs > 1 ? `(${it.pcs} Pcs)` : ''}
                  </td>
                  <td className="border-x border-b border-[#102050]/40 p-1 text-center font-mono font-bold">{it.purity || '916'}</td>
                  <td className="border-x border-b border-[#102050]/40 p-1 text-right font-mono font-bold">{sp.gms}</td>
                  <td className="border-x border-b border-[#102050]/40 p-1 text-right font-mono font-bold">{sp.mg}</td>
                  <td className="border-x border-b border-[#102050]/40 p-1 text-right font-mono font-bold">
                    {Number(it.present_value || 0) > 0 ? `₹${Math.round(Number(it.present_value)).toLocaleString('en-IN')}` : '-'}
                  </td>
                </tr>
              );
            })}
            {/* FLEXIBLE SPACER ROW */}
            <tr className="h-7">
              <td className="border-x border-[#102050]"></td>
              <td className="border-x border-[#102050]"></td>
              <td className="border-x border-[#102050]"></td>
              <td className="border-x border-[#102050]"></td>
              <td className="border-x border-[#102050]"></td>
            </tr>
            {/* PHYSICAL FORM 'F' NET WEIGHT SUB-HEADER ROW (DIRECTLY INSIDE WEIGHT COLUMN) */}
            <tr>
              <td className="border-x border-t border-[#102050] px-1.5 py-0.5 font-extrabold text-[8.5px]">
                Interest shall be paid : {cleanInterestCycle}
              </td>
              <td className="border-x border-[#102050] text-center text-[7.5px] font-bold text-[#102050]/70">
                Gr:{grossSplit.gms}.{grossSplit.mg}
              </td>
              <td colSpan={2} className="border border-[#102050] py-0.5 text-center font-black uppercase tracking-wide text-[8.5px] bg-blue-50/40">
                NET WEIGHT
              </td>
              <td className="border-x border-t border-[#102050] px-1 py-0.5 text-center font-bold text-[7.5px] uppercase bg-blue-50/40">
                Total Present Val
              </td>
            </tr>
            {/* AADHAAR / PAN ROW ALONGSIDE NET WEIGHT GMS | MG & TOTAL PRESENT VALUE */}
            <tr>
              <td className="border border-[#102050] px-1.5 py-1 font-bold text-[8.5px] leading-tight">
                <div>Aadhaar No. : <span className="font-mono">{loan.aadhaar_no || '-'}</span></div>
                {loan.pan_no && <div className="mt-0.5">PAN No. : <span className="font-mono uppercase">{loan.pan_no}</span></div>}
              </td>
              <td className="border border-[#102050] p-1 text-center text-[8px] font-bold">
                {loan.total_pcs || 1} Pc
              </td>
              <td className="border border-[#102050] p-1 text-right font-mono font-black text-[10.5px]">{netSplit.gms}</td>
              <td className="border border-[#102050] p-1 text-right font-mono font-black text-[10.5px]">{netSplit.mg}</td>
              <td className="border border-[#102050] p-1 text-right font-mono font-black text-[10px]">
                ₹{Math.round(totalPresentValue).toLocaleString('en-IN')}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* BOTTOM PRINCIPAL ₹ | NO. OF PCS | STATUTORY DECLARATION BOX (MATCHING PHYSICAL FORM 'F' NO. 206) */}
      <div className="relative z-10 border-x border-b border-[#102050] grid grid-cols-12 items-stretch text-[9px]">
        <div className="col-span-4 px-2 py-1.5 border-r border-[#102050] flex items-center gap-1">
          <span className="text-sm font-black">₹ :</span>
          <span className="font-mono text-[13px] font-black">{Number(loan.principal_amount || 0).toLocaleString('en-IN')}/-</span>
        </div>
        <div className="col-span-2 px-1 py-1.5 border-r border-[#102050] text-center font-bold flex flex-col justify-center leading-tight">
          <span className="text-[8px]">No. of Pcs.</span>
          <span className="font-mono font-black text-[12px]">{loan.total_pcs || 1}</span>
        </div>
        <div className="col-span-6 px-2 py-1 text-[7.5px] leading-tight italic font-semibold flex flex-col justify-center">
          <span>I declare that above articles are my own. The above statement is true to the best of my knowledge and belief.</span>
          <span className="font-extrabold not-italic mt-0.5 text-[8px]">Time of Pledged articles 1 Year 7 Days</span>
        </div>
      </div>

      {/* SIGNATURES */}
      <div className="relative z-10 flex justify-between items-end pt-5 pb-0.5 px-2 text-[9px]">
        <div className="text-left">
          <p className="font-black uppercase text-[9.5px] mb-4">For : {bankerName}</p>
          <p className="font-bold border-t border-[#102050] pt-0.5">Signature of P.B. or his agent</p>
        </div>
        <div className="text-right">
          <p className="text-[8px] font-bold mb-4 text-gray-600">(Thumb Impression / Sign)</p>
          <p className="font-bold border-t border-[#102050] pt-0.5">Signature of L.T.I of the Pawner</p>
        </div>
      </div>
    </div>
  );
};
