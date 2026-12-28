/**
 * Computes the next annual software renewal date anchored to 17 January (17/1).
 * Automatically advances to the following year once 17 January passes:
 * - On 28/12/2026 -> 17/1/27 (17/01/2027)
 * - On 17/01/2027 -> 17/1/27 (17/01/2027)
 * - On 18/01/2027 -> 17/1/28 (17/01/2028)
 * Automatically rolls forward every year without manual edits.
 */
export const getAnnualRenewalInfo = (
  anchorDay = 17,
  anchorMonth = 1,
  referenceDate: Date = new Date()
) => {
  const today = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );

  let targetYear = today.getFullYear();
  const thisYearRenewal = new Date(targetYear, anchorMonth - 1, anchorDay);
  if (today.getTime() > thisYearRenewal.getTime()) {
    targetYear += 1;
  }

  const nextDate = new Date(targetYear, anchorMonth - 1, anchorDay);
  const dd = String(anchorDay).padStart(2, '0');
  const mm = String(anchorMonth).padStart(2, '0');
  const yy = String(targetYear).slice(-2);
  const yyyy = String(targetYear);

  const msPerDay = 1000 * 60 * 60 * 24;
  const daysRemaining = Math.max(0, Math.round((nextDate.getTime() - today.getTime()) / msPerDay));

  return {
    shortDate: `${anchorDay}/${anchorMonth}/${yy}`, // e.g. 1/1/27
    paddedShortDate: `${dd}/${mm}/${yy}`,           // e.g. 01/01/27
    fullDate: `${dd}/${mm}/${yyyy}`,                // e.g. 01/01/2027
    isoDate: `${yyyy}-${mm}-${dd}`,                 // e.g. 2027-01-01
    year: targetYear,
    daysRemaining
  };
};
