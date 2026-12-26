// Declarative CRUD router: validated, company-scoped, branch-aware, audited. Used for all master-data screens.
import { Router } from 'express';
import { many, one, q, withTx } from '../db.js';
import { requirePerm } from '../middleware/auth.js';
import { wrap, bad, notFound, num } from './http.js';
import { audit } from './audit.js';
import { nextCode } from './numbering.js';

export const F = {
  str: (o = {}) => ({ t: 'str', ...o }),
  num: (o = {}) => ({ t: 'num', ...o }),
  int: (o = {}) => ({ t: 'int', ...o }),
  bool: (o = {}) => ({ t: 'bool', ...o }),
  date: (o = {}) => ({ t: 'date', ...o }),
  ts: (o = {}) => ({ t: 'ts', ...o }),
  enum: (vals, o = {}) => ({ t: 'enum', vals, ...o }),
  fk: (table, o = {}) => ({ t: 'fk', table, ...o }),
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function parseBody(c, companyId, fields, body, { partial = false, only = null } = {}) {
  const out = {}; const errs = {};
  for (const [k, spec] of Object.entries(fields)) {
    if (only && !only.includes(k)) continue;
    let v = body?.[k];
    if (v === '' || v === undefined) v = undefined;
    if (v === undefined) {
      if (!partial && spec.req && spec.default === undefined) errs[k] = 'Required';
      else if (!partial && spec.default !== undefined) out[k] = spec.default;
      continue;
    }
    if (v === null) { if (spec.req) errs[k] = 'Required'; else out[k] = null; continue; }
    switch (spec.t) {
      case 'str': { v = String(v).trim(); if (spec.upper) v = v.toUpperCase(); if (v.length > (spec.max || 500)) errs[k] = 'Too long'; else if (spec.req && !v) errs[k] = 'Required'; else out[k] = v; break; }
      case 'num': { const n = Number(v); if (!Number.isFinite(n)) errs[k] = 'Must be a number'; else if (spec.min !== undefined && n < spec.min) errs[k] = `Must be ≥ ${spec.min}`; else if (spec.max !== undefined && n > spec.max) errs[k] = `Must be ≤ ${spec.max}`; else out[k] = n; break; }
      case 'int': { const n = Number(v); if (!Number.isInteger(n)) errs[k] = 'Must be a whole number'; else if (spec.min !== undefined && n < spec.min) errs[k] = `Must be ≥ ${spec.min}`; else out[k] = n; break; }
      case 'bool': out[k] = v === true || v === 'true' || v === 1 || v === '1'; break;
      case 'date': { const s = String(v).slice(0, 10); if (!DATE_RE.test(s) || Number.isNaN(Date.parse(s))) errs[k] = 'Invalid date (YYYY-MM-DD)'; else out[k] = s; break; }
      case 'ts': { if (Number.isNaN(Date.parse(v))) errs[k] = 'Invalid date/time'; else out[k] = new Date(v).toISOString(); break; }
      case 'enum': { const s = spec.upper === false ? String(v) : String(v).toUpperCase(); if (!spec.vals.includes(s)) errs[k] = `Must be one of: ${spec.vals.join(', ')}`; else out[k] = s; break; }
      case 'fk': {
        const id = Number(v);
        if (!Number.isInteger(id) || id <= 0) { errs[k] = 'Invalid reference'; break; }
        const row = await one(c, `SELECT id FROM ${spec.table} WHERE id=$1 AND company_id=$2`, [id, companyId]);
        if (!row) errs[k] = `Not found (${spec.table})`; else out[k] = id;
        break;
      }
      default: throw new Error('bad field type');
    }
  }
  if (Object.keys(errs).length) throw bad('Validation failed: ' + Object.entries(errs).map(([k, m]) => `${k} — ${m}`).join('; '), errs);
  return out;
}

export function crud(cfg) {
  const { table, module, fields } = cfg;
  const soft = cfg.soft !== false;
  const router = Router();
  const alias = 't';
  const visible = (req, params) => {
    let sql = ` WHERE ${alias}.company_id = $1`; params.push(req.companyId);
    if (soft) sql += ` AND NOT ${alias}.is_deleted`;
    if (req.branchId && cfg.branch === 'strict') { params.push(req.branchId); sql += ` AND ${alias}.branch_id = $${params.length}`; }
    if (req.branchId && cfg.branch === 'shared') { params.push(req.branchId); sql += ` AND (${alias}.branch_id IS NULL OR ${alias}.branch_id = $${params.length})`; }
    return sql;
  };
  const ctxOf = (req) => ({ companyId: req.companyId, userId: req.user.id, req });
  const load = async (c, req, id) => {
    const params = [];
    let sql = `SELECT ${alias}.* FROM ${table} ${alias}` + visible(req, params);
    params.push(Number(id)); sql += ` AND ${alias}.id = $${params.length}`;
    const row = await one(c, sql, params);
    if (!row) throw notFound(`${cfg.label || table} not found`);
    return row;
  };

  router.get('/', requirePerm(module, 'read'), wrap(async (req, res) => {
    const params = []; let sql = visible(req, params);
    for (const [k, spec] of Object.entries(fields)) {
      const v = req.query[k]; if (v === undefined || v === '') continue;
      if (spec.t === 'bool') { params.push(v === 'true'); } else params.push(spec.t === 'num' || spec.t === 'int' || spec.t === 'fk' ? Number(v) : v);
      sql += ` AND ${alias}.${k} = $${params.length}`;
    }
    if (cfg.filters) for (const [k, fn] of Object.entries(cfg.filters)) if (req.query[k] !== undefined && req.query[k] !== '') { params.push(req.query[k]); sql += ' AND ' + fn(`$${params.length}`, alias); }
    if (req.query.active === 'true' && fields.is_active) sql += ` AND ${alias}.is_active`;
    if (req.query.q && cfg.search?.length) { params.push('%' + String(req.query.q).trim() + '%'); sql += ` AND (${cfg.search.map((s) => `${alias}.${s}::text ILIKE $${params.length}`).join(' OR ')})`; }
    const limit = Math.min(Math.max(num(req.query.limit, 100), 1), 1000); const offset = Math.max(num(req.query.offset, 0), 0);
    const from = ` FROM ${table} ${alias} ${cfg.joins || ''}`;
    const total = (await one(null, `SELECT count(*)::int AS n${from}${sql}`, params)).n;
    const rows = await many(null, `SELECT ${alias}.*${cfg.select ? ', ' + cfg.select : ''}${from}${sql} ORDER BY ${cfg.order || alias + '.id DESC'} LIMIT ${limit} OFFSET ${offset}`, params);
    res.json({ rows, total });
  }));

  router.get('/:id', requirePerm(module, 'read'), wrap(async (req, res) => {
    const row = await load(null, req, req.params.id);
    res.json(cfg.detail ? await cfg.detail(null, ctxOf(req), row) : row);
  }));

  router.post('/', requirePerm(module, 'create'), wrap(async (req, res) => {
    const out = await withTx(async (c) => {
      const ctx = ctxOf(req);
      const data = await parseBody(c, req.companyId, fields, req.body);
      if (cfg.code && !data[cfg.code.col || 'code']) data[cfg.code.col || 'code'] = await nextCode(c, req.companyId, cfg.code.prefix, cfg.table, cfg.code.col || 'code');
      if (cfg.branch && req.branchId) data.branch_id = req.branchId;
      if (cfg.beforeCreate) await cfg.beforeCreate(c, ctx, data);
      const cols = Object.keys(data);
      const row = await one(c, `INSERT INTO ${table} (company_id${cols.length ? ', ' + cols.join(', ') : ''}) VALUES ($1${cols.map((_, i) => ', $' + (i + 2)).join('')}) RETURNING *`, [req.companyId, ...cols.map((k) => data[k])]);
      if (cfg.afterCreate) await cfg.afterCreate(c, ctx, row, data);
      await audit(c, req, 'CREATE', table, row.id, null, row);
      return row;
    });
    res.status(201).json(out);
  }));

  router.put('/:id', requirePerm(module, 'update'), wrap(async (req, res) => {
    const out = await withTx(async (c) => {
      const ctx = ctxOf(req);
      const before = await load(c, req, req.params.id);
      const data = await parseBody(c, req.companyId, fields, req.body, { partial: true, only: cfg.immutable ? Object.keys(fields).filter((k) => !cfg.immutable.includes(k)) : null });
      if (cfg.beforeUpdate) await cfg.beforeUpdate(c, ctx, data, before);
      const cols = Object.keys(data);
      if (!cols.length) return before;
      const row = await one(c, `UPDATE ${table} SET ${cols.map((k, i) => `${k}=$${i + 3}`).join(', ')} WHERE id=$1 AND company_id=$2 RETURNING *`, [before.id, req.companyId, ...cols.map((k) => data[k])]);
      if (cfg.afterUpdate) await cfg.afterUpdate(c, ctx, row, before);
      await audit(c, req, 'UPDATE', table, row.id, before, row);
      return row;
    });
    res.json(out);
  }));

  router.delete('/:id', requirePerm(module, 'delete'), wrap(async (req, res) => {
    await withTx(async (c) => {
      const before = await load(c, req, req.params.id);
      if (cfg.beforeDelete) await cfg.beforeDelete(c, ctxOf(req), before);
      if (soft) await q(c, `UPDATE ${table} SET is_deleted=true${fields.is_active ? ', is_active=false' : ''} WHERE id=$1 AND company_id=$2`, [before.id, req.companyId]);
      else await q(c, `DELETE FROM ${table} WHERE id=$1 AND company_id=$2`, [before.id, req.companyId]);
      await audit(c, req, 'DELETE', table, before.id, before, null);
    });
    res.json({ ok: true });
  }));

  return router;
}
