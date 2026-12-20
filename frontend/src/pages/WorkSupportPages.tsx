import React, { useEffect, useState } from 'react';
import { apiFetch, formatPaise } from '../lib/api';
import { AuthUser } from '../types';
import { DataTable } from '../components/DataTable';
import { useToast } from '../components/ToastContext';

export function ProjectsPage() {
  const { pushToast } = useToast();
  const [projects, setProjects] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);

  const load = async () => {
    const [p, t] = await Promise.all([apiFetch('/api/projects'), apiFetch('/api/tasks')]);
    setProjects(p.items || []);
    setTasks(t.items || []);
  };
  useEffect(() => { load(); }, []);

  const moveTask = async (id: number, status: string) => {
    try {
      await apiFetch(`/api/tasks/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      pushToast(`Task moved to ${status}`, 'success');
      load();
    } catch (err: any) { pushToast(err.message, 'error'); }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold">Projects, Tasks & Timesheets</h2>
        <p className="text-xs text-slate-500">Project budgets, Kanban task statuses & billable hour tracking</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {projects.map((p) => (
          <div key={p.id} className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5">
            <div className="flex justify-between">
              <span className="text-xs font-bold text-brand-600">{p.code}</span>
              <span className="text-[11px] font-semibold">{p.status}</span>
            </div>
            <div className="font-semibold text-sm">{p.name}</div>
            <div className="text-xs text-slate-500">Budget: {formatPaise(p.budget_paise)} • Spent: {formatPaise(p.spent_paise)}</div>
            <div className="text-xs text-slate-500">{p.task_count} tasks • {p.logged_hours}h logged</div>
          </div>
        ))}
      </div>

      <DataTable
        data={tasks}
        exportFilename="tasks.csv"
        columns={[
          { key: 'project_code', label: 'Project' },
          { key: 'title', label: 'Task' },
          { key: 'assignee_name', label: 'Assignee' },
          { key: 'priority', label: 'Priority' },
          { key: 'status', label: 'Status' },
          {
            key: 'move', label: 'Update', render: (t) => (
              <select
                value={t.status}
                onChange={(e) => moveTask(t.id, e.target.value)}
                className="text-xs px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              >
                <option value="TODO">TODO</option>
                <option value="IN_PROGRESS">IN_PROGRESS</option>
                <option value="REVIEW">REVIEW</option>
                <option value="DONE">DONE</option>
              </select>
            ),
          },
        ]}
      />
    </div>
  );
}

export function CrmPage({ user }: { user: AuthUser }) {
  const { pushToast } = useToast();
  const [clients, setClients] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [aging, setAging] = useState<any>({});

  const load = async () => {
    const [c, i, a] = await Promise.all([apiFetch('/api/clients'), apiFetch('/api/invoices'), apiFetch('/api/invoices/aging')]);
    setClients(c.items || []);
    setInvoices(i.items || []);
    setAging(a.aging || {});
  };
  useEffect(() => { load(); }, []);

  const payFull = async (inv: any) => {
    const remaining = Number(inv.total_paise) - Number(inv.paid_paise);
    if (remaining <= 0) return;
    try {
      await apiFetch(`/api/invoices/${inv.id}/payments`, { method: 'POST', body: JSON.stringify({ amount_paise: remaining }) });
      pushToast(`Recorded payment for ${inv.invoice_number}`, 'success');
      load();
    } catch (err: any) { pushToast(err.message, 'error'); }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold">CRM, Clients & Invoicing</h2>
        <p className="text-xs text-slate-500">Tax-compliant invoices, payment tracking & aging summary</p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"><div className="text-xs text-slate-500">Current</div><div className="text-lg font-bold mt-1">{formatPaise(aging.current_paise)}</div></div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"><div className="text-xs text-slate-500">1–30 Days Overdue</div><div className="text-lg font-bold mt-1 text-amber-600">{formatPaise(aging.days_1_30_paise)}</div></div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"><div className="text-xs text-slate-500">31–60 Days Overdue</div><div className="text-lg font-bold mt-1 text-orange-600">{formatPaise(aging.days_31_60_paise)}</div></div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"><div className="text-xs text-slate-500">60+ Days Overdue</div><div className="text-lg font-bold mt-1 text-rose-600">{formatPaise(aging.days_60_plus_paise)}</div></div>
      </div>

      <DataTable
        data={invoices}
        exportFilename="invoices.csv"
        columns={[
          { key: 'invoice_number', label: 'Invoice #' },
          { key: 'client_name', label: 'Client' },
          { key: 'due_date', label: 'Due Date' },
          { key: 'total_paise', label: 'Total', render: (r) => formatPaise(r.total_paise) },
          { key: 'paid_paise', label: 'Paid', render: (r) => formatPaise(r.paid_paise) },
          { key: 'status', label: 'Status' },
          {
            key: 'pay', label: 'Action', render: (r) =>
              ['SUPER_ADMIN', 'FINANCE_ADMIN'].includes(user.role) && r.status !== 'PAID' ? (
                <button onClick={() => payFull(r)} className="text-xs font-semibold text-emerald-600 hover:underline">Mark Paid</button>
              ) : null,
          },
        ]}
      />

      <DataTable
        data={clients}
        columns={[
          { key: 'name', label: 'Client' },
          { key: 'industry', label: 'Industry' },
          { key: 'stage', label: 'Stage' },
          { key: 'total_billed_paise', label: 'Total Billed', render: (r) => formatPaise(r.total_billed_paise) },
          { key: 'total_paid_paise', label: 'Collected', render: (r) => formatPaise(r.total_paid_paise) },
        ]}
      />
    </div>
  );
}

export function TicketsPage({ user }: { user: AuthUser }) {
  const { pushToast } = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [form, setForm] = useState({ category: 'IT', priority: 'MEDIUM', subject: '', description: '' });

  const load = async () => {
    const res = await apiFetch('/api/tickets');
    setItems(res.items || []);
  };
  useEffect(() => { load(); }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/tickets', { method: 'POST', body: JSON.stringify(form) });
      pushToast('Ticket created', 'success');
      setForm({ category: 'IT', priority: 'MEDIUM', subject: '', description: '' });
      load();
    } catch (err: any) { pushToast(err.message, 'error'); }
  };

  const resolve = async (id: number) => {
    try {
      await apiFetch(`/api/tickets/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'RESOLVED' }) });
      pushToast('Ticket resolved', 'success');
      load();
    } catch (err: any) { pushToast(err.message, 'error'); }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold">Internal Helpdesk Ticketing</h2>
        <p className="text-xs text-slate-500">SLA priority timers, auto-routing & resolution workflow</p>
      </div>

      <form onSubmit={submit} className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-5 gap-3">
        <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800">
          <option value="IT">IT</option><option value="HR">HR</option><option value="FINANCE">FINANCE</option><option value="FACILITIES">FACILITIES</option>
        </select>
        <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800">
          <option value="LOW">LOW</option><option value="MEDIUM">MEDIUM</option><option value="HIGH">HIGH</option><option value="CRITICAL">CRITICAL</option>
        </select>
        <input required placeholder="Subject" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
        <input required placeholder="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
        <button className="px-4 py-2 text-xs font-semibold rounded-xl bg-brand-600 text-white">Create Ticket</button>
      </form>

      <DataTable
        data={items}
        exportFilename="tickets.csv"
        columns={[
          { key: 'ticket_number', label: 'Ticket #' },
          { key: 'subject', label: 'Subject' },
          { key: 'category', label: 'Category' },
          { key: 'priority', label: 'Priority' },
          { key: 'status', label: 'Status' },
          { key: 'sla_breached', label: 'SLA', render: (r) => (r.sla_breached ? <span className="text-rose-600 font-bold">BREACHED</span> : 'On Track') },
          {
            key: 'resolve', label: 'Action', render: (r) =>
              ['SUPER_ADMIN', 'SUPPORT_AGENT', 'HR_ADMIN', 'FINANCE_ADMIN'].includes(user.role) && !['RESOLVED', 'CLOSED'].includes(r.status) ? (
                <button onClick={() => resolve(r.id)} className="text-xs font-semibold text-emerald-600 hover:underline">Resolve</button>
              ) : null,
          },
        ]}
      />
    </div>
  );
}

export function AuditPage() {
  const [logs, setLogs] = useState<any[]>([]);
  useEffect(() => {
    apiFetch('/api/audit-logs?limit=100').then((r) => setLogs(r.items || []));
  }, []);

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold">Immutable Audit Logs</h2>
        <p className="text-xs text-slate-500">Every write action across all 14 ERP modules</p>
      </div>
      <DataTable
        data={logs}
        exportFilename="audit-logs.csv"
        columns={[
          { key: 'created_at', label: 'Timestamp' },
          { key: 'actor_name', label: 'Actor' },
          { key: 'action', label: 'Action' },
          { key: 'entity_type', label: 'Entity' },
          { key: 'entity_id', label: 'Entity ID' },
        ]}
      />
    </div>
  );
}

export function AiMetricsPage() {
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    apiFetch('/api/ai/metrics').then(setData);
  }, []);

  const s = data?.summary || {};
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold">AI Observability (ai_events)</h2>
        <p className="text-xs text-slate-500">Latency, token usage, Zod schema validation & fallback rate</p>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"><div className="text-xs text-slate-500">Total AI Events</div><div className="text-2xl font-bold mt-1">{s.total_events ?? 0}</div></div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"><div className="text-xs text-slate-500">Avg Latency</div><div className="text-2xl font-bold mt-1">{s.avg_latency_ms ?? 0} ms</div></div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"><div className="text-xs text-slate-500">Schema Valid</div><div className="text-2xl font-bold mt-1 text-emerald-600">{s.valid_count ?? 0}</div></div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"><div className="text-xs text-slate-500">Fallbacks</div><div className="text-2xl font-bold mt-1 text-amber-600">{s.fallback_count ?? 0}</div></div>
      </div>
      <DataTable
        data={data?.recent || []}
        columns={[
          { key: 'feature', label: 'Feature' },
          { key: 'model', label: 'Model' },
          { key: 'latency_ms', label: 'Latency (ms)' },
          { key: 'schema_valid', label: 'Valid', render: (r) => (r.schema_valid ? 'Yes' : 'No') },
          { key: 'fallback_triggered', label: 'Fallback', render: (r) => (r.fallback_triggered ? 'Yes' : 'No') },
          { key: 'error_reason', label: 'Reason' },
        ]}
      />
    </div>
  );
}
