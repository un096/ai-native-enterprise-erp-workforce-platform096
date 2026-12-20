import React, { useEffect, useState } from 'react';
import { Printer, Sparkles, CheckCircle2, PackageCheck } from 'lucide-react';
import { apiFetch, formatPaise } from '../lib/api';
import { AuthUser } from '../types';
import { DataTable } from '../components/DataTable';
import { useToast } from '../components/ToastContext';

export function PayrollPage({ user }: { user: AuthUser }) {
  const { pushToast } = useToast();
  const [runs, setRuns] = useState<any[]>([]);
  const [payslips, setPayslips] = useState<any[]>([]);
  const [selectedSlip, setSelectedSlip] = useState<any>(null);
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  const [year, setYear] = useState(new Date().getFullYear());
  const isFin = ['SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN'].includes(user.role);

  const load = async () => {
    const myRes = await apiFetch('/api/payroll/my-payslips');
    setPayslips(myRes.items || []);
    if (isFin) {
      const rRes = await apiFetch('/api/payroll/runs');
      setRuns(rRes.items || []);
    }
  };
  useEffect(() => { load(); }, []);

  const generateRun = async () => {
    try {
      await apiFetch('/api/payroll/runs', { method: 'POST', body: JSON.stringify({ month, year }) });
      pushToast(`Payroll run ${year}-${String(month).padStart(2, '0')} generated`, 'success');
      load();
    } catch (err: any) { pushToast(err.message, 'error'); }
  };

  const advanceRun = async (id: number, status: string) => {
    try {
      await apiFetch(`/api/payroll/runs/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      pushToast(`Payroll run moved to ${status}`, 'success');
      load();
    } catch (err: any) { pushToast(err.message, 'error'); }
  };

  const nextState: Record<string, string> = { DRAFT: 'REVIEWED', REVIEWED: 'APPROVED', APPROVED: 'PAID' };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Payroll & Compensation</h2>
          <p className="text-xs text-slate-500">Deterministic integer-paise math • Unpaid leave & approved expense sync</p>
        </div>
        {['SUPER_ADMIN', 'FINANCE_ADMIN'].includes(user.role) && (
          <div className="flex items-center gap-2">
            <input type="number" min={1} max={12} value={month} onChange={(e) => setMonth(Number(e.target.value))} className="w-16 px-2.5 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900" />
            <input type="number" min={2024} max={2030} value={year} onChange={(e) => setYear(Number(e.target.value))} className="w-20 px-2.5 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900" />
            <button onClick={generateRun} className="px-3.5 py-2 text-xs font-semibold rounded-xl bg-brand-600 text-white">Run Payroll</button>
          </div>
        )}
      </div>

      {isFin && (
        <DataTable
          data={runs}
          exportFilename="payroll-runs.csv"
          columns={[
            { key: 'year', label: 'Period', render: (r) => `${r.year}-${String(r.month).padStart(2, '0')}` },
            { key: 'item_count', label: 'Employees' },
            { key: 'total_gross_paise', label: 'Gross', render: (r) => formatPaise(r.total_gross_paise) },
            { key: 'total_deductions_paise', label: 'Deductions', render: (r) => formatPaise(r.total_deductions_paise) },
            { key: 'total_net_paise', label: 'Net Payable', render: (r) => <span className="font-semibold">{formatPaise(r.total_net_paise)}</span> },
            { key: 'status', label: 'Status' },
            {
              key: 'actions', label: 'Workflow', render: (r) =>
                nextState[r.status] && ['SUPER_ADMIN', 'FINANCE_ADMIN'].includes(user.role) ? (
                  <button onClick={() => advanceRun(r.id, nextState[r.status])} className="text-xs font-semibold text-brand-600 hover:underline">
                    Move to {nextState[r.status]}
                  </button>
                ) : null,
            },
          ]}
        />
      )}

      <div>
        <h3 className="text-sm font-semibold mb-3">My Payslips</h3>
        <DataTable
          data={payslips}
          columns={[
            { key: 'year', label: 'Period', render: (r) => `${r.year}-${String(r.month).padStart(2, '0')}` },
            { key: 'gross_paise', label: 'Gross', render: (r) => formatPaise(r.gross_paise) },
            { key: 'unpaid_leave_deduction_paise', label: 'Unpaid Leave Ded.', render: (r) => formatPaise(r.unpaid_leave_deduction_paise) },
            { key: 'reimbursement_paise', label: 'Reimbursement', render: (r) => formatPaise(r.reimbursement_paise) },
            { key: 'net_paise', label: 'Net Pay', render: (r) => <span className="font-bold text-emerald-600">{formatPaise(r.net_paise)}</span> },
            { key: 'run_status', label: 'Status' },
            {
              key: 'print', label: 'Payslip', render: (r) => (
                <button onClick={() => setSelectedSlip(r)} className="inline-flex items-center gap-1 text-xs text-brand-600 font-semibold hover:underline">
                  <Printer className="w-3.5 h-3.5" /> View / Print
                </button>
              ),
            },
          ]}
        />
      </div>

      {selectedSlip && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4" onClick={() => setSelectedSlip(null)}>
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 space-y-4 border border-slate-200 dark:border-slate-700" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center border-b pb-3 dark:border-slate-800">
              <div>
                <h4 className="font-bold">Payslip • {selectedSlip.year}-{String(selectedSlip.month).padStart(2, '0')}</h4>
                <p className="text-xs text-slate-500">{selectedSlip.employee_name} ({selectedSlip.employee_code})</p>
              </div>
              <button onClick={() => window.print()} className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-brand-600 text-white">Print</button>
            </div>
            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between"><span>Base Salary</span><span>{formatPaise(selectedSlip.base_paise)}</span></div>
              <div className="flex justify-between"><span>HRA</span><span>{formatPaise(selectedSlip.hra_paise)}</span></div>
              <div className="flex justify-between"><span>Allowances</span><span>{formatPaise(selectedSlip.allowances_paise)}</span></div>
              <div className="flex justify-between"><span>Overtime Bonus</span><span>{formatPaise(selectedSlip.overtime_bonus_paise)}</span></div>
              <div className="flex justify-between"><span>Expense Reimbursements</span><span>{formatPaise(selectedSlip.reimbursement_paise)}</span></div>
              <div className="flex justify-between text-rose-600"><span>PF Deduction</span><span>-{formatPaise(selectedSlip.pf_deduction_paise)}</span></div>
              <div className="flex justify-between text-rose-600"><span>Tax Deduction</span><span>-{formatPaise(selectedSlip.tax_deduction_paise)}</span></div>
              <div className="flex justify-between text-rose-600"><span>Unpaid Leave ({selectedSlip.unpaid_leave_days}d)</span><span>-{formatPaise(selectedSlip.unpaid_leave_deduction_paise)}</span></div>
              <div className="flex justify-between font-bold text-sm pt-2 border-t dark:border-slate-800"><span>Net Pay</span><span className="text-emerald-600">{formatPaise(selectedSlip.net_paise)}</span></div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function ExpensesPage({ user }: { user: AuthUser }) {
  const { pushToast } = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [form, setForm] = useState({ category: 'TRAVEL', amount_inr: '2500', expense_date: new Date().toISOString().slice(0, 10), merchant: '', description: '' });
  const [aiCheck, setAiCheck] = useState<any>(null);

  const load = async () => {
    const res = await apiFetch('/api/expenses');
    setItems(res.items || []);
  };
  useEffect(() => { load(); }, []);

  const checkPolicy = async () => {
    try {
      const res = await apiFetch('/api/ai/expense-check', {
        method: 'POST',
        body: JSON.stringify({
          category: form.category,
          amount_paise: Math.round(Number(form.amount_inr || 0) * 100),
          merchant: form.merchant || 'Merchant',
          description: form.description,
        }),
      });
      setAiCheck(res);
    } catch (err: any) { pushToast(err.message, 'error'); }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/expenses', {
        method: 'POST',
        body: JSON.stringify({
          category: form.category,
          amount_paise: Math.round(Number(form.amount_inr || 0) * 100),
          expense_date: form.expense_date,
          merchant: form.merchant,
          description: form.description,
        }),
      });
      pushToast('Expense submitted', 'success');
      setAiCheck(null);
      load();
    } catch (err: any) { pushToast(err.message, 'error'); }
  };

  const decide = async (id: number, decision: 'approve' | 'reject') => {
    try {
      await apiFetch(`/api/expenses/${id}/decision`, { method: 'PATCH', body: JSON.stringify({ decision }) });
      pushToast(`Expense ${decision}d`, 'success');
      load();
    } catch (err: any) { pushToast(err.message, 'error'); }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold">Expenses & Reimbursements</h2>
        <p className="text-xs text-slate-500">Policy caps, AI policy checker & finance approval syncing into payroll</p>
      </div>

      <form onSubmit={submit} className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-6 gap-3">
        <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800">
          <option value="TRAVEL">TRAVEL</option><option value="MEALS">MEALS</option><option value="SOFTWARE">SOFTWARE</option><option value="EQUIPMENT">EQUIPMENT</option><option value="TRAINING">TRAINING</option><option value="OTHER">OTHER</option>
        </select>
        <input required type="number" placeholder="Amount (INR)" value={form.amount_inr} onChange={(e) => setForm({ ...form, amount_inr: e.target.value })} className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
        <input required type="date" value={form.expense_date} onChange={(e) => setForm({ ...form, expense_date: e.target.value })} className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
        <input required placeholder="Merchant" value={form.merchant} onChange={(e) => setForm({ ...form, merchant: e.target.value })} className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
        <button type="button" onClick={checkPolicy} className="inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-semibold rounded-xl border border-brand-300 text-brand-700 dark:text-brand-300">
          <Sparkles className="w-3.5 h-3.5" /> AI Check
        </button>
        <button className="px-4 py-2 text-xs font-semibold rounded-xl bg-brand-600 text-white">Submit</button>
        {aiCheck && (
          <div className="md:col-span-6 text-xs p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800">
            <strong>{aiCheck.compliant ? 'Compliant' : 'Policy Warning'}</strong> ({aiCheck.risk_level}): {aiCheck.recommendation}
          </div>
        )}
      </form>

      <DataTable
        data={items}
        exportFilename="expenses.csv"
        columns={[
          { key: 'employee_name', label: 'Employee' },
          { key: 'category', label: 'Category' },
          { key: 'merchant', label: 'Merchant' },
          { key: 'amount_paise', label: 'Amount', render: (r) => formatPaise(r.amount_paise) },
          { key: 'expense_date', label: 'Date' },
          { key: 'status', label: 'Status' },
          {
            key: 'actions', label: 'Approve', render: (r) =>
              ['SUPER_ADMIN', 'FINANCE_ADMIN', 'MANAGER'].includes(user.role) && ['SUBMITTED', 'MANAGER_APPROVED'].includes(r.status) ? (
                <button onClick={() => decide(r.id, 'approve')} className="inline-flex items-center gap-1 text-xs text-emerald-600 font-semibold hover:underline">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                </button>
              ) : null,
          },
        ]}
      />
    </div>
  );
}

export function ProcurementPage({ user }: { user: AuthUser }) {
  const { pushToast } = useToast();
  const [vendors, setVendors] = useState<any[]>([]);
  const [pos, setPos] = useState<any[]>([]);

  const load = async () => {
    const [v, p] = await Promise.all([apiFetch('/api/vendors'), apiFetch('/api/purchase-orders')]);
    setVendors(v.items || []);
    setPos(p.items || []);
  };
  useEffect(() => { load(); }, []);

  const advancePo = async (id: number, status: string) => {
    try {
      const res = await apiFetch(`/api/purchase-orders/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      pushToast(`PO moved to ${status}${res.grn_items_synced ? ` (${res.grn_items_synced} SKU synced to inventory)` : ''}`, 'success');
      load();
    } catch (err: any) { pushToast(err.message, 'error'); }
  };

  const nextPo: Record<string, string> = { DRAFT: 'APPROVED', APPROVED: 'ORDERED', ORDERED: 'RECEIVED' };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold">Procurement & Vendors</h2>
        <p className="text-xs text-slate-500">PO lifecycle (DRAFT → APPROVED → ORDERED → RECEIVED) with GRN syncing into Inventory</p>
      </div>

      <DataTable
        data={pos}
        exportFilename="purchase-orders.csv"
        columns={[
          { key: 'po_number', label: 'PO #' },
          { key: 'vendor_name', label: 'Vendor' },
          { key: 'total_paise', label: 'Total', render: (r) => formatPaise(r.total_paise) },
          { key: 'expected_date', label: 'Expected' },
          { key: 'status', label: 'Status' },
          {
            key: 'actions', label: 'Action', render: (r) =>
              nextPo[r.status] && ['SUPER_ADMIN', 'FINANCE_ADMIN'].includes(user.role) ? (
                <button onClick={() => advancePo(r.id, nextPo[r.status])} className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline">
                  <PackageCheck className="w-3.5 h-3.5" /> {nextPo[r.status] === 'RECEIVED' ? 'Receive GRN' : `Mark ${nextPo[r.status]}`}
                </button>
              ) : null,
          },
        ]}
      />

      <DataTable
        data={vendors}
        columns={[
          { key: 'code', label: 'Code' },
          { key: 'name', label: 'Vendor Name' },
          { key: 'category', label: 'Category' },
          { key: 'contact_name', label: 'Contact' },
          { key: 'payment_terms', label: 'Terms' },
          { key: 'status', label: 'Status' },
        ]}
      />
    </div>
  );
}

export function InventoryPage() {
  const [skus, setSkus] = useState<any[]>([]);
  const [assets, setAssets] = useState<any[]>([]);
  useEffect(() => {
    Promise.all([apiFetch('/api/inventory'), apiFetch('/api/assets')]).then(([i, a]) => {
      setSkus(i.items || []);
      setAssets(a.items || []);
    });
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold">Inventory & IT Asset Management</h2>
        <p className="text-xs text-slate-500">SKUs, low-stock alerts, stock ledger & IT assets flagged on employee offboarding</p>
      </div>

      <DataTable
        data={skus}
        exportFilename="inventory-skus.csv"
        columns={[
          { key: 'sku', label: 'SKU' },
          { key: 'name', label: 'Item Name' },
          { key: 'category', label: 'Category' },
          { key: 'quantity_on_hand', label: 'On Hand', render: (r) => <span className={r.is_low_stock ? 'font-bold text-rose-600' : ''}>{r.quantity_on_hand} {r.unit}</span> },
          { key: 'reorder_level', label: 'Reorder Level' },
          { key: 'unit_cost_paise', label: 'Unit Cost', render: (r) => formatPaise(r.unit_cost_paise) },
        ]}
      />

      <DataTable
        data={assets}
        exportFilename="it-assets.csv"
        columns={[
          { key: 'asset_tag', label: 'Asset Tag' },
          { key: 'name', label: 'Asset Name' },
          { key: 'category', label: 'Category' },
          { key: 'assigned_to_name', label: 'Assigned To' },
          { key: 'status', label: 'Status', render: (r) => <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${r.status === 'FLAGGED_OFFBOARD' ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'}`}>{r.status}</span> },
        ]}
      />
    </div>
  );
}
