import { one } from '../db.js';
import { r2 } from './http.js';

// Customer balance = opening + invoices - credit notes - receipts (what the customer owes us)
export const customerBalanceSql = (a = 't') => `(${a}.opening_balance
  + COALESCE((SELECT sum(CASE WHEN i.doc_type='INVOICE' THEN i.total ELSE -i.total END) FROM invoices i WHERE i.customer_id=${a}.id AND i.status='POSTED'),0)
  - COALESCE((SELECT sum(r.amount) FROM receipts r WHERE r.customer_id=${a}.id AND r.status='POSTED'),0))`;
// Transporter balance = opening + bills - payments/advances (what we owe them)
export const transporterBalanceSql = (a = 't') => `(${a}.opening_balance
  + COALESCE((SELECT sum(b.payable) FROM transporter_bills b WHERE b.transporter_id=${a}.id AND b.status='OPEN'),0)
  - COALESCE((SELECT sum(p.amount) FROM transporter_payments p WHERE p.transporter_id=${a}.id AND NOT p.is_void),0))`;

export async function customerBalance(c, companyId, id) {
  const r = await one(c, `SELECT ${customerBalanceSql('t')} AS bal FROM customers t WHERE t.id=$1 AND t.company_id=$2`, [id, companyId]);
  return r2(r?.bal || 0);
}
