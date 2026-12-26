// Road waiting / detention calculation (integer minutes — no floating-point drift).
export function calcDetention({ start, end, freeHours, graceMinutes = 0, rate, rateUnit = 'DAY' }) {
  const s = new Date(start).getTime(); const e = new Date(end).getTime();
  if (!(e > s)) throw new Error('End time must be after start time');
  const actualMin = Math.round((e - s) / 60000);
  const freeMin = Math.round(Number(freeHours) * 60);
  // waiting inside free time + grace period is not chargeable at all
  const chargeableMin = actualMin <= freeMin + Number(graceMinutes) ? 0 : actualMin - freeMin;
  const unitMin = rateUnit === 'HOUR' ? 60 : 1440;
  const units = Math.ceil(chargeableMin / unitMin);
  const amount = Math.round(units * Number(rate) * 100) / 100;
  return {
    actual_hours: Math.round((actualMin / 60) * 100) / 100,
    free_hours: Number(freeHours),
    chargeable_hours: Math.round((chargeableMin / 60) * 100) / 100,
    units, amount,
  };
}
