/** 12345.5 -> "₹12,345.5" (Indian grouping); null / undefined -> "—". */
export const rupees = (n) => (n === null || n === undefined ? '—' : `₹${Number(n).toLocaleString('en-IN')}`);
