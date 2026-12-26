import { useState } from 'react';
import { api, setToken } from '../api.js';
import { Btn, Err, Modal, Page, DataTable, useFetch, Form, clean } from '../ui.jsx';
import { useMe } from '../App.jsx';

export default function Settings() {
  const me = useMe(); const admin = me.perms.users.update;
  return (<Page title="Settings">{admin && <Company />}<Password />{me.perms.users.read && <Users canEdit={me.perms.users.create} />}</Page>);
}
function Company() {
  const { data, reload } = useFetch('/company'); const [v, setV] = useState(null); const [msg, setMsg] = useState(''); const cur = v || data;
  if (!cur) return null;
  const save = async () => { try { setMsg(''); await api('/company', { method: 'PUT', body: clean({ name: cur.name, address: cur.address, phone: cur.phone, email: cur.email, tax_rate: cur.tax_rate, alloc_tractor_pct: cur.alloc_tractor_pct }) }); setMsg('Saved'); setV(null); reload(); } catch (e) { setMsg(e.message); } };
  return (<div className="card p-4 mb-4"><h3 className="font-medium mb-2">Company</h3>
    <Form value={cur} onChange={setV} fields={[{ name: 'name', label: 'Company name' }, { name: 'phone', label: 'Phone' }, { name: 'email', label: 'Email' }, { name: 'address', label: 'Address' }, { name: 'tax_rate', label: 'Default invoice tax %', type: 'number' }, { name: 'alloc_tractor_pct', label: 'Tractor share of trip revenue/shared cost %', type: 'number', hint: 'Remainder goes to the trailer' }]} />
    <div className="mt-3 flex items-center gap-3"><Btn primary onClick={save}>Save</Btn><span className="text-sm text-slate-500">{msg}</span></div></div>);
}
function Password() {
  const [v, setV] = useState({}); const [msg, setMsg] = useState('');
  const save = async () => { try { setMsg(''); const r = await api('/auth/change-password', { method: 'POST', body: v }); if (r.token) setToken(r.token); setV({}); setMsg('Password changed'); } catch (e) { setMsg(e.message); } };
  return (<div className="card p-4 mb-4"><h3 className="font-medium mb-2">Change my password</h3><Form value={v} onChange={setV} fields={[{ name: 'current_password', label: 'Current password', type: 'password' }, { name: 'new_password', label: 'New password (min 8)', type: 'password' }]} />
    <div className="mt-3 flex items-center gap-3"><Btn primary onClick={save}>Change</Btn><span className="text-sm text-slate-500">{msg}</span></div></div>);
}
function Users({ canEdit }) {
  const { data, error, reload } = useFetch('/users'); const [e, setE] = useState(null); const [err, setErr] = useState('');
  const save = async () => { try { setErr(''); const body = clean({ ...e, id: undefined }); if (e.id) await api('/users/' + e.id, { method: 'PUT', body }); else await api('/users', { method: 'POST', body }); setE(null); reload(); } catch (x) { setErr(x.message); } };
  return (<div className="mb-4"><div className="flex justify-between items-center mb-1"><h3 className="font-medium">Users</h3>{canEdit && <Btn onClick={() => { setErr(''); setE({ role: 'DISPATCHER', is_active: true }); }}>+ New user</Btn>}</div><Err e={error} />
    <DataTable rows={data?.rows || []} onRowClick={canEdit ? (r) => { setErr(''); setE({ ...r }); } : undefined} columns={[{ key: 'username', label: 'Username' }, { key: 'full_name', label: 'Name' }, { key: 'role', label: 'Role' }, { key: 'is_active', label: 'Active', render: (r) => (r.is_active ? 'Yes' : 'No') }]} />
    {e && <Modal title={e.id ? 'Edit user' : 'New user'} onClose={() => setE(null)}><Err e={err} /><Form cols={1} value={e} onChange={setE} fields={[...(e.id ? [] : [{ name: 'username', label: 'Username', req: true }]), { name: 'full_name', label: 'Full name' }, { name: 'role', label: 'Role', type: 'select', options: ['ADMIN', 'MANAGER', 'DISPATCHER', 'ACCOUNTS', 'VIEWER'] }, { name: 'password', label: e.id ? 'New password (leave blank to keep)' : 'Password (min 8)', type: 'password' }, { name: 'is_active', label: 'Active', type: 'bool' }]} />
      <div className="flex justify-end gap-2 mt-4"><Btn onClick={() => setE(null)}>Cancel</Btn><Btn primary onClick={save}>Save</Btn></div></Modal>}</div>);
}
