import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { one } from '../db.js';
import { HttpError, wrap, forbidden } from '../lib/http.js';

export const signToken = (u) => jwt.sign({ uid: u.id, tv: u.token_version }, config.jwtSecret, { expiresIn: config.jwtExpiresIn });

// module group per role: letters c r u d a(pprove)
const GROUP = { customers: 'masters', vehicles: 'masters', drivers: 'masters', routes: 'masters', transporters: 'masters' };
const ROLE_PERMS = {
  ADMIN: { '*': 'cruda' },
  MANAGER: { '*': 'cruda', users: 'r' },
  DISPATCHER: { bookings: 'crud', trips: 'cru', masters: 'cru', costs: 'cru', billing: 'r', reports: 'r', users: '' },
  ACCOUNTS: { bookings: 'r', trips: 'r', masters: 'r', costs: 'cruda', billing: 'crud', reports: 'r', users: '' },
  VIEWER: { '*': 'r', users: '' },
};
const LETTER = { create: 'c', read: 'r', update: 'u', delete: 'd', approve: 'a' };
export function can(req, module, action) {
  if (req.user.is_super_admin) return true;
  const perms = ROLE_PERMS[req.user.role] || {};
  const m = GROUP[module] || module;
  const letters = perms[m] ?? perms['*'] ?? '';
  return letters.includes(LETTER[action]);
}
export const requirePerm = (module, action) => (req, _res, next) => (can(req, module, action) ? next() : next(forbidden(`Your role (${req.user.role}) cannot ${action} ${module}`)));

export const authenticate = wrap(async (req, _res, next) => {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) throw new HttpError(401, 'Authentication required');
  let p;
  try { p = jwt.verify(h.slice(7), config.jwtSecret); } catch { throw new HttpError(401, 'Session expired, please sign in again'); }
  const u = await one(null, 'SELECT * FROM users WHERE id=$1', [p.uid]);
  if (!u || !u.is_active || u.token_version !== p.tv) throw new HttpError(401, 'Session no longer valid');
  let companyId = u.company_id;
  const hdr = req.headers['x-company-id'];
  if (hdr && u.is_super_admin && Number(hdr) !== companyId) {
    const co = await one(null, 'SELECT id FROM companies WHERE id=$1 AND is_active', [Number(hdr)]);
    if (!co) throw new HttpError(400, 'Unknown company');
    companyId = co.id;
  }
  req.user = { id: u.id, username: u.username, full_name: u.full_name, role: u.role, company_id: u.company_id, is_super_admin: u.is_super_admin };
  req.companyId = companyId; // the ONLY company id used for data access; never read from the request body
  next();
});
