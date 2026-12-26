// Pure rate-resolution logic: picks the most specific rate that is effective on a date.
const eq = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

export function rankRates(rates, want) {
  const date = want.date || new Date().toISOString().slice(0, 10);
  const out = [];
  for (const r of rates) {
    if (r.is_active === false || r.is_deleted) continue;
    if (Number(r.route_id) !== Number(want.route_id)) continue;
    if (r.effective_from > date || (r.effective_to && r.effective_to < date)) continue;
    if (r.trip_type && want.trip_type && r.trip_type !== want.trip_type) continue;
    let score = 0;
    if (r.customer_id != null) { if (Number(r.customer_id) !== Number(want.customer_id)) continue; score += 100; }
    if (r.container_size != null) { if (!want.container_size || !eq(r.container_size, want.container_size)) continue; score += 10; }
    if (r.vehicle_type != null) { if (!want.vehicle_type || !eq(r.vehicle_type, want.vehicle_type)) continue; score += 5; }
    if (r.ownership != null) { if (!want.ownership || r.ownership !== want.ownership) continue; score += 5; }
    out.push({ ...r, score });
  }
  return out.sort((a, b) => b.score - a.score || (a.effective_from < b.effective_from ? 1 : -1) || b.id - a.id);
}
export const pickRate = (rates, want) => rankRates(rates, want)[0] || null;

/** Labour / detention rule resolution: customer-specific > route-specific > generic. */
export function pickRule(rules, want, { partyKey = 'customer_id' } = {}) {
  const date = want.date || new Date().toISOString().slice(0, 10);
  let best = null; let bestScore = -1;
  for (const r of rules) {
    if (r.is_active === false || r.is_deleted) continue;
    if (r.effective_from > date || (r.effective_to && r.effective_to < date)) continue;
    if (r.direction && want.direction && r.direction !== want.direction) continue;
    if (r.service_type && want.service_type && r.service_type !== want.service_type) continue;
    let score = 0;
    if (r[partyKey] != null) { if (Number(r[partyKey]) !== Number(want[partyKey])) continue; score += 100; }
    if (r.route_id != null) { if (Number(r.route_id) !== Number(want.route_id)) continue; score += 10; }
    if (score > bestScore || (score === bestScore && best && r.effective_from > best.effective_from)) { best = r; bestScore = score; }
  }
  return best;
}
