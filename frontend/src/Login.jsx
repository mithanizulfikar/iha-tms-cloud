import { useState } from 'react';
import { Eye, EyeOff, MapPin, Truck, Receipt, BarChart3 } from 'lucide-react';
import { api, setToken } from './api.js';
import { Err } from './ui.jsx';
import { Logo, RoadScene, Credit } from './Brand.jsx';

const POINTS = [[MapPin, 'Bookings to delivery, tracked trip by trip'], [Truck, 'Own and rented fleet, drivers and expiry alerts'], [Receipt, 'Invoices, receipts and customer balances'], [BarChart3, 'Profit by trip, vehicle, route and customer']];

export default function Login({ onDone }) {
  const [f, setF] = useState({ username: '', password: '' }); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [show, setShow] = useState(false);
  const submit = async (e) => { e.preventDefault(); setBusy(true); setErr(''); try { const r = await api('/auth/login', { method: 'POST', body: f }); setToken(r.token); onDone(); } catch (x) { setErr(x.message); } finally { setBusy(false); } };
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[1.1fr_1fr] bg-white">
      <section className="hidden lg:flex flex-col justify-between bg-brand-900 text-white p-10 relative overflow-hidden">
        <div className="flex items-center gap-3"><Logo size={84} wide /><div><div className="text-xl font-bold leading-tight">IHA TMS</div><div className="text-xs text-slate-300 tracking-wide">Transport Management System</div></div></div>
        <div className="my-6">
          <h1 className="text-4xl font-bold leading-tight">Manage every trip.<br />Control every vehicle.<br /><span className="text-amber-400">Track every rupee.</span></h1>
          <ul className="mt-6 space-y-2.5 text-sm text-slate-200">{POINTS.map(([I, t]) => <li key={t} className="flex items-center gap-2.5"><span className="grid place-items-center w-7 h-7 rounded-md bg-white/10"><I size={15} className="text-amber-400" /></span>{t}</li>)}</ul>
        </div>
        <div><RoadScene className="w-full rounded-lg shadow-lg ring-1 ring-white/10" /><Credit dark className="mt-5" /></div>
      </section>
      <main className="flex flex-col justify-center items-center p-6 min-h-screen lg:min-h-0 bg-slate-50">
        <div className="lg:hidden mb-6 text-center"><div className="inline-flex flex-col items-center gap-2"><img src="/iha-logo.png" alt="IHA" className="h-20" /><span className="text-xl font-bold text-brand-900">IHA TMS</span></div><div className="text-xs text-slate-500 mt-1">Manage every trip. Control every vehicle. Track every rupee.</div></div>
        <form onSubmit={submit} className="w-full max-w-sm bg-white rounded-xl shadow-md border border-slate-200 p-7 space-y-4">
          <div><h2 className="text-xl font-semibold text-brand-900">Welcome back</h2><p className="text-sm text-slate-500">Sign in to your transport dashboard</p></div>
          <Err e={err} />
          <label className="block text-sm font-medium text-slate-700">Username<input className="input mt-1" autoComplete="username" autoFocus placeholder="Username" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></label>
          <label className="block text-sm font-medium text-slate-700">Password
            <span className="relative block mt-1"><input className="input pr-9" type={show ? 'text' : 'password'} autoComplete="current-password" placeholder="Password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
              <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700">{show ? <EyeOff size={16} /> : <Eye size={16} />}</button></span></label>
          <button className="w-full rounded-md bg-amber-500 hover:bg-amber-400 text-brand-900 font-semibold py-2.5 text-sm disabled:opacity-60" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
        <Credit className="mt-8 text-center lg:hidden" />
        <div className="hidden lg:block text-xs text-slate-400 mt-8">© IHA - Intelligent Business Solutions</div>
      </main>
    </div>
  );
}
