'use strict';

/**
 * Enterprise 14-Module Seed Script (idempotent).
 * Seeds: 1 org, 5 departments, 15 employees across all 6 roles, 30 days attendance,
 * leaves, 1 payroll run, 4 vendors, 6 POs, 12 SKUs, 10 assets, 4 clients, 8 invoices,
 * 3 projects, 10 tasks, 8 tickets, 3 job requisitions, OKRs, expenses, and ai_events.
 */

require('dotenv').config({ quiet: true });

const { randomUUID } = require('crypto');
const bcrypt = require('bcryptjs');
const mysql = require('mysql2/promise');
const { loadConfig } = require('../src/config');
const { buildConnectionOptions } = require('../src/db/pool');
const { computePayrollItem } = require('../src/services/payroll.service');
const { todayInTimeZone } = require('../src/utils/dates');
const { describeError } = require('../src/utils/describeError');

const BALANCES = { sick: 12, casual: 10, earned: 15 };

const DEPARTMENTS = [
  { name: 'Engineering', code: 'ENG', budget: 120000000 },
  { name: 'Human Resources', code: 'HR', budget: 40000000 },
  { name: 'Finance', code: 'FIN', budget: 50000000 },
  { name: 'Operations', code: 'OPS', budget: 60000000 },
  { name: 'Customer Support', code: 'SUP', budget: 35000000 },
];

const USERS = [
  { name: 'Aarav Admin', email: 'admin@erp.local', role: 'SUPER_ADMIN', dept: 'ENG', title: 'VP Engineering & Admin', base: 18000000 },
  { name: 'Priya HR', email: 'hr@erp.local', role: 'HR_ADMIN', dept: 'HR', title: 'Head of People', base: 14000000 },
  { name: 'Rohan Finance', email: 'finance@erp.local', role: 'FINANCE_ADMIN', dept: 'FIN', title: 'Finance Controller', base: 15000000 },
  { name: 'Meera Manager', email: 'manager@erp.local', role: 'MANAGER', dept: 'ENG', title: 'Engineering Manager', base: 16000000 },
  { name: 'Arun Employee', email: 'arun@erp.local', role: 'EMPLOYEE', dept: 'ENG', title: 'Senior Backend Engineer', base: 11000000 },
  { name: 'Divya Employee', email: 'divya@erp.local', role: 'EMPLOYEE', dept: 'ENG', title: 'Frontend Engineer', base: 9500000 },
  { name: 'Kiran Employee', email: 'kiran@erp.local', role: 'EMPLOYEE', dept: 'ENG', title: 'QA Automation Engineer', base: 8500000 },
  { name: 'Vikram Support', email: 'support@erp.local', role: 'SUPPORT_AGENT', dept: 'SUP', title: 'IT & Helpdesk Lead', base: 8000000 },
  { name: 'Sneha Ops', email: 'sneha@erp.local', role: 'MANAGER', dept: 'OPS', title: 'Procurement Manager', base: 13000000 },
  { name: 'Kabir Dev', email: 'kabir@erp.local', role: 'EMPLOYEE', dept: 'ENG', title: 'DevOps Engineer', base: 10500000 },
  { name: 'Ananya Fin', email: 'ananya@erp.local', role: 'EMPLOYEE', dept: 'FIN', title: 'Payroll Analyst', base: 7800000 },
  { name: 'Devika HR', email: 'devika@erp.local', role: 'EMPLOYEE', dept: 'HR', title: 'Talent Specialist', base: 7500000 },
  { name: 'Nikhil Ops', email: 'nikhil@erp.local', role: 'EMPLOYEE', dept: 'OPS', title: 'Inventory Coordinator', base: 7000000 },
  { name: 'Tara Support', email: 'tara@erp.local', role: 'SUPPORT_AGENT', dept: 'SUP', title: 'Support Engineer', base: 7200000 },
  { name: 'Rahul Intern', email: 'rahul@erp.local', role: 'EMPLOYEE', dept: 'ENG', title: 'Software Intern', base: 3500000 },
];

function dateDaysAgo(days) {
  const d = new Date(Date.now() - days * 86400000);
  return d.toISOString().slice(0, 10);
}

async function main() {
  const config = loadConfig();
  if (config.nodeEnv === 'production' && !process.argv.includes('--force')) {
    throw new Error('Refusing to seed demo users in production without --force.');
  }

  const password = process.env.SEED_PASSWORD || 'Demo@12345';
  const hash = await bcrypt.hash(password, 10);
  const year = Number(todayInTimeZone(config.appTimezone).slice(0, 4));
  const conn = await mysql.createConnection(buildConnectionOptions(config.db));

  try {
    // 1. Organization & Legacy Team
    await conn.query(
      `INSERT INTO organizations (name, slug, domain, timezone, currency)
       VALUES ('NexusERP Technologies', 'nexuserp', 'erp.local', 'Asia/Kolkata', 'INR')
       ON DUPLICATE KEY UPDATE name = VALUES(name)`
    );
    const [[org]] = await conn.query("SELECT id FROM organizations WHERE slug = 'nexuserp'");

    await conn.query(
      `INSERT INTO teams (name, min_available_ratio) VALUES ('Engineering', 0.50)
       ON DUPLICATE KEY UPDATE min_available_ratio = VALUES(min_available_ratio)`
    );
    const [[team]] = await conn.query("SELECT id FROM teams WHERE name = 'Engineering'");

    // 2. 5 Departments
    const deptIds = {};
    for (const d of DEPARTMENTS) {
      await conn.query(
        `INSERT INTO departments (org_id, name, code, budget_paise) VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE name = VALUES(name), budget_paise = VALUES(budget_paise)`,
        [org.id, d.name, d.code, d.budget]
      );
      const [[row]] = await conn.query('SELECT id FROM departments WHERE org_id = ? AND code = ?', [org.id, d.code]);
      deptIds[d.code] = row.id;
    }

    // 3. 15 Users & Employees + Salary Structures + Leave Balances
    const userIds = {};
    const empIds = {};
    for (let i = 0; i < USERS.length; i++) {
      const u = USERS[i];
      const dId = deptIds[u.dept];
      await conn.query(
        `INSERT INTO users (org_id, name, email, password_hash, role, team_id, department_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE org_id = VALUES(org_id), name = VALUES(name), role = VALUES(role),
                                 team_id = VALUES(team_id), department_id = VALUES(department_id), password_hash = VALUES(password_hash)`,
        [org.id, u.name, u.email, hash, u.role, team.id, dId]
      );
      const [[uRow]] = await conn.query('SELECT id FROM users WHERE email = ?', [u.email]);
      userIds[u.email] = uRow.id;

      const code = `EMP-${String(i + 1).padStart(4, '0')}`;
      await conn.query(
        `INSERT INTO employees (user_id, org_id, department_id, employee_code, job_title, status, join_date, location, bank_account_masked, tax_id_masked)
         VALUES (?, ?, ?, ?, ?, 'ACTIVE', '2025-01-15', 'Bengaluru', 'XXXX-XXXX-4821', 'ABCDE****F')
         ON DUPLICATE KEY UPDATE job_title = VALUES(job_title), department_id = VALUES(department_id)`,
        [uRow.id, org.id, dId, code, u.title]
      );
      const [[eRow]] = await conn.query('SELECT id FROM employees WHERE user_id = ?', [uRow.id]);
      empIds[u.email] = eRow.id;

      await conn.query(
        `INSERT INTO salary_structures (employee_id, base_paise, hra_paise, allowances_paise, pf_deduction_paise, tax_deduction_paise, effective_from)
         VALUES (?, ?, ?, ?, ?, ?, '2025-01-15')
         ON DUPLICATE KEY UPDATE base_paise = VALUES(base_paise)`,
        [eRow.id, u.base, Math.round(u.base * 0.3), Math.round(u.base * 0.1), Math.round(u.base * 0.12), Math.round(u.base * 0.1)]
      );

      for (const [type, days] of Object.entries(BALANCES)) {
        for (const y of [year, year + 1]) {
          await conn.query(
            `INSERT INTO leave_balances (user_id, leave_type, year, allocated_days) VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE allocated_days = VALUES(allocated_days)`,
            [uRow.id, type, y, days]
          );
        }
      }
    }

    // 4. Shifts & 30 Days of Attendance
    await conn.query(`INSERT IGNORE INTO shifts (id, org_id, name, start_time, end_time, grace_minutes, work_hours) VALUES (1, ?, 'General Shift', '09:30:00', '18:30:00', 15, 8.00)`, [org.id]);
    const attUsers = [userIds['arun@erp.local'], userIds['divya@erp.local'], userIds['kiran@erp.local'], userIds['kabir@erp.local']];
    for (let d = 1; d <= 30; d++) {
      const wd = dateDaysAgo(d);
      for (let idx = 0; idx < attUsers.length; idx++) {
        const ot = idx === 0 && d <= 10 ? 45 : 0; // Triggers burnout alert for Arun in AI Insights
        const late = idx === 2 && d % 5 === 0 ? 25 : 0;
        await conn.query(
          `INSERT IGNORE INTO attendance_records (user_id, shift_id, work_date, status, late_minutes, overtime_minutes)
           VALUES (?, 1, ?, ?, ?, ?)`,
          [attUsers[idx], wd, late > 0 ? 'LATE' : 'PRESENT', late, ot]
        );
      }
    }

    // 5. 12 Inventory SKUs & 10 IT Assets
    const skus = [
      ['SKU-MBP-14', 'MacBook Pro 14 M3', 'Hardware', 'pcs', 4, 5, 16500000],
      ['SKU-MON-27', 'Dell 27" 4K Monitor', 'Hardware', 'pcs', 14, 5, 3200000],
      ['SKU-KBD-MX', 'Logitech MX Mechanical', 'Peripherals', 'pcs', 3, 8, 1200000],
      ['SKU-MSE-MX', 'Logitech MX Master 3S', 'Peripherals', 'pcs', 18, 6, 850000],
      ['SKU-DOC-USB', 'CalDigit TS4 Dock', 'Peripherals', 'pcs', 2, 4, 2800000],
      ['SKU-CAM-4K', 'Logitech Brio 4K', 'Peripherals', 'pcs', 9, 4, 1500000],
      ['SKU-CHR-ERG', 'Herman Miller Aeron', 'Furniture', 'pcs', 6, 3, 9500000],
      ['SKU-DSK-STD', 'Standing Desk Dual Motor', 'Furniture', 'pcs', 11, 4, 3800000],
      ['SKU-SSD-2TB', 'Samsung T7 2TB SSD', 'Storage', 'pcs', 15, 5, 1400000],
      ['SKU-NET-AP', 'Ubiquiti UniFi 6 Pro', 'Networking', 'pcs', 5, 3, 1600000],
      ['SKU-LIC-JET', 'JetBrains All Products', 'Software', 'seat', 22, 5, 2100000],
      ['SKU-LIC-FIG', 'Figma Organization Seat', 'Software', 'seat', 12, 3, 450000],
    ];
    for (const [sku, name, cat, unit, qty, reorder, cost] of skus) {
      await conn.query(
        `INSERT IGNORE INTO inventory_items (org_id, sku, name, category, unit, quantity_on_hand, reorder_level, unit_cost_paise, location)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'BLR-HQ-Store')`,
        [org.id, sku, name, cat, unit, qty, reorder, cost]
      );
    }

    const assetUsers = Object.values(userIds);
    for (let i = 1; i <= 10; i++) {
      const tag = `AST-${String(i).padStart(4, '0')}`;
      const assigned = i <= 8 ? assetUsers[i % assetUsers.length] : null;
      await conn.query(
        `INSERT IGNORE INTO assets (org_id, asset_tag, name, category, serial_number, purchase_cost_paise, assigned_to, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [org.id, tag, i % 2 === 0 ? 'Dell 27" Monitor' : 'MacBook Pro 14', i % 2 === 0 ? 'MONITOR' : 'LAPTOP', `SN-NX-${1000 + i}`, 14000000, assigned, assigned ? 'ASSIGNED' : 'AVAILABLE']
      );
    }

    // 6. 4 Vendors & 6 Purchase Orders
    const vendors = [
      ['VND-APPL', 'Apple Enterprise India', 'Hardware'],
      ['VND-DELL', 'Dell Technologies B2B', 'Hardware'],
      ['VND-CLD', 'AWS Cloud Services', 'Cloud'],
      ['VND-OFC', 'Workspace Essentials Ltd', 'Furniture'],
    ];
    for (const [code, name, cat] of vendors) {
      await conn.query(
        `INSERT IGNORE INTO vendors (org_id, name, code, category, payment_terms) VALUES (?, ?, ?, ?, 'Net 30')`,
        [org.id, name, code, cat]
      );
    }
    const [vRows] = await conn.query('SELECT id FROM vendors WHERE org_id = ? ORDER BY id', [org.id]);
    const poStatuses = ['RECEIVED', 'RECEIVED', 'ORDERED', 'APPROVED', 'DRAFT', 'ORDERED'];
    for (let i = 0; i < 6; i++) {
      const poNum = `PO-2026-${String(i + 1).padStart(3, '0')}`;
      await conn.query(
        `INSERT IGNORE INTO purchase_orders (org_id, po_number, vendor_id, status, total_paise, expected_date, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [org.id, poNum, vRows[i % vRows.length].id, poStatuses[i], (i + 1) * 12500000, dateDaysAgo(-7), userIds['sneha@erp.local']]
      );
    }

    // 7. 4 Clients & 8 Invoices
    const clients = [
      ['Acme FinTech Pvt Ltd', 'FinTech', 'ACTIVE'],
      ['Horizon Retail Group', 'Retail', 'ACTIVE'],
      ['Vanguard Logistics', 'Logistics', 'PROSPECT'],
      ['Solstice HealthTech', 'Healthcare', 'ACTIVE'],
    ];
    for (const [name, ind, stage] of clients) {
      const [ex] = await conn.query('SELECT id FROM clients WHERE org_id = ? AND name = ?', [org.id, name]);
      if (!ex.length) {
        await conn.query(`INSERT INTO clients (org_id, name, industry, stage, email) VALUES (?, ?, ?, ?, ?)`, [org.id, name, ind, stage, `billing@${name.toLowerCase().split(' ')[0]}.com`]);
      }
    }
    const [cRows] = await conn.query('SELECT id FROM clients WHERE org_id = ? ORDER BY id', [org.id]);
    for (let i = 1; i <= 8; i++) {
      const invNum = `INV-2026-${String(i).padStart(3, '0')}`;
      const total = i * 25000000;
      const status = i <= 4 ? 'PAID' : i <= 6 ? 'OVERDUE' : 'SENT';
      const paid = status === 'PAID' ? total : 0;
      const due = status === 'OVERDUE' ? dateDaysAgo(20 + i * 5) : dateDaysAgo(-15);
      await conn.query(
        `INSERT IGNORE INTO invoices (org_id, client_id, invoice_number, issue_date, due_date, subtotal_paise, tax_rate_bps, tax_paise, total_paise, paid_paise, status)
         VALUES (?, ?, ?, ?, ?, ?, 1800, ?, ?, ?, ?)`,
        [org.id, cRows[i % cRows.length].id, invNum, dateDaysAgo(35), due, Math.round(total / 1.18), total - Math.round(total / 1.18), total, paid, status]
      );
    }

    // 8. 3 Projects & 10 Tasks
    const projects = [
      ['PRJ-ERP2', 'ERP 2.0 Cloud Migration', 'ENG', 50000000, 44000000],
      ['PRJ-SOC2', 'SOC2 Type II Compliance', 'OPS', 25000000, 12000000],
      ['PRJ-AI', 'AI Copilot Rollout', 'ENG', 30000000, 18000000],
    ];
    for (const [code, name, dept, budget, spent] of projects) {
      await conn.query(
        `INSERT IGNORE INTO projects (org_id, name, code, department_id, manager_id, budget_paise, spent_paise, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`,
        [org.id, name, code, deptIds[dept], userIds['manager@erp.local'], budget, spent]
      );
    }
    const [pRows] = await conn.query('SELECT id FROM projects WHERE org_id = ? ORDER BY id', [org.id]);
    const [[{ tCount }]] = await conn.query('SELECT COUNT(*) AS tCount FROM tasks');
    if (tCount === 0) {
      const taskStatuses = ['DONE', 'DONE', 'IN_PROGRESS', 'IN_PROGRESS', 'REVIEW', 'TODO', 'TODO', 'IN_PROGRESS', 'DONE', 'TODO'];
      for (let i = 1; i <= 10; i++) {
        await conn.query(
          `INSERT INTO tasks (project_id, title, assignee_id, priority, status, due_date) VALUES (?, ?, ?, ?, ?, ?)`,
          [pRows[i % pRows.length].id, `Deliverable #${i}: Module hardening & QA`, attUsers[i % attUsers.length], i % 3 === 0 ? 'HIGH' : 'MEDIUM', taskStatuses[i - 1], dateDaysAgo(-5)]
        );
      }
    }

    // 9. 8 Helpdesk Tickets
    for (let i = 1; i <= 8; i++) {
      const tktNum = `TKT-2026-${String(i).padStart(3, '0')}`;
      const status = i <= 3 ? 'RESOLVED' : i <= 5 ? 'IN_PROGRESS' : 'OPEN';
      const slaDue = i === 6 ? dateDaysAgo(2) : dateDaysAgo(-2); // TKT-6 is SLA breached for AI Insights
      await conn.query(
        `INSERT IGNORE INTO tickets (org_id, ticket_number, requester_id, assignee_id, category, priority, status, subject, description, sla_due_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [org.id, tktNum, attUsers[i % attUsers.length], userIds['support@erp.local'], i % 2 === 0 ? 'IT' : 'HR', i === 6 ? 'CRITICAL' : 'MEDIUM', status, `Support request #${i}`, `Detailed helpdesk issue #${i}`, `${slaDue} 12:00:00`]
      );
    }

    // 10. 3 Job Requisitions & Candidates
    const [[{ rCount }]] = await conn.query('SELECT COUNT(*) AS rCount FROM job_requisitions WHERE org_id = ?', [org.id]);
    if (rCount === 0) {
      const reqs = [
        ['Senior TypeScript Engineer', 'ENG', 'React, TypeScript, Node.js, MySQL, Redis'],
        ['Financial Analyst', 'FIN', 'Payroll, GST, Excel, Reconciliation'],
        ['Technical Support Specialist', 'SUP', 'ITIL, Networking, Troubleshooting, SLA'],
      ];
      for (const [title, dept, reqText] of reqs) {
        const [rRes] = await conn.query(
          `INSERT INTO job_requisitions (org_id, department_id, title, description, requirements, created_by)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [org.id, deptIds[dept], title, `Hiring for ${title}`, reqText, userIds['hr@erp.local']]
        );
        await conn.query(
          `INSERT INTO candidates (requisition_id, name, email, stage, resume_text)
           VALUES (?, ?, ?, 'SCREENING', ?)`,
          [rRes.insertId, `Candidate for ${dept}`, `cand.${dept.toLowerCase()}@example.com`, `5 years experience in ${reqText}`]
        );
      }
    }

    // 11. 1 Deterministic Payroll Run (previous month)
    const prevMonth = new Date().getMonth() === 0 ? 12 : new Date().getMonth();
    const prevYear = new Date().getMonth() === 0 ? year - 1 : year;
    const [[existingRun]] = await conn.query('SELECT id FROM payroll_runs WHERE org_id = ? AND month = ? AND year = ?', [org.id, prevMonth, prevYear]);
    if (!existingRun) {
      const [prRes] = await conn.query(
        `INSERT INTO payroll_runs (org_id, month, year, status, created_by, approved_by, paid_at)
         VALUES (?, ?, ?, 'PAID', ?, ?, NOW())`,
        [org.id, prevMonth, prevYear, userIds['finance@erp.local'], userIds['admin@erp.local']]
      );
      let tg = 0, td = 0, tn = 0;
      for (const u of USERS) {
        const calc = computePayrollItem({
          basePaise: u.base,
          hraPaise: Math.round(u.base * 0.3),
          allowancesPaise: Math.round(u.base * 0.1),
          pfDeductionPaise: Math.round(u.base * 0.12),
          taxDeductionPaise: Math.round(u.base * 0.1),
        });
        await conn.query(
          `INSERT INTO payroll_items (payroll_run_id, employee_id, base_paise, hra_paise, allowances_paise, pf_deduction_paise, tax_deduction_paise, gross_paise, net_paise)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [prRes.insertId, empIds[u.email], calc.base_paise, calc.hra_paise, calc.allowances_paise, calc.pf_deduction_paise, calc.tax_deduction_paise, calc.gross_paise, calc.net_paise]
        );
        tg += calc.gross_paise; td += calc.total_deductions_paise; tn += calc.net_paise;
      }
      await conn.query(`UPDATE payroll_runs SET total_gross_paise = ?, total_deductions_paise = ?, total_net_paise = ? WHERE id = ?`, [tg, td, tn, prRes.insertId]);
    }

    // 12. Review Cycle, OKR & Sample AI Event
    const [[{ cCount }]] = await conn.query('SELECT COUNT(*) AS cCount FROM review_cycles WHERE org_id = ?', [org.id]);
    if (cCount === 0) {
      const [rc] = await conn.query(`INSERT INTO review_cycles (org_id, name, start_date, end_date, status) VALUES (?, 'Q4 2026 Performance Cycle', '2026-10-01', '2026-12-31', 'ACTIVE')`, [org.id]);
      await conn.query(
        `INSERT INTO okrs (org_id, cycle_id, owner_id, department_id, title, key_results, progress_pct, status)
         VALUES (?, ?, ?, ?, 'Achieve 99.95% ERP API Uptime', ?, 82, 'ON_TRACK')`,
        [org.id, rc.insertId, userIds['manager@erp.local'], deptIds['ENG'], JSON.stringify([{ label: 'Zero P1 outages', progress: 100 }, { label: 'P95 latency < 120ms', progress: 65 }])]
      );
    }

    await conn.query(
      `INSERT IGNORE INTO ai_events (request_id, user_id, feature, provider, model, latency_ms, prompt_tokens, completion_tokens, schema_valid, fallback_triggered)
       VALUES (?, ?, 'copilot', 'groq', 'openai/gpt-oss-20b', 420, 310, 95, 1, 0)`,
      [randomUUID(), userIds['admin@erp.local']]
    );

    console.log(`[seed] Seeded 1 org, 5 departments, ${USERS.length} employees across all 6 roles, 30d attendance, 12 SKUs, 10 assets, 4 vendors, 6 POs, 4 clients, 8 invoices, 3 projects, 10 tasks, 8 tickets, 3 requisitions, 1 payroll run.`);
    console.log(`[seed] Demo password for all accounts: ${password}`);
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  console.error(`[seed] failed: ${describeError(err)}`);
  process.exit(1);
});
