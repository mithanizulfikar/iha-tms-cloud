import { useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { api, money, dt, openFile } from '../api.js';
import { Btn, Badge, Err, Modal, Page, DataTable, useFetch, Form, clean, toIso } from '../ui.jsx';
import { useMe } from '../App.jsx';

export default function Trips() {
  const nav = useNavigate(); const me = useMe(); const [f, setF] = useState({ q: '', status: '', active: '' });
  const { data, error, reload } = useFetch('/trips?' + new URLSearchParams(clean(f)), []);
  return (<Page title="Trips & Dispatch" actions={<><input className="input w-48" placeholder="Search…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
    <select className="input w-36" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">All status</option>{['ASSIGNED', 'DISPATCHED', 'IN_TRANSIT', 'DELIVERED', 'CLOSED', 'CANCELLED'].map((s) => <option key={s}>{s}</option>)}</select>
    <label className="text-sm flex items-center gap-1"><input type="checkbox" checked={!!f.active} onChange={(e) => setF({ ...f, active: e.target.checked ? 'true' : '' })} />Active only</label></>}>
    <p className="text-sm text-slate-500 mb-2">Create trips from a confirmed booking (Bookings → Assign).</p><Err e={error} />
    <DataTable onRowClick={(r) => nav('/trips/' + r.id)} rows={data?.rows || []} columns={[{ key: 'trip_no', label: 'Trip' }, { key: 'customer_name', label: 'Customer' }, { key: 'route_name', label: 'Route' }, { key: 'vehicle', label: 'Vehicle', render: (r) => [r.tractor_reg, r.trailer_reg].filter(Boolean).join(' + ') || r.rented_vehicle_no || '' },
      { key: 'driver_name', label: 'Driver' }, { key: 'ownership', label: 'Fleet', render: (r) => <Badge v={r.ownership} /> }, { key: 'planned_start', label: 'Planned start', render: (r) => dt(r.planned_start) }, { key: 'status', label: 'Status', render: (r) => <Badge v={r.status} /> },
      { key: '_a', label: 'Actions', render: (r) => (<span className="flex gap-3 whitespace-nowrap"><button className="text-brand-700 hover:underline text-sm" onClick={(e) => { e.stopPropagation(); nav('/trips/' + r.id); }}>Open</button>{r.status === 'ASSIGNED' && me.perms.trips.update && <button className="text-red-700 hover:underline text-sm" onClick={async (e) => { e.stopPropagation(); const reason = window.prompt(`Cancel trip ${r.trip_no}? Reason:`); if (!reason) return; try { await api(`/trips/${r.id}/cancel`, { method: 'POST', body: { reason } }); reload(); } catch (x) { window.alert(x.message); } }}>Cancel</button>}</span>) }]} /></Page>);
}

const EXP_CATS = ['DIESEL', 'DRIVER_ALLOWANCE', 'TOLL', 'PARKING', 'LABOUR', 'REPAIR', 'FOOD', 'ROAD', 'OTHER'];
const Row = ({ k, children }) => <div className="flex justify-between text-sm py-0.5"><span className="text-slate-500">{k}</span><span className="tabular-nums">{children}</span></div>;

export function TripDetail() {
  const { id } = useParams(); const me = useMe(); const nav = useNavigate();
  const { data: t, error, reload } = useFetch('/trips/' + id, [id]);
  const [err, setErr] = useState(''); const [modal, setModal] = useState(null); const [chk, setChk] = useState(null);
  if (error) return <Page title="Trip"><Err e={error} /></Page>;
  if (!t) return <Page title="Trip">Loading…</Page>;
  const P = me.perms; const live = !['CLOSED', 'CANCELLED'].includes(t.status);
  const run = async (path, body, after) => { try { setErr(''); await api(path, { method: 'POST', body }); setModal(null); await reload(); after?.(); } catch (e) { setErr(e.message); } };
  const ask = (msg, path, key = 'reason') => { const v = window.prompt(msg); if (v) run(path, { [key]: v }); };
  const checkClose = async () => { try { setChk(await api(`/trips/${id}/close-check`)); } catch (e) { setErr(e.message); } };
  const invoiced = t.invoices.some((i) => i.doc_type === 'INVOICE');
  const adv = t.advances.reduce((s, a) => s + a.amount, 0); const spent = t.expenses.filter((e) => e.payment_method === 'DRIVER_ADVANCE').reduce((s, e) => s + e.amount, 0);
  const bill = t.transporter_bill; const pr = t.profit;
  return (<Page title={`Trip ${t.trip_no}`} actions={<Link to="/trips" className="btn">← All trips</Link>}>
    <Err e={err} />
    <div className="card p-3 mb-4 flex flex-wrap items-center gap-3"><Badge v={t.status} /><Badge v={t.ownership} /><span className="text-sm">{t.customer_name} · {t.route_name} · Booking {t.booking_no}</span><div className="flex-1" />
      <div className="flex gap-2 flex-wrap">
        {t.status === 'ASSIGNED' && P.trips.update && <><Btn primary onClick={() => setModal('dispatch')}>Dispatch</Btn><Btn danger onClick={() => ask('Reason for cancelling this trip?', `/trips/${id}/cancel`)}>Cancel trip</Btn></>}
        {t.status === 'DISPATCHED' && P.trips.update && <Btn onClick={() => run(`/trips/${id}/in-transit`, {})}>Mark in transit</Btn>}
        {['DISPATCHED', 'IN_TRANSIT'].includes(t.status) && P.trips.update && <Btn primary onClick={() => setModal('deliver')}>Mark delivered</Btn>}
        {['DELIVERED', 'CLOSED'].includes(t.status) && P.billing.create && <Btn onClick={() => run(`/invoices/from-trip/${id}`, {}, () => {})}>Create invoice</Btn>}
        {t.status === 'DELIVERED' && P.trips.update && <><Btn onClick={checkClose}>Check close</Btn><Btn primary onClick={() => run(`/trips/${id}/close`, {})}>Close trip</Btn></>}</div></div>
    {chk && <div className={`card p-3 mb-4 text-sm ${chk.can_close ? 'bg-green-50' : 'bg-amber-50'}`}>{chk.can_close ? 'Ready to close.' : <><b>Before closing:</b><ul className="list-disc ml-5">{chk.blockers.map((b) => <li key={b}>{b}</li>)}</ul></>}</div>}
    <div className="grid lg:grid-cols-3 gap-4 mb-4">
      <div className="card p-3"><h3 className="font-medium mb-1">Trip</h3><Row k="Main vehicle">{t.tractor_reg || t.rented_vehicle_no || '-'}</Row><Row k="Trailer">{t.trailer_reg || '-'}</Row><Row k="Driver">{t.driver_name || '-'}</Row>{t.transporter_name && <Row k="Transporter">{t.transporter_name}</Row>}
        <Row k="Container">{t.container_no || '-'}</Row><Row k="Planned">{dt(t.planned_start)}</Row><Row k="Dispatched">{dt(t.dispatch_at)}</Row><Row k="Delivered">{dt(t.delivered_at)}</Row><Row k="Distance">{t.distance_km != null ? t.distance_km + ' km' : '-'}</Row>{t.override_reason && <div className="text-xs text-amber-700 mt-1">Override: {t.override_reason}</div>}</div>
      <div className="card p-3"><h3 className="font-medium mb-1">Billing</h3><Row k="Freight">{money(t.booking.freight_rate)}</Row><Row k="Booked charges">{money(t.booking.charges_total)}</Row>
        {t.invoices.map((i) => <Row key={i.id} k={<Link className="text-brand-700 underline" to="/invoices">{i.invoice_no}</Link>}>{money(i.total)} · received {money(i.received_amount)}</Row>)}{!invoiced && <div className="text-xs text-slate-400 mt-1">Not invoiced yet</div>}</div>
      <div className="card p-3"><h3 className="font-medium mb-1">Profit ({pr?.revenue_source === 'INVOICED' ? 'invoiced' : 'booked'})</h3>{pr ? <><Row k="Revenue">{money(pr.revenue)}</Row><Row k="Direct cost">{money(pr.direct_cost)}</Row><Row k="Gross profit">{money(pr.gross_profit)}</Row><Row k="Repairs">{money(pr.indirect_cost)}</Row>
        <div className="flex justify-between font-semibold pt-1 border-t mt-1"><span>Net profit</span><span className={pr.net_profit < 0 ? 'text-red-700' : 'text-green-700'}>{money(pr.net_profit)}</span></div></> : <div className="text-sm text-slate-400">n/a</div>}</div></div>

    <Section title="Expenses" action={live && P.costs.create && <Btn onClick={() => setModal({ kind: 'expense', v: { category: 'DIESEL', payment_method: 'CASH', expense_date: new Date().toISOString().slice(0, 10), vehicle_id: t.tractor_id, full_tank: true } })}>+ Expense</Btn>}>
      <DataTable rows={t.expenses} columns={[{ key: 'expense_date', label: 'Date' }, { key: 'category', label: 'Category' }, { key: 'description', label: 'Details', render: (e) => e.category === 'DIESEL' ? `${e.litres} L @ ${e.rate_per_litre}${e.odometer ? ` · odo ${e.odometer}` : ''} · ${e.vehicle_reg || ''}` : [e.vendor, e.description, e.headcount && `${e.headcount} labourers`, e.charge_to_customer && `charged to customer ${money(e.customer_amount)}`].filter(Boolean).join(' · ') },
        { key: 'payment_method', label: 'Paid by' }, { key: 'amount', label: 'Amount', right: true, render: (e) => money(e.amount) },
        { key: 'x', label: '', render: (e) => (P.costs.delete && live && e.source == null ? <button className="text-red-700 text-xs" onClick={() => { if (window.confirm('Void this expense?')) run(`/expenses/${e.id}/void`, {}); }}>void</button> : null) }]} /></Section>

    <Section title="Waiting / detention" action={live && P.costs.create && <Btn onClick={() => setModal({ kind: 'detention', v: { direction: t.ownership === 'RENTED' ? 'EXPENSE' : 'INCOME' } })}>+ Detention</Btn>}>
      <DataTable empty="No detention recorded" rows={t.detention} columns={[{ key: 'direction', label: 'Type', render: (d) => (d.direction === 'INCOME' ? 'Charged to customer' : 'Charged by transporter') }, { key: 'location', label: 'Location' }, { key: 'start_at', label: 'From', render: (d) => dt(d.start_at) }, { key: 'end_at', label: 'To', render: (d) => dt(d.end_at) },
        { key: 'chargeable_hours', label: 'Chargeable h', right: true }, { key: 'amount', label: 'Amount', right: true, render: (d) => money(d.amount) }, { key: 'status', label: 'Status', render: (d) => <Badge v={d.status} /> },
        { key: 'x', label: '', render: (d) => (P.costs.approve && live ? <span className="flex gap-2 text-xs">{d.status === 'PENDING' && <button className="text-green-700" onClick={() => run(`/detention/${d.id}/approve`, {})}>approve</button>}{d.status !== 'REJECTED' && !d.invoice_item_id && <button className="text-red-700" onClick={() => ask('Reason?', `/detention/${d.id}/reject`)}>reject</button>}</span> : null) }]} /></Section>

    {t.driver_id && <Section title="Driver advance" action={live && P.costs.create && !t.driver_settlement && <Btn onClick={() => setModal({ kind: 'advance', v: { advance_date: new Date().toISOString().slice(0, 10) } })}>+ Advance</Btn>}>
      <div className="card p-3 text-sm">Advances {money(adv)} − spent from advance {money(spent)} = <b>{money(adv - spent)}</b>{adv - spent > 0 ? ' (driver returns)' : adv - spent < 0 ? ' (company owes driver)' : ''}
        {t.driver_settlement ? <span className="ml-3 text-green-700">Settled {dt(t.driver_settlement.created_at)}</span> : (adv > 0 || spent > 0) && live && P.costs.approve && <Btn className="ml-3" onClick={() => { if (window.confirm('Settle driver advance? No further advances or advance-paid expenses will be allowed.')) run(`/trips/${id}/driver-settlement`, {}); }}>Settle</Btn>}</div></Section>}

    {t.ownership === 'RENTED' && <Section title="Transporter (rented vehicle)" action={live && P.costs.create && <>{!bill && <Btn onClick={() => setModal({ kind: 'tbill', v: { deductions: 0 } })}>Record bill</Btn>}<Btn onClick={() => setModal({ kind: 'tpay', v: { kind: bill ? 'SETTLEMENT' : 'ADVANCE', method: 'CASH', transporter_id: t.transporter_id, trip_id: t.id, bill_id: bill?.id } })}>+ Payment</Btn></>}>
      <div className="card p-3 text-sm">Agreed {money(t.agreed_rate)}{bill ? <> · Bill {bill.bill_no}: payable {money(bill.payable)}, paid {money(bill.paid_amount)}, outstanding <b>{money(bill.payable - bill.paid_amount)}</b></> : ' · no bill yet'}
        <ul className="mt-1">{t.transporter_payments.map((p) => <li key={p.id}>{p.payment_date} · {p.kind} · {p.method} · {money(p.amount)} {P.costs.delete && live && <button className="text-red-700 text-xs ml-2" onClick={() => { if (window.confirm('Void payment?')) run(`/transporter-payments/${p.id}/void`, {}); }}>void</button>}</li>)}</ul></div></Section>}

    <Section title="History"><div className="card p-3 text-sm">{t.history.map((h) => <div key={h.id}>{dt(h.at)} — {h.from_status ? `${h.from_status} → ` : ''}<b>{h.to_status}</b> {h.user_name && `by ${h.user_name}`} {h.remarks && `(${h.remarks})`}</div>)}</div></Section>

    {modal === 'dispatch' && <DispatchModal t={t} can={P.trips.approve} onClose={() => setModal(null)} run={run} err={err} />}
    {modal === 'deliver' && <SimpleModal title="Mark delivered" onClose={() => setModal(null)} err={err} v0={{ end_odometer: '' }} fields={[{ name: 'delivered_at', label: 'Delivered at (blank = now)', type: 'datetime' }, { name: 'end_odometer', label: `End odometer${t.start_odometer != null ? ' (start ' + t.start_odometer + ')' : ''}`, type: 'number' }, { name: 'received_by', label: 'Received by' }, { name: 'challan_no', label: 'Challan no.' }, { name: 'remarks', label: 'Remarks', full: true }]} onSave={(v) => run(`/trips/${id}/deliver`, clean({ ...v, delivered_at: toIso(v.delivered_at) }))} />}
    {modal?.kind === 'expense' && <ExpenseModal t={t} init={modal.v} onClose={() => setModal(null)} run={run} err={err} />}
    {modal?.kind === 'detention' && <DetentionModal t={t} init={modal.v} onClose={() => setModal(null)} run={run} err={err} />}
    {modal?.kind === 'advance' && <SimpleModal title="Driver advance" onClose={() => setModal(null)} err={err} v0={modal.v} fields={[{ name: 'amount', label: 'Amount', type: 'number', req: true }, { name: 'advance_date', label: 'Date', type: 'date' }]} onSave={(v) => run(`/trips/${id}/advances`, clean(v))} />}
    {modal?.kind === 'tbill' && <SimpleModal title="Transporter bill" onClose={() => setModal(null)} err={err} v0={modal.v} fields={[{ name: 'deductions', label: `Deductions (agreed rate ${money(t.agreed_rate)})`, type: 'number' }]} onSave={(v) => run(`/trips/${id}/transporter-bill`, clean(v))} />}
    {modal?.kind === 'tpay' && <SimpleModal title="Pay transporter" onClose={() => setModal(null)} err={err} v0={modal.v} fields={[{ name: 'amount', label: 'Amount', type: 'number', req: true }, { name: 'method', label: 'Method', type: 'select', options: ['CASH', 'BANK', 'CHEQUE'] }, { name: 'reference', label: 'Reference' }, { name: 'payment_date', label: 'Date', type: 'date' }]} onSave={(v) => run('/transporter-payments', clean(v))} />}
  </Page>);
}
const Section = ({ title, action, children }) => (<div className="mb-4"><div className="flex items-center justify-between mb-1"><h3 className="font-medium">{title}</h3><div className="flex gap-2">{action}</div></div>{children}</div>);

function SimpleModal({ title, fields, v0, onSave, onClose, err }) {
  const [v, setV] = useState(v0 || {});
  return (<Modal title={title} onClose={onClose}><Err e={err} /><Form fields={fields} value={v} onChange={setV} /><div className="flex justify-end gap-2 mt-4"><Btn onClick={onClose}>Cancel</Btn><Btn primary onClick={() => onSave(v)}>Save</Btn></div></Modal>);
}
function DispatchModal({ t, can, onClose, run, err }) {
  const [v, setV] = useState({ start_odometer: '', override_reason: '' }); const [need, setNeed] = useState(false);
  return (<Modal title="Dispatch trip" onClose={onClose}><Err e={err} />
    <Form fields={[{ name: 'start_odometer', label: 'Starting odometer (blank = vehicle odometer)', type: 'number' }, { name: 'dispatch_at', label: 'Dispatch time (blank = now)', type: 'datetime' },
      ...(need || err.includes('needs approval') ? [{ name: 'override_reason', label: can ? 'Override reason (compliance / credit limit)' : 'A manager must dispatch with an override reason', full: true }] : [])]} value={v} onChange={(x) => { setV(x); setNeed(true); }} />
    <div className="flex justify-end gap-2 mt-4"><Btn onClick={onClose}>Cancel</Btn><Btn primary onClick={() => run(`/trips/${t.id}/dispatch`, clean({ ...v, dispatch_at: toIso(v.dispatch_at) }))}>Dispatch</Btn></div></Modal>);
}
function ExpenseModal({ t, init, onClose, run, err }) {
  const [v, setV] = useState(init); const c = v.category;
  const vehOpts = [[t.tractor_id, t.tractor_reg], [t.trailer_id, t.trailer_reg]].filter(([i]) => i).map(([i, r]) => ({ v: i, l: r }));
  const fields = [{ name: 'category', label: 'Category', type: 'select', options: EXP_CATS }, { name: 'expense_date', label: 'Date', type: 'date' },
    ...(c === 'DIESEL' ? [{ name: 'vehicle_id', label: 'Vehicle fuelled', type: 'select', options: vehOpts }, { name: 'litres', label: 'Litres', type: 'number' }, { name: 'rate_per_litre', label: 'Rate per litre', type: 'number' }, { name: 'odometer', label: 'Odometer', type: 'number' }, { name: 'full_tank', label: 'Full tank', type: 'bool' }]
      : c === 'LABOUR' ? [{ name: 'labour_service', label: 'Service', type: 'select', options: ['LOADING', 'UNLOADING', 'HANDLING', 'ADDITIONAL'] }, { name: 'headcount', label: 'Labourers', type: 'number' }, { name: 'rate', label: 'Rate each', type: 'number' }, { name: 'amount', label: 'Total (if no headcount)', type: 'number' }, { name: 'charge_to_customer', label: 'Charge to customer', type: 'bool' }, ...(v.charge_to_customer ? [{ name: 'customer_amount', label: 'Amount charged to customer', type: 'number' }] : [])]
        : [{ name: 'amount', label: 'Amount', type: 'number', req: true }]),
    { name: 'payment_method', label: 'Paid by', type: 'select', options: [...['CASH', 'BANK', 'CREDIT'], ...(t.driver_id ? ['DRIVER_ADVANCE'] : [])] }, { name: 'vendor', label: 'Vendor / pump' }, { name: 'description', label: 'Notes', full: true }];
  if (c === 'DIESEL' && v.litres && v.rate_per_litre) fields.push({ name: '_t', label: `Total: ${money(v.litres * v.rate_per_litre)}`, type: 'hidden' });
  return (<Modal wide title="Add expense" onClose={onClose}><Err e={err} /><Form fields={fields.filter((f) => f.type !== 'hidden')} value={v} onChange={setV} />{c === 'DIESEL' && v.litres && v.rate_per_litre && <div className="text-sm mt-2">Total: <b>{money(v.litres * v.rate_per_litre)}</b></div>}
    <div className="flex justify-end gap-2 mt-4"><Btn onClick={onClose}>Cancel</Btn><Btn primary onClick={() => run(`/trips/${t.id}/expenses`, clean(v))}>Save</Btn></div></Modal>);
}
function DetentionModal({ t, init, onClose, run, err }) {
  const [v, setV] = useState(init); const [pv, setPv] = useState(null); const [e2, setE2] = useState('');
  const body = () => clean({ ...v, start_at: toIso(v.start_at), end_at: toIso(v.end_at) });
  const preview = async () => { try { setE2(''); setPv(await api(`/trips/${t.id}/detention/preview`, { method: 'POST', body: body() })); } catch (e) { setE2(e.message); } };
  return (<Modal wide title="Waiting / detention" onClose={onClose}><Err e={err || e2} />
    <Form fields={[{ name: 'direction', label: 'Who is charged', type: 'select', options: [{ v: 'INCOME', l: 'Customer pays us' }, { v: 'EXPENSE', l: 'Transporter charges us' }] }, { name: 'location', label: 'Location' }, { name: 'start_at', label: 'Waiting from', type: 'datetime', req: true }, { name: 'end_at', label: 'Waiting until', type: 'datetime', req: true },
      { name: 'free_hours', label: 'Free hours (blank = rule)', type: 'number' }, { name: 'rate', label: 'Rate (blank = rule)', type: 'number' }, { name: 'rate_unit', label: 'Per', type: 'select', options: ['DAY', 'HOUR'] }, { name: 'remarks', label: 'Remarks', full: true }]} value={v} onChange={(x) => { setV(x); setPv(null); }} />
    {pv && <div className="mt-3 card p-3 text-sm bg-slate-50">Actual {pv.actual_hours} h − free {pv.free_hours} h → chargeable {pv.chargeable_hours} h at {money(pv.rate)} per {pv.rate_unit.toLowerCase()} = <b>{money(pv.amount)}</b></div>}
    <div className="flex justify-end gap-2 mt-4"><Btn onClick={onClose}>Cancel</Btn><Btn onClick={preview}>Calculate</Btn><Btn primary onClick={() => run(`/trips/${t.id}/detention`, body())}>Save for approval</Btn></div></Modal>);
}
