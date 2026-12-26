export class HttpError extends Error {
  constructor(status, message, details) { super(message); this.status = status; this.details = details; }
}
export const bad = (m, d) => new HttpError(400, m, d);
export const forbidden = (m = 'Not allowed') => new HttpError(403, m);
export const notFound = (m = 'Not found') => new HttpError(404, m);
export const conflict = (m, d) => new HttpError(409, m, d);
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const num = (v, d = 0) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));
export const isoDate = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
export const today = () => new Date().toISOString().slice(0, 10);

/** Map low-level Postgres errors to friendly HTTP errors. */
export function mapPgError(e) {
  if (!e || !e.code) return null;
  switch (e.code) {
    case '23P01': return conflict('Overlapping assignment: the vehicle, trailer or driver is already booked for this period', { constraint: e.constraint });
    case '23505': {
      const m = /Key \((.*?)\)=\((.*?)\)/.exec(e.detail || '');
      const fields = m ? m[1].split(',').map((x) => x.trim()).filter((x) => x !== 'company_id').join(', ').replace(/_/g, ' ') : '';
      const val = m ? m[2].split(',').slice(m[1].split(',').length > 1 && m[1].includes('company_id') ? 1 : 0).join(',').trim() : '';
      return conflict(fields ? `This ${fields} already exists${val ? ` (${val})` : ''}. Use a different one.` : 'Duplicate value: ' + (e.detail || e.constraint || 'unique constraint'), { constraint: e.constraint });
    }
    case '23503': return bad('Referenced record does not exist or is still in use', { constraint: e.constraint });
    case '23514': return bad('Value rejected by a database rule: ' + (e.constraint || e.message), { constraint: e.constraint });
    case '23502': return bad('Missing required value: ' + (e.column || ''), { column: e.column });
    case '22P02': case '22007': case '22003': return bad('Invalid value supplied');
    case 'P0001': return bad(e.message);
    default: return null;
  }
}
