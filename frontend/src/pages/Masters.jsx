import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CrudPage, Badge, useFetch, Btn, Err, Modal, Form, clean } from '../ui.jsx';
import { api, money } from '../api.js';

const yn = { type: 'bool' };
export const Customers = ({ w }) => <CrudPage title="Customers" endpoint="/customers" canWrite={w} defaults={{ customer_type: 'CREDIT', is_active: true }}
  columns={[{ key: 'code', label: 'Code' }, { key: 'name', label: 'Name' }, { key: 'customer_type', label: 'Type', render: (r) => <Badge v={r.customer_type} /> }, { key: 'phone', label: 'Phone' }, { key: 'credit_limit', label: 'Credit limit', right: true, render: (r) => money(r.credit_limit) }, { key: 'balance', label: 'Outstanding', right: true, render: (r) => money(r.balance) },
    { key: 'ledger', label: '', render: (r) => <Link to={`/reports?report=customer-ledger&customer=${r.id}`} onClick={(e) => e.stopPropagation()} className="text-brand-700 underline text-xs">Ledger</Link> }]}
  fields={[{ name: 'name', label: 'Name / company', req: true }, { name: 'customer_type', label: 'Type', type: 'select', options: ['CREDIT', 'CASH'] }, { name: 'contact_person', label: 'Contact person' }, { name: 'phone', label: 'Phone' }, { name: 'email', label: 'Email' }, { name: 'tax_no', label: 'Tax no.' },
    { name: 'address', label: 'Address', full: true }, { name: 'credit_limit', label: 'Credit limit', type: 'number', hint: '0 = no limit check' }, { name: 'payment_terms_days', label: 'Payment terms (days)', type: 'number' },
    { name: 'opening_balance', label: 'Opening balance', type: 'number', hint: 'Set once when creating', hide: (v) => !!v.id }, { name: 'is_active', label: 'Active', ...yn }]} />;

export const VehicleTypes = ({ w }) => <CrudPage title="Vehicle Types" endpoint="/vehicle-types" canWrite={w} defaults={{ kind: 'POWERED' }}
  columns={[{ key: 'code', label: 'Code' }, { key: 'name', label: 'Name' }, { key: 'kind', label: 'Behaves as', render: (r) => (r.kind === 'TRAILER' ? 'Trailer (towed, needs a powered vehicle)' : 'Powered (can run a trip on its own)') }]}
  fields={[{ name: 'name', label: 'Name (e.g. Mobile crane)', req: true }, { name: 'kind', label: 'Behaves as', type: 'select', options: [{ v: 'POWERED', l: 'Powered vehicle' }, { v: 'TRAILER', l: 'Trailer' }] }]} />;

export const Vehicles = ({ w }) => { const { data } = useFetch('/vehicle-types?limit=200'); const types = data?.rows || []; const kindOf = (c) => types.find((t) => t.code === c)?.kind;
  return <CrudPage title="Vehicles" endpoint="/vehicles" canWrite={w} defaults={{ vehicle_class: 'TRACTOR_HEAD', ownership: 'OWN' }}
  filters={(x, set) => <select className="input w-44" value={x.vehicle_class || ''} onChange={(e) => set({ ...x, vehicle_class: e.target.value })}><option value="">All types</option>{types.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select>}
  columns={[{ key: 'code', label: 'Code' }, { key: 'reg_no', label: 'Reg. no.' }, { key: 'vehicle_class', label: 'Type', render: (r) => (r.type_name || r.vehicle_class) + (r.trailer_size ? ` (${r.trailer_size})` : '') }, { key: 'ownership', label: 'Fleet', render: (r) => <Badge v={r.ownership} /> }, { key: 'status', label: 'Status', render: (r) => <Badge v={r.status} /> }, { key: 'odometer', label: 'Odometer / hours', right: true },
    { key: 'exp', label: 'Documents', render: (r) => { const bad = ['registration_expiry', 'fitness_expiry', 'insurance_expiry', 'permit_expiry'].filter((k) => r[k] && r[k] < new Date().toISOString().slice(0, 10)); return bad.length ? <span className="text-red-700 text-xs">Expired: {bad.map((b) => b.replace('_expiry', '')).join(', ')}</span> : <span className="text-green-700 text-xs">OK</span>; } }]}
  fields={[{ name: 'reg_no', label: 'Registration no.', req: true }, { name: 'vehicle_class', label: 'Type', type: 'select', options: types.map((t) => ({ v: t.code, l: t.name })), hint: 'Add more types (crane, lifter, ...) under Vehicle Types' }, { name: 'trailer_size', label: 'Trailer size', type: 'select', options: ['20FT', '40FT', 'OTHER'], hide: (v) => kindOf(v.vehicle_class) !== 'TRAILER' },
    { name: 'make', label: 'Make' }, { name: 'model', label: 'Model' }, { name: 'mfg_year', label: 'Year', type: 'number' }, { name: 'chassis_no', label: 'Chassis no.' }, { name: 'engine_no', label: 'Engine no.' },
    { name: 'ownership', label: 'Ownership', type: 'select', options: ['OWN', 'RENTED'] }, { name: 'transporter_id', label: 'Transporter (rented)', type: 'fk', url: '/transporters', hide: (v) => v.ownership !== 'RENTED' },
    { name: 'odometer', label: 'Odometer (km) / hour meter', type: 'number' }, { name: 'capacity_kg', label: 'Capacity / lifting capacity (kg)', type: 'number' }, { name: 'registration_expiry', label: 'Registration expiry', type: 'date' }, { name: 'fitness_expiry', label: 'Fitness expiry', type: 'date' },
    { name: 'insurance_expiry', label: 'Insurance expiry', type: 'date' }, { name: 'permit_expiry', label: 'Route permit expiry', type: 'date' }, { name: 'status', label: 'Status', type: 'select', options: ['AVAILABLE', 'MAINTENANCE', 'INACTIVE'], hide: (v) => v.status === 'ON_TRIP' }, { name: 'notes', label: 'Notes', full: true }]} />; };

export const Drivers = ({ w }) => <CrudPage title="Drivers" endpoint="/drivers" canWrite={w} defaults={{ employment_type: 'PERMANENT', is_active: true }}
  columns={[{ key: 'code', label: 'Code' }, { key: 'name', label: 'Name' }, { key: 'phone', label: 'Phone' }, { key: 'licence_no', label: 'Licence' }, { key: 'licence_expiry', label: 'Licence expiry', render: (r) => <span className={r.licence_expiry && r.licence_expiry < new Date().toISOString().slice(0, 10) ? 'text-red-700' : ''}>{r.licence_expiry}</span> }, { key: 'employment_type', label: 'Type' }, { key: 'live_trips', label: 'On trips', right: true }]}
  fields={[{ name: 'name', label: 'Name', req: true }, { name: 'cnic', label: 'CNIC' }, { name: 'phone', label: 'Phone' }, { name: 'employment_type', label: 'Employment', type: 'select', options: ['PERMANENT', 'TEMPORARY', 'CONTRACT'] }, { name: 'licence_no', label: 'Licence no.' }, { name: 'licence_expiry', label: 'Licence expiry', type: 'date' },
    { name: 'salary', label: 'Salary', type: 'number' }, { name: 'address', label: 'Address', full: true }, { name: 'is_active', label: 'Active', ...yn }]} />;

export const Transporters = ({ w }) => <CrudPage title="Transporters" endpoint="/transporters" canWrite={w} defaults={{ is_active: true }}
  columns={[{ key: 'code', label: 'Code' }, { key: 'name', label: 'Name' }, { key: 'phone', label: 'Phone' }, { key: 'balance', label: 'We owe', right: true, render: (r) => money(r.balance) }]}
  fields={[{ name: 'name', label: 'Name', req: true }, { name: 'contact_person', label: 'Contact person' }, { name: 'phone', label: 'Phone' }, { name: 'email', label: 'Email' }, { name: 'address', label: 'Address', full: true }, { name: 'opening_balance', label: 'Opening balance (we owe)', type: 'number', hide: (v) => !!v.id }, { name: 'is_active', label: 'Active', ...yn }]} />;

export const RoutesMaster = ({ w }) => <CrudPage title="Routes" endpoint="/routes" canWrite={w} defaults={{ category: 'LOCAL', is_active: true }}
  columns={[{ key: 'code', label: 'Code' }, { key: 'name', label: 'Route' }, { key: 'origin', label: 'From' }, { key: 'destination', label: 'To' }, { key: 'distance_km', label: 'Km', right: true }, { key: 'category', label: 'Category' }]}
  fields={[{ name: 'name', label: 'Route name', req: true }, { name: 'category', label: 'Category', type: 'select', options: ['LOCAL', 'INTERCITY', 'LONG_DISTANCE'] }, { name: 'origin', label: 'Origin', req: true }, { name: 'destination', label: 'Destination', req: true }, { name: 'distance_km', label: 'Distance (km)', type: 'number' }, { name: 'est_hours', label: 'Est. hours', type: 'number' }, { name: 'is_active', label: 'Active', ...yn }]} />;

const rateStatus = (r) => { const t = new Date().toISOString().slice(0, 10); if (!r.is_active) return 'Inactive'; if (r.effective_from > t) return 'Upcoming'; if (r.effective_to && r.effective_to < t) return 'Ended'; return 'Current'; };
const STATUS_CLS = { Current: 'bg-green-100 text-green-800', Upcoming: 'bg-blue-100 text-blue-800', Ended: 'bg-slate-100 text-slate-500', Inactive: 'bg-slate-100 text-slate-500' };

function ChangeRate({ rate, onClose, onDone }) {
  const [v, setV] = useState({ effective_from: new Date().toISOString().slice(0, 10), freight_rate: rate.freight_rate, toll: rate.toll, loading_charge: rate.loading_charge, unloading_charge: rate.unloading_charge, other_charges: rate.other_charges });
  const [err, setErr] = useState('');
  const dayBefore = v.effective_from ? new Date(Date.parse(v.effective_from) - 864e5).toISOString().slice(0, 10) : '';
  const save = async () => { try { await api(`/route-rates/${rate.id}/revise`, { method: 'POST', body: clean(v) }); onDone(); } catch (e) { setErr(e.message); } };
  return (<Modal title={`Change rate - ${rate.route_name}`} onClose={onClose}><Err e={err} />
    <p className="text-sm text-slate-600 mb-3">{rate.customer_name || 'Standard rate'} · {rate.container_size || 'any size'} · {rate.ownership || 'any fleet'}. Current freight: <b>{money(rate.freight_rate)}</b> (from {rate.effective_from}).</p>
    <Form value={v} onChange={setV} fields={[{ name: 'effective_from', label: 'New rate starts from', type: 'date', req: true }, { name: 'freight_rate', label: 'New freight rate', type: 'number', req: true }, { name: 'toll', label: 'Toll', type: 'number' }, { name: 'loading_charge', label: 'Loading', type: 'number' }, { name: 'unloading_charge', label: 'Unloading', type: 'number' }, { name: 'other_charges', label: 'Other charges', type: 'number' }]} />
    <div className="text-sm bg-amber-50 border border-amber-200 rounded p-2 mt-3">The old rate ({money(rate.freight_rate)}) will end on <b>{dayBefore || '…'}</b> and the new rate ({money(v.freight_rate)}) starts on <b>{v.effective_from || '…'}</b>. Old bookings and invoices keep the rate they were made with.</div>
    <div className="flex justify-end gap-2 mt-4"><Btn onClick={onClose}>Cancel</Btn><Btn primary onClick={save}>Save new rate</Btn></div></Modal>);
}

export const RouteRates = ({ w }) => { const [chg, setChg] = useState(null); const [k, setK] = useState(0);
  return (<>
  <CrudPage key={k} title="Route Rates" endpoint="/route-rates" canWrite={w} defaults={{ trip_type: 'ONE_WAY', is_active: true, effective_from: new Date().toISOString().slice(0, 10) }}
  columns={[{ key: 'route_name', label: 'Route' }, { key: 'customer_name', label: 'Customer', render: (r) => r.customer_name || 'Standard' }, { key: 'container_size', label: 'Size', render: (r) => r.container_size || 'Any' }, { key: 'ownership', label: 'Fleet', render: (r) => r.ownership || 'Any' }, { key: 'trip_type', label: 'Trip' },
    { key: 'freight_rate', label: 'Freight', right: true, render: (r) => money(r.freight_rate) }, { key: 'effective_from', label: 'From' }, { key: 'effective_to', label: 'To', render: (r) => r.effective_to || 'Open' },
    { key: 'st', label: 'Status', render: (r) => { const s = rateStatus(r); return <span className={`px-2 py-0.5 rounded text-xs ${STATUS_CLS[s]}`}>{s}</span>; } },
    { key: 'chg', label: '', render: (r) => (w && rateStatus(r) !== 'Ended' && r.is_active ? <button className="text-brand-700 underline text-xs" onClick={(e) => { e.stopPropagation(); setChg(r); }}>Change rate</button> : null) }]}
  fields={[{ name: 'route_id', label: 'Route', type: 'fk', url: '/routes', req: true }, { name: 'customer_id', label: 'Customer (blank = standard rate)', type: 'fk', url: '/customers' }, { name: 'container_size', label: 'Container size (blank = any)', type: 'select', options: ['20FT', '40FT'] }, { name: 'ownership', label: 'Fleet (blank = any)', type: 'select', options: ['OWN', 'RENTED'] },
    { name: 'vehicle_type', label: 'Vehicle type (optional)' }, { name: 'trip_type', label: 'Trip type', type: 'select', options: ['ONE_WAY', 'RETURN'] }, { name: 'freight_rate', label: 'Freight rate', type: 'number', req: true }, { name: 'toll', label: 'Toll', type: 'number' }, { name: 'loading_charge', label: 'Loading', type: 'number' }, { name: 'unloading_charge', label: 'Unloading', type: 'number' },
    { name: 'other_charges', label: 'Other charges', type: 'number' }, { name: 'effective_from', label: 'Effective from', type: 'date', req: true }, { name: 'effective_to', label: 'Effective to', type: 'date' }, { name: 'is_active', label: 'Active', ...yn }]} />
  {chg && <ChangeRate rate={chg} onClose={() => setChg(null)} onDone={() => { setChg(null); setK(k + 1); }} />}</>); };

export const DetentionRules = ({ w }) => <CrudPage title="Detention Rules" endpoint="/detention-rules" canWrite={w} defaults={{ direction: 'INCOME', free_hours: 24, rate_unit: 'DAY', is_active: true, effective_from: new Date().toISOString().slice(0, 10) }}
  columns={[{ key: 'direction', label: 'Charged' , render: (r) => (r.direction === 'INCOME' ? 'To customer' : 'By transporter') }, { key: 'customer_name', label: 'Customer', render: (r) => r.customer_name || r.transporter_name || 'All' }, { key: 'route_name', label: 'Route', render: (r) => r.route_name || 'All' }, { key: 'free_hours', label: 'Free hours', right: true }, { key: 'grace_minutes', label: 'Grace (min)', right: true },
    { key: 'rate', label: 'Rate', right: true, render: (r) => `${money(r.rate)} / ${r.rate_unit.toLowerCase()}` }, { key: 'effective_from', label: 'From' }]}
  fields={[{ name: 'direction', label: 'Direction', type: 'select', options: [{ v: 'INCOME', l: 'Income - charged to customer' }, { v: 'EXPENSE', l: 'Expense - charged by transporter' }] }, { name: 'customer_id', label: 'Customer (blank = all)', type: 'fk', url: '/customers', hide: (v) => v.direction === 'EXPENSE' }, { name: 'transporter_id', label: 'Transporter (blank = all)', type: 'fk', url: '/transporters', hide: (v) => v.direction !== 'EXPENSE' },
    { name: 'route_id', label: 'Route (blank = all)', type: 'fk', url: '/routes' }, { name: 'free_hours', label: 'Free waiting hours', type: 'number' }, { name: 'grace_minutes', label: 'Grace (minutes)', type: 'number' }, { name: 'rate', label: 'Rate', type: 'number', req: true }, { name: 'rate_unit', label: 'Per', type: 'select', options: ['DAY', 'HOUR'] },
    { name: 'effective_from', label: 'Effective from', type: 'date' }, { name: 'effective_to', label: 'Effective to', type: 'date' }, { name: 'is_active', label: 'Active', ...yn }]} />;
