import { one, many, q } from '../db.js';
import { conflict, bad, today } from './http.js';

const BOOKING_FLOW = {
  DRAFT: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['ASSIGNED', 'CANCELLED'],
  ASSIGNED: ['DISPATCHED', 'CONFIRMED', 'CANCELLED'],
  DISPATCHED: ['IN_TRANSIT', 'DELIVERED'],
  IN_TRANSIT: ['DELIVERED'],
  DELIVERED: ['INVOICED', 'CLOSED'],
  INVOICED: ['CLOSED', 'DELIVERED'],
  CLOSED: [], CANCELLED: [],
};
const TRIP_FLOW = {
  ASSIGNED: ['DISPATCHED', 'CANCELLED'], DISPATCHED: ['IN_TRANSIT', 'DELIVERED'], IN_TRANSIT: ['DELIVERED'], DELIVERED: ['CLOSED'], CLOSED: [], CANCELLED: [],
};

export async function setBookingStatus(c, ctx, id, to, reason = null) {
  const b = await one(c, 'SELECT id, status FROM bookings WHERE id=$1 AND company_id=$2 FOR UPDATE', [id, ctx.companyId]);
  if (!b) throw bad('Booking not found');
  if (b.status === to) return b;
  if (!BOOKING_FLOW[b.status]?.includes(to)) throw conflict(`Booking cannot move from ${b.status} to ${to}`);
  await q(c, `UPDATE bookings SET status=$2 ${to === 'CANCELLED' ? ', cancel_reason=$3' : ''} WHERE id=$1`,
    to === 'CANCELLED' ? [id, to, reason] : [id, to]);
  await q(c, 'INSERT INTO booking_status_history (booking_id, from_status, to_status, reason, user_id) VALUES ($1,$2,$3,$4,$5)', [id, b.status, to, reason, ctx.userId]);
  return { ...b, status: to };
}

export async function setTripStatus(c, ctx, id, to, remarks = null) {
  const t = await one(c, 'SELECT id, status FROM trips WHERE id=$1 AND company_id=$2 FOR UPDATE', [id, ctx.companyId]);
  if (!t) throw bad('Trip not found');
  if (!TRIP_FLOW[t.status]?.includes(to)) throw conflict(`Trip cannot move from ${t.status} to ${to}`);
  await q(c, 'UPDATE trips SET status=$2 WHERE id=$1', [id, to]);
  await q(c, 'INSERT INTO trip_status_history (trip_id, from_status, to_status, remarks, user_id) VALUES ($1,$2,$3,$4,$5)', [id, t.status, to, remarks, ctx.userId]);
  return t;
}

/** Pre-flight overlap check for friendly messages (the database exclusion constraints remain the hard guarantee). */
export async function findConflicts(c, companyId, { vehicleIds = [], driverId = null, start, end, excludeTripId = null }) {
  const out = [];
  if (vehicleIds.length) {
    const rows = await many(c, `SELECT v.reg_no, t.trip_no
       FROM vehicle_assignments va JOIN vehicles v ON v.id=va.vehicle_id JOIN trips t ON t.id=va.trip_id
       WHERE va.company_id=$1 AND va.status='ACTIVE' AND va.vehicle_id = ANY($2) AND va.period && tstzrange($3::timestamptz,$4::timestamptz,'[)') AND ($5::bigint IS NULL OR va.trip_id <> $5)`,
    [companyId, vehicleIds, start, end, excludeTripId]);
    for (const r of rows) out.push({ kind: 'VEHICLE', ...r, message: `Vehicle ${r.reg_no} is already assigned to trip ${r.trip_no} during this period` });
  }
  if (driverId) {
    const rows = await many(c, `SELECT d.name, t.trip_no FROM trips t JOIN drivers d ON d.id=t.driver_id WHERE t.company_id=$1 AND t.driver_id=$2 AND t.status IN ('ASSIGNED','DISPATCHED','IN_TRANSIT')
       AND t.period && tstzrange($3::timestamptz,$4::timestamptz,'[)') AND ($5::bigint IS NULL OR t.id <> $5)`, [companyId, driverId, start, end, excludeTripId]);
    for (const r of rows) out.push({ kind: 'DRIVER', ...r, message: `Driver ${r.name} is already on trip ${r.trip_no} during this period` });
  }
  return out;
}

/** Expired compliance dates (registration, fitness, insurance, permit, driver licence) for a trip's vehicles/driver. */
export async function complianceIssues(c, companyId, vehicleIds, driverId, onDate = today()) {
  const issues = [];
  if (vehicleIds.length) {
    const rows = await many(c, `SELECT reg_no, registration_expiry, fitness_expiry, insurance_expiry, permit_expiry FROM vehicles WHERE company_id=$1 AND id = ANY($2)`, [companyId, vehicleIds]);
    for (const v of rows) for (const [k, label] of [['registration_expiry', 'registration'], ['fitness_expiry', 'fitness certificate'], ['insurance_expiry', 'insurance'], ['permit_expiry', 'route permit']])
      if (v[k] && v[k] < onDate) issues.push(`${v.reg_no}: ${label} expired on ${v[k]}`);
  }
  if (driverId) {
    const d = await one(c, 'SELECT name, licence_expiry FROM drivers WHERE id=$1 AND company_id=$2', [driverId, companyId]);
    if (d?.licence_expiry && d.licence_expiry < onDate) issues.push(`Driver ${d.name}: licence expired on ${d.licence_expiry}`);
  }
  return issues;
}
