import { Router } from 'express';
import PDFDocument from 'pdfkit';
import { F, parseBody } from '../lib/crud.js';
import { many, one, q, withTx } from '../db.js';
import { requirePerm } from '../middleware/auth.js';
import { wrap, bad, conflict, notFound, r2, num, today } from '../lib/http.js';
import { nextNo } from '../lib/numbering.js';
import { audit } from '../lib/audit.js';
import { setBookingStatus } from '../lib/workflow.js';
import { splitAmount } from '../lib/profit.js';
import { fifoAging } from '../lib/aging.js';

export const router = Router();
const ctxOf = (req) => ({ companyId: req.companyId, userId: req.user.id });
const addDays = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);

async function createReceipt(c, req, { customer_id, amount, method, reference, receipt_date, allocations }) {
  amount = r2(amount);
  if (!(amount > 0)) throw bad('Receipt amount must be greater than zero');
  let alloc = allocations || [];
  const total = r2(alloc.reduce((s, a) => s + Number(a.amount), 0));
  if (total > amount) throw bad(`Allocated amount (${total}) exceeds the receipt amount (${amount})`);
  const rc = await one(c, `INSERT INTO receipts (company_id, receipt_no, receipt_date, customer_id, amount, method, reference, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [req.companyId, await nextNo(c, req.companyId, 'receipt', receipt_date), receipt_date, customer_id, amount, method, reference || null, req.user.id]);
  for (const a of alloc) {
    const amt = r2(a.amount); if (!(amt > 0)) continue;
    const inv = await one(c, `SELECT * FROM invoices WHERE id=$1 AND company_id=$2 AND customer_id=$3 AND status='POSTED' AND doc_type='INVOICE' FOR UPDATE`, [Number(a.invoice_id), req.companyId, customer_id]);
    if (!inv) throw bad('Invoice not found for this customer');
    const open = r2(inv.total - inv.received_amount - inv.credited_amount);
    if (amt > open) throw bad(`Invoice ${inv.invoice_no} has only ${open} outstanding`);
    await q(c, 'UPDATE invoices SET received_amount = received_amount + $2 WHERE id=$1', [inv.id, amt]);
    await q(c, 'INSERT INTO receipt_allocations (receipt_id, invoice_id, amount) VALUES ($1,$2,$3)', [rc.id, inv.id, amt]);
  }
  await audit(c, req, 'CREATE', 'receipts', rc.id, null, rc);
  return rc;
}

router.post('/invoices/from-trip/:tripId', requirePerm('billing', 'create'), wrap(async (req, res) => {
  const out = await withTx(async (c) => {
    const ctx = ctxOf(req);
    const t = await one(c, 'SELECT t.*, b.freight_rate, b.category, b.walkin_name, b.status AS bstatus FROM trips t JOIN bookings b ON b.id=t.booking_id WHERE t.id=$1 AND t.company_id=$2 FOR UPDATE OF t', [Number(req.params.tripId), req.companyId]);
    if (!t) throw notFound('Trip not found');
    if (!['DELIVERED', 'CLOSED'].includes(t.status)) throw conflict('Only delivered trips can be invoiced');
    const cu = await one(c, 'SELECT * FROM customers WHERE id=$1', [t.customer_id]);
    const co = await one(c, 'SELECT tax_rate FROM companies WHERE id=$1', [req.companyId]);
    const lines = [];
    const sources = [];
    const freightDone = await one(c, `SELECT 1 FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id WHERE ii.trip_id=$1 AND ii.item_type='FREIGHT' AND i.status='POSTED' AND i.doc_type='INVOICE'`, [t.id]);
    if (!freightDone && t.freight_rate > 0) lines.push({ item_type: 'FREIGHT', description: `Freight ${t.trip_no}`, amount: t.freight_rate });
    for (const bc of await many(c, 'SELECT * FROM booking_charges WHERE booking_id=$1 AND invoice_item_id IS NULL ORDER BY id', [t.booking_id])) { lines.push({ item_type: 'ADDITIONAL', description: `${bc.charge_type}${bc.description ? ' - ' + bc.description : ''}`, amount: bc.amount }); sources.push(['booking_charges', bc.id, lines.length - 1]); }
    for (const d of await many(c, `SELECT * FROM trip_detention WHERE trip_id=$1 AND direction='INCOME' AND status='APPROVED' AND invoice_item_id IS NULL`, [t.id])) { lines.push({ item_type: 'DETENTION', description: `Waiting / detention ${d.chargeable_hours}h`, amount: d.amount }); sources.push(['trip_detention', d.id, lines.length - 1]); }
    for (const l of await many(c, `SELECT * FROM trip_expenses WHERE trip_id=$1 AND category='LABOUR' AND charge_to_customer AND NOT is_void AND invoice_item_id IS NULL`, [t.id])) { lines.push({ item_type: 'LABOUR', description: `Labour ${l.labour_service || ''}`.trim(), amount: l.customer_amount }); sources.push(['trip_expenses', l.id, lines.length - 1]); }
    if (!lines.length) throw conflict('Nothing left to invoice for this trip');
    const subtotal = r2(lines.reduce((s, l) => s + l.amount, 0));
    const discount = r2(req.body.discount || 0);
    if (discount < 0 || discount > subtotal) throw bad('Discount must be between zero and the invoice subtotal');
    const taxRate = req.body.tax_rate != null ? Number(req.body.tax_rate) : Number(co.tax_rate);
    if (!(taxRate >= 0 && taxRate <= 100)) throw bad('Invalid tax rate');
    const tax = r2(((subtotal - discount) * taxRate) / 100); const total = r2(subtotal - discount + tax);
    const date = req.body.invoice_date || today();
    const cash = cu.customer_type === 'CASH';
    if (cash && !req.body.receive) throw bad('This is a cash customer: record the cash/bank receipt with the invoice (receive: {method})');
    const inv = await one(c, `INSERT INTO invoices (company_id, invoice_no, invoice_date, due_date, customer_id, walkin_name, booking_id, trip_id, category, subtotal, discount, tax_rate, tax_amount, total, notes, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
    [req.companyId, await nextNo(c, req.companyId, 'invoice', date), date, cash ? date : addDays(date, cu.payment_terms_days || 0), cu.id, t.walkin_name || null, t.booking_id, t.id, cu.customer_type, subtotal, discount, taxRate, tax, total, req.body.notes || null, req.user.id]);
    const disc = splitAmount(discount, lines.map((l) => l.amount));
    const ids = [];
    for (let i = 0; i < lines.length; i++) {
      const it = await one(c, 'INSERT INTO invoice_items (invoice_id, item_type, description, trip_id, amount, discount_amount) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [inv.id, lines[i].item_type, lines[i].description, t.id, lines[i].amount, disc[i]]);
      ids.push(it.id);
    }
    for (const [tbl, sid, idx] of sources) await q(c, `UPDATE ${tbl} SET invoice_item_id=$2 WHERE id=$1`, [sid, ids[idx]]);
    if (t.bstatus === 'DELIVERED') await setBookingStatus(c, ctx, t.booking_id, 'INVOICED');
    if (cash) await createReceipt(c, req, { customer_id: cu.id, amount: total, method: String(req.body.receive.method || 'CASH').toUpperCase(), reference: req.body.receive.reference, receipt_date: date, allocations: [{ invoice_id: inv.id, amount: total }] });
    await audit(c, req, 'CREATE', 'invoices', inv.id, null, inv);
    return invoiceDetail(c, req.companyId, inv.id);
  });
  res.status(201).json(out);
}));

async function invoiceDetail(c, companyId, id) {
  const i = await one(c, `SELECT i.*, cu.name AS customer_name, cu.address AS customer_address, cu.tax_no AS customer_tax_no, t.trip_no, b.booking_no, b.origin, b.destination, b.container_no
     FROM invoices i JOIN customers cu ON cu.id=i.customer_id LEFT JOIN trips t ON t.id=i.trip_id LEFT JOIN bookings b ON b.id=i.booking_id WHERE i.id=$1 AND i.company_id=$2`, [id, companyId]);
  if (!i) throw notFound('Invoice not found');
  i.items = await many(c, 'SELECT * FROM invoice_items WHERE invoice_id=$1 ORDER BY id', [id]);
  i.receipts = await many(c, `SELECT r.id, r.receipt_no, r.receipt_date, r.method, ra.amount FROM receipt_allocations ra JOIN receipts r ON r.id=ra.receipt_id WHERE ra.invoice_id=$1 AND r.status='POSTED'`, [id]);
  i.credit_notes = await many(c, `SELECT id, invoice_no, total, invoice_date FROM invoices WHERE original_invoice_id=$1 AND status='POSTED'`, [id]);
  i.outstanding = i.doc_type === 'INVOICE' && i.status === 'POSTED' ? r2(i.total - i.received_amount - i.credited_amount) : 0;
  return i;
}
router.get('/invoices', requirePerm('billing', 'read'), wrap(async (req, res) => {
  const p = [req.companyId]; let w = 'i.company_id=$1';
  for (const k of ['customer_id', 'doc_type', 'status', 'trip_id']) if (req.query[k]) { p.push(req.query[k]); w += ` AND i.${k}=$${p.length}`; }
  if (req.query.open === 'true') w += ` AND i.status='POSTED' AND i.doc_type='INVOICE' AND i.total - i.received_amount - i.credited_amount > 0`;
  if (req.query.from) { p.push(req.query.from); w += ` AND i.invoice_date >= $${p.length}`; }
  if (req.query.to) { p.push(req.query.to); w += ` AND i.invoice_date <= $${p.length}`; }
  if (req.query.q) { p.push('%' + req.query.q + '%'); w += ` AND (i.invoice_no ILIKE $${p.length} OR cu.name ILIKE $${p.length})`; }
  const rows = await many(null, `SELECT i.*, cu.name AS customer_name, t.trip_no, i.total - i.received_amount - i.credited_amount AS outstanding FROM invoices i JOIN customers cu ON cu.id=i.customer_id LEFT JOIN trips t ON t.id=i.trip_id WHERE ${w} ORDER BY i.id DESC LIMIT ${Math.min(num(req.query.limit, 300), 1000)}`, p);
  res.json({ rows, total: rows.length });
}));
router.get('/invoices/:id', requirePerm('billing', 'read'), wrap(async (req, res) => res.json(await invoiceDetail(null, req.companyId, Number(req.params.id)))));

router.get('/invoices/:id/pdf', requirePerm('billing', 'read'), wrap(async (req, res) => {
  const i = await invoiceDetail(null, req.companyId, Number(req.params.id));
  const co = await one(null, 'SELECT * FROM companies WHERE id=$1', [req.companyId]);
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `inline; filename="${i.invoice_no}.pdf"`);
  doc.pipe(res);
  doc.fontSize(18).text(co.name, { align: 'left' }).fontSize(9).fillColor('#555').text([co.address, co.phone, co.email].filter(Boolean).join(' | ')).fillColor('#000').moveDown();
  doc.fontSize(15).text(i.doc_type === 'CREDIT_NOTE' ? 'CREDIT NOTE' : 'TAX INVOICE' + (i.status === 'VOID' ? ' (VOID)' : '')).fontSize(10);
  doc.text(`No: ${i.invoice_no}    Date: ${i.invoice_date}${i.due_date ? '    Due: ' + i.due_date : ''}`);
  doc.text(`Customer: ${i.walkin_name || i.customer_name}`); if (i.customer_address) doc.text(i.customer_address);
  if (i.trip_no) doc.text(`Trip: ${i.trip_no}   Booking: ${i.booking_no || ''}   ${i.origin || ''} → ${i.destination || ''}   ${i.container_no ? 'Container: ' + i.container_no : ''}`);
  doc.moveDown();
  let y = doc.y; doc.font('Helvetica-Bold').text('Description', 40, y).text('Amount', 440, y, { width: 100, align: 'right' }).font('Helvetica'); doc.moveTo(40, doc.y + 2).lineTo(555, doc.y + 2).stroke(); doc.moveDown(0.5);
  for (const it of i.items) { y = doc.y; doc.text(it.description, 40, y, { width: 380 }).text(it.amount.toFixed(2), 440, y, { width: 100, align: 'right' }); }
  doc.moveDown();
  const row = (l, v) => { const yy = doc.y; doc.text(l, 340, yy, { width: 100 }).text(v.toFixed(2), 440, yy, { width: 100, align: 'right' }); };
  row('Subtotal', i.subtotal); if (i.discount) row('Discount', -i.discount); if (i.tax_amount) row(`Tax ${i.tax_rate}%`, i.tax_amount);
  doc.font('Helvetica-Bold'); row(`Total ${co.currency}`, i.total); doc.font('Helvetica');
  if (i.doc_type === 'INVOICE') { row('Received', i.received_amount + i.credited_amount); row('Balance due', i.outstanding); }
  doc.end();
}));

router.post('/invoices/:id/credit-note', requirePerm('billing', 'create'), wrap(async (req, res) => {
  res.status(201).json(await withTx(async (c) => {
    const inv = await one(c, `SELECT * FROM invoices WHERE id=$1 AND company_id=$2 AND doc_type='INVOICE' AND status='POSTED' FOR UPDATE`, [Number(req.params.id), req.companyId]);
    if (!inv) throw notFound('Invoice not found');
    const amount = r2(req.body.amount); const reason = String(req.body.reason || '').trim();
    if (reason.length < 3) throw bad('A reason is required');
    const open = r2(inv.total - inv.received_amount - inv.credited_amount);
    if (!(amount > 0) || amount > open) throw bad(`Credit note must be between 0.01 and the outstanding balance (${open}). Refund already-received money outside this system.`);
    const date = req.body.invoice_date || today();
    const cn = await one(c, `INSERT INTO invoices (company_id, invoice_no, doc_type, invoice_date, customer_id, booking_id, trip_id, original_invoice_id, category, subtotal, total, notes, created_by)
       VALUES ($1,$2,'CREDIT_NOTE',$3,$4,$5,$6,$7,$8,$9,$9,$10,$11) RETURNING *`, [req.companyId, await nextNo(c, req.companyId, 'credit_note', date), date, inv.customer_id, inv.booking_id, inv.trip_id, inv.id, inv.category, amount, reason, req.user.id]);
    await q(c, `INSERT INTO invoice_items (invoice_id, item_type, description, trip_id, amount) VALUES ($1,'OTHER',$2,$3,$4)`, [cn.id, `Credit note: ${reason}`, inv.trip_id, amount]);
    await q(c, 'UPDATE invoices SET credited_amount = credited_amount + $2 WHERE id=$1', [inv.id, amount]);
    await audit(c, req, 'CREATE', 'credit_notes', cn.id, null, cn);
    return invoiceDetail(c, req.companyId, cn.id);
  }));
}));
router.post('/invoices/:id/void', requirePerm('billing', 'delete'), wrap(async (req, res) => {
  const reason = String(req.body.reason || '').trim();
  if (reason.length < 3) throw bad('A reason is required');
  res.json(await withTx(async (c) => {
    const inv = await one(c, `SELECT * FROM invoices WHERE id=$1 AND company_id=$2 AND doc_type='INVOICE' AND status='POSTED' FOR UPDATE`, [Number(req.params.id), req.companyId]);
    if (!inv) throw notFound('Invoice not found');
    if (inv.received_amount > 0 || inv.credited_amount > 0) throw conflict('This invoice has receipts or credit notes. Void/reverse those first.');
    await q(c, `UPDATE invoices SET status='VOID', notes=COALESCE(notes,'') || $2 WHERE id=$1`, [inv.id, ` [VOID: ${reason}]`]);
    const itemIds = (await many(c, 'SELECT id FROM invoice_items WHERE invoice_id=$1', [inv.id])).map((x) => x.id);
    for (const tbl of ['booking_charges', 'trip_detention', 'trip_expenses']) await q(c, `UPDATE ${tbl} SET invoice_item_id=NULL WHERE invoice_item_id = ANY($1)`, [itemIds]);
    const b = inv.booking_id ? await one(c, 'SELECT status FROM bookings WHERE id=$1', [inv.booking_id]) : null;
    if (b?.status === 'INVOICED') await setBookingStatus(c, ctxOf(req), inv.booking_id, 'DELIVERED');
    await audit(c, req, 'VOID', 'invoices', inv.id, inv, { reason });
    return invoiceDetail(c, req.companyId, inv.id);
  }));
}));

/* ───── receipts ───── */
router.post('/receipts', requirePerm('billing', 'create'), wrap(async (req, res) => {
  res.status(201).json(await withTx(async (c) => {
    const d = await parseBody(c, req.companyId, { customer_id: F.fk('customers', { req: true }), amount: F.num({ req: true, min: 0.01 }), method: F.enum(['CASH', 'BANK', 'CHEQUE'], { default: 'CASH' }), reference: F.str({ max: 120 }), receipt_date: F.date({ default: today() }) }, req.body);
    let allocations = Array.isArray(req.body.allocations) ? req.body.allocations : [];
    if (req.body.auto_allocate) {      // oldest invoices first
      let left = r2(d.amount); allocations = [];
      for (const inv of await many(c, `SELECT id, total - received_amount - credited_amount AS open FROM invoices WHERE company_id=$1 AND customer_id=$2 AND status='POSTED' AND doc_type='INVOICE' AND total - received_amount - credited_amount > 0 ORDER BY invoice_date, id`, [req.companyId, d.customer_id])) {
        if (left <= 0) break; const a = Math.min(left, r2(inv.open)); allocations.push({ invoice_id: inv.id, amount: a }); left = r2(left - a);
      }
    }
    return createReceipt(c, req, { ...d, allocations });
  }));
}));
router.get('/receipts', requirePerm('billing', 'read'), wrap(async (req, res) => {
  const p = [req.companyId]; let w = 'r.company_id=$1'; if (req.query.customer_id) { p.push(req.query.customer_id); w += ` AND r.customer_id=$${p.length}`; }
  const rows = await many(null, `SELECT r.*, cu.name AS customer_name, r.amount - COALESCE((SELECT sum(amount) FROM receipt_allocations WHERE receipt_id=r.id),0) AS unallocated FROM receipts r JOIN customers cu ON cu.id=r.customer_id WHERE ${w} ORDER BY r.id DESC LIMIT 300`, p);
  res.json({ rows, total: rows.length });
}));
router.post('/receipts/:id/void', requirePerm('billing', 'delete'), wrap(async (req, res) => {
  res.json(await withTx(async (c) => {
    const r = await one(c, `SELECT * FROM receipts WHERE id=$1 AND company_id=$2 AND status='POSTED' FOR UPDATE`, [Number(req.params.id), req.companyId]);
    if (!r) throw notFound('Receipt not found');
    for (const a of await many(c, 'SELECT * FROM receipt_allocations WHERE receipt_id=$1', [r.id])) await q(c, 'UPDATE invoices SET received_amount = received_amount - $2 WHERE id=$1', [a.invoice_id, a.amount]);
    await q(c, `UPDATE receipts SET status='VOID' WHERE id=$1`, [r.id]);
    await audit(c, req, 'VOID', 'receipts', r.id, r, { reason: req.body.reason });
    return { ok: true };
  }));
}));

/* ───── statements & aging ───── */
export async function customerLines(c, companyId, customerId) {
  const cu = await one(c, 'SELECT opening_balance FROM customers WHERE id=$1 AND company_id=$2', [customerId, companyId]);
  if (!cu) throw notFound('Customer not found');
  const lines = [];
  if (cu.opening_balance) lines.push({ date: '1900-01-01', ref: 'Opening balance', debit: Math.max(cu.opening_balance, 0), credit: Math.max(-cu.opening_balance, 0) });
  for (const i of await many(c, `SELECT invoice_no, invoice_date::text AS date, doc_type, total FROM invoices WHERE company_id=$1 AND customer_id=$2 AND status='POSTED'`, [companyId, customerId])) lines.push({ date: i.date, ref: i.invoice_no, debit: i.doc_type === 'INVOICE' ? i.total : 0, credit: i.doc_type === 'CREDIT_NOTE' ? i.total : 0 });
  for (const r of await many(c, `SELECT receipt_no, receipt_date::text AS date, amount FROM receipts WHERE company_id=$1 AND customer_id=$2 AND status='POSTED'`, [companyId, customerId])) lines.push({ date: r.date, ref: r.receipt_no, debit: 0, credit: r.amount });
  return lines.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
router.get('/customers/:id/statement', requirePerm('billing', 'read'), wrap(async (req, res) => {
  const lines = await customerLines(null, req.companyId, Number(req.params.id));
  let bal = 0; const rows = lines.map((l) => { bal = r2(bal + l.debit - l.credit); return { ...l, balance: bal }; });
  res.json({ rows, closing_balance: bal });
}));
router.get('/billing/aging', requirePerm('billing', 'read'), wrap(async (req, res) => {
  const asOf = req.query.as_of || today(); const out = [];
  for (const cu of await many(null, 'SELECT id, name, code FROM customers WHERE company_id=$1 AND NOT is_deleted ORDER BY name', [req.companyId])) {
    const a = fifoAging(await customerLines(null, req.companyId, cu.id), asOf, { side: 'AR' });
    if (a.total !== 0 || a.unapplied) out.push({ customer_id: cu.id, customer: cu.name, code: cu.code, ...a });
  }
  res.json({ as_of: asOf, rows: out });
}));
