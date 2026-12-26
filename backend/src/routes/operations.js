import { Router } from 'express';
import { F, parseBody } from '../lib/crud.js';
import { many, one, q, withTx } from '../db.js';
import { requirePerm, can } from '../middleware/auth.js';
import { wrap, bad, conflict, notFound, forbidden, r2, num, today } from '../lib/http.js';
import { nextNo } from '../lib/numbering.js';
import { audit } from '../lib/audit.js';
import { rankRates } from '../lib/rates.js';
import { setBookingStatus, setTripStatus, findConflicts, complianceIssues } from '../lib/workflow.js';
import { customerBalance } from '../lib/balances.js';
import { loadProfitData, computeTripTable } from '../lib/profit.js';

export const router = Router();
const ctxOf = (req) => ({ companyId: req.companyId, userId: req.user.id });

/* ───────────── Bookings ───────────── */
const bookingFields = {
  customer_id: F.fk('customers', { req: true }), booking_date: F.date({ default: today() }), walkin_name: F.str({ max: 120 }), walkin_phone: F.str({ max: 40 }),
  route_id: F.fk('routes'), origin: F.str({ max: 200 }), destination: F.str({ max: 200 }), vehicle_type: F.str({ max: 60 }), container_size: F.enum(['20FT', '40FT']),
  ownership_pref: F.enum(['OWN', 'RENTED']), trip_type: F.enum(['ONE_WAY', 'RETURN'], { default: 'ONE_WAY' }), container_no: F.str({ max: 20, upper: true }), seal_no: F.str({ max: 40 }),
  goods_description: F.str({ max: 500 }), weight_kg: F.num({ min: 0 }), freight_rate: F.num({ min: 0 }), pickup_date: F.date(), expected_delivery: F.date(), instructions: F.str({ max: 2000 }),
};
const CHARGE_TYPES = ['TOLL', 'PARKING', 'LOADING', 'UNLOADING', 'LABOUR', 'EXTRA_KM', 'OTHER'];

async function bookingDetail(c, companyId, id) {
  const b = await one(c, `SELECT b.*, cu.name AS customer_name, cu.customer_type, ro.name AS route_name FROM bookings b JOIN customers cu ON cu.id=b.customer_id
     LEFT JOIN routes ro ON ro.id=b.route_id WHERE b.id=$1 AND b.company_id=$2 AND NOT b.is_deleted`, [id, companyId]);
  if (!b) throw notFound('Booking not found');
  b.charges = await many(c, 'SELECT * FROM booking_charges WHERE booking_id=$1 ORDER BY id', [id]);
  b.charges_total = r2(b.charges.reduce((s, x) => s + x.amount, 0));
  b.total_amount = r2(b.freight_rate + b.charges_total);
  b.history = await many(c, 'SELECT h.*, u.full_name AS user_name FROM booking_status_history h LEFT JOIN users u ON u.id=h.user_id WHERE booking_id=$1 ORDER BY h.id', [id]);
  b.trip = await one(c, `SELECT id, trip_no, status FROM trips WHERE booking_id=$1 AND status <> 'CANCELLED'`, [id]);
  return b;
}
async function resolveRate(c, companyId, b) {
  if (!b.route_id) return null;
  const rates = await many(c, 'SELECT * FROM route_rates WHERE company_id=$1 AND route_id=$2 AND NOT is_deleted', [companyId, b.route_id]);
  return rankRates(rates, { route_id: b.route_id, customer_id: b.customer_id, vehicle_type: b.vehicle_type, container_size: b.container_size, ownership: b.ownership_pref, trip_type: b.trip_type, date: b.booking_date })[0] || null;
}
async function saveCharges(c, id, charges) {
  await q(c, 'DELETE FROM booking_charges WHERE booking_id=$1 AND invoice_item_id IS NULL', [id]);
  for (const ch of charges) {
    const amount = Number(ch.amount); const type = String(ch.charge_type || 'OTHER').toUpperCase();
    if (!(amount >= 0)) throw bad('Charge amounts must be zero or positive');
    if (!CHARGE_TYPES.includes(type)) throw bad('Invalid charge type ' + type);
    if (amount > 0) await q(c, 'INSERT INTO booking_charges (booking_id, charge_type, description, amount) VALUES ($1,$2,$3,$4)', [id, type, ch.description || null, r2(amount)]);
  }
}

router.get('/bookings', requirePerm('bookings', 'read'), wrap(async (req, res) => {
  const p = [req.companyId]; let w = 'b.company_id=$1 AND NOT b.is_deleted';
  for (const k of ['status', 'customer_id', 'route_id', 'category']) if (req.query[k]) { p.push(req.query[k]); w += ` AND b.${k}=$${p.length}`; }
  if (req.query.from) { p.push(req.query.from); w += ` AND b.booking_date >= $${p.length}`; }
  if (req.query.to) { p.push(req.query.to); w += ` AND b.booking_date <= $${p.length}`; }
  if (req.query.q) { p.push('%' + req.query.q + '%'); w += ` AND (b.booking_no ILIKE $${p.length} OR cu.name ILIKE $${p.length} OR b.container_no ILIKE $${p.length} OR b.walkin_name ILIKE $${p.length})`; }
  const rows = await many(null, `SELECT b.*, cu.name AS customer_name, ro.name AS route_name,
      b.freight_rate + COALESCE((SELECT sum(amount) FROM booking_charges bc WHERE bc.booking_id=b.id),0) AS total_amount,
      (SELECT trip_no FROM trips t WHERE t.booking_id=b.id AND t.status<>'CANCELLED') AS trip_no
    FROM bookings b JOIN customers cu ON cu.id=b.customer_id LEFT JOIN routes ro ON ro.id=b.route_id WHERE ${w} ORDER BY b.id DESC LIMIT ${Math.min(num(req.query.limit, 200), 1000)}`, p);
  res.json({ rows, total: rows.length });
}));
router.get('/bookings/:id', requirePerm('bookings', 'read'), wrap(async (req, res) => res.json(await bookingDetail(null, req.companyId, Number(req.params.id)))));

router.post('/bookings', requirePerm('bookings', 'create'), wrap(async (req, res) => {
  const out = await withTx(async (c) => {
    const d = await parseBody(c, req.companyId, bookingFields, req.body);
    const cu = await one(c, 'SELECT * FROM customers WHERE id=$1 AND company_id=$2 AND is_active AND NOT is_deleted', [d.customer_id, req.companyId]);
    if (!cu) throw bad('Customer not found or inactive');
    d.category = cu.customer_type;
    if (d.expected_delivery && d.pickup_date && d.expected_delivery < d.pickup_date) throw bad('Expected delivery cannot be before pickup date');
    const route = d.route_id ? await one(c, 'SELECT * FROM routes WHERE id=$1', [d.route_id]) : null;
    if (route) { d.origin = d.origin || route.origin; d.destination = d.destination || route.destination; }
    if (!d.origin || !d.destination) throw bad('Select a route or enter both origin and destination');
    const rate = d.route_id ? await resolveRate(c, req.companyId, d) : null;
    if (d.freight_rate === undefined) {
      if (!rate) throw bad('No active rate is configured for this route / customer / vehicle / container combination. Enter the freight rate manually or add a route rate.');
      d.freight_rate = rate.freight_rate;
    }
    d.booking_no = await nextNo(c, req.companyId, 'booking', d.booking_date);
    d.created_by = req.user.id;
    const cols = Object.keys(d);
    const b = await one(c, `INSERT INTO bookings (company_id, ${cols.join(',')}) VALUES ($1${cols.map((_, i) => ',$' + (i + 2)).join('')}) RETURNING *`, [req.companyId, ...cols.map((k) => d[k])]);
    const charges = Array.isArray(req.body.charges) ? [...req.body.charges] : [];
    if (req.body.apply_rate_charges && rate) for (const [k, t] of [['toll', 'TOLL'], ['loading_charge', 'LOADING'], ['unloading_charge', 'UNLOADING'], ['other_charges', 'OTHER']]) if (rate[k] > 0) charges.push({ charge_type: t, amount: rate[k], description: 'From rate master' });
    await saveCharges(c, b.id, charges);
    await q(c, `INSERT INTO booking_status_history (booking_id, from_status, to_status, user_id) VALUES ($1,NULL,'DRAFT',$2)`, [b.id, req.user.id]);
    if (req.body.confirm) await setBookingStatus(c, ctxOf(req), b.id, 'CONFIRMED');
    await audit(c, req, 'CREATE', 'bookings', b.id, null, b);
    return bookingDetail(c, req.companyId, b.id);
  });
  res.status(201).json(out);
}));
router.put('/bookings/:id', requirePerm('bookings', 'update'), wrap(async (req, res) => {
  const out = await withTx(async (c) => {
    const id = Number(req.params.id);
    const before = await one(c, 'SELECT * FROM bookings WHERE id=$1 AND company_id=$2 AND NOT is_deleted FOR UPDATE', [id, req.companyId]);
    if (!before) throw notFound('Booking not found');
    if (!['DRAFT', 'CONFIRMED'].includes(before.status)) throw conflict(`A ${before.status} booking can no longer be edited`);
    const d = await parseBody(c, req.companyId, bookingFields, req.body, { partial: true });
    delete d.customer_id;
    const cols = Object.keys(d);
    if (cols.length) await q(c, `UPDATE bookings SET ${cols.map((k, i) => `${k}=$${i + 3}`).join(',')} WHERE id=$1 AND company_id=$2`, [id, req.companyId, ...cols.map((k) => d[k])]);
    if (Array.isArray(req.body.charges)) await saveCharges(c, id, req.body.charges);
    await audit(c, req, 'UPDATE', 'bookings', id, before, d);
    return bookingDetail(c, req.companyId, id);
  });
  res.json(out);
}));
router.post('/bookings/:id/confirm', requirePerm('bookings', 'update'), wrap(async (req, res) => {
  res.json(await withTx(async (c) => { await setBookingStatus(c, ctxOf(req), Number(req.params.id), 'CONFIRMED'); await audit(c, req, 'CONFIRM', 'bookings', req.params.id); return bookingDetail(c, req.companyId, Number(req.params.id)); }));
}));
router.post('/bookings/:id/cancel', requirePerm('bookings', 'update'), wrap(async (req, res) => {
  const reason = String(req.body.reason || '').trim();
  if (reason.length < 3) throw bad('A cancellation reason is required');
  res.json(await withTx(async (c) => {
    const id = Number(req.params.id); const ctx = ctxOf(req);
    const b = await one(c, 'SELECT status FROM bookings WHERE id=$1 AND company_id=$2', [id, req.companyId]);
    if (!b) throw notFound('Booking not found');
    if (b.status === 'ASSIGNED') { const t = await one(c, `SELECT id FROM trips WHERE booking_id=$1 AND status='ASSIGNED'`, [id]); if (t) await cancelTripInternal(c, ctx, t.id, 'Booking cancelled: ' + reason, false); }
    await setBookingStatus(c, ctx, id, 'CANCELLED', reason);
    await audit(c, req, 'CANCEL', 'bookings', id, null, { reason });
    return bookingDetail(c, req.companyId, id);
  }));
}));
router.delete('/bookings/:id', requirePerm('bookings', 'delete'), wrap(async (req, res) => {
  const r = await one(null, `UPDATE bookings SET is_deleted=true WHERE id=$1 AND company_id=$2 AND status='DRAFT' RETURNING id`, [Number(req.params.id), req.companyId]);
  if (!r) throw conflict('Only draft bookings can be deleted; cancel the booking instead so its history is kept');
  res.json({ ok: true });
}));

/* ───────────── Trips ───────────── */
const tripSelect = `t.*, b.booking_no, cu.name AS customer_name, ro.name AS route_name, tr.reg_no AS tractor_reg, tl.reg_no AS trailer_reg, d.name AS driver_name, tp.name AS transporter_name, b.container_size`;
const tripFrom = `FROM trips t JOIN bookings b ON b.id=t.booking_id JOIN customers cu ON cu.id=t.customer_id LEFT JOIN routes ro ON ro.id=t.route_id LEFT JOIN vehicles tr ON tr.id=t.tractor_id
  LEFT JOIN vehicles tl ON tl.id=t.trailer_id LEFT JOIN drivers d ON d.id=t.driver_id LEFT JOIN transporters tp ON tp.id=t.transporter_id`;

router.get('/trips', requirePerm('trips', 'read'), wrap(async (req, res) => {
  const p = [req.companyId]; let w = 't.company_id=$1';
  for (const k of ['status', 'customer_id', 'route_id', 'driver_id', 'ownership']) if (req.query[k]) { p.push(req.query[k]); w += ` AND t.${k}=$${p.length}`; }
  if (req.query.vehicle_id) { p.push(Number(req.query.vehicle_id)); w += ` AND (t.tractor_id=$${p.length} OR t.trailer_id=$${p.length})`; }
  if (req.query.active === 'true') w += ` AND t.status IN ('ASSIGNED','DISPATCHED','IN_TRANSIT')`;
  if (req.query.from) { p.push(req.query.from); w += ` AND t.planned_start::date >= $${p.length}`; }
  if (req.query.to) { p.push(req.query.to); w += ` AND t.planned_start::date <= $${p.length}`; }
  if (req.query.q) { p.push('%' + req.query.q + '%'); w += ` AND (t.trip_no ILIKE $${p.length} OR cu.name ILIKE $${p.length} OR tr.reg_no ILIKE $${p.length} OR t.container_no ILIKE $${p.length})`; }
  const rows = await many(null, `SELECT ${tripSelect} ${tripFrom} WHERE ${w} ORDER BY t.id DESC LIMIT ${Math.min(num(req.query.limit, 200), 1000)}`, p);
  res.json({ rows, total: rows.length });
}));
router.get('/trips/availability', requirePerm('trips', 'read'), wrap(async (req, res) => {
  const start = req.query.from || new Date().toISOString(); const end = req.query.to || new Date(Date.now() + 86400000).toISOString();
  const excl = req.query.exclude_trip ? Number(req.query.exclude_trip) : null;
  const vehicles = await many(null, `SELECT v.id, v.code, v.reg_no, v.vehicle_class, v.trailer_size, v.ownership, v.status, v.odometer, v.transporter_id,
      EXISTS (SELECT 1 FROM vehicle_assignments va WHERE va.vehicle_id=v.id AND va.status='ACTIVE' AND va.period && tstzrange($2::timestamptz,$3::timestamptz,'[)') AND ($4::bigint IS NULL OR va.trip_id<>$4)) AS busy
    FROM vehicles v WHERE v.company_id=$1 AND NOT v.is_deleted AND v.status NOT IN ('INACTIVE','MAINTENANCE') ORDER BY v.reg_no`, [req.companyId, start, end, excl]);
  const drivers = await many(null, `SELECT d.id, d.code, d.name, d.licence_expiry,
      EXISTS (SELECT 1 FROM trips t WHERE t.driver_id=d.id AND t.status IN ('ASSIGNED','DISPATCHED','IN_TRANSIT') AND t.period && tstzrange($2::timestamptz,$3::timestamptz,'[)') AND ($4::bigint IS NULL OR t.id<>$4)) AS busy
    FROM drivers d WHERE d.company_id=$1 AND NOT d.is_deleted AND d.is_active ORDER BY d.name`, [req.companyId, start, end, excl]);
  res.json({ vehicles, drivers });
}));

export async function tripDetail(c, companyId, id) {
  const t = await one(c, `SELECT ${tripSelect} ${tripFrom} WHERE t.id=$1 AND t.company_id=$2`, [id, companyId]);
  if (!t) throw notFound('Trip not found');
  const [expenses, detention, advances, history, bill, settlement, invoices, payments] = await Promise.all([
    many(c, `SELECT e.*, v.reg_no AS vehicle_reg FROM trip_expenses e LEFT JOIN vehicles v ON v.id=e.vehicle_id WHERE e.trip_id=$1 AND NOT e.is_void ORDER BY e.expense_date, e.id`, [id]),
    many(c, 'SELECT * FROM trip_detention WHERE trip_id=$1 ORDER BY id', [id]),
    many(c, 'SELECT * FROM driver_advances WHERE trip_id=$1 ORDER BY id', [id]),
    many(c, 'SELECT h.*, u.full_name AS user_name FROM trip_status_history h LEFT JOIN users u ON u.id=h.user_id WHERE trip_id=$1 ORDER BY h.id', [id]),
    one(c, `SELECT * FROM transporter_bills WHERE trip_id=$1 AND status='OPEN'`, [id]),
    one(c, 'SELECT * FROM driver_settlements WHERE trip_id=$1', [id]),
    many(c, `SELECT DISTINCT i.id, i.invoice_no, i.doc_type, i.total, i.received_amount, i.credited_amount FROM invoices i WHERE i.company_id=$1 AND i.status='POSTED' AND (i.trip_id=$2 OR i.id IN (SELECT invoice_id FROM invoice_items WHERE trip_id=$2))`, [companyId, id]),
    many(c, 'SELECT * FROM transporter_payments WHERE trip_id=$1 AND NOT is_void ORDER BY id', [id]),
  ]);
  const pd = await loadProfitData(c, companyId, { from: '1900-01-01', to: '2999-12-31', tripIds: [id] });
  const profit = computeTripTable(pd.trips, pd.expenses)[0] || null;
  return { ...t, booking: await bookingDetail(c, companyId, t.booking_id), expenses, detention, advances, history, transporter_bill: bill, driver_settlement: settlement, invoices, transporter_payments: payments, profit,
    distance_km: t.end_odometer != null && t.start_odometer != null ? r2(t.end_odometer - t.start_odometer) : null };
}
router.get('/trips/:id', requirePerm('trips', 'read'), wrap(async (req, res) => res.json(await tripDetail(null, req.companyId, Number(req.params.id)))));

const tripFields = {
  booking_id: F.fk('bookings', { req: true }), tractor_id: F.fk('vehicles'), trailer_id: F.fk('vehicles'), driver_id: F.fk('drivers'), ownership: F.enum(['OWN', 'RENTED'], { default: 'OWN' }),
  transporter_id: F.fk('transporters'), rented_vehicle_no: F.str({ max: 40, upper: true }), agreed_rate: F.num({ min: 0 }), planned_start: F.ts(), planned_end: F.ts(), notes: F.str({ max: 1000 }),
};
router.post('/trips', requirePerm('trips', 'create'), wrap(async (req, res) => {
  const out = await withTx(async (c) => {
    const ctx = ctxOf(req);
    const d = await parseBody(c, req.companyId, tripFields, req.body);
    const b = await one(c, `SELECT b.*, ro.est_hours FROM bookings b LEFT JOIN routes ro ON ro.id=b.route_id WHERE b.id=$1 AND b.company_id=$2 AND NOT b.is_deleted FOR UPDATE OF b`, [d.booking_id, req.companyId]);
    if (b.status !== 'CONFIRMED') throw conflict(`Only CONFIRMED bookings can be assigned (this one is ${b.status})`);
    const tractor = d.tractor_id ? await one(c, 'SELECT * FROM vehicles WHERE id=$1', [d.tractor_id]) : null;
    const trailer = d.trailer_id ? await one(c, 'SELECT * FROM vehicles WHERE id=$1', [d.trailer_id]) : null;
    if (d.ownership === 'OWN') {
      if (!tractor) throw bad('Select a tractor head / truck for an own-fleet trip');
      if (!d.driver_id) throw bad('Select a driver for an own-fleet trip');
      for (const v of [tractor, trailer]) if (v && v.ownership !== 'OWN') throw bad(`Vehicle ${v.reg_no} is a rented vehicle; mark the trip as RENTED`);
    } else {
      if (!d.transporter_id) throw bad('Select the transporter for a rented-vehicle trip');
      if (!(d.agreed_rate > 0)) throw bad('Enter the agreed trip rate payable to the transporter');
      if (!tractor && !d.rented_vehicle_no) throw bad('Select or enter the rented vehicle');
      for (const v of [tractor, trailer]) if (v && (v.ownership !== 'RENTED' || v.transporter_id !== d.transporter_id)) throw bad(`Vehicle ${v.reg_no} does not belong to the selected transporter`);
    }
    const kinds = new Map((await many(c, 'SELECT code, kind FROM vehicle_types WHERE company_id=$1', [req.companyId])).map((x) => [x.code, x.kind]));
    if (tractor && kinds.get(tractor.vehicle_class) === 'TRAILER') throw bad(`${tractor.reg_no} is a trailer; choose it as the trailer`);
    if (trailer && kinds.get(trailer.vehicle_class) !== 'TRAILER') throw bad(`${trailer.reg_no} is not a trailer`);
    for (const v of [tractor, trailer]) if (v && ['INACTIVE', 'MAINTENANCE'].includes(v.status)) throw bad(`Vehicle ${v.reg_no} is ${v.status.toLowerCase()} and cannot be assigned`);
    if (trailer && b.container_size && trailer.trailer_size !== 'OTHER' && trailer.trailer_size !== b.container_size) throw bad(`Trailer ${trailer.reg_no} is ${trailer.trailer_size}; this booking needs a ${b.container_size} trailer`);
    const start = d.planned_start || (b.pickup_date ? new Date(b.pickup_date + 'T08:00:00Z').toISOString() : new Date().toISOString());
    const hours = Number(b.est_hours) > 0 ? Number(b.est_hours) : 24;
    const end = d.planned_end || (b.expected_delivery ? new Date(b.expected_delivery + 'T23:59:00Z').toISOString() : new Date(Date.parse(start) + hours * 3600000).toISOString());
    if (!(Date.parse(end) > Date.parse(start))) throw bad('Planned end must be after planned start');
    const conflicts = await findConflicts(c, req.companyId, { vehicleIds: [tractor?.id, trailer?.id].filter(Boolean), driverId: d.driver_id, start, end });
    if (conflicts.length) throw conflict(conflicts.map((x) => x.message).join('; '), conflicts);
    const trip_no = await nextNo(c, req.companyId, 'trip', start);
    const t = await one(c, `INSERT INTO trips (company_id, trip_no, booking_id, customer_id, route_id, tractor_id, trailer_id, driver_id, ownership, transporter_id, rented_vehicle_no, agreed_rate,
        container_no, seal_no, planned_start, planned_end, period, notes, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,tstzrange($15::timestamptz,$16::timestamptz,'[)'),$17,$18) RETURNING *`,
    [req.companyId, trip_no, b.id, b.customer_id, b.route_id, tractor?.id || null, trailer?.id || null, d.driver_id || null, d.ownership, d.transporter_id || null, d.rented_vehicle_no || null,
      d.agreed_rate || null, b.container_no, b.seal_no, start, end, d.notes || null, req.user.id]);
    for (const [v, role] of [[tractor, 'TRACTOR'], [trailer, 'TRAILER']]) {
      if (v) await q(c, `INSERT INTO vehicle_assignments (company_id, vehicle_id, trip_id, role, period) VALUES ($1,$2,$3,$4,tstzrange($5::timestamptz,$6::timestamptz,'[)'))`, [req.companyId, v.id, t.id, role, start, end]);
    }
    await q(c, `INSERT INTO trip_status_history (trip_id, from_status, to_status, user_id) VALUES ($1,NULL,'ASSIGNED',$2)`, [t.id, req.user.id]);
    await setBookingStatus(c, ctx, b.id, 'ASSIGNED');
    await audit(c, req, 'CREATE', 'trips', t.id, null, t);
    return tripDetail(c, req.companyId, t.id);
  });
  res.status(201).json(out);
}));

router.post('/trips/:id/dispatch', requirePerm('trips', 'update'), wrap(async (req, res) => {
  res.json(await withTx(async (c) => {
    const ctx = ctxOf(req); const id = Number(req.params.id);
    const t = await one(c, 'SELECT * FROM trips WHERE id=$1 AND company_id=$2 FOR UPDATE', [id, req.companyId]);
    if (!t) throw notFound('Trip not found');
    if (t.status !== 'ASSIGNED') throw conflict(`Trip is ${t.status}; only ASSIGNED trips can be dispatched`);
    const b = await one(c, 'SELECT b.*, cu.customer_type, cu.credit_limit, cu.name AS cname FROM bookings b JOIN customers cu ON cu.id=b.customer_id WHERE b.id=$1', [t.booking_id]);
    const vehicleIds = [t.tractor_id, t.trailer_id].filter(Boolean);
    const blocks = [];
    const issues = await complianceIssues(c, req.companyId, vehicleIds, t.driver_id);
    if (issues.length) blocks.push({ kind: 'COMPLIANCE', message: issues.join('; ') });
    if (b.customer_type === 'CREDIT' && b.credit_limit > 0) {
      const bal = await customerBalance(c, req.companyId, b.customer_id);
      const ch = await one(c, 'SELECT COALESCE(sum(amount),0) AS s FROM booking_charges WHERE booking_id=$1', [b.id]);
      const exposure = r2(bal + b.freight_rate + ch.s);
      if (exposure > b.credit_limit) blocks.push({ kind: 'CREDIT', message: `${b.cname}: outstanding + this booking = ${exposure} exceeds the credit limit of ${b.credit_limit}` });
    }
    for (const v of vehicleIds) { const veh = await one(c, 'SELECT reg_no, status FROM vehicles WHERE id=$1', [v]); if (['INACTIVE', 'MAINTENANCE'].includes(veh.status)) throw conflict(`Vehicle ${veh.reg_no} is ${veh.status}`); }
    if (blocks.length) {
      const reason = String(req.body.override_reason || '').trim();
      if (!reason) throw conflict('Dispatch needs approval: ' + blocks.map((o) => o.message).join(' | ') + '. A Manager/Admin must dispatch with an override reason.', blocks);
      if (!can(req, 'trips', 'approve')) throw forbidden('Only a Manager or Admin can override these warnings');
      await q(c, 'UPDATE trips SET override_by=$2, override_reason=$3 WHERE id=$1', [id, req.user.id, reason]);
    }
    const tractor = t.tractor_id ? await one(c, 'SELECT odometer FROM vehicles WHERE id=$1', [t.tractor_id]) : null;
    const startOdo = req.body.start_odometer != null ? Number(req.body.start_odometer) : tractor?.odometer ?? null;
    if (startOdo != null && (!Number.isFinite(startOdo) || startOdo < 0)) throw bad('Invalid starting odometer');
    await q(c, 'UPDATE trips SET dispatch_at=COALESCE($2::timestamptz, now()), start_odometer=$3 WHERE id=$1', [id, req.body.dispatch_at || null, startOdo]);
    await setTripStatus(c, ctx, id, 'DISPATCHED', blocks.length ? 'Override: ' + req.body.override_reason : null);
    if (vehicleIds.length) await q(c, `UPDATE vehicles SET status='ON_TRIP' WHERE id = ANY($1)`, [vehicleIds]);
    await setBookingStatus(c, ctx, t.booking_id, 'DISPATCHED');
    await audit(c, req, 'DISPATCH', 'trips', id, null, { overrides: blocks });
    return tripDetail(c, req.companyId, id);
  }));
}));
router.post('/trips/:id/in-transit', requirePerm('trips', 'update'), wrap(async (req, res) => {
  res.json(await withTx(async (c) => {
    const id = Number(req.params.id); const t = await one(c, 'SELECT booking_id FROM trips WHERE id=$1 AND company_id=$2', [id, req.companyId]);
    if (!t) throw notFound('Trip not found');
    await setTripStatus(c, ctxOf(req), id, 'IN_TRANSIT', req.body.remarks || null);
    await setBookingStatus(c, ctxOf(req), t.booking_id, 'IN_TRANSIT');
    return tripDetail(c, req.companyId, id);
  }));
}));
router.post('/trips/:id/deliver', requirePerm('trips', 'update'), wrap(async (req, res) => {
  res.json(await withTx(async (c) => {
    const ctx = ctxOf(req); const id = Number(req.params.id);
    const t = await one(c, 'SELECT * FROM trips WHERE id=$1 AND company_id=$2 FOR UPDATE', [id, req.companyId]);
    if (!t) throw notFound('Trip not found');
    if (!['DISPATCHED', 'IN_TRANSIT'].includes(t.status)) throw conflict(`Trip is ${t.status}; only dispatched trips can be delivered`);
    const d = await parseBody(c, req.companyId, { delivered_at: F.ts(), end_odometer: F.num({ min: 0 }), received_by: F.str({ max: 120 }), challan_no: F.str({ max: 60 }), remarks: F.str({ max: 1000 }) }, req.body);
    const at = d.delivered_at || new Date().toISOString();
    if (Date.parse(at) < Date.parse(t.dispatch_at)) throw bad('Delivery time cannot be before dispatch time');
    if (d.end_odometer != null && t.start_odometer != null && d.end_odometer < t.start_odometer) throw bad(`Ending odometer (${d.end_odometer}) cannot be below the starting odometer (${t.start_odometer})`);
    await q(c, 'UPDATE trips SET delivered_at=$2, end_odometer=$3, received_by=$4, challan_no=$5, delivery_remarks=$6 WHERE id=$1', [id, at, d.end_odometer ?? null, d.received_by || null, d.challan_no || null, d.remarks || null]);
    await setTripStatus(c, ctx, id, 'DELIVERED', d.remarks || null);
    await q(c, `UPDATE vehicle_assignments SET status='RELEASED' WHERE trip_id=$1 AND status='ACTIVE'`, [id]);
    const ids = [t.tractor_id, t.trailer_id].filter(Boolean);
    if (ids.length) {
      await q(c, `UPDATE vehicles SET status='AVAILABLE' WHERE id = ANY($1) AND status='ON_TRIP'`, [ids]);
      if (d.end_odometer != null && t.tractor_id) await q(c, 'UPDATE vehicles SET odometer=GREATEST(odometer,$2) WHERE id=$1', [t.tractor_id, d.end_odometer]);
    }
    await setBookingStatus(c, ctx, t.booking_id, 'DELIVERED');
    await audit(c, req, 'DELIVER', 'trips', id, null, d);
    return tripDetail(c, req.companyId, id);
  }));
}));

async function cancelTripInternal(c, ctx, id, reason, moveBooking = true) {
  const t = await one(c, 'SELECT * FROM trips WHERE id=$1 AND company_id=$2 FOR UPDATE', [id, ctx.companyId]);
  if (!t) throw notFound('Trip not found');
  if (t.status !== 'ASSIGNED') throw conflict(`Only ASSIGNED trips can be cancelled (this one is ${t.status})`);
  const used = await one(c, `SELECT (SELECT count(*) FROM trip_expenses WHERE trip_id=$1 AND NOT is_void) + (SELECT count(*) FROM driver_advances WHERE trip_id=$1) + (SELECT count(*) FROM transporter_payments WHERE trip_id=$1 AND NOT is_void) AS n`, [id]);
  if (used.n > 0) throw conflict('This trip already has expenses, advances or payments; void them before cancelling');
  await setTripStatus(c, ctx, id, 'CANCELLED', reason);
  await q(c, 'UPDATE trips SET cancel_reason=$2 WHERE id=$1', [id, reason]);
  await q(c, `UPDATE vehicle_assignments SET status='CANCELLED' WHERE trip_id=$1 AND status='ACTIVE'`, [id]);
  if (moveBooking) await setBookingStatus(c, ctx, t.booking_id, 'CONFIRMED', 'Trip cancelled: ' + reason);
}
router.post('/trips/:id/cancel', requirePerm('trips', 'update'), wrap(async (req, res) => {
  const reason = String(req.body.reason || '').trim();
  if (reason.length < 3) throw bad('A cancellation reason is required');
  res.json(await withTx(async (c) => { await cancelTripInternal(c, ctxOf(req), Number(req.params.id), reason); await audit(c, req, 'CANCEL', 'trips', req.params.id, null, { reason }); return tripDetail(c, req.companyId, Number(req.params.id)); }));
}));

export async function closeBlockers(c, companyId, tripId) {
  const t = await one(c, 'SELECT * FROM trips WHERE id=$1 AND company_id=$2', [tripId, companyId]);
  if (!t) throw notFound('Trip not found');
  const blockers = [];
  if (t.status !== 'DELIVERED') blockers.push(`Trip is ${t.status}; it must be DELIVERED`);
  const pend = await one(c, `SELECT count(*)::int AS n FROM trip_detention WHERE trip_id=$1 AND status='PENDING'`, [tripId]);
  if (pend.n) blockers.push(`${pend.n} detention record(s) are awaiting approval`);
  const adv = await one(c, `SELECT (SELECT count(*) FROM driver_advances WHERE trip_id=$1)::int AS a, (SELECT count(*) FROM trip_expenses WHERE trip_id=$1 AND payment_method='DRIVER_ADVANCE' AND NOT is_void)::int AS e, (SELECT count(*) FROM driver_settlements WHERE trip_id=$1)::int AS s`, [tripId]);
  if ((adv.a || adv.e) && !adv.s) blockers.push('Driver advance has not been settled');
  const inv = await many(c, `SELECT total, received_amount, credited_amount FROM invoices WHERE company_id=$1 AND status='POSTED' AND doc_type='INVOICE' AND (trip_id=$2 OR id IN (SELECT invoice_id FROM invoice_items WHERE trip_id=$2))`, [companyId, tripId]);
  if (!inv.length) blockers.push('The customer has not been invoiced');
  else if (inv.some((i) => r2(i.total - i.received_amount - i.credited_amount) > 0)) blockers.push('The customer invoice is not fully received');
  if (t.ownership === 'RENTED') {
    const s = await one(c, `SELECT * FROM transporter_bills WHERE trip_id=$1 AND status='OPEN'`, [tripId]);
    if (!s) blockers.push('The transporter bill has not been recorded');
    else if (r2(s.payable - s.paid_amount) > 0) blockers.push('The transporter has not been fully paid');
  }
  return blockers;
}
router.get('/trips/:id/close-check', requirePerm('trips', 'read'), wrap(async (req, res) => { const b = await closeBlockers(null, req.companyId, Number(req.params.id)); res.json({ can_close: !b.length, blockers: b }); }));
router.post('/trips/:id/close', requirePerm('trips', 'update'), wrap(async (req, res) => {
  res.json(await withTx(async (c) => {
    const id = Number(req.params.id); const ctx = ctxOf(req);
    const blockers = await closeBlockers(c, req.companyId, id);
    if (blockers.length) throw conflict('Trip cannot be closed: ' + blockers.join('; '), blockers);
    const t = await one(c, 'SELECT booking_id FROM trips WHERE id=$1', [id]);
    await setTripStatus(c, ctx, id, 'CLOSED');
    const bk = await one(c, 'SELECT status FROM bookings WHERE id=$1', [t.booking_id]);
    if (bk.status === 'DELIVERED') await setBookingStatus(c, ctx, t.booking_id, 'INVOICED');
    await setBookingStatus(c, ctx, t.booking_id, 'CLOSED');
    await audit(c, req, 'CLOSE', 'trips', id);
    return tripDetail(c, req.companyId, id);
  }));
}));
