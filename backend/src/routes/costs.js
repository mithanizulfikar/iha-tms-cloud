import { Router } from 'express';
import { F, parseBody } from '../lib/crud.js';
import { many, one, q, withTx } from '../db.js';
import { requirePerm } from '../middleware/auth.js';
import { wrap, bad, conflict, notFound, r2, num, today } from '../lib/http.js';
import { nextNo } from '../lib/numbering.js';
import { audit } from '../lib/audit.js';
import { calcDetention } from '../lib/detention.js';
import { pickRule } from '../lib/rates.js';
import { tripDetail } from './operations.js';

export const router = Router();
const CATS = ['DIESEL', 'DRIVER_ALLOWANCE', 'TOLL', 'PARKING', 'LABOUR', 'DETENTION', 'RENTED_VEHICLE', 'REPAIR', 'FOOD', 'ROAD', 'OTHER'];
const MANAGED = new Set(['DETENTION', 'RENTED_VEHICLE']);   // created only by their own screens => no double entry

async function openTrip(c, companyId, id) {
  const t = await one(c, 'SELECT * FROM trips WHERE id=$1 AND company_id=$2 FOR UPDATE', [id, companyId]);
  if (!t) throw notFound('Trip not found');
  if (['CLOSED', 'CANCELLED'].includes(t.status)) throw conflict(`Trip is ${t.status}; no further entries are allowed`);
  return t;
}
const settled = async (c, tripId) => !!(await one(c, 'SELECT 1 FROM driver_settlements WHERE trip_id=$1', [tripId]));

/* ───── expenses (diesel / toll / labour / ... ) ───── */
const expFields = {
  category: F.enum(CATS, { req: true }), expense_date: F.date({ default: today() }), amount: F.num({ min: 0 }), payment_method: F.enum(['CASH', 'BANK', 'CREDIT', 'DRIVER_ADVANCE'], { default: 'CASH' }),
  vendor: F.str({ max: 160 }), description: F.str({ max: 500 }), vehicle_id: F.fk('vehicles'),
  litres: F.num({ min: 0 }), rate_per_litre: F.num({ min: 0 }), odometer: F.num({ min: 0 }), full_tank: F.bool(),
  headcount: F.int({ min: 1 }), rate: F.num({ min: 0 }), labour_service: F.enum(['LOADING', 'UNLOADING', 'HANDLING', 'ADDITIONAL']), charge_to_customer: F.bool(), customer_amount: F.num({ min: 0 }),
};
router.post('/trips/:id/expenses', requirePerm('costs', 'create'), wrap(async (req, res) => {
  const out = await withTx(async (c) => {
    const t = await openTrip(c, req.companyId, Number(req.params.id));
    const d = await parseBody(c, req.companyId, expFields, req.body);
    if (MANAGED.has(d.category)) throw bad(d.category === 'DETENTION' ? 'Record waiting charges on the Detention tab' : 'Rented vehicle charges are created from the transporter bill');
    if (d.payment_method === 'DRIVER_ADVANCE') {
      if (!t.driver_id) throw bad('This trip has no driver');
      if (await settled(c, t.id)) throw conflict('The driver advance has already been settled for this trip');
    }
    let amount = d.amount; let litres = null; let rpl = null; let odo = null; let full = null; let headcount = null;
    if (d.category === 'DIESEL') {
      if (!(d.litres > 0 && d.rate_per_litre > 0)) throw bad('Diesel needs litres and rate per litre');
      if (!d.vehicle_id) throw bad('Select the vehicle that was fuelled');
      if (![t.tractor_id, t.trailer_id].includes(d.vehicle_id) && t.ownership === 'OWN') throw bad('That vehicle is not on this trip');
      amount = r2(d.litres * d.rate_per_litre); litres = d.litres; rpl = d.rate_per_litre; full = d.full_tank !== false;
      if (d.odometer != null) {
        const prev = await one(c, `SELECT max(odometer) AS m FROM trip_expenses WHERE company_id=$1 AND vehicle_id=$2 AND category='DIESEL' AND NOT is_void AND expense_date <= $3`, [req.companyId, d.vehicle_id, d.expense_date]);
        if (prev.m != null && d.odometer < prev.m) throw bad(`Odometer ${d.odometer} is below the previous fuel entry (${prev.m}) for this vehicle`);
        odo = d.odometer;
      }
    } else if (d.category === 'LABOUR') {
      if (d.headcount && d.rate) amount = r2(d.headcount * d.rate);
      headcount = d.headcount || null;
    }
    if (!(amount > 0)) throw bad('Amount must be greater than zero');
    if (d.charge_to_customer && !(d.customer_amount > 0)) throw bad('Enter the amount to charge the customer');
    const row = await one(c, `INSERT INTO trip_expenses (company_id, trip_id, vehicle_id, category, expense_date, amount, payment_method, vendor, description, litres, rate_per_litre, odometer, full_tank,
        headcount, labour_service, charge_to_customer, customer_amount, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
    [req.companyId, t.id, d.vehicle_id || null, d.category, d.expense_date, amount, d.payment_method, d.vendor || null, d.description || null, litres, rpl, odo, full, headcount, d.labour_service || null,
      !!d.charge_to_customer, d.charge_to_customer ? d.customer_amount : 0, req.user.id]);
    await audit(c, req, 'CREATE', 'trip_expenses', row.id, null, row);
    return tripDetail(c, req.companyId, t.id);
  });
  res.status(201).json(out);
}));
router.post('/expenses/:id/void', requirePerm('costs', 'delete'), wrap(async (req, res) => {
  const reason = String(req.body.reason || '').trim();
  if (reason.length < 3) throw bad('A reason is required to void an entry');
  res.json(await withTx(async (c) => {
    const e = await one(c, 'SELECT * FROM trip_expenses WHERE id=$1 AND company_id=$2 FOR UPDATE', [Number(req.params.id), req.companyId]);
    if (!e) throw notFound('Expense not found');
    if (e.is_void) throw conflict('Already void');
    if (e.source !== 'MANUAL') throw conflict('This entry was created by the detention / transporter-bill screen; void it there');
    if (e.invoice_item_id) throw conflict('This labour charge is already on a customer invoice; void the invoice first');
    await openTrip(c, req.companyId, e.trip_id);
    if (e.payment_method === 'DRIVER_ADVANCE' && (await settled(c, e.trip_id))) throw conflict('Driver advance already settled for this trip');
    await q(c, 'UPDATE trip_expenses SET is_void=true, description=COALESCE(description,\'\') || $2 WHERE id=$1', [e.id, ` [VOID: ${reason}]`]);
    await audit(c, req, 'VOID', 'trip_expenses', e.id, e, { reason });
    return tripDetail(c, req.companyId, e.trip_id);
  }));
}));
router.get('/expenses', requirePerm('costs', 'read'), wrap(async (req, res) => {
  const p = [req.companyId]; let w = 'e.company_id=$1 AND NOT e.is_void';
  for (const k of ['category', 'trip_id', 'vehicle_id', 'payment_method']) if (req.query[k]) { p.push(req.query[k]); w += ` AND e.${k}=$${p.length}`; }
  if (req.query.from) { p.push(req.query.from); w += ` AND e.expense_date >= $${p.length}`; }
  if (req.query.to) { p.push(req.query.to); w += ` AND e.expense_date <= $${p.length}`; }
  const rows = await many(null, `SELECT e.*, t.trip_no, v.reg_no AS vehicle_reg FROM trip_expenses e JOIN trips t ON t.id=e.trip_id LEFT JOIN vehicles v ON v.id=e.vehicle_id WHERE ${w} ORDER BY e.expense_date DESC, e.id DESC LIMIT ${Math.min(num(req.query.limit, 300), 1000)}`, p);
  res.json({ rows, total: rows.length });
}));

/* ───── detention / waiting ───── */
async function detentionCalc(c, companyId, t, body) {
  const direction = String(body.direction || 'INCOME').toUpperCase();
  if (!['INCOME', 'EXPENSE'].includes(direction)) throw bad('Direction must be INCOME or EXPENSE');
  if (direction === 'EXPENSE' && t.ownership !== 'RENTED') throw bad('Detention expense is only for rented-vehicle trips');
  if (!body.start_at || !body.end_at) throw bad('Start and end time are required');
  const rules = await many(c, 'SELECT * FROM detention_rules WHERE company_id=$1 AND NOT is_deleted AND direction=$2', [companyId, direction]);
  const partyKey = direction === 'INCOME' ? 'customer_id' : 'transporter_id';
  const rule = pickRule(rules, { direction, route_id: t.route_id, [partyKey]: direction === 'INCOME' ? t.customer_id : t.transporter_id, date: String(body.start_at).slice(0, 10) }, { partyKey });
  const free = body.free_hours != null && body.free_hours !== '' ? Number(body.free_hours) : rule?.free_hours;
  const rate = body.rate != null && body.rate !== '' ? Number(body.rate) : rule?.rate;
  if (free == null || rate == null) throw bad('No detention rule applies. Add one under Routes → Detention Rules or enter free hours and rate manually.');
  const unit = body.rate_unit || rule?.rate_unit || 'DAY'; const grace = rule?.grace_minutes ?? 0;
  let calc; try { calc = calcDetention({ start: body.start_at, end: body.end_at, freeHours: free, graceMinutes: grace, rate, rateUnit: unit }); } catch (e) { throw bad(e.message); }
  return { direction, rule_id: rule?.id || null, rate, rate_unit: unit, grace_minutes: grace, ...calc };
}
router.post('/trips/:id/detention/preview', requirePerm('costs', 'read'), wrap(async (req, res) => {
  const t = await one(null, 'SELECT * FROM trips WHERE id=$1 AND company_id=$2', [Number(req.params.id), req.companyId]);
  if (!t) throw notFound('Trip not found');
  res.json(await detentionCalc(null, req.companyId, t, req.body));
}));
router.post('/trips/:id/detention', requirePerm('costs', 'create'), wrap(async (req, res) => {
  res.status(201).json(await withTx(async (c) => {
    const t = await openTrip(c, req.companyId, Number(req.params.id));
    const k = await detentionCalc(c, req.companyId, t, req.body);
    const row = await one(c, `INSERT INTO trip_detention (company_id, trip_id, direction, location, start_at, end_at, actual_hours, free_hours, grace_minutes, chargeable_hours, rate, rate_unit, amount, remarks, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
    [req.companyId, t.id, k.direction, req.body.location || null, req.body.start_at, req.body.end_at, k.actual_hours, k.free_hours, k.grace_minutes, k.chargeable_hours, k.rate, k.rate_unit, k.amount, req.body.remarks || null, req.user.id]);
    await audit(c, req, 'CREATE', 'trip_detention', row.id, null, row);
    return tripDetail(c, req.companyId, t.id);
  }));
}));
router.post('/detention/:id/approve', requirePerm('costs', 'approve'), wrap(async (req, res) => {
  res.json(await withTx(async (c) => {
    const d = await one(c, 'SELECT * FROM trip_detention WHERE id=$1 AND company_id=$2 FOR UPDATE', [Number(req.params.id), req.companyId]);
    if (!d) throw notFound('Detention record not found');
    if (d.status !== 'PENDING') throw conflict(`Already ${d.status}`);
    const t = await openTrip(c, req.companyId, d.trip_id);
    await q(c, `UPDATE trip_detention SET status='APPROVED', approved_by=$2 WHERE id=$1`, [d.id, req.user.id]);
    if (d.direction === 'EXPENSE' && d.amount > 0) {
      const tp = await one(c, 'SELECT name FROM transporters WHERE id=$1', [t.transporter_id]);
      await q(c, `INSERT INTO trip_expenses (company_id, trip_id, category, expense_date, amount, payment_method, vendor, description, source, source_id, created_by)
        VALUES ($1,$2,'DETENTION',CURRENT_DATE,$3,'CREDIT',$4,$5,'DETENTION',$6,$7)`, [req.companyId, t.id, d.amount, tp?.name || null, `Detention ${d.chargeable_hours}h chargeable`, d.id, req.user.id]);
    }
    await audit(c, req, 'APPROVE', 'trip_detention', d.id);
    return tripDetail(c, req.companyId, d.trip_id);
  }));
}));
router.post('/detention/:id/reject', requirePerm('costs', 'approve'), wrap(async (req, res) => {
  res.json(await withTx(async (c) => {
    const d = await one(c, 'SELECT * FROM trip_detention WHERE id=$1 AND company_id=$2 FOR UPDATE', [Number(req.params.id), req.companyId]);
    if (!d) throw notFound('Detention record not found');
    if (d.status === 'APPROVED' && d.invoice_item_id) throw conflict('Already invoiced; void the invoice first');
    if (d.status === 'APPROVED' && d.direction === 'EXPENSE') await q(c, `UPDATE trip_expenses SET is_void=true WHERE company_id=$1 AND source='DETENTION' AND source_id=$2`, [req.companyId, d.id]);
    await q(c, `UPDATE trip_detention SET status='REJECTED', remarks=COALESCE(remarks,'') || $2 WHERE id=$1`, [d.id, req.body.reason ? ` [Rejected: ${req.body.reason}]` : ' [Rejected]']);
    await audit(c, req, 'REJECT', 'trip_detention', d.id);
    return tripDetail(c, req.companyId, d.trip_id);
  }));
}));

/* ───── driver advance & settlement ───── */
router.post('/trips/:id/advances', requirePerm('costs', 'create'), wrap(async (req, res) => {
  res.status(201).json(await withTx(async (c) => {
    const t = await openTrip(c, req.companyId, Number(req.params.id));
    if (!t.driver_id) throw bad('This trip has no driver');
    if (await settled(c, t.id)) throw conflict('Driver advance already settled for this trip');
    const d = await parseBody(c, req.companyId, { amount: F.num({ req: true, min: 0.01 }), advance_date: F.date({ default: today() }) }, req.body);
    const row = await one(c, 'INSERT INTO driver_advances (company_id, driver_id, trip_id, advance_date, amount, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [req.companyId, t.driver_id, t.id, d.advance_date, d.amount, req.user.id]);
    await audit(c, req, 'CREATE', 'driver_advances', row.id, null, row);
    return tripDetail(c, req.companyId, t.id);
  }));
}));
router.post('/trips/:id/driver-settlement', requirePerm('costs', 'approve'), wrap(async (req, res) => {
  res.json(await withTx(async (c) => {
    const t = await openTrip(c, req.companyId, Number(req.params.id));
    if (!t.driver_id) throw bad('This trip has no driver');
    if (await settled(c, t.id)) throw conflict('Already settled');
    const a = await one(c, 'SELECT COALESCE(sum(amount),0) AS s FROM driver_advances WHERE trip_id=$1', [t.id]);
    const s = await one(c, `SELECT COALESCE(sum(amount),0) AS s FROM trip_expenses WHERE trip_id=$1 AND payment_method='DRIVER_ADVANCE' AND NOT is_void`, [t.id]);
    await q(c, 'INSERT INTO driver_settlements (company_id, trip_id, driver_id, advance_total, spent_total, balance, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)', [req.companyId, t.id, t.driver_id, a.s, s.s, r2(a.s - s.s), req.user.id]);
    await audit(c, req, 'SETTLE', 'driver_settlements', t.id, null, { advance: a.s, spent: s.s });
    return tripDetail(c, req.companyId, t.id);
  }));
}));

/* ───── rented vehicles: transporter bill & payments ───── */
router.post('/trips/:id/transporter-bill', requirePerm('costs', 'create'), wrap(async (req, res) => {
  res.status(201).json(await withTx(async (c) => {
    const t = await openTrip(c, req.companyId, Number(req.params.id));
    if (t.ownership !== 'RENTED') throw bad('Only rented-vehicle trips have a transporter bill');
    if (!['DELIVERED', 'DISPATCHED', 'IN_TRANSIT'].includes(t.status)) throw conflict('The trip must be dispatched or delivered first');
    if (await one(c, `SELECT 1 FROM transporter_bills WHERE trip_id=$1 AND status='OPEN'`, [t.id])) throw conflict('A bill already exists for this trip');
    const deductions = r2(req.body.deductions || 0);
    if (deductions < 0) throw bad('Deductions cannot be negative');
    const payable = r2(t.agreed_rate - deductions);
    if (!(payable > 0)) throw bad('Payable amount must be greater than zero');
    const adv = await one(c, `SELECT COALESCE(sum(amount),0) AS s FROM transporter_payments WHERE trip_id=$1 AND kind='ADVANCE' AND NOT is_void AND bill_id IS NULL`, [t.id]);
    if (adv.s > payable) throw bad(`Advances paid (${adv.s}) exceed the bill amount (${payable})`);
    const bill = await one(c, `INSERT INTO transporter_bills (company_id, bill_no, transporter_id, trip_id, agreed_amount, deductions, payable, paid_amount, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [req.companyId, await nextNo(c, req.companyId, 'bill'), t.transporter_id, t.id, t.agreed_rate, deductions, payable, adv.s, req.user.id]);
    await q(c, `UPDATE transporter_payments SET bill_id=$2 WHERE trip_id=$1 AND kind='ADVANCE' AND NOT is_void AND bill_id IS NULL`, [t.id, bill.id]);
    const tp = await one(c, 'SELECT name FROM transporters WHERE id=$1', [t.transporter_id]);
    await q(c, `INSERT INTO trip_expenses (company_id, trip_id, category, expense_date, amount, payment_method, vendor, description, source, source_id, created_by) VALUES ($1,$2,'RENTED_VEHICLE',CURRENT_DATE,$3,'CREDIT',$4,$5,'SETTLEMENT',$6,$7)`,
      [req.companyId, t.id, payable, tp.name, `Transporter bill ${bill.bill_no}`, bill.id, req.user.id]);
    await audit(c, req, 'CREATE', 'transporter_bills', bill.id, null, bill);
    return tripDetail(c, req.companyId, t.id);
  }));
}));
router.post('/transporter-bills/:id/void', requirePerm('costs', 'delete'), wrap(async (req, res) => {
  res.json(await withTx(async (c) => {
    const b = await one(c, 'SELECT * FROM transporter_bills WHERE id=$1 AND company_id=$2 FOR UPDATE', [Number(req.params.id), req.companyId]);
    if (!b || b.status === 'VOID') throw notFound('Bill not found');
    const settle = await one(c, `SELECT count(*)::int AS n FROM transporter_payments WHERE bill_id=$1 AND kind='SETTLEMENT' AND NOT is_void`, [b.id]);
    if (settle.n) throw conflict('Settlement payments exist; void them first');
    await q(c, `UPDATE transporter_bills SET status='VOID' WHERE id=$1`, [b.id]);
    await q(c, `UPDATE transporter_payments SET bill_id=NULL WHERE bill_id=$1`, [b.id]);
    await q(c, `UPDATE trip_expenses SET is_void=true WHERE company_id=$1 AND source='SETTLEMENT' AND source_id=$2`, [req.companyId, b.id]);
    await audit(c, req, 'VOID', 'transporter_bills', b.id, b);
    return tripDetail(c, req.companyId, b.trip_id);
  }));
}));
router.post('/transporter-payments', requirePerm('costs', 'create'), wrap(async (req, res) => {
  res.status(201).json(await withTx(async (c) => {
    const d = await parseBody(c, req.companyId, { transporter_id: F.fk('transporters', { req: true }), trip_id: F.fk('trips'), bill_id: F.fk('transporter_bills'), kind: F.enum(['ADVANCE', 'SETTLEMENT'], { req: true }),
      amount: F.num({ req: true, min: 0.01 }), method: F.enum(['CASH', 'BANK', 'CHEQUE'], { default: 'CASH' }), reference: F.str({ max: 120 }), payment_date: F.date({ default: today() }) }, req.body);
    if (d.kind === 'ADVANCE') {
      if (!d.trip_id) throw bad('Select the trip this advance is for');
      const t = await one(c, 'SELECT * FROM trips WHERE id=$1 FOR UPDATE', [d.trip_id]);
      if (t.ownership !== 'RENTED' || t.transporter_id !== d.transporter_id) throw bad('That trip is not a rented trip of this transporter');
      if (['CLOSED', 'CANCELLED'].includes(t.status)) throw conflict('Trip is ' + t.status);
      if (await one(c, `SELECT 1 FROM transporter_bills WHERE trip_id=$1 AND status='OPEN'`, [t.id])) throw conflict('The bill already exists; pay it as a settlement against the bill');
      const prev = await one(c, `SELECT COALESCE(sum(amount),0) AS s FROM transporter_payments WHERE trip_id=$1 AND NOT is_void AND kind='ADVANCE'`, [t.id]);
      if (r2(prev.s + d.amount) > t.agreed_rate) throw bad(`Advances would exceed the agreed rate of ${t.agreed_rate}`);
      delete d.bill_id;
    } else {
      if (!d.bill_id) throw bad('Select the bill being paid');
      const b = await one(c, 'SELECT * FROM transporter_bills WHERE id=$1 FOR UPDATE', [d.bill_id]);
      if (b.status !== 'OPEN' || b.transporter_id !== d.transporter_id) throw bad('Invalid bill for this transporter');
      if (r2(b.paid_amount + d.amount) > b.payable) throw bad(`Payment exceeds the outstanding balance of ${r2(b.payable - b.paid_amount)}`);
      await q(c, 'UPDATE transporter_bills SET paid_amount = paid_amount + $2 WHERE id=$1', [b.id, d.amount]);
      d.trip_id = b.trip_id;
    }
    const row = await one(c, `INSERT INTO transporter_payments (company_id, payment_no, payment_date, transporter_id, trip_id, bill_id, kind, amount, method, reference, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [req.companyId, await nextNo(c, req.companyId, 'payment', d.payment_date), d.payment_date, d.transporter_id, d.trip_id || null, d.bill_id || null, d.kind, d.amount, d.method, d.reference || null, req.user.id]);
    await audit(c, req, 'CREATE', 'transporter_payments', row.id, null, row);
    return row;
  }));
}));
router.post('/transporter-payments/:id/void', requirePerm('costs', 'delete'), wrap(async (req, res) => {
  res.json(await withTx(async (c) => {
    const p = await one(c, 'SELECT * FROM transporter_payments WHERE id=$1 AND company_id=$2 FOR UPDATE', [Number(req.params.id), req.companyId]);
    if (!p || p.is_void) throw notFound('Payment not found');
    if (p.bill_id) await q(c, 'UPDATE transporter_bills SET paid_amount = paid_amount - $2 WHERE id=$1', [p.bill_id, p.amount]);
    await q(c, 'UPDATE transporter_payments SET is_void=true WHERE id=$1', [p.id]);
    await audit(c, req, 'VOID', 'transporter_payments', p.id, p);
    return { ok: true };
  }));
}));
router.get('/transporter-payments', requirePerm('costs', 'read'), wrap(async (req, res) => {
  const rows = await many(null, `SELECT p.*, t.name AS transporter_name, tr.trip_no FROM transporter_payments p JOIN transporters t ON t.id=p.transporter_id LEFT JOIN trips tr ON tr.id=p.trip_id WHERE p.company_id=$1 ORDER BY p.id DESC LIMIT 300`, [req.companyId]);
  res.json({ rows, total: rows.length });
}));
router.get('/transporter-bills', requirePerm('costs', 'read'), wrap(async (req, res) => {
  const rows = await many(null, `SELECT b.*, t.name AS transporter_name, tr.trip_no, b.payable - b.paid_amount AS outstanding FROM transporter_bills b JOIN transporters t ON t.id=b.transporter_id JOIN trips tr ON tr.id=b.trip_id WHERE b.company_id=$1 AND b.status='OPEN' ORDER BY b.id DESC LIMIT 300`, [req.companyId]);
  res.json({ rows, total: rows.length });
}));
