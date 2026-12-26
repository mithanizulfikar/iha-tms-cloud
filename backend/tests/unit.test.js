import test from 'node:test';
import assert from 'node:assert/strict';
process.env.NODE_ENV = 'test';
const { calcDetention } = await import('../src/lib/detention.js');
const { pickRate } = await import('../src/lib/rates.js');
const { fifoAging } = await import('../src/lib/aging.js');
const { splitAmount, tripVehicleShares } = await import('../src/lib/profit.js');

test('detention: blueprint example 72h actual, 24h free, Rs5000/day = 10000', () => {
  const r = calcDetention({ start: '2026-01-01T00:00:00Z', end: '2026-01-04T00:00:00Z', freeHours: 24, rate: 5000, rateUnit: 'DAY' });
  assert.equal(r.actual_hours, 72); assert.equal(r.chargeable_hours, 48); assert.equal(r.amount, 10000);
});
test('detention: inside free time or grace is zero; partial day rounds up; hourly', () => {
  assert.equal(calcDetention({ start: '2026-01-01T00:00:00Z', end: '2026-01-01T23:00:00Z', freeHours: 24, rate: 5000 }).amount, 0);
  assert.equal(calcDetention({ start: '2026-01-01T00:00:00Z', end: '2026-01-02T00:20:00Z', freeHours: 24, graceMinutes: 30, rate: 5000 }).amount, 0);
  assert.equal(calcDetention({ start: '2026-01-01T00:00:00Z', end: '2026-01-02T12:00:00Z', freeHours: 24, rate: 5000, rateUnit: 'DAY' }).amount, 5000);
  assert.equal(calcDetention({ start: '2026-01-01T00:00:00Z', end: '2026-01-02T03:30:00Z', freeHours: 24, rate: 300, rateUnit: 'HOUR' }).amount, 1200);
  assert.throws(() => calcDetention({ start: '2026-01-02T00:00:00Z', end: '2026-01-01T00:00:00Z', freeHours: 1, rate: 1 }));
});
test('rate selection: customer-specific beats standard; size/ownership must match; dates respected', () => {
  const base = { route_id: 1, trip_type: 'ONE_WAY', is_active: true, effective_from: '2026-01-01', effective_to: null };
  const rates = [
    { id: 1, ...base, freight_rate: 100 }, { id: 2, ...base, container_size: '40FT', freight_rate: 150 },
    { id: 3, ...base, container_size: '40FT', customer_id: 7, freight_rate: 140 }, { id: 4, ...base, container_size: '20FT', freight_rate: 90 },
    { id: 5, ...base, container_size: '40FT', customer_id: 7, freight_rate: 120, effective_from: '2027-01-01' },
    { id: 6, ...base, ownership: 'RENTED', freight_rate: 80 },
  ];
  const w = { route_id: 1, trip_type: 'ONE_WAY', date: '2026-06-01', container_size: '40FT', customer_id: 7, ownership: 'OWN' };
  assert.equal(pickRate(rates, w).id, 3);
  assert.equal(pickRate(rates, { ...w, customer_id: 8 }).id, 2);
  assert.equal(pickRate(rates, { ...w, container_size: null, customer_id: 8 }).id, 1);
  assert.equal(pickRate(rates, { ...w, date: '2027-02-01' }).id, 5);
  assert.equal(pickRate(rates, { ...w, customer_id: 8, container_size: '20FT', ownership: 'RENTED' }).id, 4);
});
test('aging: FIFO settles oldest first and buckets the rest', () => {
  const lines = [{ date: '2026-01-01', debit: 1000, credit: 0 }, { date: '2026-03-20', debit: 500, credit: 0 }, { date: '2026-04-01', debit: 0, credit: 1200 }];
  const a = fifoAging(lines, '2026-04-10');
  assert.equal(a.total, 300); assert.equal(a.current, 300); assert.equal(a.d90_plus, 0);
  const b = fifoAging([{ date: '2026-01-01', debit: 1000, credit: 0 }], '2026-06-01');
  assert.equal(b.d90_plus, 1000);
});
test('allocation: splits always sum exactly and tractor/trailer shares are 70/30', () => {
  assert.deepEqual(splitAmount(100, [1, 1, 1]).reduce((s, x) => Math.round((s + x) * 100) / 100, 0), 100);
  assert.deepEqual(splitAmount(270000, [70, 30]), [189000, 81000]);
  assert.equal(splitAmount(0.05, [1, 1, 1]).reduce((s, x) => Math.round((s + x) * 100) / 100, 0), 0.05);
  assert.deepEqual(tripVehicleShares({ tractor_id: 1, trailer_id: 2 }, 70), [{ vehicle_id: 1, pct: 70 }, { vehicle_id: 2, pct: 30 }]);
  assert.deepEqual(tripVehicleShares({ tractor_id: 1 }, 70), [{ vehicle_id: 1, pct: 100 }]);
});
