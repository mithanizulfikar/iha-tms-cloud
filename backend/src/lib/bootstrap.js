import bcrypt from 'bcryptjs';
import { one, q } from '../db.js';
import { bad } from './http.js';

export async function createUser(c, u) {
  if (!u.password || u.password.length < 8) throw bad('Password must be at least 8 characters');
  if (!u.username || !/^[A-Za-z0-9._-]{3,40}$/.test(u.username)) throw bad('Username must be 3-40 letters, digits, dot, dash or underscore');
  return one(c, `INSERT INTO users (company_id, username, full_name, password_hash, role, is_super_admin) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, username, full_name, role, company_id`,
    [u.company_id, u.username, u.full_name, await bcrypt.hash(u.password, 10), u.role || 'DISPATCHER', !!u.is_super_admin]);
}
/** New company = company row + default walk-in cash customer + first admin user. */
export async function createCompany(c, { company, admin }) {
  const co = await one(c, `INSERT INTO companies (code, name, address, phone, email, currency, doc_prefix, tax_rate) VALUES ($1,$2,$3,$4,$5,COALESCE($6,'PKR'),COALESCE($7,'IHA'),COALESCE($8,0)) RETURNING *`,
    [company.code, company.name, company.address || null, company.phone || null, company.email || null, company.currency, company.doc_prefix, company.tax_rate]);
  await q(c, `INSERT INTO vehicle_types (company_id, code, name, kind) VALUES ($1,'TRACTOR_HEAD','Tractor head','POWERED'),($1,'TRUCK','Truck','POWERED'),($1,'TRAILER','Trailer','TRAILER'),($1,'CRANE','Crane','POWERED'),($1,'LIFTER','Lifter / forklift','POWERED')`, [co.id]);
  await q(c, `INSERT INTO customers (company_id, code, customer_type, name, is_walkin_default) VALUES ($1,'WALKIN','CASH','Walk-in Customer',true)`, [co.id]);
  const user = admin ? await createUser(c, { company_id: co.id, role: 'ADMIN', ...admin }) : null;
  return { company: co, admin: user };
}
