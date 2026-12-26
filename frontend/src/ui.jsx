import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { api } from './api.js';

export const Btn = ({ primary, danger, className = '', ...p }) => <button {...p} className={`btn ${primary ? 'btn-primary' : ''} ${danger ? 'btn-danger' : ''} ${className}`} />;
const COLORS = { DRAFT: 'slate', CONFIRMED: 'blue', ASSIGNED: 'indigo', DISPATCHED: 'amber', IN_TRANSIT: 'amber', DELIVERED: 'green', INVOICED: 'purple', CLOSED: 'slate', CANCELLED: 'red', AVAILABLE: 'green', ON_TRIP: 'amber', MAINTENANCE: 'red', INACTIVE: 'slate', PENDING: 'amber', APPROVED: 'green', REJECTED: 'red', POSTED: 'green', VOID: 'red', OWN: 'blue', RENTED: 'purple', LATE: 'red' };
export const Badge = ({ v }) => { const c = COLORS[v] || 'slate'; return v ? <span className={`px-2 py-0.5 rounded-full text-xs font-medium bg-${c}-100 text-${c}-800`}>{String(v).replace('_', ' ')}</span> : null; };
export const Err = ({ e }) => (e ? <div className="rounded-md bg-red-50 border border-red-200 text-red-800 text-sm px-3 py-2 mb-3 whitespace-pre-wrap">{e}</div> : null);
export function Modal({ title, onClose, children, wide }) {
  return (<div className="fixed inset-0 z-40 bg-black/40 flex items-start justify-center overflow-auto p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
    <div className={`card w-full ${wide ? 'max-w-4xl' : 'max-w-xl'} mt-8`}><div className="flex items-center justify-between px-4 py-3 border-b"><h3 className="font-semibold">{title}</h3><button onClick={onClose} aria-label="Close"><X size={18} /></button></div><div className="p-4">{children}</div></div></div>);
}
export const Page = ({ title, actions, children }) => (<div className="p-4 md:p-6 max-w-[1400px] mx-auto"><div className="flex flex-wrap items-center justify-between gap-2 mb-4"><h1 className="text-xl font-semibold">{title}</h1><div className="flex gap-2 flex-wrap">{actions}</div></div>{children}</div>);
export function DataTable({ columns, rows, onRowClick, empty = 'No records' }) {
  const cell = (c, r) => (c.render ? c.render(r) : r[c.key]);
  const act = columns.filter((c) => c.key === '_actions' || c.key === '_a'); const body = columns.filter((c) => !act.includes(c) && c.label);
  const [head, ...rest] = body;
  return (<>
    {/* Phones: one card per row */}
    <div className="md:hidden space-y-2">
      {rows.length === 0 && <div className="card text-center text-slate-400 py-8">{empty}</div>}
      {rows.map((r, i) => (<div key={r.id ?? i} className={`card p-3 ${onRowClick ? 'active:bg-slate-50' : ''}`} onClick={() => onRowClick?.(r)}>
        <div className="font-semibold text-slate-800">{head && cell(head, r)}</div>
        <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">{rest.map((c) => { const v = cell(c, r); return (v === null || v === undefined || v === '') ? null : <div key={c.key} className="contents"><dt className="text-slate-400">{c.label}</dt><dd className="text-right tabular-nums break-words">{v}</dd></div>; })}</dl>
        {act.length > 0 && <div className="mt-2 pt-2 border-t border-slate-100 flex gap-4 text-sm">{act.map((c) => <span key={c.key}>{cell(c, r)}</span>)}</div>}
      </div>))}
    </div>
    <div className="hidden md:block card overflow-x-auto"><table className="w-full"><thead><tr>{columns.map((c) => <th key={c.key} className={c.right ? 'text-right' : ''}>{c.label}</th>)}</tr></thead>
      <tbody>{rows.length === 0 && <tr><td colSpan={columns.length} className="text-center text-slate-400 py-8">{empty}</td></tr>}
        {rows.map((r, i) => (<tr key={r.id ?? i} className={onRowClick ? 'cursor-pointer hover:bg-slate-50' : ''} onClick={() => onRowClick?.(r)}>{columns.map((c) => <td key={c.key} className={c.right ? 'text-right tabular-nums' : ''}>{cell(c, r)}</td>)}</tr>))}</tbody></table></div>
  </>);
}
export function useFetch(path, deps = []) {
  const [state, set] = useState({ data: null, error: '', loading: true });
  const load = () => { set((s) => ({ ...s, loading: true })); return api(path).then((d) => set({ data: d, error: '', loading: false })).catch((e) => set({ data: null, error: e.message, loading: false })); };
  useEffect(() => { if (path) load(); }, [path, ...deps]); // eslint-disable-line
  return { ...state, reload: load };
}
/** Select whose options come from an API list. */
export function FkSelect({ url, label = (r) => r.name, value, onChange, filter, placeholder = '— select —' }) {
  const { data } = useFetch(`${url}${url.includes('?') ? '&' : '?'}limit=1000`);
  const rows = (data?.rows || []).filter(filter || (() => true));
  return (<select className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}><option value="">{placeholder}</option>{rows.map((r) => <option key={r.id} value={r.id}>{label(r)}</option>)}</select>);
}
/** Generic form. field: {name,label,type: text|number|date|datetime|select|fk|bool|textarea, options, url, optLabel, req, hint, filter} */
export function Form({ fields, value, onChange, cols = 2 }) {
  const set = (k, v) => onChange({ ...value, [k]: v });
  return (<div className={`grid gap-3 ${cols === 2 ? 'sm:grid-cols-2' : ''}`}>{fields.filter((f) => !f.hide?.(value)).map((f) => (
    <label key={f.name} className={`block ${f.type === 'textarea' || f.full ? 'sm:col-span-2' : ''}`}><span className="block text-xs font-medium text-slate-600 mb-1">{f.label}{f.req && <span className="text-red-600"> *</span>}</span>
      {f.type === 'select' ? <select className="input" value={value[f.name] ?? ''} onChange={(e) => set(f.name, e.target.value)}><option value="">—</option>{f.options.map((o) => <option key={o.v ?? o} value={o.v ?? o}>{o.l ?? o}</option>)}</select>
        : f.type === 'fk' ? <FkSelect url={f.url} label={f.optLabel} filter={f.filter} value={value[f.name]} onChange={(v) => set(f.name, v)} />
        : f.type === 'bool' ? <input type="checkbox" className="h-4 w-4" checked={!!value[f.name]} onChange={(e) => set(f.name, e.target.checked)} />
        : f.type === 'textarea' ? <textarea className="input" rows={2} value={value[f.name] ?? ''} onChange={(e) => set(f.name, e.target.value)} />
        : <input className="input" type={f.type === 'datetime' ? 'datetime-local' : f.type || 'text'} step={f.type === 'number' ? 'any' : undefined} value={value[f.name] ?? ''} onChange={(e) => set(f.name, e.target.value)} />}
      {f.hint && <span className="text-xs text-slate-400">{f.hint}</span>}</label>))}</div>);
}
export const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined));
export const toIso = (v) => (v ? new Date(v).toISOString() : undefined);

/** Config-driven list + create/edit page for master data. */
import { IS_MOBILE_APP } from './mobileApp.js';
export function CrudPage({ title, endpoint, columns, fields, defaults = {}, canWrite = true, filters, noDelete }) {
  const [q, setQ] = useState(''); const [extra, setExtra] = useState({});
  const qs = new URLSearchParams({ limit: 500, ...(q ? { q } : {}), ...extra }).toString();
  const { data, error, reload } = useFetch(`${endpoint}?${qs}`, []);
  const [edit, setEdit] = useState(null); const [err, setErr] = useState(''); const [rowErr, setRowErr] = useState(''); const [ok, setOk] = useState('');
  const save = async () => { try { setErr(''); const body = clean(edit); const { id } = edit; if (id) await api(`${endpoint}/${id}`, { method: 'PUT', body }); else await api(endpoint, { method: 'POST', body }); setEdit(null); reload(); } catch (e) { setErr(e.message); } };
  const nameOf = (r) => r.name || r.reg_no || r.route_name || r.code || 'this record';
  const delRow = async (r) => { if (!window.confirm(`Delete "${nameOf(r)}"?`)) return; setRowErr(''); setOk(''); try { await api(`${endpoint}/${r.id}`, { method: 'DELETE' }); setOk(`"${nameOf(r)}" deleted`); reload(); } catch (e) { setRowErr(e.message); } };
  const actions = canWrite ? [{ key: '_actions', label: 'Actions', render: (r) => (<span className="flex gap-3 whitespace-nowrap"><button className="text-brand-700 hover:underline text-sm" onClick={(e) => { e.stopPropagation(); setErr(''); setEdit({ ...r }); }}>Edit</button>{!noDelete && !IS_MOBILE_APP && !r.is_walkin_default && <button className="text-red-700 hover:underline text-sm" onClick={(e) => { e.stopPropagation(); delRow(r); }}>Delete</button>}</span>) }] : [];
  const del = async () => { if (!window.confirm('Delete this record?')) return; try { await api(`${endpoint}/${edit.id}`, { method: 'DELETE' }); setEdit(null); reload(); } catch (e) { setErr(e.message); } };
  return (<Page title={title} actions={<>{filters?.(extra, setExtra)}<input className="input w-52" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />{canWrite && <Btn primary onClick={() => { setErr(''); setEdit({ ...defaults }); }}>+ New</Btn>}</>}>
    <Err e={error || rowErr} />{ok && <div className="mb-2 rounded bg-green-50 border border-green-200 text-green-800 text-sm px-3 py-2">{ok}</div>}<DataTable columns={[...columns.filter((c) => c.key !== 'chg' && c.key !== 'ledger'), ...columns.filter((c) => c.key === 'ledger' || c.key === 'chg'), ...actions]} rows={data?.rows || []} onRowClick={canWrite ? (r) => { setErr(''); setEdit({ ...r }); } : undefined} />
    {edit && <Modal title={`${edit.id ? 'Edit' : 'New'} ${title.replace(/s$/, '')}`} onClose={() => setEdit(null)} wide><Err e={err} /><Form fields={fields} value={edit} onChange={setEdit} />
      <div className="flex justify-between mt-4"><div>{edit.id && <Btn danger onClick={del}>Delete</Btn>}</div><div className="flex gap-2"><Btn onClick={() => setEdit(null)}>Cancel</Btn><Btn primary onClick={save}>Save</Btn></div></div></Modal>}</Page>);
}
