// Single source of truth for bill ordering. Used by BOTH the Excel and the proof PDF builders,
// so their order always matches. Nothing here changes a bill number or any stored data.

const IST_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

// Calendar day as a number (UTC midnight of the IST date). Same day logic the Excel sheet displays.
// Missing or invalid dates sort last.
const dayValue = (v) => {
  if (!v) return Infinity;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return Infinity;
  const [y, m, day] = IST_DAY.format(d).split('-').map(Number);
  return Date.UTC(y, m - 1, day);
};

// Exact creation time, for tie-breaking.
const timeValue = (v) => {
  if (!v) return Infinity;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? Infinity : t;
};

const billNoValue = (e) => Math.abs(Number(e.billNo) || 0); // company bills may be stored negative
const idValue = (e) => String(e._id ?? e.id ?? '');

// Never subtract: Infinity - Infinity is NaN and would break the sort.
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const compareBills = (a, b) =>
  cmp(dayValue(a.date), dayValue(b.date)) ||                                                // 1. bill date, ascending
  cmp(billNoValue(a), billNoValue(b)) ||                                                    // 2. original bill number
  cmp(timeValue(a.submittedAt ?? a.createdAt), timeValue(b.submittedAt ?? b.createdAt)) ||  // 3. creation time
  cmp(idValue(a), idValue(b));                                                              // 4. last-resort stable tie-break

// Returns a NEW sorted array; the input is not mutated.
const sortBills = (bills = []) => [...bills].sort(compareBills);

module.exports = {
  sortEmployeeBills: sortBills,
  sortCompanyBills: sortBills,
  compareBills,
  dayValue,
};
