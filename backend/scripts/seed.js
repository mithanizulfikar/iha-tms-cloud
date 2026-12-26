// Demo data. All rates / balances below are SAMPLE values stored as ordinary editable records.
import { pool, withTx } from '../src/db.js';
import { migrate } from './migrate.js';
import { createCompany } from '../src/lib/bootstrap.js';
import { createUser } from '../src/lib/bootstrap.js';

await migrate();
const exists = await pool.query("SELECT 1 FROM companies WHERE code='DEMO'");
if (exists.rowCount) { console.log('Demo company already exists - nothing to do.'); await pool.end(); process.exit(0); }
await withTx(async (c) => {
  const { company } = await createCompany(c, { company: { code: 'DEMO', name: 'Demo Transport Co.', doc_prefix: 'DTC', address: 'Karachi' }, admin: { username: 'admin', full_name: 'Demo Admin', password: 'Admin@12345' } });
  for (const [u, n, r] of [['dispatcher', 'Demo Dispatcher', 'DISPATCHER'], ['accounts', 'Demo Accountant', 'ACCOUNTS'], ['manager', 'Demo Manager', 'MANAGER']]) await createUser(c, { company_id: company.id, username: u, full_name: n, role: r, password: 'Demo@12345' });
  const id = company.id; const one = async (sql, p) => (await c.query(sql, p)).rows[0].id;
  const cu = await one(`INSERT INTO customers (company_id, code, name, customer_type, credit_limit, payment_terms_days, phone) VALUES ($1,'CUS-0001','Sample Exporter Ltd','CREDIT',1000000,30,'021-0000000') RETURNING id`, [id]);
  await c.query(`INSERT INTO customers (company_id, code, name, customer_type, credit_limit, payment_terms_days) VALUES ($1,'CUS-0002','Sample Garments','CREDIT',500000,15)`, [id]);
  await c.query(`INSERT INTO transporters (company_id, code, name, phone) VALUES ($1,'TRN-0001','Sample Rented Fleet','0300-0000000')`, [id]);
  for (const [i, n] of ['Driver A', 'Driver B', 'Driver C'].entries()) await c.query(`INSERT INTO drivers (company_id, code, name, licence_no, licence_expiry) VALUES ($1,$2,$3,$4,'2030-12-31')`, [id, `DRV-000${i + 1}`, n, `LIC-${i + 1}`]);
  for (const [i, r] of ['TMS-001', 'TMS-002', 'TMS-003'].entries()) await c.query(`INSERT INTO vehicles (company_id, code, reg_no, vehicle_class, odometer, insurance_expiry, fitness_expiry) VALUES ($1,$2,$3,'TRACTOR_HEAD',$4,'2030-01-01','2030-01-01')`, [id, `VEH-000${i + 1}`, r, 10000 * (i + 1)]);
  for (const [i, [r, s]] of [['TRL-020', '20FT'], ['TRL-040', '40FT'], ['TRL-041', '40FT']].entries()) await c.query(`INSERT INTO vehicles (company_id, code, reg_no, vehicle_class, trailer_size) VALUES ($1,$2,$3,'TRAILER',$4)`, [id, `VEH-001${i}`, r, s]);
  const r1 = await one(`INSERT INTO routes (company_id, code, name, origin, destination, distance_km, est_hours, category) VALUES ($1,'RTE-0001','Port Qasim to Landhi','Port Qasim','Landhi Industrial Zone',35,4,'LOCAL') RETURNING id`, [id]);
  const r2 = await one(`INSERT INTO routes (company_id, code, name, origin, destination, distance_km, est_hours, category) VALUES ($1,'RTE-0002','Karachi to Hyderabad','Karachi','Hyderabad',165,5,'INTERCITY') RETURNING id`, [id]);
  for (const [rt, size, rate] of [[r1, '20FT', 12000], [r1, '40FT', 18000], [r2, '20FT', 40000], [r2, '40FT', 60000]]) await c.query(`INSERT INTO route_rates (company_id, route_id, container_size, freight_rate, effective_from) VALUES ($1,$2,$3,$4,'2026-01-01')`, [id, rt, size, rate]);
  await c.query(`INSERT INTO detention_rules (company_id, direction, free_hours, rate, rate_unit, effective_from) VALUES ($1,'INCOME',24,5000,'DAY','2026-01-01')`, [id]);
  void cu;
});
console.log('Demo company created.  Login: admin / Admin@12345  (also dispatcher, accounts, manager / Demo@12345)');
await pool.end();
