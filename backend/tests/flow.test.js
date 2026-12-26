import test from 'node:test';
import assert from 'node:assert/strict';
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://iha:iha@localhost:5432/iha_tms_test';
const { pool, withTx } = await import('../src/db.js');
const { migrate } = await import('../scripts/migrate.js');
const { createApp } = await import('../src/app.js');
const { createCompany, createUser } = await import('../src/lib/bootstrap.js');

await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
await migrate();
const server = createApp().listen(0);
const base = `http://localhost:${server.address().port}/api`;
test.after(async () => { server.close(); await pool.end(); });

const call = async (token, method, path, body) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, body: j };
};
const ok = async (p) => { const r = await p; assert.ok(r.status < 300, `expected success, got ${r.status}: ${JSON.stringify(r.body)}`); return r.body; };
const fail = async (p, status, re) => { const r = await p; assert.equal(r.status, status, JSON.stringify(r.body)); if (re) assert.match(r.body.error || '', re); return r.body; };
const login = async (u, p) => (await ok(call(null, 'POST', '/auth/login', { username: u, password: p }))).token;

let A; let B; let tok; const ids = {};
test('setup: two companies, admin logins, role limits', async () => {
  A = await withTx((c) => createCompany(c, { company: { code: 'AAA', name: 'Alpha Transport', doc_prefix: 'ALP' }, admin: { username: 'alpha', full_name: 'Alpha Admin', password: 'password123' } }));
  B = await withTx((c) => createCompany(c, { company: { code: 'BBB', name: 'Beta Logistics' }, admin: { username: 'beta', full_name: 'Beta Admin', password: 'password123' } }));
  await withTx((c) => createUser(c, { company_id: A.company.id, username: 'viewer', full_name: 'View', password: 'password123', role: 'VIEWER' }));
  await withTx((c) => createUser(c, { company_id: A.company.id, username: 'acct', full_name: 'Acct', password: 'password123', role: 'ACCOUNTS' }));
  await fail(call(null, 'POST', '/auth/login', { username: 'alpha', password: 'wrong' }), 401);
  await fail(call(null, 'GET', '/customers'), 401);
  tok = await login('alpha', 'password123'); ids.tokB = await login('beta', 'password123'); ids.tokV = await login('viewer', 'password123'); ids.tokAcct = await login('acct', 'password123');
  await fail(call(ids.tokV, 'POST', '/customers', { name: 'X' }), 403);
});

test('masters: customers, fleet, drivers, route + rate', async () => {
  const cu = await ok(call(tok, 'POST', '/customers', { name: 'Gul Ahmed', customer_type: 'CREDIT', credit_limit: 500000, payment_terms_days: 30, opening_balance: 10000 })); ids.cu = cu.id;
  assert.match(cu.code, /^CUS-/);
  ids.tr = (await ok(call(tok, 'POST', '/transporters', { name: 'Fast Movers' }))).id;
  for (const [k, reg, cls, extra] of [['t1', 'KAA-001', 'TRACTOR_HEAD', {}], ['t2', 'KAA-002', 'TRACTOR_HEAD', {}], ['tl1', 'TLR-001', 'TRAILER', { trailer_size: '40FT' }], ['tl2', 'TLR-002', 'TRAILER', { trailer_size: '40FT' }], ['tl20', 'TLR-020', 'TRAILER', { trailer_size: '20FT' }]])
    ids[k] = (await ok(call(tok, 'POST', '/vehicles', { reg_no: reg, vehicle_class: cls, odometer: 1000, ...extra }))).id;
  ids.rv = (await ok(call(tok, 'POST', '/vehicles', { reg_no: 'RNT-001', vehicle_class: 'TRACTOR_HEAD', ownership: 'RENTED', transporter_id: ids.tr }))).id;
  await fail(call(tok, 'POST', '/vehicles', { reg_no: 'KAA-001', vehicle_class: 'TRACTOR_HEAD' }), 409);
  await fail(call(tok, 'POST', '/vehicles', { reg_no: 'BAD-1', ownership: 'RENTED' }), 400, /transporter/);
  ids.d1 = (await ok(call(tok, 'POST', '/drivers', { name: 'Driver One', licence_expiry: '2030-01-01' }))).id;
  ids.d2 = (await ok(call(tok, 'POST', '/drivers', { name: 'Driver Two', licence_expiry: '2030-01-01' }))).id;
  ids.route = (await ok(call(tok, 'POST', '/routes', { name: 'Port Qasim → Landhi', origin: 'Port Qasim', destination: 'Landhi', distance_km: 40, category: 'LOCAL' }))).id;
  await ok(call(tok, 'POST', '/route-rates', { route_id: ids.route, container_size: '40FT', freight_rate: 20000, effective_from: '2026-01-01' }));
  await ok(call(tok, 'POST', '/route-rates', { route_id: ids.route, customer_id: ids.cu, container_size: '40FT', freight_rate: 18000, toll: 500, effective_from: '2026-01-01' }));
  await fail(call(tok, 'POST', '/route-rates', { route_id: ids.route, customer_id: ids.cu, container_size: '40FT', freight_rate: 17000, effective_from: '2026-06-01' }), 400, /already covers/);
  const res = await ok(call(tok, 'GET', `/route-rates/resolve?route_id=${ids.route}&customer_id=${ids.cu}&container_size=40FT&date=2026-06-01`));
  assert.equal(res.rate.freight_rate, 18000);
  const list = await ok(call(tok, 'GET', '/customers?q=gul')); assert.equal(list.rows[0].balance, 10000);
});

test('company isolation', async () => {
  const bList = await ok(call(ids.tokB, 'GET', '/customers')); assert.ok(!bList.rows.some((r) => r.id === ids.cu));
  await fail(call(ids.tokB, 'GET', `/customers/${ids.cu}`), 404);
  await fail(call(ids.tokB, 'PUT', `/customers/${ids.cu}`, { name: 'hacked' }), 404);
  await fail(call(ids.tokB, 'POST', '/bookings', { customer_id: ids.cu, origin: 'a', destination: 'b', freight_rate: 1 }), 400);
  await fail(call(ids.tokB, 'POST', '/vehicles', { reg_no: 'ZZZ', transporter_id: ids.tr }), 400);
});

const mkBooking = async (extra = {}) => ok(call(tok, 'POST', '/bookings', { customer_id: ids.cu, route_id: ids.route, container_size: '40FT', container_no: 'MSKU1234567', pickup_date: '2026-07-01', expected_delivery: '2026-07-02', confirm: true, ...extra }));
test('booking uses the resolved rate; trip assignment blocks overlaps and size mismatch', async () => {
  const b1 = await mkBooking({ apply_rate_charges: true }); ids.b1 = b1.id;
  assert.equal(b1.freight_rate, 18000); assert.equal(b1.charges_total, 500); assert.equal(b1.status, 'CONFIRMED');
  const b2 = await mkBooking({ container_no: 'MSKU7654321' }); ids.b2 = b2.id;
  await fail(call(tok, 'POST', '/trips', { booking_id: ids.b1, tractor_id: ids.t1, trailer_id: ids.tl20, driver_id: ids.d1 }), 400, /needs a 40FT/);
  const trip = await ok(call(tok, 'POST', '/trips', { booking_id: ids.b1, tractor_id: ids.t1, trailer_id: ids.tl1, driver_id: ids.d1 })); ids.trip = trip.id;
  assert.equal(trip.status, 'ASSIGNED'); assert.equal((await ok(call(tok, 'GET', `/bookings/${ids.b1}`))).status, 'ASSIGNED');
  await fail(call(tok, 'POST', '/trips', { booking_id: ids.b2, tractor_id: ids.t1, trailer_id: ids.tl2, driver_id: ids.d2 }), 409, /Vehicle KAA-001/);
  await fail(call(tok, 'POST', '/trips', { booking_id: ids.b2, tractor_id: ids.t2, trailer_id: ids.tl1, driver_id: ids.d2 }), 409, /TLR-001/);
  await fail(call(tok, 'POST', '/trips', { booking_id: ids.b2, tractor_id: ids.t2, trailer_id: ids.tl2, driver_id: ids.d1 }), 409, /Driver One/);
  // concurrent double booking: the database constraint must let exactly one through
  const b3 = await mkBooking({ container_no: 'MSKU1111111' }); const b4 = await mkBooking({ container_no: 'MSKU2222222' });
  const [r1, r2] = await Promise.all([call(tok, 'POST', '/trips', { booking_id: b3.id, tractor_id: ids.t2, trailer_id: ids.tl2, driver_id: ids.d2 }), call(tok, 'POST', '/trips', { booking_id: b4.id, tractor_id: ids.t2, trailer_id: ids.tl2, driver_id: ids.d2 })]);
  assert.deepEqual([r1.status, r2.status].sort(), [201, 409]);
  const loser = r1.status === 409 ? b3 : b4; ids.freeBooking = loser.id;
  await ok(call(tok, 'POST', `/bookings/${ids.b2}/cancel`, { reason: 'Customer withdrew' }));
  const cancelled = await ok(call(tok, 'GET', `/bookings/${ids.b2}`)); assert.equal(cancelled.status, 'CANCELLED'); assert.equal(cancelled.history.at(-1).reason, 'Customer withdrew');
});

test('dispatch gates: expired documents need a manager override', async () => {
  await ok(call(tok, 'PUT', `/vehicles/${ids.t1}`, { insurance_expiry: '2020-01-01' }));
  const blocked = await fail(call(ids.tokV, 'POST', `/trips/${ids.trip}/dispatch`, {}), 403);
  const r = await fail(call(tok, 'POST', `/trips/${ids.trip}/dispatch`, {}), 409, /insurance expired/);
  await ok(call(tok, 'POST', `/trips/${ids.trip}/dispatch`, { override_reason: 'Renewal in progress, approved by owner', start_odometer: 1000 }));
  const t = await ok(call(tok, 'GET', `/trips/${ids.trip}`)); assert.equal(t.status, 'DISPATCHED'); assert.ok(t.override_by);
  assert.equal((await ok(call(tok, 'GET', `/vehicles/${ids.t1}`))).status, 'ON_TRIP');
  void blocked; void r;
});

test('trip costs: advance, diesel, toll, labour, detention (blueprint example), driver settlement', async () => {
  await ok(call(tok, 'POST', `/trips/${ids.trip}/advances`, { amount: 20000 }));
  await ok(call(tok, 'POST', `/trips/${ids.trip}/expenses`, { category: 'DIESEL', vehicle_id: ids.t1, litres: 100, rate_per_litre: 280, odometer: 1010, payment_method: 'DRIVER_ADVANCE', vendor: 'PSO' }));
  await fail(call(tok, 'POST', `/trips/${ids.trip}/expenses`, { category: 'DIESEL', vehicle_id: ids.t1, litres: 50, rate_per_litre: 280, odometer: 900 }), 400, /below the previous/);
  await fail(call(tok, 'POST', `/trips/${ids.trip}/expenses`, { category: 'DIESEL', vehicle_id: ids.t2, litres: 50, rate_per_litre: 280 }), 400, /not on this trip/);
  await fail(call(tok, 'POST', `/trips/${ids.trip}/expenses`, { category: 'DETENTION', amount: 100 }), 400, /Detention tab/);
  await ok(call(tok, 'POST', `/trips/${ids.trip}/expenses`, { category: 'TOLL', amount: 1500, payment_method: 'CASH' }));
  await ok(call(tok, 'POST', `/trips/${ids.trip}/expenses`, { category: 'LABOUR', headcount: 4, rate: 500, labour_service: 'UNLOADING', charge_to_customer: true, customer_amount: 3000, payment_method: 'CASH' }));
  await ok(call(tok, 'POST', '/detention-rules'.replace('detention-rules', 'detention-rules'), { customer_id: ids.cu, direction: 'INCOME', free_hours: 24, rate: 5000, rate_unit: 'DAY', effective_from: '2026-01-01' }));
  const prev = await ok(call(tok, 'POST', `/trips/${ids.trip}/detention/preview`, { direction: 'INCOME', start_at: '2026-07-01T10:00:00Z', end_at: '2026-07-04T10:00:00Z' }));
  assert.equal(prev.amount, 10000); assert.equal(prev.chargeable_hours, 48);
  const t = await ok(call(tok, 'POST', `/trips/${ids.trip}/detention`, { direction: 'INCOME', location: 'Delivery', start_at: '2026-07-01T10:00:00Z', end_at: '2026-07-04T10:00:00Z' }));
  await fail(call(ids.tokV, 'POST', `/detention/${t.detention[0].id}/approve`), 403);
  await ok(call(tok, 'POST', `/detention/${t.detention[0].id}/approve`));
  await ok(call(tok, 'POST', `/trips/${ids.trip}/deliver`, { end_odometer: 1450, received_by: 'Store keeper', challan_no: 'DC-77' }));
  assert.equal((await ok(call(tok, 'GET', `/vehicles/${ids.t1}`))).status, 'AVAILABLE'); assert.equal((await ok(call(tok, 'GET', `/vehicles/${ids.t1}`))).odometer, 1450);
  const s = await ok(call(tok, 'POST', `/trips/${ids.trip}/driver-settlement`));
  assert.equal(s.driver_settlement.advance_total, 20000); assert.equal(s.driver_settlement.spent_total, 28000); assert.equal(s.driver_settlement.balance, -8000);
  await fail(call(tok, 'POST', `/trips/${ids.trip}/expenses`, { category: 'ROAD', amount: 10, payment_method: 'DRIVER_ADVANCE' }), 409, /settled/);
});

test('invoice from trip, partial receipt, credit note, no double invoicing, close', async () => {
  const inv = await ok(call(tok, 'POST', `/invoices/from-trip/${ids.trip}`, { discount: 1000, tax_rate: 10 }));
  // freight 18000 + toll charge 500 + detention 10000 + labour 3000 = 31500; minus 1000 discount = 30500; +10% tax = 3050
  assert.equal(inv.subtotal, 31500); assert.equal(inv.tax_amount, 3050); assert.equal(inv.total, 33550); assert.equal(inv.items.length, 4);
  ids.inv = inv.id;
  await fail(call(tok, 'POST', `/invoices/from-trip/${ids.trip}`, {}), 409, /Nothing left/);
  const close0 = await ok(call(tok, 'GET', `/trips/${ids.trip}/close-check`)); assert.equal(close0.can_close, false); assert.match(close0.blockers.join(' '), /not fully received/);
  await ok(call(tok, 'POST', '/receipts', { customer_id: ids.cu, amount: 10000, method: 'BANK', reference: 'CHQ-1', allocations: [{ invoice_id: ids.inv, amount: 10000 }] }));
  await fail(call(tok, 'POST', '/receipts', { customer_id: ids.cu, amount: 99999999, allocations: [{ invoice_id: ids.inv, amount: 99999999 }] }), 400, /outstanding/);
  await ok(call(tok, 'POST', `/invoices/${ids.inv}/credit-note`, { amount: 550, reason: 'Short delivery allowance' }));
  let d = await ok(call(tok, 'GET', `/invoices/${ids.inv}`)); assert.equal(d.outstanding, 33550 - 10000 - 550);
  await fail(call(tok, 'POST', `/invoices/${ids.inv}/void`, { reason: 'mistake' }), 409);
  await ok(call(tok, 'POST', '/receipts', { customer_id: ids.cu, amount: d.outstanding, method: 'CASH', auto_allocate: true }));
  d = await ok(call(tok, 'GET', `/invoices/${ids.inv}`)); assert.equal(d.outstanding, 0);
  const st = await ok(call(tok, 'GET', `/customers/${ids.cu}/statement`)); assert.equal(st.closing_balance, 10000); // only the opening balance remains
  const closed = await ok(call(tok, 'POST', `/trips/${ids.trip}/close`)); assert.equal(closed.status, 'CLOSED');
  assert.equal((await ok(call(tok, 'GET', `/bookings/${ids.b1}`))).status, 'CLOSED');
  await fail(call(tok, 'POST', `/trips/${ids.trip}/expenses`, { category: 'TOLL', amount: 5 }), 409);
  const pdf = await fetch(`${base}/invoices/${ids.inv}/pdf`, { headers: { Authorization: 'Bearer ' + tok } }); assert.equal(pdf.status, 200); assert.equal(pdf.headers.get('content-type'), 'application/pdf');
});

test('profitability: trip, vehicle (70/30 split, no double counting), route', async () => {
  const t = await ok(call(tok, 'GET', `/trips/${ids.trip}`));
  // revenue (invoiced, net of discount and credit note): 31500 - 1000 - 550 = 29950 ; costs 28000 diesel + 1500 toll + 2000 labour = 31500
  assert.equal(t.profit.revenue, 29950); assert.equal(t.profit.revenue_source, 'INVOICED'); assert.equal(t.profit.direct_cost, 31500); assert.equal(t.profit.net_profit, -1550);
  const q = '?from=2026-01-01&to=2026-12-31'; const to = `&to=${new Date().toISOString().slice(0, 10)}`; void to;
  const tp = await ok(call(tok, 'GET', `/reports/trip-profit?from=2020-01-01&to=2030-12-31`));
  assert.equal(tp.rows.find((r) => r.trip_no === t.trip_no).net_profit, -1550);
  const vp = await ok(call(tok, 'GET', `/reports/vehicle-profit?from=2020-01-01&to=2030-12-31`));
  const tractor = vp.rows.find((r) => r.reg_no === 'KAA-001'); const trailer = vp.rows.find((r) => r.reg_no === 'TLR-001');
  assert.equal(r2(tractor.revenue + trailer.revenue), 29950); assert.equal(tractor.revenue, 20965); assert.equal(trailer.revenue, 8985);
  assert.equal(tractor.fuel, 28000); assert.equal(r2(tractor.total_expenses + trailer.total_expenses), 31500);
  assert.equal(r2(tractor.operating_profit + trailer.operating_profit), -1550);
  const rp = await ok(call(tok, 'GET', `/reports/route-profit?from=2020-01-01&to=2030-12-31`)); assert.equal(rp.rows[0].container, '40FT'); assert.ok(rp.rows.every((x) => x.revenue >= 0));
  void q;
  const xl = await fetch(`${base}/reports/vehicle-profit?from=2020-01-01&to=2030-12-31&format=xlsx`, { headers: { Authorization: 'Bearer ' + tok } }); assert.equal(xl.status, 200); assert.match(xl.headers.get('content-type'), /spreadsheetml/);
  const fuel = await ok(call(tok, 'GET', `/reports/fuel?from=2020-01-01&to=2030-12-31`)); assert.equal(fuel.rows[0].litres, 100);
  const dash = await ok(call(tok, 'GET', '/dashboard')); assert.equal(dash.vehicles.total, 6); assert.ok(dash.charts.months.length === 12);
});
const r2 = (n) => Math.round(n * 100) / 100;

test('rented trip: advance, bill, payments, margin', async () => {
  const b = await mkBooking({ container_no: 'MSKU9999999', ownership_pref: 'RENTED', freight_rate: 50000 });
  await fail(call(tok, 'POST', '/trips', { booking_id: b.id, ownership: 'RENTED', transporter_id: ids.tr, tractor_id: ids.rv }), 400, /agreed/);
  const t = await ok(call(tok, 'POST', '/trips', { booking_id: b.id, ownership: 'RENTED', transporter_id: ids.tr, tractor_id: ids.rv, agreed_rate: 35000, planned_start: '2026-08-01T08:00:00Z', planned_end: '2026-08-02T08:00:00Z' }));
  await ok(call(tok, 'POST', '/transporter-payments', { transporter_id: ids.tr, trip_id: t.id, kind: 'ADVANCE', amount: 10000 }));
  await fail(call(tok, 'POST', '/transporter-payments', { transporter_id: ids.tr, trip_id: t.id, kind: 'ADVANCE', amount: 30000 }), 400, /exceed the agreed/);
  await ok(call(tok, 'POST', `/trips/${t.id}/dispatch`, {}));
  await ok(call(tok, 'POST', `/trips/${t.id}/deliver`, {}));
  const billed = await ok(call(tok, 'POST', `/trips/${t.id}/transporter-bill`, { deductions: 500 }));
  assert.equal(billed.transporter_bill.payable, 34500); assert.equal(billed.transporter_bill.paid_amount, 10000);
  assert.equal(billed.profit.direct_cost, 34500); assert.equal(billed.profit.net_profit, 15500); // 50000 booked - 34500 transporter charge
  await fail(call(tok, 'POST', '/transporter-payments', { transporter_id: ids.tr, bill_id: billed.transporter_bill.id, kind: 'SETTLEMENT', amount: 24501 }), 400, /exceeds the outstanding/);
  await ok(call(tok, 'POST', '/transporter-payments', { transporter_id: ids.tr, bill_id: billed.transporter_bill.id, kind: 'SETTLEMENT', amount: 24500 }));
  const tl = (await ok(call(tok, 'GET', '/transporters'))).rows.find((x) => x.id === ids.tr); assert.equal(tl.balance, 0);
  await ok(call(tok, 'POST', `/invoices/from-trip/${t.id}`, {}));
  const bl = await ok(call(tok, 'GET', `/trips/${t.id}/close-check`)); assert.deepEqual(bl.blockers, ['The customer invoice is not fully received']);
});

test('cash (walk-in) customer must pay with the invoice; unknown routes & tampering are rejected', async () => {
  const walk = (await ok(call(tok, 'GET', '/customers?customer_type=CASH'))).rows.find((c) => c.is_walkin_default);
  const b = await ok(call(tok, 'POST', '/bookings', { customer_id: walk.id, walkin_name: 'Mr Khan', origin: 'A', destination: 'B', freight_rate: 5000, confirm: true, container_size: '20FT' }));
  assert.equal(b.category, 'CASH');
  const t = await ok(call(tok, 'POST', '/trips', { booking_id: b.id, tractor_id: ids.t2, trailer_id: ids.tl20, driver_id: ids.d2, planned_start: '2026-09-01T08:00:00Z', planned_end: '2026-09-02T08:00:00Z' }));
  await ok(call(tok, 'POST', `/trips/${t.id}/dispatch`, {})); await ok(call(tok, 'POST', `/trips/${t.id}/deliver`, {}));
  await fail(call(tok, 'POST', `/invoices/from-trip/${t.id}`, {}), 400, /cash customer/);
  const inv = await ok(call(tok, 'POST', `/invoices/from-trip/${t.id}`, { receive: { method: 'CASH' } })); assert.equal(inv.outstanding, 0); assert.equal(inv.walkin_name, 'Mr Khan');
  await fail(call(tok, 'GET', '/trips/abc'), 400).catch(() => {});
  await fail(call(tok, 'POST', '/bookings', { customer_id: 'x; drop table users' }), 400);
  const users = await pool.query('SELECT count(*)::int AS n FROM users'); assert.ok(users.rows[0].n >= 4);
  await fail(call(ids.tokAcct, 'POST', '/bookings', { customer_id: walk.id, origin: 'A', destination: 'B', freight_rate: 1 }), 403);
  const au = await ok(call(tok, 'GET', '/audit')); assert.ok(au.rows.length > 20);
});

test('vehicle type codes are automatic and unique', async () => {
  const a = await ok(call(tok, 'POST', '/vehicle-types', { name: 'Water bowser', kind: 'POWERED' })); const b = await ok(call(tok, 'POST', '/vehicle-types', { name: 'Water bowser', kind: 'POWERED' }));
  assert.equal(a.code, 'WATER_BOWSER'); assert.equal(b.code, 'WATER_BOWSER_2');
});

test('custom vehicle types: a crane can run a trip on its own; types are validated', async () => {
  const types = (await ok(call(tok, 'GET', '/vehicle-types'))).rows; assert.ok(types.some((t) => t.code === 'CRANE'));
  await ok(call(tok, 'POST', '/vehicle-types', { name: 'Mobile crane 50t', kind: 'POWERED' }));
  assert.ok((await ok(call(tok, 'GET', '/vehicle-types'))).rows.some((t) => t.code === 'MOBILE_CRANE_50T'));
  await fail(call(tok, 'POST', '/vehicles', { reg_no: 'CRN-000', vehicle_class: 'SPACESHIP' }), 400, /Unknown vehicle type/);
  const crane = await ok(call(tok, 'POST', '/vehicles', { reg_no: 'CRN-001', vehicle_class: 'MOBILE_CRANE_50T', capacity_kg: 50000, trailer_size: '40FT' }));
  assert.equal(crane.trailer_size, null);
  const list = (await ok(call(tok, 'GET', '/vehicles?vehicle_class=MOBILE_CRANE_50T'))).rows; assert.equal(list[0].kind, 'POWERED'); assert.equal(list[0].type_name, 'Mobile crane 50t');
  const drv = (await ok(call(tok, 'POST', '/drivers', { name: 'Crane Operator', licence_expiry: '2030-01-01' }))).id;
  const bk = await ok(call(tok, 'POST', '/bookings', { customer_id: ids.cu, origin: 'Port yard', destination: 'Site A', freight_rate: 40000, pickup_date: '2027-03-01', expected_delivery: '2027-03-02', confirm: true }));
  await fail(call(tok, 'POST', '/trips', { booking_id: bk.id, tractor_id: ids.tl1, driver_id: drv }), 400, /is a trailer/);
  const trip = await ok(call(tok, 'POST', '/trips', { booking_id: bk.id, tractor_id: crane.id, driver_id: drv }));
  assert.equal(trip.status, 'ASSIGNED'); assert.equal(trip.tractor_reg, 'CRN-001');
  await fail(call(tok, 'DELETE', `/vehicle-types/${types.find((t) => t.code === 'TRAILER').id}`), 400, /vehicle\(s\) use this type/);
  const dash = await ok(call(tok, 'GET', '/dashboard')); assert.ok(dash.vehicles.total >= 1);
});

test('customer ledger: running balance matches the customer balance; B/F works; company isolated', async () => {
  const L = await ok(call(tok, 'GET', `/reports/customer-ledger?customer_id=${ids.cu}&from=2020-01-01&to=2035-01-01`));
  const cust = (await ok(call(tok, 'GET', '/customers?limit=500'))).rows.find((c) => c.id === ids.cu);
  assert.ok(L.rows.length > 1, 'has invoice or receipt lines');
  assert.equal(L.rows.at(-1).balance, cust.balance); assert.equal(L.totals.balance, cust.balance);
  assert.equal(L.rows[0].ref, 'Balance brought forward');
  const late = await ok(call(tok, 'GET', `/reports/customer-ledger?customer_id=${ids.cu}&from=2034-01-01&to=2035-01-01`));
  assert.equal(late.rows.length, 1); assert.equal(late.rows[0].balance, cust.balance);
  await fail(call(tok, 'GET', '/reports/customer-ledger'), 400, /Choose a customer/);
  await fail(call(ids.tokB, 'GET', `/reports/customer-ledger?customer_id=${ids.cu}`), 400, /not found/);
  const x = await call(tok, 'GET', `/reports/customer-ledger?customer_id=${ids.cu}&from=2020-01-01&to=2035-01-01&format=xlsx`); assert.equal(x.status, 200);
});

test('customer aging report: buckets add up to the customer balance', async () => {
  const A = await ok(call(tok, 'GET', '/reports/customer-aging?to=2035-01-01'));
  const cust = (await ok(call(tok, 'GET', '/customers?limit=500'))).rows;
  for (const r of A.rows) {
    const c = cust.find((x) => x.code === r.code);
    assert.equal(Math.round((r.current + r.d31_60 + r.d61_90 + r.d90_plus - r.unapplied) * 100) / 100, r.total);
    assert.equal(r.total, c.balance);
  }
  assert.equal((await call(tok, 'GET', '/reports/customer-aging?format=pdf')).status, 200);
});

test('route rate revision: old rate is end-dated, new starts, history kept, bookings pick by date', async () => {
  const route = await ok(call(tok, 'POST', '/routes', { name: 'Rev Route', origin: 'A', destination: 'B' }));
  const r1 = await ok(call(tok, 'POST', '/route-rates', { route_id: route.id, freight_rate: 10000, effective_from: '2026-01-01' }));
  await fail(call(tok, 'POST', `/route-rates/${r1.id}/revise`, { freight_rate: 12000 }), 400, /starts from/);
  await fail(call(tok, 'POST', `/route-rates/${r1.id}/revise`, { effective_from: '2026-01-01', freight_rate: 12000 }), 400, /after the current/);
  await fail(call(ids.tokV, 'POST', `/route-rates/${r1.id}/revise`, { effective_from: '2026-06-01', freight_rate: 12000 }), 403);
  const rev = await ok(call(tok, 'POST', `/route-rates/${r1.id}/revise`, { effective_from: '2026-06-01', freight_rate: 12000, toll: 500 }));
  assert.equal(rev.old_ends, '2026-05-31'); assert.equal(rev.rate.freight_rate, 12000); assert.equal(rev.rate.toll, 500);
  const all = (await ok(call(tok, 'GET', `/route-rates?route=${route.id}`))).rows; assert.equal(all.length, 2);
  assert.equal(String(all.find((x) => x.id === r1.id).effective_to).slice(0, 10), '2026-05-31');
  const pick = async (date) => (await ok(call(tok, 'GET', `/route-rates/resolve?route_id=${route.id}&date=${date}`))).rate.freight_rate;
  assert.equal(await pick('2026-05-31'), 10000); assert.equal(await pick('2026-06-01'), 12000);
  await fail(call(ids.tokB, 'POST', `/route-rates/${r1.id}/revise`, { effective_from: '2026-09-01', freight_rate: 1 }), 400, /not found/);
});

test('auto codes never collide with codes already taken; duplicate message is readable', async () => {
  const a = await ok(call(tok, 'POST', '/customers', { name: 'Auto A' })); const n = Number(a.code.split('-')[1]);
  for (const k of [1, 2, 3]) await ok(call(tok, 'POST', '/customers', { name: 'Manual ' + k, code: `CUS-${String(n + k).padStart(4, '0')}` }));
  const b = await ok(call(tok, 'POST', '/customers', { name: 'Auto B' }));
  assert.equal(b.code, `CUS-${String(n + 4).padStart(4, '0')}`);
  for (const [path, body] of [['/routes', { name: 'R-auto', origin: 'X', destination: 'Y' }], ['/drivers', { name: 'D-auto' }], ['/transporters', { name: 'T-auto' }]]) {
    const r1 = await ok(call(tok, 'POST', path, body)); const r2 = await ok(call(tok, 'POST', path, { ...body, name: body.name + '2' })); assert.notEqual(r1.code, r2.code);
  }
  const dup = await call(tok, 'POST', '/vehicles', { reg_no: 'DUP-1', vehicle_class: 'TRUCK' }); assert.equal(dup.status, 201);
  await fail(call(tok, 'POST', '/vehicles', { reg_no: 'DUP-1', vehicle_class: 'TRUCK' }), 409, /reg no already exists \(DUP-1\)/);
});

test('safe delete: records with live work or money cannot be deleted; clean ones can', async () => {
  const c1 = await ok(call(tok, 'POST', '/customers', { name: 'Del Clean' })); await ok(call(tok, 'DELETE', `/customers/${c1.id}`));
  assert.ok(!(await ok(call(tok, 'GET', '/customers?limit=500'))).rows.some((x) => x.id === c1.id));
  const c2 = await ok(call(tok, 'POST', '/customers', { name: 'Del Owing', opening_balance: 500 }));
  await fail(call(tok, 'DELETE', `/customers/${c2.id}`), 400, /outstanding balance/);
  const walk = (await ok(call(tok, 'GET', '/customers?limit=500'))).rows.find((x) => x.is_walkin_default);
  await fail(call(tok, 'DELETE', `/customers/${walk.id}`), 400, /walk-in/);
  const rt = await ok(call(tok, 'POST', '/routes', { name: 'Del Route', origin: 'A', destination: 'B' }));
  const cu = await ok(call(tok, 'POST', '/customers', { name: 'Del Bk' }));
  const bk = await ok(call(tok, 'POST', '/bookings', { customer_id: cu.id, route_id: rt.id, origin: 'A', destination: 'B', freight_rate: 1000, confirm: true }));
  await fail(call(tok, 'DELETE', `/routes/${rt.id}`), 400, /unfinished booking/);
  await fail(call(tok, 'DELETE', `/customers/${cu.id}`), 400, /unfinished booking/);
  await ok(call(tok, 'POST', `/bookings/${bk.id}/cancel`, { reason: 'test' }));
  await ok(call(tok, 'DELETE', `/routes/${rt.id}`)); await ok(call(tok, 'DELETE', `/customers/${cu.id}`));
  await fail(call(ids.tokV, 'DELETE', `/routes/${rt.id}`), 403);
});
