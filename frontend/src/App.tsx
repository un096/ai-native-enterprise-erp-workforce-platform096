import React, { useEffect, useMemo, useState } from 'react';
import {
  LayoutDashboard,
  Building2,
  Users,
  Briefcase,
  Clock,
  CalendarDays,
  Target,
  Wallet,
  Receipt,
  ShoppingCart,
  Boxes,
  FolderKanban,
  Handshake,
  LifeBuoy,
  ShieldAlert,
  Activity,
  Sparkles,
  Bell,
  Moon,
  Sun,
  Menu,
  Command,
  LogOut,
  ChevronRight,
} from 'lucide-react';
import { AuthUser, ModuleKey, NavItem } from './types';
import { apiFetch, clearStoredAuth, getStoredAuth } from './lib/api';
import { ToastProvider, useToast } from './components/ToastContext';
import { CommandPalette } from './components/CommandPalette';
import { CopilotDrawer } from './components/CopilotDrawer';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { OrgPage, EmployeesPage, RecruitmentPage, AttendancePage, LeavesPage, PerformancePage } from './pages/PeoplePages';
import { PayrollPage, ExpensesPage, ProcurementPage, InventoryPage } from './pages/FinanceOpsPages';
import { ProjectsPage, CrmPage, TicketsPage, AuditPage, AiMetricsPage } from './pages/WorkSupportPages';

const NAV_ITEMS: (NavItem & { icon: React.ComponentType<{ className?: string }> })[] = [
  { key: 'dashboard', label: 'Executive Dashboard', group: 'Core', icon: LayoutDashboard },
  { key: 'org', label: 'Org & RBAC', group: 'Core', icon: Building2 },
  { key: 'employees', label: 'Employees', group: 'People & HR', icon: Users },
  { key: 'recruitment', label: 'Recruitment / ATS', group: 'People & HR', icon: Briefcase },
  { key: 'attendance', label: 'Attendance & Shifts', group: 'People & HR', icon: Clock },
  { key: 'leaves', label: 'Leave Management', group: 'People & HR', icon: CalendarDays },
  { key: 'performance', label: 'Performance & OKRs', group: 'People & HR', icon: Target },
  { key: 'payroll', label: 'Payroll & Payslips', group: 'Finance & Ops', icon: Wallet },
  { key: 'expenses', label: 'Expenses', group: 'Finance & Ops', icon: Receipt },
  { key: 'procurement', label: 'Procurement & POs', group: 'Finance & Ops', icon: ShoppingCart },
  { key: 'inventory', label: 'Inventory & Assets', group: 'Finance & Ops', icon: Boxes },
  { key: 'projects', label: 'Projects & Tasks', group: 'Projects & CRM', icon: FolderKanban },
  { key: 'crm', label: 'CRM & Invoicing', group: 'Projects & CRM', icon: Handshake },
  { key: 'tickets', label: 'Helpdesk Tickets', group: 'Support & AI', icon: LifeBuoy },
  { key: 'audit', label: 'Audit Logs', group: 'Support & AI', icon: ShieldAlert, roles: ['SUPER_ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN'] },
  { key: 'ai-observability', label: 'AI Observability', group: 'Support & AI', icon: Activity, roles: ['SUPER_ADMIN', 'HR_ADMIN'] },
];

function PortalShell() {
  const { pushToast } = useToast();
  const [user, setUser] = useState<AuthUser | null>(() => getStoredAuth().user);
  const [active, setActive] = useState<ModuleKey>('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [dark, setDark] = useState(() => localStorage.getItem('erp_theme') === 'dark');
  const [cmdOpen, setCmdOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifs, setNotifs] = useState<any[]>([]);
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('erp_theme', dark ? 'dark' : 'light');
  }, [dark]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((o) => !o);
      } else if (e.key === 'Escape') {
        setCmdOpen(false);
        setNotifOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!user) return;
    apiFetch('/api/notifications')
      .then((r) => {
        setNotifs(r.items || []);
        setUnread(r.unread_count || 0);
      })
      .catch(() => {});
  }, [user, active]);

  const visibleNav = useMemo(
    () => NAV_ITEMS.filter((i) => !i.roles || (user && i.roles.includes(user.role))),
    [user]
  );

  if (!user) {
    return <LoginPage onLogin={(u) => setUser(u)} />;
  }

  const currentItem = NAV_ITEMS.find((n) => n.key === active) || NAV_ITEMS[0];
  const groups = ['Core', 'People & HR', 'Finance & Ops', 'Projects & CRM', 'Support & AI'] as const;

  const logout = async () => {
    const { refreshToken } = getStoredAuth();
    try {
      await apiFetch('/api/auth/logout', { method: 'POST', body: JSON.stringify({ refreshToken }) });
    } catch {}
    clearStoredAuth();
    setUser(null);
    pushToast('Signed out', 'info');
  };

  const markAllRead = async () => {
    await apiFetch('/api/notifications/read-all', { method: 'POST' });
    setUnread(0);
    setNotifs((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
  };

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Sidebar */}
      <aside
        className={`${
          sidebarOpen ? 'w-64' : 'w-16'
        } shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 transition-all duration-200 flex flex-col`}
      >
        <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          {sidebarOpen && <span className="font-bold text-sm tracking-tight text-brand-600">NexusERP 2.0</span>}
          <button onClick={() => setSidebarOpen(!sidebarOpen)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <Menu className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-2.5 space-y-4">
          {groups.map((g) => {
            const items = visibleNav.filter((i) => i.group === g);
            if (!items.length) return null;
            return (
              <div key={g}>
                {sidebarOpen && (
                  <div className="px-2.5 mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">{g}</div>
                )}
                <div className="space-y-0.5">
                  {items.map((item) => {
                    const Icon = item.icon;
                    const isActive = active === item.key;
                    return (
                      <button
                        key={item.key}
                        onClick={() => setActive(item.key)}
                        title={item.label}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium transition-colors ${
                          isActive
                            ? 'bg-brand-50 text-brand-700 dark:bg-brand-950/70 dark:text-brand-300 font-semibold'
                            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        {sidebarOpen && <span className="truncate">{item.label}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800">
          {sidebarOpen ? (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate">{user.name}</div>
                <div className="text-[10px] text-slate-500 truncate">{user.role}</div>
              </div>
              <button onClick={logout} title="Sign out" className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40">
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button onClick={logout} title="Sign out" className="w-full flex justify-center p-1.5 text-slate-400 hover:text-rose-600">
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 px-6 border-b border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 backdrop-blur-md flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <span>{currentItem.group}</span>
            <ChevronRight className="w-3.5 h-3.5" />
            <span className="font-semibold text-slate-900 dark:text-slate-100">{currentItem.label}</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setCmdOpen(true)}
              className="hidden sm:inline-flex items-center gap-2 px-3 py-1.5 text-xs text-slate-500 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Command className="w-3.5 h-3.5" />
              <span>Quick Jump</span>
              <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">⌘K</kbd>
            </button>

            <button
              onClick={() => setCopilotOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl bg-brand-600 hover:bg-brand-700 text-white shadow-sm"
            >
              <Sparkles className="w-3.5 h-3.5" />
              AI Copilot
            </button>

            <div className="relative">
              <button
                onClick={() => setNotifOpen(!notifOpen)}
                className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 relative"
              >
                <Bell className="w-4 h-4" />
                {unread > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center">
                    {unread}
                  </span>
                )}
              </button>
              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl p-3 z-40">
                  <div className="flex justify-between items-center pb-2 border-b dark:border-slate-800">
                    <span className="text-xs font-semibold">Notifications</span>
                    <button onClick={markAllRead} className="text-[11px] text-brand-600 hover:underline">Mark all read</button>
                  </div>
                  <div className="max-h-64 overflow-y-auto divide-y dark:divide-slate-800">
                    {notifs.length === 0 ? (
                      <div className="py-6 text-center text-xs text-slate-500">No notifications</div>
                    ) : (
                      notifs.map((n) => (
                        <div key={n.id} className={`py-2.5 text-xs ${n.is_read ? 'opacity-60' : 'font-medium'}`}>
                          <div>{n.title}</div>
                          <div className="text-[11px] text-slate-500">{n.message}</div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              onClick={() => setDark(!dark)}
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Toggle theme"
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-7xl w-full mx-auto">
          {active === 'dashboard' && <DashboardPage onNavigate={setActive} />}
          {active === 'org' && <OrgPage user={user} />}
          {active === 'employees' && <EmployeesPage user={user} />}
          {active === 'recruitment' && <RecruitmentPage user={user} />}
          {active === 'attendance' && <AttendancePage />}
          {active === 'leaves' && <LeavesPage user={user} />}
          {active === 'performance' && <PerformancePage />}
          {active === 'payroll' && <PayrollPage user={user} />}
          {active === 'expenses' && <ExpensesPage user={user} />}
          {active === 'procurement' && <ProcurementPage user={user} />}
          {active === 'inventory' && <InventoryPage />}
          {active === 'projects' && <ProjectsPage />}
          {active === 'crm' && <CrmPage user={user} />}
          {active === 'tickets' && <TicketsPage user={user} />}
          {active === 'audit' && <AuditPage />}
          {active === 'ai-observability' && <AiMetricsPage />}
        </main>
      </div>

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        items={visibleNav}
        onSelect={setActive}
        onOpenCopilot={() => setCopilotOpen(true)}
      />
      <CopilotDrawer open={copilotOpen} onClose={() => setCopilotOpen(false)} userRole={user.role} />
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <PortalShell />
    </ToastProvider>
  );
}
