import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, money, openFile } from '../api.js';
import { Btn, Err, Page } from '../ui.jsx';

const NAMES = { 'customer-aging': 'Customer aging (overdue)', 'customer-ledger': 'Customer ledger', 'trip-profit': 'Trip-wise profit', 'vehicle-profit': 'Vehicle-wise profit', 'vehicle-monthly': 'Vehicle monthly', 'route-profit': 'Route-wise profit', 'customer-profit': 'Customer-wise profit', 'driver-performance': 'Driver performance', 'own-vs-rented': 'Own vs rented', 'daily-trips': 'Daily trips', 'pending-deliveries': 'Pending deliveries', 'booking-register': 'Booking register', 'sales-register': 'Sales register', 'expense-register': 'Expense register', 'detention-register': 'Detention register', fuel: 'Fuel consumption', receivables: 'Customer outstanding', payables: 'Transporter payables' };
const iso = (d) => d.toISOString().slice(0, 10);

export default function Reports() {
  const [sp] = useSearchParams();
  const [names, setNames] = useState([]); const [name, setName] = useState(sp.get('report') || 'trip-profit');
  const [from, setFrom] = useState(iso(new Date(Date.now() - (sp.get('report') === 'customer-ledger' ? 365 : 30) * 864e5))); const [to, setTo] = useState(iso(new Date()));
  const [cust, setCust] = useState(sp.get('customer') || ''); const [customers, setCustomers] = useState([]);
  const [t, setT] = useState(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { api('/reports').then(setNames).catch((e) => setErr(e.message)); api('/customers?limit=1000').then((r) => setCustomers(r.rows)).catch(() => {}); }, []);
  const qs = `from=${from}&to=${to}${name === 'customer-ledger' ? '&customer_id=' + cust : ''}`;
  const run = async () => { setBusy(true); setErr(''); try { setT(await api(`/reports/${name}?${qs}`)); } catch (e) { setErr(e.message); setT(null); } finally { setBusy(false); } };
  useEffect(() => { if (name !== 'customer-ledger' || cust) run(); else setT(null); }, [name, cust]); // eslint-disable-line
  const fmt = (c, v) => (v == null || v === '' ? '' : c.type === 'money' ? money(v) : c.type === 'num' ? Number(v).toLocaleString() : v);
  return (<Page title="Reports" actions={<>
    <select className="input w-56" value={name} onChange={(e) => setName(e.target.value)}>{names.map((n) => <option key={n} value={n}>{NAMES[n] || n}</option>)}</select>
    {name === 'customer-ledger' && <select className="input w-56" value={cust} onChange={(e) => setCust(e.target.value)}><option value="">Choose customer…</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
    <input type="date" className="input w-40" value={from} onChange={(e) => setFrom(e.target.value)} /><input type="date" className="input w-40" value={to} onChange={(e) => setTo(e.target.value)} />
    <Btn primary onClick={run} disabled={busy}>{busy ? 'Loading…' : 'Run'}</Btn><Btn onClick={() => openFile(`/reports/${name}?${qs}&format=xlsx`, `${name}.xlsx`).catch((e) => setErr(e.message))}>Excel</Btn><Btn onClick={() => openFile(`/reports/${name}?${qs}&format=pdf`, `${name}.pdf`, true).catch((e) => setErr(e.message))}>PDF</Btn></>}>
    <Err e={err} />
    {t && <div className="card overflow-x-auto"><div className="px-3 py-2 border-b"><b>{t.title}</b><span className="text-sm text-slate-500 ml-2">{t.subtitle}</span></div>
      <table className="w-full"><thead><tr>{t.columns.map((c) => <th key={c.key} className={c.type !== 'text' ? 'text-right' : ''}>{c.label}</th>)}</tr></thead>
        <tbody>{t.rows.length === 0 && <tr><td colSpan={t.columns.length} className="text-center text-slate-400 py-8">No data for this period</td></tr>}
          {t.rows.map((r, i) => <tr key={i}>{t.columns.map((c) => <td key={c.key} className={c.type !== 'text' ? 'text-right tabular-nums' : ''}>{fmt(c, r[c.key])}</td>)}</tr>)}
          {t.totals && <tr className="font-semibold bg-slate-50">{t.columns.map((c, i) => <td key={c.key} className={c.type !== 'text' ? 'text-right tabular-nums' : ''}>{i === 0 ? 'TOTAL' : fmt(c, t.totals[c.key])}</td>)}</tr>}</tbody></table></div>}</Page>);
}
