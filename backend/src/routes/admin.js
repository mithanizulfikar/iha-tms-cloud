import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { one, many, q, withTx } from '../db.js';
import { signToken, requirePerm, can } from '../middleware/auth.js';
import { wrap, bad, conflict, forbidden, notFound, HttpError } from '../lib/http.js';
import { audit } from '../lib/audit.js';
import { createUser, createCompany } from '../lib/bootstrap.js';
import { F, parseBody } from '../lib/crud.js';

export const publicRouter = Router();
export const router = Router();
const ROLES = ['ADMIN', 'MANAGER', 'DISPATCHER', 'ACCOUNTS', 'VIEWER'];

const limiter = rateLimit({ windowMs: 15 * 60 * 1000, max: process.env.NODE_ENV === 'test' ? 1000 : 30, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many login attempts. Try again later.' } });
publicRouter.post('/auth/login', limiter, wrap(async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) throw bad('Username and password are required');
  const u = await one(null, 'SELECT u.*, c.name AS company_name, c.is_active AS company_active FROM users u JOIN companies c ON c.id=u.company_id WHERE lower(u.username)=lower($1)', [String(username)]);
  const fail = new HttpError(401, 'Invalid username or password');
  if (!u || !u.is_active || !u.company_active) throw fail;
  if (u.locked_until && new Date(u.locked_until) > new Date()) throw new HttpError(423, 'Account temporarily locked after repeated failed logins. Try again in a few minutes.');
  if (!(await bcrypt.compare(String(password), u.password_hash))) {
    await q(null, `UPDATE users SET failed_logins = failed_logins + 1, locked_until = CASE WHEN failed_logins + 1 >= 5 THEN now() + interval '15 minutes' ELSE locked_until END WHERE id=$1`, [u.id]);
    throw fail;
  }
  await q(null, 'UPDATE users SET failed_logins=0, locked_until=NULL WHERE id=$1', [u.id]);
  res.json({ token: signToken(u), user: { id: u.id, username: u.username, full_name: u.full_name, role: u.role, is_super_admin: u.is_super_admin, company_id: u.company_id, company_name: u.company_name } });
}));

router.get('/auth/me', wrap(async (req, res) => {
  const co = await one(null, 'SELECT id, code, name, currency FROM companies WHERE id=$1', [req.companyId]);
  const perms = {};
  for (const m of ['bookings', 'trips', 'masters', 'costs', 'billing', 'reports', 'users']) perms[m] = Object.fromEntries(['create', 'read', 'update', 'delete', 'approve'].map((a) => [a, can(req, m === 'masters' ? 'customers' : m, a)]));
  res.json({ user: req.user, company: co, perms });
}));
router.post('/auth/change-password', wrap(async (req, res) => {
  const { current_password, new_password } = req.body || {};
  if (!new_password || new_password.length < 8) throw bad('New password must be at least 8 characters');
  const u = await one(null, 'SELECT * FROM users WHERE id=$1', [req.user.id]);
  if (!(await bcrypt.compare(String(current_password || ''), u.password_hash))) throw bad('Current password is incorrect');
  const upd = await one(null, 'UPDATE users SET password_hash=$2, token_version=token_version+1 WHERE id=$1 RETURNING id, token_version', [u.id, await bcrypt.hash(new_password, 10)]);
  res.json({ ok: true, token: signToken({ id: upd.id, token_version: upd.token_version }) });
}));

/* users — Admin only */
router.get('/users', requirePerm('users', 'read'), wrap(async (req, res) => res.json({ rows: await many(null, 'SELECT id, username, full_name, role, is_active FROM users WHERE company_id=$1 ORDER BY username', [req.companyId]) })));
router.post('/users', requirePerm('users', 'create'), wrap(async (req, res) => {
  if (!ROLES.includes(req.body.role)) throw bad('Role must be one of ' + ROLES.join(', '));
  if (!req.user.is_super_admin && req.body.role === 'ADMIN' && req.user.role !== 'ADMIN') throw forbidden();
  const u = await withTx(async (c) => { const r = await createUser(c, { company_id: req.companyId, username: req.body.username, full_name: req.body.full_name, password: req.body.password, role: req.body.role }); await audit(c, req, 'CREATE', 'users', r.id, null, r); return r; });
  res.status(201).json(u);
}));
router.put('/users/:id', requirePerm('users', 'update'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const u = await one(null, 'SELECT * FROM users WHERE id=$1 AND company_id=$2', [id, req.companyId]);
  if (!u) throw notFound('User not found');
  const sets = []; const p = [id];
  if (req.body.full_name) { p.push(String(req.body.full_name)); sets.push(`full_name=$${p.length}`); }
  if (req.body.role) { if (!ROLES.includes(req.body.role)) throw bad('Invalid role'); if (id === req.user.id && req.body.role !== u.role) throw conflict('You cannot change your own role'); p.push(req.body.role); sets.push(`role=$${p.length}`); }
  if (req.body.is_active !== undefined) { if (id === req.user.id && !req.body.is_active) throw conflict('You cannot deactivate yourself'); p.push(!!req.body.is_active); sets.push(`is_active=$${p.length}`); }
  if (req.body.password) { if (req.body.password.length < 8) throw bad('Password must be at least 8 characters'); p.push(await bcrypt.hash(req.body.password, 10)); sets.push(`password_hash=$${p.length}`, 'failed_logins=0', 'locked_until=NULL'); }
  if (sets.length) { sets.push('token_version=token_version+1'); await q(null, `UPDATE users SET ${sets.join(', ')} WHERE id=$1`, p); }
  await audit(null, req, 'UPDATE', 'users', id, { role: u.role, is_active: u.is_active }, { role: req.body.role, is_active: req.body.is_active, password_reset: !!req.body.password });
  res.json({ ok: true });
}));

/* company profile */
router.get('/company', wrap(async (req, res) => res.json(await one(null, 'SELECT id, code, name, address, phone, email, currency, doc_prefix, tax_rate, alloc_tractor_pct FROM companies WHERE id=$1', [req.companyId]))));
router.put('/company', requirePerm('users', 'update'), wrap(async (req, res) => {
  const d = await parseBody(null, req.companyId, { name: F.str({ max: 200 }), address: F.str({ max: 500 }), phone: F.str({ max: 40 }), email: F.str({ max: 120 }), tax_rate: F.num({ min: 0, max: 100 }), alloc_tractor_pct: F.num({ min: 0, max: 100 }) }, req.body, { partial: true });
  const cols = Object.keys(d);
  if (cols.length) await q(null, `UPDATE companies SET ${cols.map((k, i) => `${k}=$${i + 2}`).join(',')} WHERE id=$1`, [req.companyId, ...cols.map((k) => d[k])]);
  await audit(null, req, 'UPDATE', 'companies', req.companyId, null, d);
  res.json(await one(null, 'SELECT id, code, name, address, phone, email, currency, doc_prefix, tax_rate, alloc_tractor_pct FROM companies WHERE id=$1', [req.companyId]));
}));
router.get('/audit', requirePerm('users', 'update'), wrap(async (req, res) => res.json({ rows: await many(null, `SELECT a.*, u.username FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id WHERE a.company_id=$1 ORDER BY a.id DESC LIMIT 300`, [req.companyId]) })));

/* super admin: manage companies */
const sa = (req, _res, next) => (req.user.is_super_admin ? next() : next(forbidden('Super admin only')));
router.get('/companies', sa, wrap(async (_req, res) => res.json({ rows: await many(null, 'SELECT id, code, name, is_active FROM companies ORDER BY name') })));
router.post('/companies', sa, wrap(async (req, res) => {
  const b = req.body || {};
  if (!b.code || !b.name || !b.admin_username || !b.admin_password) throw bad('code, name, admin_username and admin_password are required');
  const out = await withTx(async (c) => createCompany(c, { company: { code: String(b.code).toUpperCase(), name: b.name, address: b.address, phone: b.phone, email: b.email, doc_prefix: b.doc_prefix, currency: b.currency },
    admin: { username: b.admin_username, full_name: b.admin_full_name || b.admin_username, password: b.admin_password } }));
  res.status(201).json({ company: out.company, admin: out.admin });
}));
