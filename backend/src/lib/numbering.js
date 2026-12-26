import { one } from '../db.js';
const PREFIX = { booking: 'BK', trip: 'TRP', invoice: 'INV', credit_note: 'CN', receipt: 'RCT', bill: 'TB', payment: 'TPY' };

/** Company-wide, per-year document numbers; the UPSERT row-locks so concurrent requests never collide. */
export async function nextNo(c, companyId, docType, date = new Date()) {
  const year = String(new Date(date).getFullYear());
  const row = await one(c, `INSERT INTO doc_sequences (company_id, doc_type, period, last_no) VALUES ($1,$2,$3,1)
     ON CONFLICT (company_id, doc_type, period) DO UPDATE SET last_no = doc_sequences.last_no + 1 RETURNING last_no`, [companyId, docType, year]);
  const co = await one(c, 'SELECT doc_prefix FROM companies WHERE id=$1', [companyId]);
  return `${co.doc_prefix}-${PREFIX[docType] || docType}-${year.slice(2)}-${String(row.last_no).padStart(5, '0')}`;
}
/** Next free code like CUS-0004. Skips codes already taken (e.g. entered by hand or loaded as sample data), so it never collides. */
export async function nextCode(c, companyId, prefix, table, col = 'code') {
  for (let tries = 0; tries < 1000; tries++) {
    const row = await one(c, `INSERT INTO doc_sequences (company_id, doc_type, period, last_no) VALUES ($1,$2,'',1)
       ON CONFLICT (company_id, doc_type, period) DO UPDATE SET last_no = doc_sequences.last_no + 1 RETURNING last_no`, [companyId, 'CODE_' + prefix]);
    const code = `${prefix}-${String(row.last_no).padStart(4, '0')}`;
    if (!table || !(await one(c, `SELECT 1 FROM ${table} WHERE company_id=$1 AND ${col}=$2`, [companyId, code]))) return code;
  }
  throw new Error('Could not find a free code for ' + prefix);
}
