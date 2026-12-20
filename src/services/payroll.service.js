'use strict';

/**
 * Deterministic integer-paise/cent Payroll Calculator.
 * Zero floating point, zero LLM math.
 * All monetary inputs & outputs are non-negative integers in paise (1 INR = 100 paise).
 */
function computePayrollItem({
  basePaise,
  hraPaise = 0,
  allowancesPaise = 0,
  pfDeductionPaise = 0,
  taxDeductionPaise = 0,
  unpaidLeaveDays = 0,
  overtimeMinutes = 0,
  reimbursementPaise = 0,
  workingDaysInMonth = 22,
}) {
  const base = Math.trunc(Number(basePaise) || 0);
  const hra = Math.trunc(Number(hraPaise) || 0);
  const allowances = Math.trunc(Number(allowancesPaise) || 0);
  const pf = Math.trunc(Number(pfDeductionPaise) || 0);
  const tax = Math.trunc(Number(taxDeductionPaise) || 0);
  const reimbursement = Math.trunc(Number(reimbursementPaise) || 0);

  // Per-day base rate in integer paise (floor division)
  const perDayBasePaise = workingDaysInMonth > 0 ? Math.floor(base / workingDaysInMonth) : 0;
  // Unpaid leave deduction (supports half-day e.g. 0.5 via Math.round(unpaidLeaveDays * 10) / 10)
  const unpaidTenths = Math.max(0, Math.round(Number(unpaidLeaveDays || 0) * 10));
  const unpaidLeaveDeductionPaise = Math.floor((perDayBasePaise * unpaidTenths) / 10);

  // Overtime bonus: 1.5x hourly rate (base / (workingDays * 8 hours)), integer paise
  const totalMinutes = Math.max(0, Math.trunc(Number(overtimeMinutes) || 0));
  const hourlyBasePaise = workingDaysInMonth > 0 ? Math.floor(base / (workingDaysInMonth * 8)) : 0;
  const overtimeBonusPaise = Math.floor((hourlyBasePaise * 3 * totalMinutes) / (2 * 60));

  const grossPaise = base + hra + allowances + overtimeBonusPaise + reimbursement;
  const totalDeductionsPaise = pf + tax + unpaidLeaveDeductionPaise;
  const netPaise = Math.max(0, grossPaise - totalDeductionsPaise);

  return {
    base_paise: base,
    hra_paise: hra,
    allowances_paise: allowances,
    overtime_bonus_paise: overtimeBonusPaise,
    reimbursement_paise: reimbursement,
    pf_deduction_paise: pf,
    tax_deduction_paise: tax,
    unpaid_leave_deduction_paise: unpaidLeaveDeductionPaise,
    unpaid_leave_days: unpaidTenths / 10,
    gross_paise: grossPaise,
    total_deductions_paise: totalDeductionsPaise,
    net_paise: netPaise,
  };
}

const VALID_PAYROLL_TRANSITIONS = {
  DRAFT: ['REVIEWED'],
  REVIEWED: ['APPROVED', 'DRAFT'],
  APPROVED: ['PAID'],
  PAID: [],
};

module.exports = { computePayrollItem, VALID_PAYROLL_TRANSITIONS };
