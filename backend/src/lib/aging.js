// FIFO receivable / payable aging from ledger lines.
// lines: [{date, debit, credit}]; for receivables charges are debits, for payables charges are credits.
export const BUCKETS = ['current', 'd31_60', 'd61_90', 'd90_plus'];

export function fifoAging(lines, asOf, { side = 'AR' } = {}) {
  const sorted = [...lines].filter((l) => l.date <= asOf).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const charges = []; let settle = 0;
  for (const l of sorted) {
    const charge = side === 'AR' ? l.debit : l.credit; const pay = side === 'AR' ? l.credit : l.debit;
    if (charge > 0) charges.push({ date: l.date, open: charge });
    if (pay > 0) settle += pay;
  }
  for (const c of charges) { const t = Math.min(c.open, settle); c.open = Math.round((c.open - t) * 100) / 100; settle = Math.round((settle - t) * 100) / 100; }
  const out = { current: 0, d31_60: 0, d61_90: 0, d90_plus: 0, unapplied: settle, total: 0 };
  const asOfMs = Date.parse(asOf);
  for (const c of charges) {
    if (c.open <= 0) continue;
    const age = Math.floor((asOfMs - Date.parse(c.date)) / 86400000);
    out[age <= 30 ? 'current' : age <= 60 ? 'd31_60' : age <= 90 ? 'd61_90' : 'd90_plus'] += c.open;
  }
  for (const k of BUCKETS) out[k] = Math.round(out[k] * 100) / 100;
  out.total = Math.round((BUCKETS.reduce((s, k) => s + out[k], 0) - out.unapplied) * 100) / 100;
  return out;
}
