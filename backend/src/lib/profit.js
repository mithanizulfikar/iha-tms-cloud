// Trip / vehicle / route / customer profitability.
//
// Rules (also documented in README):
//  * One cost ledger (trip_expenses, APPROVED rows) feeds every report, so a cost can never be counted twice.
//  * Trip revenue = invoiced net revenue (POSTED invoices minus credit notes) when the trip has been invoiced;
//    otherwise the booked amount (freight + booking charges + approved detention income + labour billed to customer),
//    flagged revenue_source = 'BOOKED'.
//  * When a tractor head and a trailer run together, revenue and trip-level shared costs are split using the company
//    setting alloc_tractor_pct (default 70/30). Costs tagged to a specific vehicle go to that vehicle only.
//  * Company-level overhead (is_overhead, no vehicle) is allocated to vehicles by setting overhead_method: KM | REVENUE | EQUAL.
import { many, one } from '../db.js';
import { r2 } from './http.js';

export const MAINT_CATS = new Set(['REPAIR', 'MAINTENANCE', 'SPARE_PARTS', 'WORKSHOP']);

/** Split cents exactly (largest remainder) so allocated parts always sum to the total. */
export function splitAmount(total, weights) {
  const cents = Math.round(total * 100);
  const sum = weights.reduce((s, w) => s + w, 0);
  if (!weights.length) return [];
  if (sum <= 0) { const base = Math.floor(cents / weights.length); const out = weights.map(() => base); out[out.length - 1] += cents - base * weights.length; return out.map((x) => x / 100); }
  const raw = weights.map((w) => (cents * w) / sum);
  const floor = raw.map(Math.floor);
  let left = cents - floor.reduce((s, x) => s + x, 0);
  raw.map((x, i) => [x - floor[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { floor[i] += 1; left -= 1; } });
  return floor.map((x) => x / 100);
}

export function tripVehicleShares(trip, tractorPct = 70) {
  const ids = [];
  if (trip.tractor_id) ids.push(trip.tractor_id);
  if (trip.trailer_id) ids.push(trip.trailer_id);
  if (ids.length === 0) return [{ vehicle_id: null, pct: 100 }];
  if (ids.length === 1) return [{ vehicle_id: ids[0], pct: 100 }];
  return [{ vehicle_id: trip.tractor_id, pct: tractorPct }, { vehicle_id: trip.trailer_id, pct: 100 - tractorPct }];
}

export function computeTripTable(trips, expenses) {
  const byTrip = new Map();
  for (const e of expenses) if (e.trip_id) { if (!byTrip.has(e.trip_id)) byTrip.set(e.trip_id, []); byTrip.get(e.trip_id).push(e); }
  return trips.map((t) => {
    const ex = byTrip.get(t.id) || [];
    let direct = 0; let indirect = 0; const breakdown = {};
    for (const e of ex) { if (e.cost_group === 'INDIRECT') indirect += e.amount; else direct += e.amount; breakdown[e.category_code] = r2((breakdown[e.category_code] || 0) + e.amount); }
    direct = r2(direct); indirect = r2(indirect);
    const revenue = r2(t.revenue);
    const gross = r2(revenue - direct); const net = r2(gross - indirect);
    return { ...t, revenue, direct_cost: direct, indirect_cost: indirect, total_cost: r2(direct + indirect), gross_profit: gross, net_profit: net,
      margin_pct: revenue ? r2((net / revenue) * 100) : 0, breakdown };
  });
}

export function computeVehicleTable({ trips, expenses, vehicles, settings, from, to }) {
  const pct = settings.alloc_tractor_pct ?? 70;
  const rows = new Map();
  const get = (id) => {
    const key = id ?? 0;
    if (!rows.has(key)) {
      const v = id ? vehicles.get(id) : null;
      rows.set(key, { vehicle_id: id, code: v?.code || '—', reg_no: v?.reg_no || '(unassigned / third-party)', vehicle_class: v?.vehicle_class || null, ownership: v?.ownership || 'RENTED',
        status: v?.status || null, trips: 0, km: 0, revenue: 0, fuel: 0, labour: 0, maintenance: 0, other: 0, overhead: 0, hours_on_trip: 0 });
    }
    return rows.get(key);
  };
  const bucket = (row, code, amt) => {
    if (code === 'DIESEL') row.fuel += amt; else if (code === 'LABOUR') row.labour += amt; else if (MAINT_CATS.has(code)) row.maintenance += amt; else row.other += amt;
  };
  const tripMap = new Map(trips.map((t) => [t.id, t]));
  for (const t of trips) {
    const shares = tripVehicleShares(t, pct);
    const revParts = splitAmount(t.revenue, shares.map((s) => s.pct));
    shares.forEach((s, i) => {
      const row = get(s.vehicle_id); row.trips += 1; row.km += t.km || 0; row.revenue += revParts[i]; row.hours_on_trip += t.hours_on_trip || 0;
    });
  }
  const overheads = [];
  for (const e of expenses) {
    if (e.trip_id) {
      const t = tripMap.get(e.trip_id); if (!t) continue;
      if (e.vehicle_id) bucket(get(e.vehicle_id), e.category_code, e.amount);
      else {
        const shares = tripVehicleShares(t, pct);
        const parts = splitAmount(e.amount, shares.map((s) => s.pct));
        shares.forEach((s, i) => bucket(get(s.vehicle_id), e.category_code, parts[i]));
      }
    } else if (e.vehicle_id) {
      if (e.date >= from && e.date <= to) bucket(get(e.vehicle_id), e.category_code, e.amount);
    } else if (e.is_overhead && e.date >= from && e.date <= to) overheads.push(e);
  }
  const total = r2(overheads.reduce((s, e) => s + e.amount, 0));
  if (total > 0) {
    const targets = [...rows.values()].filter((r) => r.vehicle_id);
    const wKey = settings.overhead_method === 'KM' ? 'km' : settings.overhead_method === 'REVENUE' ? 'revenue' : null;
    const parts = splitAmount(total, targets.map((r) => (wKey ? r[wKey] : 1)));
    targets.forEach((r, i) => { r.overhead += parts[i]; });
  }
  const hoursInPeriod = Math.max(24, (Date.parse(to) - Date.parse(from)) / 3600000 + 24);
  return [...rows.values()].map((r) => {
    const expensesTotal = r2(r.fuel + r.labour + r.maintenance + r.other + r.overhead);
    return { ...r, revenue: r2(r.revenue), fuel: r2(r.fuel), labour: r2(r.labour), maintenance: r2(r.maintenance), other: r2(r.other), overhead: r2(r.overhead),
      km: Math.round(r.km), total_expenses: expensesTotal, operating_profit: r2(r.revenue - expensesTotal),
      margin_pct: r.revenue ? r2(((r.revenue - expensesTotal) / r.revenue) * 100) : 0,
      utilization_pct: Math.min(100, r2((r.hours_on_trip / hoursInPeriod) * 100)) };
  }).sort((a, b) => b.operating_profit - a.operating_profit);
}

export function groupTrips(tripRows, keyFn, labelFn) {
  const m = new Map();
  for (const t of tripRows) {
    const k = keyFn(t); if (!m.has(k)) m.set(k, { key: k, label: labelFn(t), trips: 0, km: 0, revenue: 0, direct_cost: 0, indirect_cost: 0, total_cost: 0, net_profit: 0 });
    const g = m.get(k); g.trips += 1; g.km += t.km || 0; g.revenue += t.revenue; g.direct_cost += t.direct_cost; g.indirect_cost += t.indirect_cost; g.total_cost += t.total_cost; g.net_profit += t.net_profit;
  }
  return [...m.values()].map((g) => ({ ...g, revenue: r2(g.revenue), direct_cost: r2(g.direct_cost), indirect_cost: r2(g.indirect_cost), total_cost: r2(g.total_cost), net_profit: r2(g.net_profit),
    margin_pct: g.revenue ? r2((g.net_profit / g.revenue) * 100) : 0 })).sort((a, b) => b.net_profit - a.net_profit);
}

const INDIRECT = new Set(['REPAIR']);

export async function getSettings(c, companyId) {
  const co = await one(c, 'SELECT alloc_tractor_pct FROM companies WHERE id=$1', [companyId]);
  return { alloc_tractor_pct: Number(co?.alloc_tractor_pct ?? 70), overhead_method: 'EQUAL' };
}

/** Load everything needed for profitability for a period (or for specific trips). */
export async function loadProfitData(c, companyId, { from, to, vehicleId = null, customerId = null, routeId = null, tripIds = null }) {
  const settings = await getSettings(c, companyId);
  const params = [companyId, from, to];
  let extra = '';
  if (customerId) { params.push(customerId); extra += ` AND t.customer_id = $${params.length}`; }
  if (routeId) { params.push(routeId); extra += ` AND t.route_id = $${params.length}`; }
  if (tripIds) { params.push(tripIds); extra += ` AND t.id = ANY($${params.length})`; }
  if (vehicleId) { params.push(vehicleId); extra += ` AND (t.tractor_id = $${params.length} OR t.trailer_id = $${params.length})`; }
  const trips = await many(c, `
    SELECT t.id, t.trip_no, t.status, t.ownership, t.customer_id, cu.name AS customer_name, t.route_id, ro.name AS route_name,
           b.container_size, t.tractor_id, t.trailer_id, t.driver_id, d.name AS driver_name, t.start_odometer, t.end_odometer,
           COALESCE(t.dispatch_at, t.planned_start)::date::text AS date, to_char(COALESCE(t.dispatch_at, t.planned_start), 'YYYY-MM') AS month,
           CASE WHEN t.end_odometer IS NOT NULL AND t.start_odometer IS NOT NULL THEN t.end_odometer - t.start_odometer ELSE COALESCE(ro.distance_km,0) END AS km,
           CASE WHEN t.dispatch_at IS NOT NULL THEN EXTRACT(EPOCH FROM (COALESCE(t.delivered_at, now()) - t.dispatch_at))/3600 ELSE 0 END AS hours_on_trip,
           COALESCE(inv.net,0) AS invoiced, COALESCE(inv.n,0) AS inv_n,
           (b.freight_rate + COALESCE((SELECT sum(amount) FROM booking_charges bc WHERE bc.booking_id=b.id),0)
              + COALESCE((SELECT sum(amount) FROM trip_detention td WHERE td.trip_id=t.id AND td.direction='INCOME' AND td.status='APPROVED'),0)
              + COALESCE((SELECT sum(customer_amount) FROM trip_expenses te WHERE te.trip_id=t.id AND te.charge_to_customer AND NOT te.is_void),0)) AS booked
    FROM trips t
      JOIN bookings b ON b.id = t.booking_id JOIN customers cu ON cu.id = t.customer_id
      LEFT JOIN routes ro ON ro.id = t.route_id LEFT JOIN drivers d ON d.id = t.driver_id
      LEFT JOIN LATERAL (
        SELECT sum(CASE WHEN i.doc_type='INVOICE' THEN 1 ELSE -1 END * (ii.amount - ii.discount_amount)) AS net, count(*) AS n
        FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id AND i.status='POSTED' WHERE ii.trip_id = t.id) inv ON true
    WHERE t.company_id = $1 AND t.status <> 'CANCELLED' AND COALESCE(t.dispatch_at, t.planned_start)::date BETWEEN $2 AND $3 ${extra}
    ORDER BY COALESCE(t.dispatch_at, t.planned_start)`, params);
  for (const t of trips) {
    t.km = Number(t.km); t.hours_on_trip = Number(t.hours_on_trip);
    const hasInvoice = Number(t.inv_n) > 0;
    t.revenue = hasInvoice ? Number(t.invoiced) : Number(t.booked); t.revenue_source = hasInvoice ? 'INVOICED' : 'BOOKED';
  }
  const expenses = (await many(c, `SELECT id, trip_id, vehicle_id, expense_date::text AS date, amount, category AS category_code FROM trip_expenses WHERE company_id=$1 AND NOT is_void AND trip_id = ANY($2)`, [companyId, trips.map((t) => t.id)]))
    .map((e) => ({ ...e, cost_group: INDIRECT.has(e.category_code) ? 'INDIRECT' : 'DIRECT', is_overhead: false }));
  const vehicles = new Map((await many(c, 'SELECT id, code, reg_no, vehicle_class, ownership, status FROM vehicles WHERE company_id=$1', [companyId])).map((v) => [v.id, v]));
  return { settings, trips, expenses, vehicles };
}
