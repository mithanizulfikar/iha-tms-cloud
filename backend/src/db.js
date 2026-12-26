import pg from 'pg';
import { config } from './config.js';

// numeric -> JS number, int8 -> number, date -> 'YYYY-MM-DD' string (no timezone shifts)
pg.types.setTypeParser(1700, (v) => (v === null ? null : parseFloat(v)));
pg.types.setTypeParser(20, (v) => (v === null ? null : parseInt(v, 10)));
pg.types.setTypeParser(1082, (v) => v);

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 15 });

/** Run fn inside a transaction. fn receives a client; commit on success, rollback on throw. */
export async function withTx(fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
export const q = (c, sql, params = []) => (c || pool).query(sql, params);
export const one = async (c, sql, params = []) => (await q(c, sql, params)).rows[0] || null;
export const many = async (c, sql, params = []) => (await q(c, sql, params)).rows;
