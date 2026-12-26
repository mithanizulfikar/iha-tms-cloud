import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, money } from '../api.js';
import { Btn, Badge, Err, Modal, Page, DataTable, useFetch, FkSelect, Form, clean } from '../ui.jsx';
import { useMe } from '../App.jsx';

const FIELDS = [
  { name: 'customer_id', label: 'Customer', type: 'fk', url: '/customers', req: true },
  { name: 'booking_date', label: 'Booking date', type: 'date' },
  { name: 'route_id', label: 'Route', type: 'fk', url: '/routes' },
  { name: 'container_size', label: 'Container size', type: 'select', options: ['20FT', '40FT'] },
  { name: 'trip_type', label: 'Trip type', type: 'select', options: ['ONE_WAY', 'RETURN'] },
  { name: 'ownership_pref', label: 'Fleet preference', type: 'select', options: ['OWN', 'RENTED'] },
  { name: 'origin', label: 'Origin (if no route)' }, { name: 'destination', label: 'Destination (if no route)' },
  { name: 'container_no', label: 'Container no.' }, { name: 'seal_no', label: 'Seal no.' },
  { name: 'goods_description', label: 'Goods', full: true }, { name: 'weight_kg', label: 'Weight (kg)', type: 'number' },
  { name: 'pickup_date', label: 'Pickup date', type: 'date' }, { name: 'expected_delivery', label: 'Expected delivery', type: 'date' },
  { name: 'freight_rate', label: 'Freight rate', type: 'number', hint: 'Leave blank to use the rate from Route Rates' },
  { name: 'instructions', label: 'Instructions', type: 'textarea' },
];
const CT = ['TOLL', 'PARKING', 'LOADING', 'UNLOADING', 'LABOUR', 'EXTRA_KM', 'OTHER'];

export default function Bookings() {
  const me = useMe(); const nav = useNavigate();
  const canW = me.perms.bookings.create; const canTrip = me.perms.trips.create;
  const [f, setF] = useState({ q: '', status: '' });
  const qs = new URLSearchParams(clean(f)).toString();
  const { data, error, reload } = useFetch('/bookings?' + qs, []);
  const [edit, setEdit] = useState(null); const [err, setErr] = useState(''); const [rate, setRate] = useState(null);
  const [assign, setAssign] = useState(null);
  const open = async (r) => { setErr(''); setRate(null); const b = await api('/bookings/' + r.id); setEdit({ ...b, charges: b.charges.map(({ charge_type, description, amount }) => ({ charge_type, description, amount })) }); };
  const preview = async (e) => { setRate(null); if (!e.route_id || !e.customer_id) return; try { const q = new URLSearchParams(clean({ route_id: e.route_id, customer_id: e.customer_id, container_size: e.container_size, ownership: e.ownership_pref, trip_type: e.trip_type, date: e.booking_date })); const r = await api('/route-rates/resolve?' + q); setRate(r.rate || { none: true }); } catch { setRate({ none: true }); } };
  const change = (e) => { setEdit(e); if (!e.id && (e.route_id !== edit.route_id || e.customer_id !== edit.customer_id || e.container_size !== edit.container_size || e.trip_type !== edit.trip_type || e.ownership_pref !== edit.ownership_pref)) preview(e); };
  const save = async (confirm) => {
    try { setErr(''); const { id, charges } = edit; const body = clean({ ...Object.fromEntries(FIELDS.map((x) => [x.name, edit[x.name]])), charges, confirm: confirm || undefined, apply_rate_charges: !id && rate && !rate.none && !charges.length ? true : undefined });
      if (id) await api('/bookings/' + id, { method: 'PUT', body }); else await api('/bookings', { method: 'POST', body });
      setEdit(null); reload(); } catch (e) { setErr(e.message); }
  };
  const act = async (path, body) => { try { setErr(''); await api(path, { method: 'POST', body }); setEdit(null); reload(); } catch (e) { setErr(e.message); } };
  const editable = edit && (!edit.id || ['DRAFT', 'CONFIRMED'].includes(edit.status));
  return (<Page title="Bookings" actions={<><input className="input w-48" placeholder="Search…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
    <select className="input w-36" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">All status</option>{['DRAFT', 'CONFIRMED', 'ASSIGNED', 'DISPATCHED', 'IN_TRANSIT', 'DELIVERED', 'INVOICED', 'CLOSED', 'CANCELLED'].map((s) => <option key={s}>{s}</option>)}</select>
    {canW && <Btn primary onClick={() => { setErr(''); setRate(null); setEdit({ booking_date: new Date().toISOString().slice(0, 10), trip_type: 'ONE_WAY', charges: [] }); }}>+ New booking</Btn>}</>}>
    <Err e={error} />{!edit && <Err e={err} />}
    <DataTable onRowClick={open} rows={data?.rows || []} columns={[{ key: 'booking_no', label: 'Booking' }, { key: 'booking_date', label: 'Date' }, { key: 'customer_name', label: 'Customer' }, { key: 'route_name', label: 'Route', render: (r) => r.route_name || `${r.origin} → ${r.destination}` },
      { key: 'container_size', label: 'Size' }, { key: 'container_no', label: 'Container' }, { key: 'total_amount', label: 'Amount', right: true, render: (r) => money(r.total_amount) }, { key: 'status', label: 'Status', render: (r) => <Badge v={r.status} /> }, { key: 'trip_no', label: 'Trip' },
      { key: '_a', label: 'Actions', render: (r) => (<span className="flex gap-3 whitespace-nowrap"><button className="text-brand-700 hover:underline text-sm" onClick={(e) => { e.stopPropagation(); open(r); }}>{['DRAFT', 'CONFIRMED'].includes(r.status) && canW ? 'Edit' : 'View'}</button>{canW && ['DRAFT', 'CONFIRMED', 'ASSIGNED'].includes(r.status) && <button className="text-red-700 hover:underline text-sm" onClick={(e) => { e.stopPropagation(); const reason = window.prompt(`Cancel booking ${r.booking_no}? Reason:`); if (reason) act(`/bookings/${r.id}/cancel`, { reason }); }}>Cancel</button>}</span>) }]} />
    {edit && <Modal wide title={edit.id ? `Booking ${edit.booking_no}` : 'New booking'} onClose={() => setEdit(null)}>
      <Err e={err} />
      {edit.id && <div className="mb-3 flex gap-2 items-center"><Badge v={edit.status} />{edit.trip && <span className="text-sm">Trip {edit.trip.trip_no}</span>}{edit.cancel_reason && <span className="text-sm text-red-700">Cancelled: {edit.cancel_reason}</span>}</div>}
      <fieldset disabled={!editable || !canW}><Form fields={FIELDS.filter((x) => !(edit.id && x.name === 'customer_id'))} value={edit} onChange={change} />
        {!edit.id && rate && <div className={`text-sm mt-2 ${rate.none ? 'text-amber-700' : 'text-green-700'}`}>{rate.none ? 'No matching rate - enter the freight rate manually.' : `Rate found: ${money(rate.freight_rate)} (toll ${money(rate.toll)}, loading ${money(rate.loading_charge)}, unloading ${money(rate.unloading_charge)}). Leave blank to use it; the rate's extra charges are added automatically.`}</div>}
        <h4 className="font-medium mt-4 mb-1">Additional charges</h4>
        {edit.charges.map((c, i) => (<div key={i} className="flex gap-2 mb-1"><select className="input w-36" value={c.charge_type} onChange={(e) => setEdit({ ...edit, charges: edit.charges.map((x, j) => (j === i ? { ...x, charge_type: e.target.value } : x)) })}>{CT.map((t) => <option key={t}>{t}</option>)}</select>
          <input className="input" placeholder="Description" value={c.description || ''} onChange={(e) => setEdit({ ...edit, charges: edit.charges.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)) })} />
          <input className="input w-32" type="number" placeholder="Amount" value={c.amount} onChange={(e) => setEdit({ ...edit, charges: edit.charges.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)) })} />
          <Btn onClick={() => setEdit({ ...edit, charges: edit.charges.filter((_, j) => j !== i) })}>✕</Btn></div>))}
        <Btn onClick={() => setEdit({ ...edit, charges: [...edit.charges, { charge_type: 'OTHER', description: '', amount: '' }] })}>+ Add charge</Btn></fieldset>
      {edit.id && <div className="text-sm mt-3">Freight {money(edit.freight_rate)} + charges {money(edit.charges_total)} = <b>{money(edit.total_amount)}</b></div>}
      <div className="flex flex-wrap justify-between gap-2 mt-4"><div className="flex gap-2">
        {edit.id && ['DRAFT', 'CONFIRMED', 'ASSIGNED'].includes(edit.status) && canW && <Btn danger onClick={() => { const reason = window.prompt('Reason for cancelling?'); if (reason) act(`/bookings/${edit.id}/cancel`, { reason }); }}>Cancel booking</Btn>}
        {edit.id && edit.status === 'DRAFT' && canW && <Btn onClick={() => act(`/bookings/${edit.id}/confirm`)}>Confirm</Btn>}
        {edit.id && edit.status === 'CONFIRMED' && canTrip && <Btn onClick={() => setAssign(edit)}>Assign vehicle & driver →</Btn>}</div>
        <div className="flex gap-2"><Btn onClick={() => setEdit(null)}>Close</Btn>{editable && canW && <>{!edit.id && <Btn onClick={() => save(true)}>Save & confirm</Btn>}<Btn primary onClick={() => save(false)}>Save</Btn></>}</div></div></Modal>}
    {assign && <AssignModal booking={assign} onClose={() => setAssign(null)} onDone={(t) => nav('/trips/' + t.id)} />}</Page>);
}

export function AssignModal({ booking, onClose, onDone }) {
  const [v, setV] = useState({ booking_id: booking.id, ownership: booking.ownership_pref || 'OWN', planned_start: booking.pickup_date ? booking.pickup_date + 'T08:00' : '' }); const [err, setErr] = useState('');
  const own = v.ownership === 'OWN';
  const save = async () => { try { const body = clean({ ...v, planned_start: v.planned_start ? new Date(v.planned_start).toISOString() : undefined, planned_end: v.planned_end ? new Date(v.planned_end).toISOString() : undefined }); onDone(await api('/trips', { method: 'POST', body })); } catch (e) { setErr(e.message); } };
  const fields = [{ name: 'ownership', label: 'Vehicle source', type: 'select', options: ['OWN', 'RENTED'] },
    { name: 'tractor_id', label: own ? 'Main vehicle (tractor, truck, crane, lifter…)' : 'Rented main vehicle (optional)', type: 'fk', url: `/vehicles?ownership=${v.ownership}`, optLabel: (r) => `${r.reg_no} (${r.status})`, filter: (r) => r.kind !== 'TRAILER' && r.ownership === v.ownership && (own || r.transporter_id === v.transporter_id) },
    { name: 'trailer_id', label: `Trailer (optional)${booking.container_size ? ' - ' + booking.container_size : ''}`, type: 'fk', url: `/vehicles?ownership=${v.ownership}`, optLabel: (r) => `${r.reg_no} ${r.trailer_size || ''} (${r.status})`, filter: (r) => r.kind === 'TRAILER' && r.ownership === v.ownership && (own || r.transporter_id === v.transporter_id) },
    ...(own ? [{ name: 'driver_id', label: 'Driver', type: 'fk', url: '/drivers', optLabel: (r) => r.name }]
      : [{ name: 'transporter_id', label: 'Transporter', type: 'fk', url: '/transporters' }, { name: 'rented_vehicle_no', label: 'Vehicle no. (if not in vehicle list)' }, { name: 'agreed_rate', label: 'Agreed rate payable', type: 'number' }]),
    { name: 'planned_start', label: 'Planned start', type: 'datetime' }, { name: 'planned_end', label: 'Planned end (optional)', type: 'datetime' }, { name: 'notes', label: 'Notes', full: true }];
  return (<Modal wide title={`Assign ${booking.booking_no}`} onClose={onClose}><Err e={err} /><Form fields={fields} value={v} onChange={setV} />
    <p className="text-xs text-slate-500 mt-2">Double booking of a vehicle or driver for overlapping times is blocked.</p>
    <div className="flex justify-end gap-2 mt-4"><Btn onClick={onClose}>Cancel</Btn><Btn primary onClick={save}>Create trip</Btn></div></Modal>);
}
