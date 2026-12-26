import { useState } from 'react';
import { api, money, openFile } from '../api.js';
import { Btn, Badge, Err, Modal, Page, DataTable, useFetch, Form, clean } from '../ui.jsx';
import { useMe } from '../App.jsx';

export function Invoices() {
  const me = useMe(); const [f, setF] = useState({ q: '', open: '' }); const [sel, setSel] = useState(null); const [err, setErr] = useState('');
  const { data, error, reload } = useFetch('/invoices?' + new URLSearchParams(clean(f)), []);
  const open = async (r) => { setErr(''); setSel(await api('/invoices/' + r.id)); };
  const act = async (path, body) => { try { setErr(''); await api(path, { method: 'POST', body }); setSel(null); reload(); } catch (e) { setErr(e.message); } };
  return (<Page title="Invoices" actions={<><input className="input w-48" placeholder="Search…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /><label className="text-sm flex items-center gap-1"><input type="checkbox" checked={!!f.open} onChange={(e) => setF({ ...f, open: e.target.checked ? 'true' : '' })} />Unpaid only</label></>}>
    <p className="text-sm text-slate-500 mb-2">Invoices are created from a delivered trip (Trips → Create invoice).</p><Err e={error} />
    <DataTable onRowClick={open} rows={data?.rows || []} columns={[{ key: 'invoice_no', label: 'No.' }, { key: 'invoice_date', label: 'Date' }, { key: 'doc_type', label: 'Type', render: (r) => r.doc_type.replace('_', ' ') }, { key: 'customer_name', label: 'Customer' }, { key: 'trip_no', label: 'Trip' },
      { key: 'total', label: 'Total', right: true, render: (r) => money(r.total) }, { key: 'received_amount', label: 'Received', right: true, render: (r) => money(r.received_amount) }, { key: 'outstanding', label: 'Outstanding', right: true, render: (r) => (r.doc_type === 'INVOICE' && r.status === 'POSTED' ? money(r.outstanding) : '') }, { key: 'status', label: 'Status', render: (r) => <Badge v={r.status} /> },
      { key: '_a', label: 'Actions', render: (r) => (<span className="flex gap-3 whitespace-nowrap"><button className="text-brand-700 hover:underline text-sm" onClick={(e) => { e.stopPropagation(); open(r); }}>View</button><button className="text-brand-700 hover:underline text-sm" onClick={(e) => { e.stopPropagation(); openFile(`/invoices/${r.id}/pdf`, `${r.invoice_no}.pdf`, true).catch((x) => window.alert(x.message)); }}>PDF</button>{r.doc_type === 'INVOICE' && r.status === 'POSTED' && me.perms.billing.delete && <button className="text-red-700 hover:underline text-sm" onClick={(e) => { e.stopPropagation(); const reason = window.prompt(`Void invoice ${r.invoice_no}? Reason:`); if (reason) act(`/invoices/${r.id}/void`, { reason }); }}>Void</button>}</span>) }]} />
    {sel && <Modal wide title={`${sel.doc_type.replace('_', ' ')} ${sel.invoice_no}`} onClose={() => setSel(null)}><Err e={err} />
      <div className="text-sm mb-2">{sel.customer_name} · {sel.invoice_date} · <Badge v={sel.status} /></div>
      <DataTable rows={sel.items || []} columns={[{ key: 'item_type', label: 'Type' }, { key: 'description', label: 'Description' }, { key: 'amount', label: 'Amount', right: true, render: (r) => money(r.amount) }, { key: 'discount_amount', label: 'Discount', right: true, render: (r) => money(r.discount_amount) }]} />
      <div className="text-sm text-right mt-2 space-y-0.5"><div>Subtotal {money(sel.subtotal)}</div>{sel.discount > 0 && <div>Discount −{money(sel.discount)}</div>}<div>Tax {money(sel.tax_amount)}</div><div className="font-semibold">Total {money(sel.total)}</div>{sel.doc_type === 'INVOICE' && <div>Received {money(sel.received_amount)} · Credited {money(sel.credited_amount)} · <b>Due {money(sel.outstanding)}</b></div>}</div>
      <div className="flex flex-wrap justify-between gap-2 mt-4"><div className="flex gap-2">
        {sel.doc_type === 'INVOICE' && sel.status === 'POSTED' && me.perms.billing.create && sel.outstanding > 0 && <Btn onClick={() => { const a = window.prompt(`Credit note amount (max ${sel.outstanding})?`); if (!a) return; const r = window.prompt('Reason?'); if (r) act(`/invoices/${sel.id}/credit-note`, { amount: Number(a), reason: r }); }}>Credit note</Btn>}
        {sel.doc_type === 'INVOICE' && sel.status === 'POSTED' && me.perms.billing.delete && <Btn danger onClick={() => { const r = window.prompt('Reason for voiding?'); if (r) act(`/invoices/${sel.id}/void`, { reason: r }); }}>Void</Btn>}</div>
        <div className="flex gap-2"><Btn onClick={() => openFile(`/invoices/${sel.id}/pdf`, `${sel.invoice_no}.pdf`, true).catch((e) => setErr(e.message))}>PDF</Btn><Btn onClick={() => setSel(null)}>Close</Btn></div></div></Modal>}</Page>);
}

export function Receipts() {
  const me = useMe(); const { data, error, reload } = useFetch('/receipts');
  const [v, setV] = useState(null); const [err, setErr] = useState('');
  const { data: open } = useFetch(v?.customer_id ? `/invoices?customer_id=${v.customer_id}&open=true` : null, [v?.customer_id]);
  const save = async () => { try { setErr(''); await api('/receipts', { method: 'POST', body: clean({ ...v, auto_allocate: true }) }); setV(null); reload(); } catch (e) { setErr(e.message); } };
  const del = async (r) => { const reason = window.prompt('Reason for voiding this receipt?'); if (!reason) return; try { await api(`/receipts/${r.id}/void`, { method: 'POST', body: { reason } }); reload(); } catch (e) { setErr(e.message); } };
  return (<Page title="Receipts" actions={me.perms.billing.create && <Btn primary onClick={() => { setErr(''); setV({ method: 'CASH', receipt_date: new Date().toISOString().slice(0, 10) }); }}>+ Receive payment</Btn>}>
    <Err e={error || (!v && err)} />
    <DataTable rows={data?.rows || []} columns={[{ key: 'receipt_no', label: 'No.' }, { key: 'receipt_date', label: 'Date' }, { key: 'customer_name', label: 'Customer' }, { key: 'method', label: 'Method' }, { key: 'reference', label: 'Reference' }, { key: 'amount', label: 'Amount', right: true, render: (r) => money(r.amount) }, { key: 'unallocated', label: 'Unallocated', right: true, render: (r) => money(r.unallocated) },
      { key: 'status', label: 'Status', render: (r) => <Badge v={r.status} /> }, { key: 'x', label: '', render: (r) => (r.status === 'POSTED' && me.perms.billing.delete ? <button className="text-red-700 text-xs" onClick={() => del(r)}>void</button> : null) }]} />
    {v && <Modal title="Receive payment" onClose={() => setV(null)}><Err e={err} />
      <Form cols={1} fields={[{ name: 'customer_id', label: 'Customer', type: 'fk', url: '/customers', req: true }, { name: 'amount', label: 'Amount', type: 'number', req: true }, { name: 'method', label: 'Method', type: 'select', options: ['CASH', 'BANK', 'CHEQUE'] }, { name: 'reference', label: 'Reference / cheque no.' }, { name: 'receipt_date', label: 'Date', type: 'date' }]} value={v} onChange={setV} />
      {open?.rows?.length > 0 && <div className="text-sm mt-3"><div className="font-medium">Open invoices (paid oldest first)</div>{open.rows.map((i) => <div key={i.id} className="flex justify-between"><span>{i.invoice_no} · {i.invoice_date}</span><span>{money(i.outstanding)}</span></div>)}</div>}
      <div className="flex justify-end gap-2 mt-4"><Btn onClick={() => setV(null)}>Cancel</Btn><Btn primary onClick={save}>Save</Btn></div></Modal>}</Page>);
}
