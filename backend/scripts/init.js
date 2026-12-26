// Creates your own company and its first admin login in an EMPTY database (no demo data).
// Run:  npm run init
import readline from 'node:readline/promises';
import { pool, withTx } from '../src/db.js';
import { createCompany } from '../src/lib/bootstrap.js';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const lines = rl[Symbol.asyncIterator]();   // reads typed or pasted lines one at a time
const ask = async (label, def) => { process.stdout.write(def ? `${label} [${def}]: ` : `${label}: `); const n = await lines.next(); const v = (n.value || '').trim(); return v || def || ''; };
try {
  const existing = (await pool.query('SELECT code, name FROM companies ORDER BY id')).rows;
  if (existing.length) console.log('Companies already in this database: ' + existing.map((c) => `${c.name} (${c.code})`).join(', ') + '\nAnother one will be added.\n');
  console.log('Set up your company and the first administrator login.\n');
  const name = await ask('Company name'); if (!name) throw new Error('Company name is required');
  const guess = name.replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).map((w) => w[0]).join('').toUpperCase().slice(0, 4) || 'TMS';
  const prefix = (await ask('Short code for invoice numbers (2-5 letters)', guess)).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  const phone = await ask('Phone (optional)'); const address = await ask('Address (optional)');
  const tax = Number(await ask('Default invoice tax % (0 if none)', '0')) || 0;
  const fullName = await ask('Administrator full name'); const username = await ask('Administrator username (letters/digits, e.g. admin)', 'admin');
  const password = await ask('Administrator password (at least 8 characters)');
  await withTx((c) => createCompany(c, { company: { code: prefix, name, doc_prefix: prefix, phone: phone || null, address: address || null, tax_rate: tax }, admin: { username, full_name: fullName || username, password } }));
  console.log(`\nDone. Company "${name}" is ready. Log in with username "${username}" and the password you just typed.`);
} catch (e) {
  console.error('\nCould not create the company: ' + (e.message || e)); process.exitCode = 1;
} finally { rl.close(); await pool.end(); }
