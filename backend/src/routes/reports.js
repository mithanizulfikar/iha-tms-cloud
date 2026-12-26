import { Router } from 'express';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { many, one } from '../db.js';
import { requirePerm } from '../middleware/auth.js';
import { wrap, bad, r2, today } from '../lib/http.js';
import { loadProfitData, computeTripTable, computeVehicleTable, groupTrips } from '../lib/profit.js';
import { customerBalanceSql, transporterBalanceSql } from '../lib/balances.js';

import { customerLines } from './billing.js';
import { fifoAging } from '../lib/aging.js';
export const router = Router();
const col = (key, label, type = 'text') => ({ key, label, type });
const money = (k, l) => col(k, l, 'money');

/** Every report returns the same table shape so the UI, Excel and PDF exports share one code path. */
async function sendTable(req, res, t) {
  const fmt = String(req.query.format || 'json').toLowerCase();
  if (fmt === 'xlsx') {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet(t.title.slice(0, 30));
    ws.addRow([t.title]).font = { bold: true, size: 14 }; if (t.subtitle) ws.addRow([t.subtitle]); ws.addRow([]);
    ws.addRow(t.columns.map((c) => c.label)).font = { bold: true };
    for (const r of t.rows) ws.addRow(t.columns.map((c) => r[c.key] ?? ''));
    if (t.totals) { const tr = ws.addRow(t.columns.map((c, i) => (i === 0 ? 'TOTAL' : t.totals[c.key] ?? ''))); tr.font = { bold: true }; }
    t.columns.forEach((c, i) => { ws.getColumn(i + 1).width = Math.max(12, c.label.length + 2); if (c.type === 'money') ws.getColumn(i + 1).numFmt = '#,##0.00'; });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="${t.title.replace(/[^\w]+/g, '_')}.xlsx"`);
    await wb.xlsx.write(res); return res.end();
  }
  if (fmt === 'pdf') {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 30 });
    res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `inline; filename="${t.title.replace(/[^\w]+/g, '_')}.pdf"`); doc.pipe(res);
    doc.fontSize(14).text(t.title); if (t.subtitle) doc.fontSize(9).text(t.subtitle); doc.moveDown(0.5);
    const w = (doc.page.width - 60) / t.columns.length; doc.fontSize(7);
    const line = (vals, bold) => { const y = doc.y; if (y > doc.page.height - 50) { doc.addPage(); } const yy = doc.y; doc.font(bold ? 'Helvetica-Bold' : 'Helvetica'); vals.forEach((v, i) => doc.text(String(v ?? ''), 30 + i * w, yy, { width: w - 4, height: 10, ellipsis: true, align: t.columns[i].type === 'money' || t.columns[i].type === 'num' ? 'right' : 'left' })); doc.y = yy + 11; };
    line(t.columns.map((c) => c.label), true);
    for (const r of t.rows) line(t.columns.map((c) => (c.type === 'money' && typeof r[c.key] === 'number' ? r[c.key].toFixed(2) : r[c.key])));
    if (t.totals) line(t.columns.map((c, i) => (i === 0 ? 'TOTAL' : typeof t.totals[c.key] === 'number' ? t.totals[c.key].toFixed(2) : t.totals[c.key] ?? '')), true);
    doc.end(); return undefined;
  }
  return res.json(t);
}
const sum = (rows, keys) => Object.fromEntries(keys.map((k) => [k, r2(rows.reduce((s, r) => s + (Number(r[k]) || 0), 0))]));
const range = (req) => {
  const to = req.query.to || today(); const d = new Date(to); d.setDate(d.getDate() - 30);
  const from = req.query.from || new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString().slice(0, 10);
  return { from, to };
};
const sub = (req, f) => `${f.from} to ${f.to}`;

const reports = {
  'customer-aging': async (req) => {
    const asOf = req.query.to || today(); const rows = [];
    for (const cu of await many(null, 'SELECT id, name, code FROM customers WHERE company_id=$1 AND NOT is_deleted ORDER BY name', [req.companyId])) {
      const a = fifoAging(await customerLines(null, req.companyId, cu.id), asOf, { side: 'AR' });
      if (a.total !== 0 || a.unapplied) rows.push({ code: cu.code, customer: cu.name, ...a });
    }
    return { title: 'Customer aging', subtitle: `As of ${asOf} · oldest invoices are paid first · "Advance" is money received but not yet matched to an invoice`,
      columns: [col('code', 'Code'), col('customer', 'Customer'), money('current', '0-30 days'), money('d31_60', '31-60 days'), money('d61_90', '61-90 days'), money('d90_plus', 'Over 90 days'), money('unapplied', 'Advance'), money('total', 'Total due')], rows, totals: sum(rows, ['current', 'd31_60', 'd61_90', 'd90_plus', 'unapplied', 'total']) };
  },
  'customer-ledger': async (req) => {
    const f = range(req); const id = Number(req.query.customer_id);
    if (!id) throw bad('Choose a customer');
    const cu = await one(null, 'SELECT name, code FROM customers WHERE id=$1 AND company_id=$2', [id, req.companyId]);
    if (!cu) throw bad('Customer not found');
    const lines = await customerLines(null, req.companyId, id);
    let bal = 0; const rows = []; let bf = 0;
    for (const l of lines) {
      if (l.date < f.from) { bf = r2(bf + l.debit - l.credit); bal = bf; continue; }
      if (l.date > f.to) continue;
      bal = r2(bal + l.debit - l.credit); rows.push({ date: l.date, ref: l.ref, debit: l.debit, credit: l.credit, balance: bal });
    }
    rows.unshift({ date: f.from, ref: 'Balance brought forward', debit: null, credit: null, balance: bf });
    return { title: `Customer ledger - ${cu.name}`, subtitle: `${cu.code} · ${f.from} to ${f.to} · closing balance ${bal.toFixed(2)}`,
      columns: [col('date', 'Date'), col('ref', 'Reference'), money('debit', 'Debit (billed)'), money('credit', 'Credit (received)'), money('balance', 'Balance')], rows, totals: { debit: r2(rows.reduce((a, r) => a + (r.debit || 0), 0)), credit: r2(rows.reduce((a, r) => a + (r.credit || 0), 0)), balance: bal } };
  },
  'trip-profit': async (req) => {
    const f = range(req); const pd = await loadProfitData(null, req.companyId, { ...f, customerId: req.query.customer_id, routeId: req.query.route_id, vehicleId: req.query.vehicle_id });
    const rows = computeTripTable(pd.trips, pd.expenses).map((t) => ({ ...t, vehicle: [pd.vehicles.get(t.tractor_id)?.reg_no, pd.vehicles.get(t.trailer_id)?.reg_no].filter(Boolean).join(' + ') || '(rented)', diesel: t.breakdown.DIESEL || 0, labour: t.breakdown.LABOUR || 0 }));
    return { title: 'Trip-wise profitability', subtitle: sub(req, f), columns: [col('date', 'Date'), col('trip_no', 'Trip'), col('customer_name', 'Customer'), col('route_name', 'Route'), col('vehicle', 'Vehicle'), col('driver_name', 'Driver'), col('revenue_source', 'Revenue basis'),
      money('revenue', 'Revenue'), money('diesel', 'Diesel'), money('labour', 'Labour'), money('direct_cost', 'Direct cost'), money('gross_profit', 'Gross profit'), money('indirect_cost', 'Repairs'), money('net_profit', 'Net profit'), col('margin_pct', 'Margin %', 'num')],
    rows, totals: sum(rows, ['revenue', 'diesel', 'labour', 'direct_cost', 'gross_profit', 'indirect_cost', 'net_profit']) };
  },
  'vehicle-profit': async (req) => {
    const f = range(req); const pd = await loadProfitData(null, req.companyId, { ...f });
    const rows = computeVehicleTable({ ...pd, from: f.from, to: f.to }).filter((r) => r.vehicle_id || r.revenue || r.total_expenses);
    return { title: 'Vehicle-wise profitability', subtitle: sub(req, f), columns: [col('reg_no', 'Vehicle'), col('vehicle_class', 'Type'), col('ownership', 'Ownership'), col('trips', 'Trips', 'num'), col('km', 'Km', 'num'), money('revenue', 'Revenue'), money('fuel', 'Fuel'),
      money('labour', 'Labour'), money('maintenance', 'Repairs'), money('other', 'Other'), money('total_expenses', 'Total expenses'), money('operating_profit', 'Operating profit'), col('margin_pct', 'Margin %', 'num'), col('utilization_pct', 'Utilisation %', 'num'), col('status', 'Status')],
    rows, totals: sum(rows, ['trips', 'km', 'revenue', 'fuel', 'labour', 'maintenance', 'other', 'total_expenses', 'operating_profit']) };
  },
  'vehicle-monthly': async (req) => {
    const f = range(req); const pd = await loadProfitData(null, req.companyId, { ...f, vehicleId: req.query.vehicle_id });
    const months = [...new Set(pd.trips.map((t) => t.month))].sort(); const rows = [];
    for (const m of months) {
      const trips = pd.trips.filter((t) => t.month === m); const ids = new Set(trips.map((t) => t.id));
      for (const v of computeVehicleTable({ ...pd, trips, expenses: pd.expenses.filter((e) => ids.has(e.trip_id)), from: `${m}-01`, to: `${m}-28` })) if (v.vehicle_id) rows.push({ month: m, ...v });
    }
    return { title: 'Monthly vehicle profit & loss', subtitle: sub(req, f), columns: [col('month', 'Month'), col('reg_no', 'Vehicle'), col('trips', 'Trips', 'num'), money('revenue', 'Revenue'), money('total_expenses', 'Expenses'), money('operating_profit', 'Operating profit')], rows, totals: sum(rows, ['trips', 'revenue', 'total_expenses', 'operating_profit']) };
  },
  'route-profit': async (req) => {
    const f = range(req); const pd = await loadProfitData(null, req.companyId, f);
    const rows = groupTrips(computeTripTable(pd.trips, pd.expenses).map((t) => ({ ...t, route_key: `${t.route_id}|${t.container_size || '-'}`, route_label: t.route_name || '(no route)' })), (t) => t.route_key, (t) => t.route_label)
      .map((g) => ({ ...g, container: g.key.split('|')[1] === '-' ? 'Other' : g.key.split('|')[1] }));
    return { title: 'Route-wise profitability (20ft vs 40ft)', subtitle: sub(req, f), columns: [col('label', 'Route'), col('container', 'Container'), col('trips', 'Trips', 'num'), col('km', 'Km', 'num'), money('revenue', 'Revenue'), money('total_cost', 'Cost'), money('net_profit', 'Net profit'), col('margin_pct', 'Margin %', 'num')], rows, totals: sum(rows, ['trips', 'km', 'revenue', 'total_cost', 'net_profit']) };
  },
  'customer-profit': async (req) => {
    const f = range(req); const pd = await loadProfitData(null, req.companyId, f);
    const rows = groupTrips(computeTripTable(pd.trips, pd.expenses), (t) => t.customer_id, (t) => t.customer_name);
    return { title: 'Customer-wise profitability', subtitle: sub(req, f), columns: [col('label', 'Customer'), col('trips', 'Trips', 'num'), money('revenue', 'Revenue'), money('total_cost', 'Cost'), money('net_profit', 'Net profit'), col('margin_pct', 'Margin %', 'num')], rows, totals: sum(rows, ['trips', 'revenue', 'total_cost', 'net_profit']) };
  },
  'driver-performance': async (req) => {
    const f = range(req); const pd = await loadProfitData(null, req.companyId, f);
    const rows = groupTrips(computeTripTable(pd.trips, pd.expenses).filter((t) => t.driver_id), (t) => t.driver_id, (t) => t.driver_name);
    return { title: 'Driver performance', subtitle: sub(req, f), columns: [col('label', 'Driver'), col('trips', 'Trips', 'num'), col('km', 'Km', 'num'), money('revenue', 'Revenue'), money('total_cost', 'Cost'), money('net_profit', 'Net profit')], rows, totals: sum(rows, ['trips', 'km', 'revenue', 'total_cost', 'net_profit']) };
  },
  'own-vs-rented': async (req) => {
    const f = range(req); const pd = await loadProfitData(null, req.companyId, f);
    const rows = groupTrips(computeTripTable(pd.trips, pd.expenses), (t) => t.ownership, (t) => (t.ownership === 'OWN' ? 'Own fleet' : 'Rented fleet'));
    return { title: 'Own vs rented fleet', subtitle: sub(req, f), columns: [col('label', 'Fleet'), col('trips', 'Trips', 'num'), money('revenue', 'Revenue'), money('total_cost', 'Cost (incl. transporter charges)'), money('net_profit', 'Margin'), col('margin_pct', 'Margin %', 'num')], rows, totals: sum(rows, ['trips', 'revenue', 'total_cost', 'net_profit']) };
  },
  fuel: async (req) => {
    const f = range(req);
    const e = await many(null, `SELECT te.vehicle_id, v.reg_no, te.odometer, te.litres, te.amount, te.full_tank, te.expense_date::text AS date FROM trip_expenses te JOIN vehicles v ON v.id=te.vehicle_id
      WHERE te.company_id=$1 AND te.category='DIESEL' AND NOT te.is_void AND te.expense_date BETWEEN $2 AND $3 ORDER BY te.vehicle_id, te.odometer NULLS LAST, te.id`, [req.companyId, f.from, f.to]);
    const by = new Map();
    for (const x of e) { if (!by.has(x.vehicle_id)) by.set(x.vehicle_id, []); by.get(x.vehicle_id).push(x); }
    const rows = [...by.values()].map((list) => {
      const litres = list.reduce((s, x) => s + x.litres, 0); const amount = list.reduce((s, x) => s + x.amount, 0);
      const odos = list.filter((x) => x.odometer != null); const km = odos.length > 1 ? odos[odos.length - 1].odometer - odos[0].odometer : 0;
      const litresForKm = odos.length > 1 ? litres - odos[0].litres : 0;
      return { reg_no: list[0].reg_no, fills: list.length, litres: r2(litres), amount: r2(amount), avg_rate: litres ? r2(amount / litres) : 0, km: r2(km), km_per_litre: litresForKm > 0 ? r2(km / litresForKm) : null, cost_per_km: km > 0 ? r2(amount / km) : null };
    });
    return { title: 'Vehicle fuel consumption', subtitle: sub(req, f), columns: [col('reg_no', 'Vehicle'), col('fills', 'Fills', 'num'), col('litres', 'Litres', 'num'), money('amount', 'Diesel cost'), money('avg_rate', 'Avg rate/L'), col('km', 'Km', 'num'), col('km_per_litre', 'Km / litre', 'num'), money('cost_per_km', 'Cost / km')], rows, totals: sum(rows, ['fills', 'litres', 'amount', 'km']) };
  },
  'daily-trips': async (req) => {
    const f = range(req);
    const rows = await many(null, `SELECT t.trip_no, to_char(COALESCE(t.dispatch_at,t.planned_start),'YYYY-MM-DD HH24:MI') AS start, t.status, cu.name AS customer, ro.name AS route, tr.reg_no AS tractor, tl.reg_no AS trailer, d.name AS driver, t.ownership
      FROM trips t JOIN customers cu ON cu.id=t.customer_id LEFT JOIN routes ro ON ro.id=t.route_id LEFT JOIN vehicles tr ON tr.id=t.tractor_id LEFT JOIN vehicles tl ON tl.id=t.trailer_id LEFT JOIN drivers d ON d.id=t.driver_id
      WHERE t.company_id=$1 AND COALESCE(t.dispatch_at,t.planned_start)::date BETWEEN $2 AND $3 ORDER BY COALESCE(t.dispatch_at,t.planned_start) DESC`, [req.companyId, f.from, f.to]);
    return { title: 'Daily trips', subtitle: sub(req, f), columns: [col('trip_no', 'Trip'), col('start', 'Start'), col('status', 'Status'), col('customer', 'Customer'), col('route', 'Route'), col('tractor', 'Tractor'), col('trailer', 'Trailer'), col('driver', 'Driver'), col('ownership', 'Fleet')], rows };
  },
  'pending-deliveries': async (req) => {
    const rows = await many(null, `SELECT t.trip_no, cu.name AS customer, ro.name AS route, to_char(t.dispatch_at,'YYYY-MM-DD HH24:MI') AS dispatched, b.expected_delivery::text AS expected, t.status, tr.reg_no AS vehicle, d.name AS driver,
        CASE WHEN b.expected_delivery < current_date THEN 'LATE' ELSE '' END AS late
      FROM trips t JOIN bookings b ON b.id=t.booking_id JOIN customers cu ON cu.id=t.customer_id LEFT JOIN routes ro ON ro.id=t.route_id LEFT JOIN vehicles tr ON tr.id=t.tractor_id LEFT JOIN drivers d ON d.id=t.driver_id
      WHERE t.company_id=$1 AND t.status IN ('DISPATCHED','IN_TRANSIT') ORDER BY b.expected_delivery NULLS LAST`, [req.companyId]);
    return { title: 'Pending deliveries', columns: [col('trip_no', 'Trip'), col('customer', 'Customer'), col('route', 'Route'), col('dispatched', 'Dispatched'), col('expected', 'Expected'), col('late', 'Late?'), col('vehicle', 'Vehicle'), col('driver', 'Driver'), col('status', 'Status')], rows };
  },
  'booking-register': async (req) => {
    const f = range(req);
    const rows = await many(null, `SELECT b.booking_no, b.booking_date::text AS date, cu.name AS customer, b.category, b.origin || ' → ' || b.destination AS route, b.container_size, b.status,
        b.freight_rate + COALESCE((SELECT sum(amount) FROM booking_charges bc WHERE bc.booking_id=b.id),0) AS amount FROM bookings b JOIN customers cu ON cu.id=b.customer_id
      WHERE b.company_id=$1 AND NOT b.is_deleted AND b.booking_date BETWEEN $2 AND $3 ORDER BY b.id DESC`, [req.companyId, f.from, f.to]);
    return { title: 'Booking register', subtitle: sub(req, f), columns: [col('booking_no', 'Booking'), col('date', 'Date'), col('customer', 'Customer'), col('category', 'Type'), col('route', 'Route'), col('container_size', 'Size'), col('status', 'Status'), money('amount', 'Amount')], rows, totals: sum(rows, ['amount']) };
  },
  'sales-register': async (req) => {
    const f = range(req);
    const rows = await many(null, `SELECT i.invoice_no, i.invoice_date::text AS date, i.doc_type, cu.name AS customer, t.trip_no, i.subtotal, i.discount, i.tax_amount, i.total, i.received_amount AS received, i.total - i.received_amount - i.credited_amount AS outstanding, i.status
      FROM invoices i JOIN customers cu ON cu.id=i.customer_id LEFT JOIN trips t ON t.id=i.trip_id WHERE i.company_id=$1 AND i.invoice_date BETWEEN $2 AND $3 ORDER BY i.invoice_date DESC, i.id DESC`, [req.companyId, f.from, f.to]);
    return { title: 'Sales register', subtitle: sub(req, f), columns: [col('invoice_no', 'Invoice'), col('date', 'Date'), col('doc_type', 'Type'), col('customer', 'Customer'), col('trip_no', 'Trip'), money('subtotal', 'Subtotal'), money('discount', 'Discount'), money('tax_amount', 'Tax'), money('total', 'Total'), money('received', 'Received'), money('outstanding', 'Outstanding'), col('status', 'Status')],
      rows, totals: sum(rows.filter((r) => r.status === 'POSTED' && r.doc_type === 'INVOICE'), ['subtotal', 'discount', 'tax_amount', 'total', 'received', 'outstanding']) };
  },
  receivables: async (req) => {
    const rows = await many(null, `SELECT t.code, t.name AS customer, ${customerBalanceSql('t')} AS balance, t.credit_limit FROM customers t WHERE t.company_id=$1 AND NOT t.is_deleted ORDER BY balance DESC`, [req.companyId]);
    const filtered = rows.filter((r) => r.balance !== 0);
    return { title: 'Customer outstanding', columns: [col('code', 'Code'), col('customer', 'Customer'), money('balance', 'Outstanding'), money('credit_limit', 'Credit limit')], rows: filtered, totals: sum(filtered, ['balance']) };
  },
  payables: async (req) => {
    const rows = await many(null, `SELECT t.code, t.name AS transporter, ${transporterBalanceSql('t')} AS balance FROM transporters t WHERE t.company_id=$1 AND NOT t.is_deleted ORDER BY balance DESC`, [req.companyId]);
    const filtered = rows.filter((r) => r.balance !== 0);
    return { title: 'Transporter payables', columns: [col('code', 'Code'), col('transporter', 'Transporter'), money('balance', 'We owe')], rows: filtered, totals: sum(filtered, ['balance']) };
  },
  'expense-register': async (req) => {
    const f = range(req);
    const rows = await many(null, `SELECT e.expense_date::text AS date, t.trip_no, v.reg_no AS vehicle, e.category, e.amount, e.payment_method AS paid_by, e.vendor, e.description FROM trip_expenses e JOIN trips t ON t.id=e.trip_id LEFT JOIN vehicles v ON v.id=e.vehicle_id
      WHERE e.company_id=$1 AND NOT e.is_void AND e.expense_date BETWEEN $2 AND $3 ORDER BY e.expense_date DESC, e.id DESC`, [req.companyId, f.from, f.to]);
    return { title: 'Trip expense register', subtitle: sub(req, f), columns: [col('date', 'Date'), col('trip_no', 'Trip'), col('vehicle', 'Vehicle'), col('category', 'Category'), money('amount', 'Amount'), col('paid_by', 'Paid by'), col('vendor', 'Vendor'), col('description', 'Notes')], rows, totals: sum(rows, ['amount']) };
  },
  'detention-register': async (req) => {
    const f = range(req);
    const rows = await many(null, `SELECT t.trip_no, d.direction, d.location, d.actual_hours, d.free_hours, d.chargeable_hours, d.rate, d.rate_unit, d.amount, d.status FROM trip_detention d JOIN trips t ON t.id=d.trip_id WHERE d.company_id=$1 AND d.start_at::date BETWEEN $2 AND $3 ORDER BY d.id DESC`, [req.companyId, f.from, f.to]);
    return { title: 'Waiting / detention register', subtitle: sub(req, f), columns: [col('trip_no', 'Trip'), col('direction', 'Income/Expense'), col('location', 'Location'), col('actual_hours', 'Actual h', 'num'), col('free_hours', 'Free h', 'num'), col('chargeable_hours', 'Chargeable h', 'num'), money('rate', 'Rate'), col('rate_unit', 'Per'), money('amount', 'Amount'), col('status', 'Status')], rows };
  },
};
router.get('/reports', requirePerm('reports', 'read'), (_req, res) => res.json(Object.keys(reports)));
router.get('/reports/:name', requirePerm('reports', 'read'), wrap(async (req, res) => {
  const fn = reports[req.params.name]; if (!fn) throw bad('Unknown report');
  const t = await fn(req); await sendTable(req, res, t);
}));
router.get('/fuel-alerts', requirePerm('reports', 'read'), wrap(async (req, res) => {
  const pct = Number(req.query.pct || 70);
  const e = await many(null, `SELECT te.id, te.vehicle_id, v.reg_no, te.odometer, te.litres, te.expense_date::text AS date, t.trip_no FROM trip_expenses te JOIN vehicles v ON v.id=te.vehicle_id JOIN trips t ON t.id=te.trip_id
     WHERE te.company_id=$1 AND te.category='DIESEL' AND NOT te.is_void AND te.odometer IS NOT NULL AND te.full_tank ORDER BY te.vehicle_id, te.odometer`, [req.companyId]);
  const alerts = []; const by = new Map();
  for (const x of e) { if (!by.has(x.vehicle_id)) by.set(x.vehicle_id, []); by.get(x.vehicle_id).push(x); }
  for (const list of by.values()) {
    const eff = [];
    for (let i = 1; i < list.length; i++) {
      const kmpl = (list[i].odometer - list[i - 1].odometer) / list[i].litres;
      if (eff.length >= 2) { const avg = eff.reduce((s, v) => s + v, 0) / eff.length; if (kmpl < (avg * pct) / 100) alerts.push({ reg_no: list[i].reg_no, trip_no: list[i].trip_no, date: list[i].date, km_per_litre: r2(kmpl), usual: r2(avg) }); }
      eff.push(kmpl);
    }
  }
  res.json({ alerts });
}));

/* ───── dashboard ───── */
router.get('/dashboard', requirePerm('dashboard', 'read'), wrap(async (req, res) => {
  const cid = req.companyId;
  const v = await one(null, `SELECT count(*)::int AS total, count(*) FILTER (WHERE vehicle_class NOT IN (SELECT code FROM vehicle_types WHERE company_id=$1 AND kind='TRAILER'))::int AS tractors, count(*) FILTER (WHERE vehicle_class IN (SELECT code FROM vehicle_types WHERE company_id=$1 AND kind='TRAILER'))::int AS trailers,
      count(*) FILTER (WHERE status='AVAILABLE')::int AS available, count(*) FILTER (WHERE status='ON_TRIP')::int AS on_trip, count(*) FILTER (WHERE status='MAINTENANCE')::int AS maintenance
    FROM vehicles WHERE company_id=$1 AND NOT is_deleted`, [cid]);
  const o = await one(null, `SELECT (SELECT count(*)::int FROM bookings WHERE company_id=$1 AND NOT is_deleted AND status NOT IN ('CANCELLED')) AS bookings,
      (SELECT count(*)::int FROM trips WHERE company_id=$1 AND status IN ('ASSIGNED','DISPATCHED','IN_TRANSIT')) AS active_trips,
      (SELECT count(*)::int FROM trips WHERE company_id=$1 AND status IN ('DELIVERED','CLOSED') AND date_trunc('month', delivered_at)=date_trunc('month', now())) AS completed_trips_month,
      (SELECT count(*)::int FROM trips WHERE company_id=$1 AND status IN ('DISPATCHED','IN_TRANSIT')) AS pending_deliveries,
      (SELECT count(*)::int FROM trips WHERE company_id=$1 AND status<>'CANCELLED' AND ownership='OWN' AND date_trunc('month', COALESCE(dispatch_at, planned_start))=date_trunc('month', now())) AS own_trips,
      (SELECT count(*)::int FROM trips WHERE company_id=$1 AND status<>'CANCELLED' AND ownership='RENTED' AND date_trunc('month', COALESCE(dispatch_at, planned_start))=date_trunc('month', now())) AS rented_trips,
      (SELECT count(*)::int FROM trips t JOIN bookings b ON b.id=t.booking_id WHERE t.company_id=$1 AND t.status<>'CANCELLED' AND b.container_size='20FT' AND date_trunc('month', COALESCE(t.dispatch_at, t.planned_start))=date_trunc('month', now())) AS trips_20ft,
      (SELECT count(*)::int FROM trips t JOIN bookings b ON b.id=t.booking_id WHERE t.company_id=$1 AND t.status<>'CANCELLED' AND b.container_size='40FT' AND date_trunc('month', COALESCE(t.dispatch_at, t.planned_start))=date_trunc('month', now())) AS trips_40ft`, [cid]);
  const rev = (cond) => `COALESCE((SELECT sum(CASE WHEN i.doc_type='INVOICE' THEN 1 ELSE -1 END * (ii.amount - ii.discount_amount)) FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id WHERE i.company_id=$1 AND i.status='POSTED' AND ${cond}),0)`;
  const exp = (cond) => `COALESCE((SELECT sum(amount) FROM trip_expenses e WHERE e.company_id=$1 AND NOT e.is_void AND ${cond}),0)`;
  const M = `date_trunc('month', i.invoice_date)=date_trunc('month', current_date)`; const Y = `date_trunc('year', i.invoice_date)=date_trunc('year', current_date)`;
  const EM = `date_trunc('month', e.expense_date)=date_trunc('month', current_date)`; const EY = `date_trunc('year', e.expense_date)=date_trunc('year', current_date)`;
  const f = await one(null, `SELECT ${rev(`i.invoice_date=current_date AND ii.item_type='FREIGHT'`)} AS freight_today, ${rev(M)} AS revenue_month, ${rev(Y)} AS revenue_year,
      ${rev(`${M} AND ii.item_type='DETENTION'`)} AS detention_income_month, ${exp(EM)} AS expenses_month, ${exp(EY)} AS expenses_year, ${exp(`${EM} AND e.category='DIESEL'`)} AS fuel_month, ${exp(`${EM} AND e.category='LABOUR'`)} AS labour_month,
      ${exp('e.expense_date=current_date')} AS expenses_today, ${rev('i.invoice_date=current_date')} AS revenue_today,
      COALESCE((SELECT sum(${customerBalanceSql('c')}) FROM customers c WHERE c.company_id=$1 AND NOT c.is_deleted),0) AS customer_outstanding,
      COALESCE((SELECT sum(${transporterBalanceSql('c')}) FROM transporters c WHERE c.company_id=$1 AND NOT c.is_deleted),0) AS transporter_outstanding`, [cid]);
  const months = await many(null, `WITH m AS (SELECT to_char(d,'YYYY-MM') AS month, d FROM generate_series(date_trunc('month', current_date) - interval '11 months', date_trunc('month', current_date), interval '1 month') d)
    SELECT m.month,
      COALESCE((SELECT sum(CASE WHEN i.doc_type='INVOICE' THEN 1 ELSE -1 END * (ii.amount - ii.discount_amount)) FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id WHERE i.company_id=$1 AND i.status='POSTED' AND date_trunc('month', i.invoice_date)=m.d),0) AS revenue,
      COALESCE((SELECT sum(amount) FROM trip_expenses e WHERE e.company_id=$1 AND NOT e.is_void AND date_trunc('month', e.expense_date)=m.d),0) AS expenses,
      COALESCE((SELECT sum(litres) FROM trip_expenses e WHERE e.company_id=$1 AND NOT e.is_void AND e.category='DIESEL' AND date_trunc('month', e.expense_date)=m.d),0) AS litres,
      (SELECT count(*)::int FROM trips t WHERE t.company_id=$1 AND t.status<>'CANCELLED' AND date_trunc('month', COALESCE(t.dispatch_at,t.planned_start))=m.d) AS trips
    FROM m ORDER BY m.d`, [cid]);
  const d90 = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
  const pd = await loadProfitData(null, cid, { from: d90, to: today() });
  const tripRows = computeTripTable(pd.trips, pd.expenses);
  const routes = groupTrips(tripRows, (t) => t.route_id, (t) => t.route_name || '(no route)').slice(0, 6);
  const vehicles = computeVehicleTable({ ...pd, from: d90, to: today() }).filter((x) => x.vehicle_id).slice(0, 6);
  const alerts = await many(null, `SELECT 'Vehicle' AS kind, reg_no AS name, x.what, x.d::text AS date FROM vehicles v, LATERAL (VALUES ('Registration', registration_expiry), ('Fitness', fitness_expiry), ('Insurance', insurance_expiry), ('Permit', permit_expiry)) AS x(what, d)
      WHERE v.company_id=$1 AND NOT v.is_deleted AND x.d IS NOT NULL AND x.d <= current_date + 30
    UNION ALL SELECT 'Driver', name, 'Licence', licence_expiry::text FROM drivers WHERE company_id=$1 AND NOT is_deleted AND licence_expiry IS NOT NULL AND licence_expiry <= current_date + 30 ORDER BY date LIMIT 20`, [cid]);
  res.json({ vehicles: v, operations: o, finance: { ...f, profit_today: r2(f.revenue_today - f.expenses_today), profit_month: r2(f.revenue_month - f.expenses_month), profit_year: r2(f.revenue_year - f.expenses_year) },
    charts: { months, routes, vehicles }, alerts });
}));
