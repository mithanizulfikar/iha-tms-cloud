// One-time helper: creates the database user "iha" and the database "iha_tms" using the PostgreSQL admin ("postgres") login.
// Run:  npm run setup-db      (it asks for the postgres password you chose when installing PostgreSQL)
import readline from 'node:readline/promises';
import pg from 'pg';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const host = process.env.PGHOST || 'localhost'; const port = Number(process.env.PGPORT || 5432);
const adminUser = (await rl.question('PostgreSQL admin user [postgres]: ')).trim() || 'postgres';
const adminPass = process.env.PGADMINPASSWORD ?? (await rl.question(`Password for "${adminUser}" (the one you set when installing PostgreSQL): `));
rl.close();

const c = new pg.Client({ host, port, user: adminUser, password: adminPass, database: 'postgres' });
try {
  await c.connect();
  const role = await c.query("SELECT 1 FROM pg_roles WHERE rolname='iha'");
  if (!role.rowCount) { await c.query("CREATE USER iha WITH PASSWORD 'iha' SUPERUSER"); console.log('Created user "iha".'); } else console.log('User "iha" already exists.');
  const db = await c.query("SELECT 1 FROM pg_database WHERE datname='iha_tms'");
  if (!db.rowCount) { await c.query('CREATE DATABASE iha_tms OWNER iha'); console.log('Created database "iha_tms".'); } else console.log('Database "iha_tms" already exists.');
  console.log('Database ready.');
} catch (e) {
  console.error('\nCould not set up the database: ' + e.message);
  if (e.code === '28P01') console.error('The password is wrong. Use the password you chose when you installed PostgreSQL.');
  if (e.code === 'ECONNREFUSED') console.error('PostgreSQL is not running. Start the "postgresql" service (Services app), then try again.');
  process.exitCode = 1;
} finally { await c.end().catch(() => {}); }
