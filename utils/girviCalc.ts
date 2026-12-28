import { GirviLoan } from '../types';

export interface GirviInterestBreakdown {
  pledgeDate: string;
  asOfDate: string;
  elapsedDays: number;
  fullMonths: number;
  extraDays: number;
  billableMonths: number;
  monthlyInterest: number;
  accruedInterest: number;
  interestPaid: number;
  pendingInterest: number;
  principalBalance: number;
  totalPayoff: number;
  periodLabel: string;
}

const parseLocalDate = (dateStr?: string | null): Date => {
  if (!dateStr) {
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate());
  }
  const clean = String(dateStr).split('T')[0];
  const parts = clean.split('-').map(Number);
  if (parts.length === 3 && !parts.some(isNaN)) {
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }
  const parsed = new Date(dateStr);
  return isNaN(parsed.getTime())
    ? new Date()
    : new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
};

/**
 * Computes monthly Girvi interest with paise (2 decimal precision):
 * - Same day / 0 to 15 extra days  -> +0.5 month
 * - 16 to 30 extra days            -> +1.0 full month
 * - Exact calendar months          -> exact full months
 */
export const calculateGirviMonthlyInterest = (
  principal: number,
  annualRatePct: number,
  pledgeDateStr: string,
  asOfDateStr?: string | null,
  interestAlreadyPaid = 0,
  principalAlreadyPaid = 0
): GirviInterestBreakdown => {
  const start = parseLocalDate(pledgeDateStr);
  const end = parseLocalDate(asOfDateStr);
  const effectiveEnd = end.getTime() < start.getTime() ? start : end;

  const msPerDay = 1000 * 60 * 60 * 24;
  const elapsedDays = Math.max(0, Math.round((effectiveEnd.getTime() - start.getTime()) / msPerDay));

  let fullMonths =
    (effectiveEnd.getFullYear() - start.getFullYear()) * 12 +
    (effectiveEnd.getMonth() - start.getMonth());

  const addCalendarMonths = (d: Date, months: number): Date => {
    const targetMonthIndex = d.getMonth() + months;
    const year = d.getFullYear() + Math.floor(targetMonthIndex / 12);
    const month = ((targetMonthIndex % 12) + 12) % 12;
    const maxDay = new Date(year, month + 1, 0).getDate();
    return new Date(year, month, Math.min(d.getDate(), maxDay));
  };

  let anniversary = addCalendarMonths(start, fullMonths);
  if (anniversary.getTime() > effectiveEnd.getTime()) {
    fullMonths = Math.max(0, fullMonths - 1);
    anniversary = addCalendarMonths(start, fullMonths);
  }

  const extraDays = Math.max(0, Math.round((effectiveEnd.getTime() - anniversary.getTime()) / msPerDay));

  let billableMonths: number;
  if (fullMonths === 0 && extraDays === 0) {
    billableMonths = 0.5;
  } else if (extraDays === 0) {
    billableMonths = fullMonths;
  } else if (extraDays <= 15) {
    billableMonths = fullMonths + 0.5;
  } else {
    billableMonths = fullMonths + 1;
  }

  const principalBalance = Number(Math.max(0, Number(principal || 0) - Number(principalAlreadyPaid || 0)).toFixed(2));
  const rate = Number(annualRatePct || 14);
  const monthlyInterest = (principalBalance * rate) / 100 / 12;
  const accruedInterest = Number((monthlyInterest * billableMonths).toFixed(2));
  const interestPaid = Number(Number(interestAlreadyPaid || 0).toFixed(2));
  const pendingInterest = Number(Math.max(0, accruedInterest - interestPaid).toFixed(2));
  const totalPayoff = Number((principalBalance + pendingInterest).toFixed(2));

  const periodLabel =
    billableMonths === 0.5
      ? '0.5 mo (<=15 days)'
      : billableMonths === 1
      ? '1 month'
      : `${billableMonths} months`;

  const fmtIso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  return {
    pledgeDate: fmtIso(start),
    asOfDate: fmtIso(effectiveEnd),
    elapsedDays,
    fullMonths,
    extraDays,
    billableMonths,
    monthlyInterest: Number(monthlyInterest.toFixed(4)),
    accruedInterest,
    interestPaid,
    pendingInterest,
    principalBalance,
    totalPayoff,
    periodLabel
  };
};

export const calculateLoanMonthlySummary = (loan: GirviLoan, customAsOfDate?: string): GirviInterestBreakdown => {
  const effectiveDate =
    customAsOfDate ||
    (loan.status === 'redeemed' ? loan.release_date || loan.closed_date || undefined : undefined);

  const calc = calculateGirviMonthlyInterest(
    Number(loan.principal_amount || 0),
    Number(loan.interest_rate || 14),
    loan.loan_date,
    effectiveDate,
    Number(loan.total_interest_paid || 0),
    loan.status === 'redeemed' ? 0 : Number(loan.principal_paid || 0)
  );

  if (loan.status === 'redeemed' && !customAsOfDate && loan.release_interest_amount !== undefined && loan.release_interest_amount !== null) {
    const finalInt = Number(Number(loan.release_interest_amount).toFixed(2));
    const finalTotal =
      loan.release_total_amount !== undefined && loan.release_total_amount !== null
        ? Number(Number(loan.release_total_amount).toFixed(2))
        : Number((Number(loan.principal_amount || 0) + finalInt).toFixed(2));
    return {
      ...calc,
      billableMonths: loan.billable_months ?? calc.billableMonths,
      accruedInterest: finalInt,
      pendingInterest: 0,
      totalPayoff: finalTotal
    };
  }

  return calc;
};

export const formatInrWithPaise = (amount: number): string =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(Number(amount || 0));

export const splitRsPaise = (amount: number): { rs: string; paise: string } => {
  const fixed = Math.max(0, Number(amount || 0)).toFixed(2);
  const [rsPart, paisePart] = fixed.split('.');
  const rsFormatted = Number(rsPart).toLocaleString('en-IN');
  return { rs: rsFormatted, paise: paisePart || '00' };
};

export const formatDateDDMMYYYY = (dateStr?: string | null): string => {
  if (!dateStr) return '—';
  const clean = String(dateStr).split('T')[0];
  const parts = clean.split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  return clean;
};
