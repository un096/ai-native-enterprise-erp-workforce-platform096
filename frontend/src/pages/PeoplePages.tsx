import React, { useEffect, useState } from 'react';
import { Sparkles, Clock, UserPlus, Check, X, LogOut } from 'lucide-react';
import { apiFetch, formatPaise } from '../lib/api';
import { AuthUser } from '../types';
import { DataTable } from '../components/DataTable';
import { useToast } from '../components/ToastContext';

export function OrgPage({ user }: { user: AuthUser }) {
  const { pushToast } = useToast();
  const [users, setUsers] = useState<any[]>([]);
  const [depts, setDepts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [deptForm, setDeptForm] = useState({ name: '', code: '', budget_paise: 50000000 });

  const load = async () => {
    setLoading(true);
    try {
      const [uRes, dRes] = await Promise.all([apiFetch('/api/users?limit=100'), apiFetch('/api/departments')]);
      setUsers(uRes.items || []);
      setDepts(dRes.items || []);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const createDept = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/departments', { method: 'POST', body: JSON.stringify(deptForm) });
      pushToast('Department created', 'success');
      setDeptForm({ name: '', code: '', budget_paise: 50000000 });
      load();
    } catch (err: any) { pushToast(err.message, 'error'); }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Organization & RBAC</h2>
          <p className="text-xs text-slate-500">6 Enterprise Roles & Department Budgets</p>
        </div>
        {['SUPER_ADMIN', 'HR_ADMIN'].includes(user.role) && (
          <form onSubmit={createDept} className="flex flex-wrap gap-2">
            <input placeholder="Dept Name" required value={deptForm.name} onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })} className="px-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900" />
            <input placeholder="CODE" required value={deptForm.code} onChange={(e) => setDeptForm({ ...deptForm, code: e.target.value.toUpperCase() })} className="w-24 px-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900" />
            <button className="px-3 py-1.5 text-xs font-semibold rounded-xl bg-brand-600 text-white">+ Dept</button>
          </form>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3">
        {depts.map((d) => (
          <div key={d.id} className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-xs font-bold text-brand-600">{d.code}</div>
            <div className="font-semibold text-sm mt-0.5">{d.name}</div>
            <div className="text-xs text-slate-500 mt-2">{d.headcount} active • {formatPaise(d.budget_paise)}</div>
          </div>
        ))}
      </div>

      <DataTable
        data={users}
        loading={loading}
        exportFilename="users-rbac.csv"
        columns={[
          { key: 'name', label: 'Name' },
          { key: 'email', label: 'Email' },
          { key: 'role', label: 'Role', render: (r) => <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">{r.role}</span> },
          { key: 'department_name', label: 'Department' },
          { key: 'is_active', label: 'Status', render: (r) => (r.is_active ? 'Active' : 'Inactive') },
        ]}
      />
    </div>
  );
}

export function EmployeesPage({ user }: { user: AuthUser }) {
  const { pushToast } = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', job_title: '', join_date: new Date().toISOString().slice(0, 10), base_paise: 8000000 });

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/employees?limit=100');
      setItems(res.items || []);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const addEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/employees', { method: 'POST', body: JSON.stringify(form) });
      pushToast('Employee onboarded', 'success');
      setShowAdd(false);
      load();
    } catch (err: any) { pushToast(err.message, 'error'); }
  };

  const offboard = async (id: number) => {
    try {
      const res = await apiFetch(`/api/employees/${id}/offboard`, { method: 'POST', body: JSON.stringify({}) });
      pushToast(`Offboarded. ${res.flagged_assets?.length || 0} IT asset(s) flagged.`, 'info');
      load();
    } catch (err: any) { pushToast(err.message, 'error'); }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold">Employee Directory & Lifecycle</h2>
          <p className="text-xs text-slate-500">Onboarding checklists, masked tax/bank info, and offboarding asset flags</p>
        </div>
        {['SUPER_ADMIN', 'HR_ADMIN'].includes(user.role) && (
          <button onClick={() => setShowAdd(!showAdd)} className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-brand-600 text-white">
            <UserPlus className="w-3.5 h-3.5" /> Add Employee
          </button>
        )}
      </div>

      {showAdd && (
        <form onSubmit={addEmployee} className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-5 gap-3">
          <input required placeholder="Full Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
          <input required type="email" placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
          <input required placeholder="Job Title" value={form.job_title} onChange={(e) => setForm({ ...form, job_title: e.target.value })} className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
          <input required type="date" value={form.join_date} onChange={(e) => setForm({ ...form, join_date: e.target.value })} className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
          <button className="px-4 py-2 text-xs font-semibold rounded-xl bg-emerald-600 text-white">Save Employee</button>
        </form>
      )}

      <DataTable
        data={items}
        loading={loading}
        exportFilename="employees.csv"
        columns={[
          { key: 'employee_code', label: 'Code' },
          { key: 'name', label: 'Name' },
          { key: 'job_title', label: 'Title' },
          { key: 'department_name', label: 'Dept' },
          { key: 'bank_account_masked', label: 'Bank (Masked)' },
          { key: 'status', label: 'Status', render: (r) => <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${r.status === 'ACTIVE' ? 'bg-emerald-50 text-emerald-700' : r.status === 'OFFBOARDED' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-700'}`}>{r.status}</span> },
          {
            key: 'actions', label: 'Actions', render: (r) =>
              ['SUPER_ADMIN', 'HR_ADMIN'].includes(user.role) && r.status !== 'OFFBOARDED' ? (
                <button onClick={() => offboard(r.id)} className="inline-flex items-center gap-1 text-xs text-rose-600 hover:underline">
                  <LogOut className="w-3 h-3" /> Offboard
                </button>
              ) : null,
          },
        ]}
      />
    </div>
  );
}

export function RecruitmentPage({ user }: { user: AuthUser }) {
  const { pushToast } = useToast();
  const [reqs, setReqs] = useState<any[]>([]);
  const [cands, setCands] = useState<any[]>([]);
  const [screenResult, setScreenResult] = useState<any>(null);

  const load = async () => {
    const [r, c] = await Promise.all([apiFetch('/api/recruitment/requisitions'), apiFetch('/api/recruitment/candidates')]);
    setReqs(r.items || []);
    setCands(c.items || []);
  };
  useEffect(() => { load(); }, []);

  const screenCandidate = async (c: any) => {
    try {
      const res = await apiFetch('/api/ai/resume-screen', {
        method: 'POST',
        body: JSON.stringify({
          requisition_title: c.requisition_title || 'Software Engineer',
          resume_text: c.resume_text || `${c.name} experienced in TypeScript, Node.js, MySQL, React`,
        }),
      });
      setScreenResult({ name: c.name, ...res });
      pushToast(`AI Screened ${c.name}: ${res.score}/100 (${res.fit_level})`, 'success');
    } catch (err: any) { pushToast(err.message, 'error'); }
  };

  const convert = async (id: number) => {
    try {
      const res = await apiFetch(`/api/recruitment/candidates/${id}/convert`, { method: 'POST', body: JSON.stringify({}) });
      pushToast(`Converted to employee ${res.employeeCode}`, 'success');
      load();
    } catch (err: any) { pushToast(err.message, 'error'); }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold">Recruitment / ATS</h2>
        <p className="text-xs text-slate-500">Job requisitions, candidate pipeline, AI resume screening & convert-to-employee</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {reqs.map((r) => (
          <div key={r.id} className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="flex justify-between items-start">
              <div className="font-semibold text-sm">{r.title}</div>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold">{r.status}</span>
            </div>
            <div className="text-xs text-slate-500 mt-1">{r.department_name || 'General'} • {r.location}</div>
            <div className="text-xs font-medium mt-3">{r.candidate_count} candidate(s) • Headcount {r.headcount}</div>
          </div>
        ))}
      </div>

      {screenResult && (
        <div className="p-4 rounded-2xl border border-brand-200 bg-brand-50/50 dark:bg-brand-950/30 dark:border-brand-800 text-xs space-y-1">
          <div className="font-bold flex items-center gap-1.5"><Sparkles className="w-3.5 h-3.5 text-brand-600" /> AI Resume Screen: {screenResult.name} — Score {screenResult.score}/100 ({screenResult.fit_level})</div>
          <p>{screenResult.summary}</p>
        </div>
      )}

      <DataTable
        data={cands}
        exportFilename="candidates.csv"
        columns={[
          { key: 'name', label: 'Candidate' },
          { key: 'email', label: 'Email' },
          { key: 'requisition_title', label: 'Role' },
          { key: 'stage', label: 'Stage' },
          { key: 'score', label: 'Score' },
          {
            key: 'actions', label: 'Actions', render: (c) => (
              <div className="flex gap-2">
                {['SUPER_ADMIN', 'HR_ADMIN', 'MANAGER'].includes(user.role) && (
                  <button onClick={() => screenCandidate(c)} className="text-xs text-brand-600 font-semibold hover:underline">AI Screen</button>
                )}
                {['SUPER_ADMIN', 'HR_ADMIN'].includes(user.role) && !c.converted_employee_id && (
                  <button onClick={() => convert(c.id)} className="text-xs text-emerald-600 font-semibold hover:underline">Convert to Employee</button>
                )}
              </div>
            ),
          },
        ]}
      />
    </div>
  );
}

export function AttendancePage() {
  const { pushToast } = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/attendance?limit=60');
      setItems(res.items || []);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const clock = async (type: 'clock-in' | 'clock-out') => {
    try {
      const res = await apiFetch(`/api/attendance/${type}`, { method: 'POST' });
      pushToast(`${type === 'clock-in' ? 'Clocked in' : 'Clocked out'} (${res.work_date})`, 'success');
      load();
    } catch (err: any) { pushToast(err.message, 'error'); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Attendance, Shifts & Roster</h2>
          <p className="text-xs text-slate-500">Auto-synced with approved leaves (ON_LEAVE) & overtime math</p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => clock('clock-in')} className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-emerald-600 text-white"><Clock className="w-3.5 h-3.5" /> Clock In</button>
          <button onClick={() => clock('clock-out')} className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-slate-800 text-white dark:bg-slate-700"><Clock className="w-3.5 h-3.5" /> Clock Out</button>
        </div>
      </div>

      <DataTable
        data={items}
        loading={loading}
        exportFilename="attendance.csv"
        columns={[
          { key: 'work_date', label: 'Date' },
          { key: 'employee_name', label: 'Employee' },
          { key: 'status', label: 'Status' },
          { key: 'late_minutes', label: 'Late (min)' },
          { key: 'overtime_minutes', label: 'Overtime (min)' },
          { key: 'notes', label: 'Notes' },
        ]}
      />
    </div>
  );
}

export function LeavesPage({ user }: { user: AuthUser }) {
  const { pushToast } = useToast();
  const [leaves, setLeaves] = useState<any[]>([]);
  const [pending, setPending] = useState<any[]>([]);
  const [balances, setBalances] = useState<any[]>([]);
  const [aiMessage, setAiMessage] = useState('');
  const [aiResult, setAiResult] = useState<any>(null);
  const [manual, setManual] = useState({ leave_type: 'casual', start_date: '', end_date: '', reason: '', urgency: 'medium' });

  const load = async () => {
    const [myRes, balRes] = await Promise.all([apiFetch('/api/leaves/me'), apiFetch('/api/leaves/balances')]);
    setLeaves(myRes.leaves || []);
    setBalances(balRes.balances || []);
    if (['MANAGER', 'HR_ADMIN', 'SUPER_ADMIN'].includes(user.role)) {
      const pRes = await apiFetch('/api/leaves/pending');
      setPending(pRes.leaves || []);
    }
  };
  useEffect(() => { load(); }, []);

  const askAi = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch('/api/ai/leave-assistant', { method: 'POST', body: JSON.stringify({ message: aiMessage }) });
      setAiResult(res);
      if (res.status === 'fallback') pushToast('AI fallback: please use the manual form', 'info');
    } catch (err: any) { pushToast(err.message, 'error'); }
  };

  const confirmAiDraft = async () => {
    if (!aiResult?.next_action?.body) return;
    try {
      await apiFetch('/api/leaves', { method: 'POST', body: JSON.stringify(aiResult.next_action.body) });
      pushToast('Leave submitted!', 'success');
      setAiResult(null);
      setAiMessage('');
      load();
    } catch (err: any) { pushToast(err.message, 'error'); }
  };

  const submitManual = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/leaves', { method: 'POST', body: JSON.stringify(manual) });
      pushToast('Leave submitted!', 'success');
      load();
    } catch (err: any) { pushToast(err.message, 'error'); }
  };

  const decide = async (id: number, decision: 'approve' | 'reject') => {
    try {
      await apiFetch(`/api/leaves/${id}/decision`, { method: 'PATCH', body: JSON.stringify({ decision }) });
      pushToast(`Leave ${decision}d (synced to Attendance & Payroll)`, 'success');
      load();
    } catch (err: any) { pushToast(err.message, 'error'); }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold">Leave Management & AI Leave Assistant</h2>
        <p className="text-xs text-slate-500">Approved leaves auto-sync to Attendance (ON_LEAVE); unpaid leaves auto-deduct in Payroll</p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {balances.map((b) => (
          <div key={b.leave_type} className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-xs uppercase font-semibold text-slate-500">{b.leave_type} Leave</div>
            <div className="text-2xl font-bold mt-1">{b.remaining_days} <span className="text-xs font-normal text-slate-400">/ {b.allocated_days}d</span></div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold"><Sparkles className="w-4 h-4 text-brand-600" /> AI Leave Assistant</div>
          <form onSubmit={askAi} className="flex gap-2">
            <input required value={aiMessage} onChange={(e) => setAiMessage(e.target.value)} placeholder="e.g. I need 2 days of casual leave next Monday and Tuesday" className="flex-1 px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
            <button className="px-4 py-2 text-xs font-semibold rounded-xl bg-brand-600 text-white">Draft</button>
          </form>
          {aiResult?.draft && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 text-xs space-y-2">
              <div><strong>Type:</strong> {aiResult.draft.leave_type} • <strong>Dates:</strong> {aiResult.draft.start_date} to {aiResult.draft.end_date} ({aiResult.eligibility?.working_days}d)</div>
              <div><strong>Eligible:</strong> {aiResult.eligibility?.passed ? 'Yes' : 'No'} — {aiResult.eligibility?.reasons?.join(', ') || 'All guardrails passed'}</div>
              {aiResult.next_action?.type === 'confirm_and_submit' && (
                <button onClick={confirmAiDraft} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold">Confirm & Submit</button>
              )}
            </div>
          )}
        </div>

        <form onSubmit={submitManual} className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-3">
          <div className="col-span-2 text-sm font-semibold">Manual Leave Request</div>
          <select value={manual.leave_type} onChange={(e) => setManual({ ...manual, leave_type: e.target.value })} className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800">
            <option value="casual">Casual</option><option value="sick">Sick</option><option value="earned">Earned</option><option value="unpaid">Unpaid</option>
          </select>
          <input required placeholder="Reason" value={manual.reason} onChange={(e) => setManual({ ...manual, reason: e.target.value })} className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
          <input required type="date" value={manual.start_date} onChange={(e) => setManual({ ...manual, start_date: e.target.value })} className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
          <input required type="date" value={manual.end_date} onChange={(e) => setManual({ ...manual, end_date: e.target.value })} className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
          <button className="col-span-2 py-2 text-xs font-semibold rounded-xl bg-slate-900 text-white dark:bg-brand-600">Submit Leave</button>
        </form>
      </div>

      {pending.length > 0 && (
        <DataTable
          data={pending}
          columns={[
            { key: 'employee_name', label: 'Employee' },
            { key: 'leave_type', label: 'Type' },
            { key: 'start_date', label: 'Start' },
            { key: 'end_date', label: 'End' },
            { key: 'working_days', label: 'Days' },
            {
              key: 'actions', label: 'Decision', render: (r) => (
                <div className="flex gap-2">
                  <button onClick={() => decide(r.id, 'approve')} className="p-1.5 rounded-lg bg-emerald-50 text-emerald-700"><Check className="w-3.5 h-3.5" /></button>
                  <button onClick={() => decide(r.id, 'reject')} className="p-1.5 rounded-lg bg-rose-50 text-rose-700"><X className="w-3.5 h-3.5" /></button>
                </div>
              ),
            },
          ]}
        />
      )}

      <DataTable
        data={leaves}
        exportFilename="my-leaves.csv"
        columns={[
          { key: 'leave_type', label: 'Type' },
          { key: 'start_date', label: 'Start' },
          { key: 'end_date', label: 'End' },
          { key: 'working_days', label: 'Days' },
          { key: 'status', label: 'Status' },
          { key: 'source', label: 'Source' },
        ]}
      />
    </div>
  );
}

export function PerformancePage() {
  const [okrs, setOkrs] = useState<any[]>([]);
  const [reviews, setReviews] = useState<any[]>([]);
  useEffect(() => {
    Promise.all([apiFetch('/api/performance/okrs'), apiFetch('/api/performance/reviews')]).then(([o, r]) => {
      setOkrs(o.items || []);
      setReviews(r.items || []);
    });
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold">Performance Reviews & OKRs</h2>
        <p className="text-xs text-slate-500">Quarterly review cycles, department OKRs & self/manager ratings</p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {okrs.map((o) => (
          <div key={o.id} className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex justify-between items-center">
              <span className="font-semibold text-sm">{o.title}</span>
              <span className="text-xs font-bold text-brand-600">{o.progress_pct}%</span>
            </div>
            <div className="h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
              <div className="h-full bg-brand-600 rounded-full" style={{ width: `${o.progress_pct}%` }} />
            </div>
            <div className="text-xs text-slate-500">{o.owner_name} • {o.department_name || 'Org'} • {o.status}</div>
          </div>
        ))}
      </div>
      <DataTable
        data={reviews}
        columns={[
          { key: 'cycle_name', label: 'Cycle' },
          { key: 'employee_name', label: 'Employee' },
          { key: 'reviewer_name', label: 'Reviewer' },
          { key: 'self_rating', label: 'Self' },
          { key: 'manager_rating', label: 'Manager' },
          { key: 'status', label: 'Status' },
        ]}
      />
    </div>
  );
}
