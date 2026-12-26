import { Router } from 'express';
import { F, crud } from '../lib/crud.js';
import { many, one, withTx } from '../db.js';
import { audit } from '../lib/audit.js';
import { requirePerm } from '../middleware/auth.js';
import { wrap, bad, r2, today } from '../lib/http.js';
import { rankRates } from '../lib/rates.js';
import { customerBalance, customerBalanceSql, transporterBalanceSql } from '../lib/balances.js';

export const router = Router();
/** Safe delete: records that still have live work or money against them cannot be deleted (make them inactive instead). */
const OPEN_BOOKING = "status NOT IN ('CANCELLED','INVOICED','CLOSED')";
const LIVE_TRIP = "status NOT IN ('CLOSED','CANCELLED')";
const inUse = (what, tests) => async (c, x, row) => {
  for (const [label, sql] of tests) {
    const n = await one(c, sql, [x.companyId, row.id]);
    if (n && Number(n.n) > 0) throw bad(`Cannot delete: ${what} has ${n.n} ${label}. Finish or cancel that work first, or mark the record inactive instead.`);
  }
};
const cnt = (table, col, cond) => `SELECT count(*)::int AS n FROM ${table} WHERE company_id=$1 AND ${col}=$2 AND ${cond}`;

const party = { code: F.str({ max: 30 }), name: F.str({ req: true, max: 200 }), contact_person: F.str({ max: 120 }), address: F.str({ max: 500 }), phone: F.str({ max: 40 }), email: F.str({ max: 120 }), is_active: F.bool() };
const lockOpening = { beforeUpdate: async (_c, _x, d) => { delete d.opening_balance; } }; // opening balance is set once at creation

router.use('/customers', crud({
  table: 'customers', module: 'customers', label: 'Customer', code: { prefix: 'CUS' }, search: ['code', 'name', 'phone', 'contact_person'], order: 't.name',
  fields: { ...party, tax_no: F.str({ max: 60 }), customer_type: F.enum(['CASH', 'CREDIT'], { default: 'CREDIT' }), opening_balance: F.num(), credit_limit: F.num({ min: 0 }), payment_terms_days: F.int({ min: 0 }) },
  select: `${customerBalanceSql('t')} AS balance`,
  beforeDelete: async (c, x, row) => {
    if (row.is_walkin_default) throw bad('The default walk-in customer cannot be deleted');
    await inUse('this customer', [['unfinished booking(s)', cnt('bookings', 'customer_id', OPEN_BOOKING)], ['unpaid or unsettled invoice(s)', `SELECT count(*)::int AS n FROM invoices WHERE company_id=$1 AND customer_id=$2 AND doc_type='INVOICE' AND status='POSTED' AND total > received_amount + credited_amount`]])(c, x, row);
    if (await customerBalance(c, x.companyId, row.id) !== 0) throw bad('Cannot delete: this customer still has an outstanding balance. Settle it first, or mark the customer inactive instead.');
  },
  ...lockOpening,
}));
router.use('/transporters', crud({
  beforeDelete: inUse('this transporter', [['unfinished trip(s)', cnt('trips', 'transporter_id', LIVE_TRIP)]]),
  table: 'transporters', module: 'transporters', label: 'Transporter', code: { prefix: 'TRN' }, search: ['code', 'name', 'phone'], order: 't.name',
  fields: { ...party, opening_balance: F.num() }, select: `${transporterBalanceSql('t')} AS balance`, ...lockOpening,
}));
router.use('/drivers', crud({
  beforeDelete: inUse('this driver', [['unfinished trip(s)', cnt('trips', 'driver_id', LIVE_TRIP)]]),
  table: 'drivers', module: 'drivers', label: 'Driver', code: { prefix: 'DRV' }, search: ['code', 'name', 'cnic', 'phone', 'licence_no'], order: 't.name',
  fields: { code: F.str({ max: 30 }), name: F.str({ req: true, max: 120 }), cnic: F.str({ max: 20 }), phone: F.str({ max: 40 }), address: F.str({ max: 500 }), licence_no: F.str({ max: 60 }),
    licence_expiry: F.date(), employment_type: F.enum(['PERMANENT', 'TEMPORARY', 'CONTRACT'], { default: 'PERMANENT' }), salary: F.num({ min: 0 }), is_active: F.bool() },
  select: `(SELECT count(*)::int FROM trips tr WHERE tr.driver_id=t.id AND tr.status IN ('ASSIGNED','DISPATCHED','IN_TRANSIT')) AS live_trips`,
}));
router.use('/vehicles', (req, _res, next) => { if (req.query.cls && !req.query.vehicle_class) req.query.vehicle_class = req.query.cls; next(); });
router.get('/vehicles/:id/history', requirePerm('vehicles', 'read'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const v = await one(null, 'SELECT id FROM vehicles WHERE id=$1 AND company_id=$2', [id, req.companyId]);
  if (!v) throw bad('Vehicle not found');
  res.json({ assignments: await many(null, `SELECT va.id, va.role, va.status, lower(va.period) AS from_ts, upper(va.period) AS to_ts, t.trip_no, t.status AS trip_status, d.name AS driver
     FROM vehicle_assignments va JOIN trips t ON t.id=va.trip_id LEFT JOIN drivers d ON d.id=t.driver_id WHERE va.vehicle_id=$1 ORDER BY lower(va.period) DESC LIMIT 200`, [id]) });
}));
router.use('/vehicles', crud({
  beforeDelete: inUse('this vehicle', [['unfinished trip(s)', `SELECT count(*)::int AS n FROM trips WHERE company_id=$1 AND (tractor_id=$2 OR trailer_id=$2) AND ${LIVE_TRIP}`]]),
  table: 'vehicles', module: 'vehicles', label: 'Vehicle', code: { prefix: 'VEH' }, search: ['code', 'reg_no', 'make', 'model'], order: 't.reg_no',
  select: `(SELECT kind FROM vehicle_types vt WHERE vt.company_id=t.company_id AND vt.code=t.vehicle_class) AS kind, (SELECT name FROM vehicle_types vt WHERE vt.company_id=t.company_id AND vt.code=t.vehicle_class) AS type_name`,
  fields: { code: F.str({ max: 30 }), reg_no: F.str({ req: true, max: 30, upper: true }), vehicle_class: F.str({ max: 30, upper: true }),
    trailer_size: F.enum(['20FT', '40FT', 'OTHER']), make: F.str({ max: 60 }), model: F.str({ max: 60 }), mfg_year: F.int({ min: 1950, max: 2100 }), chassis_no: F.str({ max: 60 }), engine_no: F.str({ max: 60 }),
    ownership: F.enum(['OWN', 'RENTED'], { default: 'OWN' }), transporter_id: F.fk('transporters'), odometer: F.num({ min: 0 }), capacity_kg: F.num({ min: 0 }),
    registration_expiry: F.date(), fitness_expiry: F.date(), insurance_expiry: F.date(), permit_expiry: F.date(), status: F.enum(['AVAILABLE', 'MAINTENANCE', 'INACTIVE']), notes: F.str({ max: 1000 }) },
  beforeCreate: async (c, x, d) => {
    if (d.ownership === 'RENTED' && !d.transporter_id) throw bad('A rented vehicle must be linked to its transporter');
    d.vehicle_class = d.vehicle_class || 'TRACTOR_HEAD';
    const t = await one(c, 'SELECT kind FROM vehicle_types WHERE company_id=$1 AND code=$2 AND NOT is_deleted', [x.companyId, d.vehicle_class]);
    if (!t) throw bad('Unknown vehicle type ' + d.vehicle_class + '. Add it under Vehicle Types first.');
    if (t.kind === 'TRAILER' && !d.trailer_size) throw bad('Select the trailer size (20FT / 40FT / OTHER)');
    if (t.kind !== 'TRAILER') d.trailer_size = null;
  },
  beforeUpdate: async (c, x, d, before) => {
    if (d.vehicle_class && d.vehicle_class !== before.vehicle_class) {
      if (before.status === 'ON_TRIP') throw bad('A vehicle on a trip cannot change type');
      const t = await one(c, 'SELECT kind FROM vehicle_types WHERE company_id=$1 AND code=$2 AND NOT is_deleted', [x.companyId, d.vehicle_class]);
      if (!t) throw bad('Unknown vehicle type ' + d.vehicle_class);
      if (t.kind !== 'TRAILER') d.trailer_size = null;
    } if (before.status === 'ON_TRIP' && (d.status || d.ownership)) throw bad('A vehicle on a trip cannot change status/ownership until the trip is delivered'); },
}));
router.use('/vehicle-types', crud({
  table: 'vehicle_types', module: 'vehicles', label: 'Vehicle type', search: ['code', 'name'], order: 't.name',
  fields: { code: F.str({ max: 30, upper: true }), name: F.str({ req: true, max: 80 }), kind: F.enum(['POWERED', 'TRAILER'], { default: 'POWERED' }) },
  beforeCreate: async (c, x, d) => {
    const base = ((d.code || d.name).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'TYPE').slice(0, 26); let code = base;
    for (let i = 2; await one(c, 'SELECT 1 FROM vehicle_types WHERE company_id=$1 AND code=$2', [x.companyId, code]); i++) code = `${base}_${i}`;
    d.code = code;
  },
  beforeUpdate: async (c, x, d) => { delete d.code; },   // vehicles refer to the code
  beforeDelete: async (c, x, before) => {
    const n = await one(c, 'SELECT count(*)::int AS n FROM vehicles WHERE company_id=$1 AND vehicle_class=$2 AND NOT is_deleted', [x.companyId, before.code]);
    if (n.n) throw bad(`${n.n} vehicle(s) use this type; change them first`);
  },
}));
router.use('/routes', crud({
  beforeDelete: inUse('this route', [['unfinished booking(s)', cnt('bookings', 'route_id', OPEN_BOOKING)]]),
  table: 'routes', module: 'routes', label: 'Route', code: { prefix: 'RTE' }, search: ['code', 'name', 'origin', 'destination'], order: 't.name',
  fields: { code: F.str({ max: 30, upper: true }), name: F.str({ req: true, max: 200 }), origin: F.str({ req: true, max: 120 }), destination: F.str({ req: true, max: 120 }), distance_km: F.num({ min: 0 }),
    est_hours: F.num({ min: 0 }), category: F.enum(['LOCAL', 'INTERCITY', 'LONG_DISTANCE'], { default: 'LOCAL' }), is_active: F.bool() },
}));


const money = F.num({ min: 0 });
async function checkRateOverlap(c, companyId, d, selfId) {
  if (d.effective_to && d.effective_to < d.effective_from) throw bad('Effective-to date cannot be before effective-from date');
  if (d.is_active === false) return;
  const clash = await one(c, `SELECT id FROM route_rates WHERE company_id=$1 AND NOT is_deleted AND is_active AND route_id=$2 AND id <> COALESCE($3,0)
     AND customer_id IS NOT DISTINCT FROM $4 AND vehicle_type IS NOT DISTINCT FROM $5 AND container_size IS NOT DISTINCT FROM $6 AND ownership IS NOT DISTINCT FROM $7 AND trip_type=$8
     AND daterange(effective_from, effective_to, '[]') && daterange($9::date, $10::date, '[]')`,
  [companyId, d.route_id, selfId, d.customer_id ?? null, d.vehicle_type ?? null, d.container_size ?? null, d.ownership ?? null, d.trip_type || 'ONE_WAY', d.effective_from, d.effective_to ?? null]);
  if (clash) throw bad('An active rate for the same route / customer / vehicle type / container size / ownership already covers part of this period. End-date the old rate first.');
}
router.get('/route-rates/resolve', requirePerm('routes', 'read'), wrap(async (req, res) => {
  const w = { route_id: Number(req.query.route_id), customer_id: req.query.customer_id ? Number(req.query.customer_id) : null, vehicle_type: req.query.vehicle_type || null,
    container_size: req.query.container_size || null, ownership: req.query.ownership || null, trip_type: req.query.trip_type || 'ONE_WAY', date: req.query.date || today() };
  if (!w.route_id) throw bad('route_id is required');
  const rates = await many(null, 'SELECT * FROM route_rates WHERE company_id=$1 AND route_id=$2 AND NOT is_deleted', [req.companyId, w.route_id]);
  const ranked = rankRates(rates, w);
  res.json({ rate: ranked[0] || null, candidates: ranked });
}));
/** Change a rate from a given date: the old rate is end-dated the day before, a new rate row starts on that date. History is kept. */
router.post('/route-rates/:id/revise', requirePerm('routes', 'update'), wrap(async (req, res) => {
  const b = req.body || {}; const from = String(b.effective_from || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw bad('Enter the date the new rate starts from');
  const out = await withTx(async (c) => {
    const old = await one(c, 'SELECT * FROM route_rates WHERE id=$1 AND company_id=$2 AND NOT is_deleted FOR UPDATE', [Number(req.params.id), req.companyId]);
    if (!old) throw bad('Rate not found');
    const oldFrom = String(old.effective_from).slice(0, 10);
    if (from <= oldFrom) throw bad(`The new rate must start after the current rate's start date (${oldFrom}). To fix a mistake, edit the rate instead.`);
    const oldTo = old.effective_to ? String(old.effective_to).slice(0, 10) : null;
    const dayBefore = new Date(Date.parse(from) - 86400000).toISOString().slice(0, 10);
    const num = (k) => (b[k] === undefined || b[k] === null || b[k] === '' ? old[k] : Number(b[k]));
    for (const k of ['freight_rate', 'toll', 'loading_charge', 'unloading_charge', 'other_charges']) { const v = num(k); if (!Number.isFinite(v) || v < 0) throw bad('Rates must be zero or more'); }
    await c.query('UPDATE route_rates SET effective_to=$1 WHERE id=$2', [dayBefore, old.id]);
    const d = { ...old, effective_from: from, effective_to: oldTo && oldTo >= from ? oldTo : null, freight_rate: num('freight_rate'), toll: num('toll'), loading_charge: num('loading_charge'), unloading_charge: num('unloading_charge'), other_charges: num('other_charges') };
    await checkRateOverlap(c, req.companyId, d, old.id);
    const row = await one(c, `INSERT INTO route_rates (company_id, route_id, customer_id, vehicle_type, container_size, ownership, trip_type, freight_rate, toll, loading_charge, unloading_charge, other_charges, effective_from, effective_to, is_active)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,true) RETURNING *`, [req.companyId, d.route_id, d.customer_id, d.vehicle_type, d.container_size, d.ownership, d.trip_type, d.freight_rate, d.toll, d.loading_charge, d.unloading_charge, d.other_charges, d.effective_from, d.effective_to]);
    await audit(c, req, 'REVISE', 'route_rates', old.id, old, row);
    return { old_ends: dayBefore, rate: row };
  });
  res.status(201).json(out);
}));
router.use('/route-rates', crud({
  table: 'route_rates', module: 'routes', label: 'Route rate', order: 't.route_id, t.effective_from DESC',
  joins: 'JOIN routes ro ON ro.id=t.route_id LEFT JOIN customers cu ON cu.id=t.customer_id', select: 'ro.name AS route_name, cu.name AS customer_name', filters: { route: (p) => `t.route_id = ${p}::bigint` },
  fields: { route_id: F.fk('routes', { req: true }), customer_id: F.fk('customers'), vehicle_type: F.str({ max: 60 }), container_size: F.enum(['20FT', '40FT']), ownership: F.enum(['OWN', 'RENTED']),
    trip_type: F.enum(['ONE_WAY', 'RETURN'], { default: 'ONE_WAY' }), freight_rate: money, toll: money, loading_charge: money, unloading_charge: money, other_charges: money,
    effective_from: F.date({ req: true }), effective_to: F.date(), is_active: F.bool() },
  beforeCreate: (c, x, d) => checkRateOverlap(c, x.companyId, d, null),
  beforeUpdate: (c, x, d, before) => checkRateOverlap(c, x.companyId, { ...before, ...d }, before.id),
}));
router.use('/detention-rules', crud({
  table: 'detention_rules', module: 'routes', label: 'Detention rule', order: 't.id DESC',
  joins: 'LEFT JOIN routes ro ON ro.id=t.route_id LEFT JOIN customers cu ON cu.id=t.customer_id LEFT JOIN transporters tr ON tr.id=t.transporter_id', select: 'ro.name AS route_name, cu.name AS customer_name, tr.name AS transporter_name',
  fields: { route_id: F.fk('routes'), customer_id: F.fk('customers'), transporter_id: F.fk('transporters'), direction: F.enum(['INCOME', 'EXPENSE'], { default: 'INCOME' }), free_hours: F.num({ min: 0, default: 24 }),
    grace_minutes: F.int({ min: 0 }), rate: F.num({ min: 0, req: true }), rate_unit: F.enum(['HOUR', 'DAY'], { default: 'DAY' }), effective_from: F.date({ default: today() }), effective_to: F.date(), is_active: F.bool() },
}));
router.get('/customers/:id/credit', requirePerm('customers', 'read'), wrap(async (req, res) => {
  const cu = await one(null, 'SELECT id, credit_limit, name FROM customers WHERE id=$1 AND company_id=$2', [Number(req.params.id), req.companyId]);
  if (!cu) throw bad('Customer not found');
  const outstanding = await customerBalance(null, req.companyId, cu.id);
  res.json({ customer: cu.name, credit_limit: cu.credit_limit, outstanding, available: cu.credit_limit > 0 ? r2(cu.credit_limit - outstanding) : null });
}));
