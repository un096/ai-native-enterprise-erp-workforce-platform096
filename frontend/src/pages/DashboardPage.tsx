import React, { useEffect, useState } from 'react';
import {
  Users,
  Wallet,
  FileWarning,
  PackageOpen,
  LifeBuoy,
  CalendarClock,
  AlertTriangle,
  Sparkles,
  RefreshCw,
} from 'lucide-react';
import { apiFetch, formatPaise } from '../lib/api';
import { ModuleKey } from '../types';

export function DashboardPage({ onNavigate }: { onNavigate: (k: ModuleKey) => void }) {
  const [data, setData] = useState<any>(null);
  const [insights, setInsights] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const [kpiRes, insRes] = await Promise.all([
        apiFetch('/api/analytics/kpis'),
        apiFetch('/api/ai/insights'),
      ]);
      setData(kpiRes);
      setInsights(insRes.alerts || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const k = data?.kpis || {};
  const cards = [
    { label: 'Active Workforce', value: k.active_employees ?? 0, sub: `${k.onboarding_employees ?? 0} onboarding`, icon: Users, color: 'text-indigo-600 bg-indigo-50 dark:bg-indigo-950/50', nav: 'employees' as ModuleKey },
    { label: 'Last Payroll Net', value: formatPaise(k.last_payroll_net_paise), sub: 'Integer-paise verified', icon: Wallet, color: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/50', nav: 'payroll' as ModuleKey },
    { label: 'Invoiced Revenue', value: formatPaise(k.total_invoiced_paise), sub: `${formatPaise(k.total_collected_paise)} collected`, icon: FileWarning, color: 'text-sky-600 bg-sky-50 dark:bg-sky-950/50', nav: 'crm' as ModuleKey },
    { label: 'Pending Leaves', value: k.pending_leaves ?? 0, sub: 'Awaiting manager decision', icon: CalendarClock, color: 'text-amber-600 bg-amber-50 dark:bg-amber-950/50', nav: 'leaves' as ModuleKey },
    { label: 'Low Stock SKUs', value: k.low_stock_skus ?? 0, sub: 'At or below reorder level', icon: PackageOpen, color: 'text-rose-600 bg-rose-50 dark:bg-rose-950/50', nav: 'inventory' as ModuleKey },
    { label: 'Open Tickets', value: k.open_tickets ?? 0, sub: `${k.sla_breached_tickets ?? 0} SLA breached`, icon: LifeBuoy, color: 'text-purple-600 bg-purple-50 dark:bg-purple-950/50', nav: 'tickets' as ModuleKey },
  ];

  const monthly = data?.charts?.monthly_revenue || [];
  const maxRev = Math.max(1, ...monthly.map((m: any) => Number(m.billed_paise || 0)));
  const depts = data?.charts?.dept_headcount || [];
  const maxDept = Math.max(1, ...depts.map((d: any) => Number(d.headcount || 0)));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Executive Overview</h2>
          <p className="text-xs text-slate-500">
            Real-time Redis-cached KPIs {data?.cached ? '• Served from Redis Cache' : '• Live DB Query'}
          </p>
        </div>
        <button
          onClick={load}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {cards.map((c) => {
          const Icon = c.icon;
          return (
            <button
              key={c.label}
              onClick={() => onNavigate(c.nav)}
              className="text-left p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm hover:border-brand-300 dark:hover:border-brand-700 transition-all"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500">{c.label}</span>
                <div className={`p-2 rounded-xl ${c.color}`}>
                  <Icon className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-3 text-2xl font-bold tabular-nums">{loading ? '...' : c.value}</div>
              <div className="mt-1 text-xs text-slate-500">{c.sub}</div>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
          <h3 className="text-sm font-semibold mb-4">Monthly Revenue vs Collection</h3>
          {monthly.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">No invoice data yet.</p>
          ) : (
            <div className="space-y-3">
              {monthly.map((m: any) => (
                <div key={m.month} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium">{m.month}</span>
                    <span className="tabular-nums text-slate-500">
                      {formatPaise(m.collected_paise)} / {formatPaise(m.billed_paise)}
                    </span>
                  </div>
                  <div className="h-2.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden flex">
                    <div
                      className="bg-brand-600 h-full rounded-full"
                      style={{ width: `${Math.round((Number(m.billed_paise) / maxRev) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
          <h3 className="text-sm font-semibold mb-4">Headcount by Department</h3>
          <div className="space-y-3">
            {depts.map((d: any) => (
              <div key={d.name} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="font-medium">{d.name}</span>
                  <span className="tabular-nums text-slate-500">{d.headcount} members</span>
                </div>
                <div className="h-2.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="bg-emerald-500 h-full rounded-full"
                    style={{ width: `${Math.round((Number(d.headcount) / maxDept) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="flex items-center gap-2 mb-4">
          <Sparkles className="w-4 h-4 text-brand-600" />
          <h3 className="text-sm font-semibold">Predictive AI Anomaly & Risk Alerts ({insights.length})</h3>
        </div>
        {insights.length === 0 ? (
          <p className="text-xs text-slate-500">All operational metrics are within normal thresholds.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {insights.slice(0, 6).map((a, idx) => (
              <div
                key={idx}
                className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40"
              >
                <AlertTriangle
                  className={`w-4 h-4 mt-0.5 shrink-0 ${
                    a.severity === 'CRITICAL' ? 'text-rose-600' : a.severity === 'HIGH' ? 'text-amber-600' : 'text-sky-600'
                  }`}
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold">{a.title}</div>
                  <div className="text-xs text-slate-500 mt-0.5">{a.detail}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
