import React from 'react';
import { GirviLoan } from '../types';
import { getCachedSettings } from '../utils/appSettings';
import { calculateLoanMonthlySummary, formatDateDDMMYYYY, splitRsPaise } from '../utils/girviCalc';

interface GirviReleasePrintProps {
  loan: GirviLoan;
  isScreenPreview?: boolean;
}

/**
 * Exact statutory Karnataka Pawn Broker Redemption Receipt matching the physical book:
 * "Form H Rule 12 — RECEIPT — Mayakka Bankers — PAWN BROKER"
 * Prints cleanly on A5 Portrait with HP DeskJet Ink Advantage Ultra 5135 safe margins.
 */
export const GirviReleasePrint: React.FC<GirviReleasePrintProps> = ({ loan, isScreenPreview = false }) => {
  const shop = getCachedSettings();
  const bankerName = shop.girvi_banker_name || 'Mayakka Bankers';
  const receiptNo = loan.ticket_no || loan.release_receipt_no || '';
  const releaseDate = loan.release_date || loan.closed_date || new Date().toISOString().split('T')[0];

  const calc = calculateLoanMonthlySummary(loan, releaseDate);
  const principalAmt = Number(loan.principal_amount || 0);
  const interestAmt =
    loan.release_interest_amount !== undefined && loan.release_interest_amount !== null
      ? Number(loan.release_interest_amount)
      : calc.accruedInterest;
  const totalAmt =
    loan.release_total_amount !== undefined && loan.release_total_amount !== null
      ? Number(loan.release_total_amount)
      : Number((principalAmt + interestAmt).toFixed(2));

  const principalSplit = splitRsPaise(principalAmt);
  const interestSplit = splitRsPaise(interestAmt);
  const totalSplit = splitRsPaise(totalAmt);

  const renderSlip = (copyLabel: string) => (
    <div className="border-2 border-[#102050] rounded-sm p-4 bg-white text-[#102050] relative overflow-hidden">
      {/* Subtle watermark */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-[0.04] select-none">
        <img src="/logo.png" alt="" className="w-36 h-36 object-contain" />
      </div>

      {/* Top Row: No. | Form H Rule 12 + RECEIPT | Date */}
      <div className="relative z-10 flex items-start justify-between gap-2 text-[11px]">
        <div className="flex items-baseline gap-1.5">
          <span className="font-bold">No.</span>
          <span className="font-mono text-[16px] font-black text-rose-700 tracking-wide">{receiptNo}</span>
        </div>
        <div className="text-center">
          <p className="font-bold text-[11px] leading-tight">Form H Rule 12</p>
          <p className="font-black text-[12px] tracking-widest uppercase leading-tight mt-0.5">RECEIPT</p>
        </div>
        <div className="flex items-baseline gap-1 min-w-[110px]">
          <span className="font-bold">Date :</span>
          <span className="font-mono font-bold border-b border-dotted border-[#102050] flex-1 text-center">
            {formatDateDDMMYYYY(releaseDate)}
          </span>
        </div>
      </div>

      {/* Banker Identity Block */}
      <div className="relative z-10 text-center mt-1.5 pb-2 border-b border-[#102050]/40">
        <h2 className="font-serif text-[19px] font-black uppercase tracking-wide text-[#0A1D5E] leading-tight">
          {bankerName}
        </h2>
        <p className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#102050] mt-0.5">
          PAWN BROKER
        </p>
        <p className="text-[9.5px] font-semibold text-[#102050] mt-0.5 leading-snug">
          {shop.address}
        </p>
      </div>

      {/* Received From & Redemption Reference */}
      <div className="relative z-10 space-y-2 mt-2.5 text-[11px]">
        <div className="flex items-baseline gap-1.5">
          <span className="font-bold whitespace-nowrap">Received from Sri</span>
          <span className="border-b border-dotted border-[#102050] flex-1 font-extrabold uppercase px-1.5">
            {loan.pawner_name}
            {loan.guardian_name ? ` (${loan.guardian_name})` : ''}
          </span>
        </div>
        <div className="flex items-baseline gap-2">
          <span className="font-bold whitespace-nowrap">on redemption of P. No</span>
          <span className="border-b border-dotted border-[#102050] w-24 text-center font-mono font-black text-rose-700">
            {loan.ticket_no}
          </span>
          <span className="font-bold whitespace-nowrap">Date</span>
          <span className="border-b border-dotted border-[#102050] flex-1 text-center font-mono font-bold">
            {formatDateDDMMYYYY(loan.loan_date)}
          </span>
        </div>
      </div>

      {/* Rs. / P. Ledger Table (Exact Form H Rule 12 Layout) */}
      <div className="relative z-10 mt-3 flex justify-end">
        <table className="w-[74%] border-collapse text-[11px]">
          <thead>
            <tr>
              <th className="w-[54%] text-left pb-1"></th>
              <th className="w-[30%] text-right pr-3 pb-1 font-extrabold">Rs.</th>
              <th className="w-[16%] text-right pr-1 pb-1 font-extrabold">P.</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="py-1 font-bold text-right pr-4">Amount of Loan</td>
              <td className="py-1 text-right pr-3 font-mono font-black border-b border-dotted border-[#102050]/60">
                {principalSplit.rs}
              </td>
              <td className="py-1 text-right pr-1 font-mono font-bold border-b border-dotted border-[#102050]/60">
                {principalSplit.paise}
              </td>
            </tr>
            <tr>
              <td className="py-1 font-bold text-right pr-4">
                Interest
                <span className="block text-[8.5px] font-semibold text-gray-600">
                  (@ {loan.interest_rate || 14}% p.a. Monthly)
                </span>
              </td>
              <td className="py-1 text-right pr-3 font-mono font-black border-b border-[#102050]">
                {interestSplit.rs}
              </td>
              <td className="py-1 text-right pr-1 font-mono font-bold border-b border-[#102050]">
                {interestSplit.paise}
              </td>
            </tr>
            <tr>
              <td className="py-1.5 font-black text-right pr-4 uppercase tracking-wide">Total</td>
              <td className="py-1.5 text-right pr-3 font-mono text-[13px] font-black border-b-2 border-[#102050]">
                {totalSplit.rs}
              </td>
              <td className="py-1.5 text-right pr-1 font-mono text-[12px] font-black border-b-2 border-[#102050]">
                {totalSplit.paise}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Footer Signature + Copy Tag */}
      <div className="relative z-10 flex items-end justify-between mt-4 pt-2 text-[10px]">
        <div>
          <p className="font-bold text-[10.5px]">Sign. of P.B. or their agent</p>
          <p className="text-[8.5px] text-gray-500 mt-0.5">
            Net Wt: {Number(loan.net_weight || 0).toFixed(3)} g • Pcs: {loan.total_pcs || 1} • Mode: {(loan.release_payment_method || 'CASH').toUpperCase()}
          </p>
        </div>
        <span className="text-[8.5px] font-bold uppercase tracking-wider px-2 py-0.5 rounded border border-[#102050]/40 text-[#102050]">
          {copyLabel}
        </span>
      </div>
    </div>
  );

  return (
    <div
      className={`print-paper-preserve a5-bill-sheet ${
        isScreenPreview
          ? 'block w-[148mm] max-w-full mx-auto shadow-2xl p-3 my-4 bg-white'
          : 'hidden print:block w-full max-w-[138mm] max-h-[190mm] mx-auto p-1 bg-white'
      } font-sans box-border`}
    >
      <style>{`
        @media print {
          @page { size: A5 portrait; margin: 5mm 5mm 12mm 5mm; }
          body { margin: 0; padding: 0; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
          .no-print { display: none !important; }
        }
      `}</style>

      {/* Single Customer Copy on A5 sheet (fits cleanly inside HP DeskJet 5135 margins) */}
      <div className="pt-1">
        {renderSlip('Customer Copy')}
      </div>
    </div>
  );
};
