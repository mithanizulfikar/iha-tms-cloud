import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, Legend, CartesianGrid, LineChart, Line, PieChart, Pie, Cell } from 'recharts';
import { Link } from 'react-router-dom';
import { TrendingUp, TrendingDown, Wallet, Truck, ClipboardList, CheckCircle2, Container, Fuel, Users, Receipt, Plus, AlertTriangle } from 'lucide-react';
import { RoadScene } from '../Brand.jsx';
import { useMe } from '../App.jsx';
import { Page, Err, useFetch } from '../ui.jsx';
import { money } from '../api.js';

const TONES = { blue: 'border-l-blue-600 bg-blue-50 text-blue-700', amber: 'border-l-amber-500 bg-amber-50 text-amber-700', green: 'border-l-green-600 bg-green-50 text-green-700', red: 'border-l-red-600 bg-red-50 text-red-700', slate: 'border-l-slate-500 bg-slate-100 text-slate-600' };
const Tile = ({ label, value, sub, tone = 'blue', icon: I, valueClass = '' }) => (<div className={`card border-l-4 ${TONES[tone].split(' ')[0]} p-3 flex items-start gap-3`}><span className={`grid place-items-center w-9 h-9 rounded-lg shrink-0 ${TONES[tone].split(' ').slice(1).join(' ')}`}><I size={18} /></span>
  <div className="min-w-0"><div className="text-xs text-slate-500">{label}</div><div className={`text-lg font-semibold tabular-nums truncate ${valueClass}`}>{value}</div>{sub && <div className="text-xs text-slate-400">{sub}</div>}</div></div>);
const C = ['#1d4ed8', '#f59e0b', '#059669', '#9333ea'];
const short = (n) => (Math.abs(n) >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : Math.abs(n) >= 1e3 ? (n / 1e3).toFixed(0) + 'k' : n);

export default function Dashboard() {
  const { data: d, error } = useFetch('/dashboard');
  const { data: fa } = useFetch('/fuel-alerts');
  if (error) return <Page title="Dashboard"><Err e={error} /></Page>;
  if (!d) return <Page title="Dashboard">Loading…</Page>;
  const { vehicles: v, operations: o, finance: f, charts, alerts } = d;
  const split = (a, b, na, nb) => [{ name: na, value: a }, { name: nb, value: b }];
  const me = useMe(); const hr = new Date().getHours(); const greet = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
  const Q = ({ to, children }) => <Link to={to} className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-brand-900 text-sm font-semibold px-3 py-1.5"><Plus size={14} />{children}</Link>;
  const profitTone = (n) => (n < 0 ? 'red' : 'green');
  return (<div className="p-4 md:p-6">
    <section className="relative overflow-hidden rounded-xl bg-brand-900 text-white mb-5 shadow">
      <div className="relative z-10 p-5 md:p-6 md:max-w-[60%]"><div className="text-xs uppercase tracking-widest text-amber-400">Transport Management</div>
        <h1 className="text-2xl font-bold mt-1">{greet}, {me.user.full_name?.split(' ')[0] || me.user.username}</h1>
        <p className="text-sm text-slate-300 mt-1">{me.company.name} · {new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
        <p className="text-sm text-slate-200 mt-3"><b>{o.active_trips}</b> active trips · <b>{o.bookings}</b> open bookings · <b>{v.available}</b> vehicles available</p>
        <div className="flex flex-wrap gap-2 mt-4">{me.perms.bookings?.create && <Q to="/bookings">New booking</Q>}<Link to="/trips" className="inline-flex items-center gap-1.5 rounded-md border border-white/30 hover:bg-white/10 text-sm px-3 py-1.5"><Truck size={14} />Trips</Link><Link to="/reports" className="inline-flex items-center gap-1.5 rounded-md border border-white/30 hover:bg-white/10 text-sm px-3 py-1.5">Reports</Link></div></div>
      <RoadScene slice style={{ WebkitMaskImage: 'linear-gradient(90deg,transparent,#000 35%)', maskImage: 'linear-gradient(90deg,transparent,#000 35%)' }} className="hidden md:block absolute right-0 bottom-0 h-full w-[55%]" />
      <div className="absolute inset-x-0 bottom-0 h-1.5 bg-[repeating-linear-gradient(90deg,#f59e0b_0_28px,transparent_28px_48px)]" />
    </section>
    <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3 mb-5">
      <Tile icon={TrendingUp} tone="blue" label="Revenue this month" value={money(f.revenue_month)} />
      <Tile icon={TrendingDown} tone="amber" label="Expenses this month" value={money(f.expenses_month)} />
      <Tile icon={Wallet} tone={profitTone(f.profit_month)} label="Profit this month" value={money(f.profit_month)} valueClass={f.profit_month < 0 ? 'text-red-700' : 'text-green-700'} />
      <Tile icon={Wallet} tone={profitTone(f.profit_year)} label="Profit this year" value={money(f.profit_year)} valueClass={f.profit_year < 0 ? 'text-red-700' : 'text-green-700'} />
      <Tile icon={Receipt} tone="blue" label="Customers owe us" value={money(f.customer_outstanding)} />
      <Tile icon={Container} tone="amber" label="We owe transporters" value={money(f.transporter_outstanding)} />
      <Tile icon={Truck} tone="blue" label="Active trips" value={o.active_trips} sub={`${o.pending_deliveries} on the road`} />
      <Tile icon={CheckCircle2} tone="green" label="Completed this month" value={o.completed_trips_month} />
      <Tile icon={ClipboardList} tone="slate" label="Open bookings" value={o.bookings} />
      <Tile icon={Truck} tone="slate" label="Fleet" value={v.total} sub={`${v.tractors} powered · ${v.trailers} trailers`} />
      <Tile icon={Users} tone="green" label="Available vehicles" value={v.available} sub={`${v.on_trip} on trip · ${v.maintenance} in maintenance`} />
      <Tile icon={Fuel} tone="amber" label="Fuel this month" value={money(f.fuel_month)} sub={`Labour ${money(f.labour_month)}`} />
    </div>
    <div className="grid lg:grid-cols-2 gap-4">
      <div className="card p-3"><h3 className="font-medium mb-2">Revenue vs expenses (12 months)</h3><div style={{ height: 260 }}><ResponsiveContainer><BarChart data={charts.months}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="month" fontSize={11} /><YAxis fontSize={11} tickFormatter={short} /><Tooltip formatter={(x) => money(x)} /><Legend /><Bar dataKey="revenue" name="Revenue" fill={C[0]} /><Bar dataKey="expenses" name="Expenses" fill={C[1]} /></BarChart></ResponsiveContainer></div></div>
      <div className="card p-3"><h3 className="font-medium mb-2">Fuel litres and trips per month</h3><div style={{ height: 260 }}><ResponsiveContainer><LineChart data={charts.months}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="month" fontSize={11} /><YAxis yAxisId="l" fontSize={11} /><YAxis yAxisId="r" orientation="right" fontSize={11} /><Tooltip /><Legend /><Line yAxisId="l" dataKey="litres" name="Litres" stroke={C[2]} /><Line yAxisId="r" dataKey="trips" name="Trips" stroke={C[3]} /></LineChart></ResponsiveContainer></div></div>
      <div className="card p-3"><h3 className="font-medium mb-2">Route profit (last 90 days)</h3><div style={{ height: 260 }}><ResponsiveContainer><BarChart data={charts.routes} layout="vertical" margin={{ left: 30 }}><CartesianGrid strokeDasharray="3 3" /><XAxis type="number" fontSize={11} tickFormatter={short} /><YAxis type="category" dataKey="name" width={110} fontSize={11} /><Tooltip formatter={(x) => money(x)} /><Bar dataKey="net_profit" name="Net profit" fill={C[2]} /></BarChart></ResponsiveContainer></div></div>
      <div className="card p-3"><h3 className="font-medium mb-2">Vehicle profit (last 90 days)</h3><div style={{ height: 260 }}><ResponsiveContainer><BarChart data={charts.vehicles} layout="vertical" margin={{ left: 30 }}><CartesianGrid strokeDasharray="3 3" /><XAxis type="number" fontSize={11} tickFormatter={short} /><YAxis type="category" dataKey="reg_no" width={90} fontSize={11} /><Tooltip formatter={(x) => money(x)} /><Bar dataKey="operating_profit" name="Operating profit" fill={C[0]} /></BarChart></ResponsiveContainer></div></div>
      <div className="card p-3"><h3 className="font-medium mb-2">This month: own vs rented · 20ft vs 40ft</h3><div className="grid grid-cols-2" style={{ height: 200 }}>
        {[split(o.own_trips, o.rented_trips, 'Own', 'Rented'), split(o.trips_20ft, o.trips_40ft, '20ft', '40ft')].map((data, i) => (<ResponsiveContainer key={i}><PieChart><Pie data={data} dataKey="value" nameKey="name" outerRadius={65} label={(e) => `${e.name} ${e.value}`}>{data.map((_, j) => <Cell key={j} fill={C[j]} />)}</Pie><Tooltip /></PieChart></ResponsiveContainer>))}</div></div>
      <div className="card p-3"><h3 className="font-medium mb-2 flex items-center gap-1.5"><AlertTriangle size={15} className="text-amber-500" />Alerts</h3>
        {alerts.length === 0 && !fa?.alerts?.length && <div className="text-sm text-slate-400">Nothing needs attention.</div>}
        <ul className="text-sm space-y-1 max-h-52 overflow-auto">{alerts.map((a, i) => <li key={i} className={a.date < new Date().toISOString().slice(0, 10) ? 'text-red-700' : 'text-amber-700'}>{a.kind} {a.name} — {a.what} {a.date < new Date().toISOString().slice(0, 10) ? 'expired' : 'expires'} {a.date}</li>)}
          {(fa?.alerts || []).slice(0, 8).map((a, i) => <li key={'f' + i} className="text-amber-700">Low mileage: {a.reg_no} did {a.km_per_litre} km/l on {a.trip_no} (usual {a.usual})</li>)}</ul>
        <Link to="/vehicles" className="text-xs text-brand-700 underline">Open vehicles</Link></div>
    </div></div>);
}
