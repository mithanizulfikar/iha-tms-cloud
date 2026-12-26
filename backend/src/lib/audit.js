import { q } from '../db.js';
const SECRET = new Set(['password', 'password_hash']);
const redact = (o) => (o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, SECRET.has(k) ? '***' : v])) : o);
export async function audit(c, req, action, entity, entityId, before = null, after = null) {
  await q(c, 'INSERT INTO audit_logs (company_id, user_id, action, entity, entity_id, before, after) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [req.companyId, req.user?.id ?? null, action, entity, entityId == null ? null : String(entityId), before ? JSON.stringify(redact(before)) : null, after ? JSON.stringify(redact(after)) : null]);
}
