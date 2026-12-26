import { useEffect, useState, createContext, useContext } from 'react';
import { NavLink, Route, Routes, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { LayoutDashboard, ClipboardList, Truck, Users, Route as RouteIcon, FileText, BarChart3, Settings as Cog, Menu, LogOut, Wallet, Container } from 'lucide-react';
import { api, getToken, setToken } from './api.js';
import Login from './Login.jsx';
import { IS_MOBILE_APP, MOBILE_ROUTES } from './mobileApp.js';
import { Logo, Credit } from './Brand.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Bookings from './pages/Bookings.jsx';
import Trips, { TripDetail } from './pages/Trips.jsx';
import { Customers, Vehicles, Drivers, Transporters, VehicleTypes, RoutesMaster, RouteRates, DetentionRules } from './pages/Masters.jsx';
import { Invoices, Receipts } from './pages/Billing.jsx';
import Reports from './pages/Reports.jsx';
import Settings from './pages/Settings.jsx';

export const Me = createContext(null);
export const useMe = () => useContext(Me);

const NAV = [
  ['/', 'Dashboard', LayoutDashboard], ['/bookings', 'Bookings', ClipboardList], ['/trips', 'Trips & Dispatch', Truck],
  ['/customers', 'Customers', Users], ['/vehicles', 'Vehicles', Truck], ['/vehicle-types', 'Vehicle Types', Truck], ['/drivers', 'Drivers', Users], ['/transporters', 'Transporters', Container],
  ['/routes', 'Routes', RouteIcon], ['/route-rates', 'Route Rates', Wallet], ['/detention-rules', 'Detention Rules', Wallet],
  ['/invoices', 'Invoices', FileText], ['/receipts', 'Receipts', FileText], ['/reports', 'Reports', BarChart3], ['/settings', 'Settings', Cog],
];
function Guard() {
  const { pathname } = useLocation(); const nav = useNavigate();
  useEffect(() => { const base = '/' + pathname.split('/')[1]; if (!MOBILE_ROUTES.includes(base === '/' ? '/' : base)) nav('/', { replace: true }); }, [pathname]); // eslint-disable-line
  return null;
}
export default function App() {
  const [me, setMe] = useState(null); const [auth, setAuth] = useState(!!getToken()); const [open, setOpen] = useState(false);
  useEffect(() => { if (auth) api('/auth/me').then(setMe).catch(() => { setToken(null); setAuth(false); }); }, [auth]);
  if (!auth) return <Login onDone={() => setAuth(true)} />;
  if (!me) return <div className="p-8 text-slate-500">Loading…</div>;
  const w = (m) => !me.perms[m] || me.perms[m].create || me.perms[m].update;
  return (<Me.Provider value={me}><div className="min-h-screen md:flex">
    <aside className={`${open ? 'block' : 'hidden'} md:block md:w-56 shrink-0 bg-brand-900 text-slate-200 md:min-h-screen`}>
      <div className="px-4 py-4 border-b border-white/10 flex items-center gap-2.5"><Logo size={40} wide /><div className="min-w-0"><div className="font-bold text-white leading-tight">IHA TMS</div><div className="text-xs text-slate-400 truncate">{me.company.name}</div></div></div>
      <nav className="p-2 space-y-0.5">{NAV.filter(([to]) => !IS_MOBILE_APP || MOBILE_ROUTES.includes(to)).map(([to, label, Icon]) => (<NavLink key={to} to={to} end={to === '/'} onClick={() => setOpen(false)} className={({ isActive }) => `flex items-center gap-2 rounded-md px-3 py-2 text-sm ${isActive ? 'bg-white/15 text-white' : 'hover:bg-white/10'}`}><Icon size={16} />{label}</NavLink>))}</nav>
      <div className="p-3 border-t border-white/10 text-xs"><div className="truncate">{me.user.full_name} · {me.user.role}</div><button className="mt-1 flex items-center gap-1 text-slate-300 hover:text-white" onClick={() => { setToken(null); setAuth(false); setMe(null); }}><LogOut size={14} />Sign out</button><Credit dark className="mt-3 pt-3 border-t border-white/10 text-[10px]" /></div></aside>
    <main className="flex-1 min-w-0"><div className="md:hidden sticky top-0 z-30 bg-brand-900 text-white px-3 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] flex items-center gap-3"><button onClick={() => setOpen(!open)} aria-label="Menu"><Menu /></button><Logo size={30} wide /><b>IHA TMS</b></div>
      {IS_MOBILE_APP && <Guard />}
      <Routes><Route path="/" element={<Dashboard />} /><Route path="/bookings" element={<Bookings />} /><Route path="/trips" element={<Trips />} /><Route path="/trips/:id" element={<TripDetail />} />
        <Route path="/customers" element={<Customers w={w('masters')} />} /><Route path="/vehicles" element={<Vehicles w={w('masters')} />} /><Route path="/vehicle-types" element={<VehicleTypes w={w('masters')} />} /><Route path="/drivers" element={<Drivers w={w('masters')} />} />
        <Route path="/transporters" element={<Transporters w={w('masters')} />} /><Route path="/routes" element={<RoutesMaster w={w('masters')} />} /><Route path="/route-rates" element={<RouteRates w={w('masters')} />} />
        <Route path="/detention-rules" element={<DetentionRules w={w('masters')} />} /><Route path="/invoices" element={<Invoices />} /><Route path="/receipts" element={<Receipts />} />
        <Route path="/reports" element={<Reports />} /><Route path="/settings" element={<Settings />} /><Route path="*" element={<Navigate to="/" />} /></Routes></main></div></Me.Provider>);
}
