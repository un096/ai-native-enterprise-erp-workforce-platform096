# NexusERP

An all-in-one **company management platform (ERP)** that helps businesses run HR, payroll, inventory, invoicing, and IT support from a single dashboard—backed by a built-in **AI assistant** that speeds up work without risking mistakes.

---

## What It Does
Instead of juggling spreadsheets and separate tools, NexusERP connects everything in one place:
- **People & HR:** Manage employees, hiring pipelines, attendance, leave requests, and performance reviews.
- **Finance & Operations:** Run accurate monthly payroll, approve expenses, order from vendors, track inventory & laptops, and manage project tasks.
- **Clients & Support:** Handle clients, send GST-ready invoices, and resolve internal IT/HR helpdesk tickets.
- **Built-in AI Copilot:** Ask questions in plain English (like *"Who is on leave Friday?"* or *"Draft a sick leave request"*), screen resumes, and spot risks automatically—while keeping humans in control of final approvals.

---

## Tech Stack
- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS
- **Backend:** Node.js, Express 5, Swagger API Docs (`/api/docs`)
- **Database & Cache:** MySQL 8.4 (data storage) & Redis 7 (fast caching & security)
- **AI Layer:** OpenAI-compatible SDK (supports free-tier Groq / Gemini) with strict Zod validation and automatic fallbacks

---

## Architecture

```mermaid
flowchart LR
  UI["React 18 + TypeScript + Vite + Tailwind"] -->|"/api/* & /health"| API["Node.js + Express 5 API"]
  API -->|"Transactions & FK Integrity"| MySQL["MySQL 8.4 / TiDB / Aiven"]
  API -->|"JWT Blacklist & KPI Cache (60s TTL)"| Redis["Redis 7 / Upstash"]
  API -->|"OpenAI SDK + Zod + 8s Timeout"| LLM["Groq / Gemini (Free Tier)"]
  API -->|"Observability"| AIEvents["ai_events & ai_request_logs"]
```

---

## Key Modules (14 Total)

| Category | Modules Included |
| :--- | :--- |
| **HR & People** | Auth & Roles (6 tiers), Employee Directory, Recruitment (ATS), Attendance & Shifts, Leave Management, Performance & OKRs |
| **Finance & Ops** | Payroll & Payslips, Expense Claims, Vendors & Purchase Orders, Inventory & IT Assets, Projects/Tasks/Timesheets |
| **Clients & Admin** | CRM & Invoicing, Helpdesk Tickets, Analytics Dashboard, Audit Logs & Notifications |

### How Everything Connects
- **Leaves → Attendance & Payroll:** Approved leaves automatically mark attendance as `ON_LEAVE`. Unpaid leaves are automatically deducted from monthly pay.
- **Expenses → Payroll:** Approved expense claims are automatically added to the employee's next payout.
- **Purchase Orders → Inventory:** When a vendor order is marked `RECEIVED`, stock counts update automatically via Goods Received Notes (GRN).
- **Exact Money Math:** Payroll uses integer math (paise instead of decimals) so calculations stay accurate—the AI never touches salary math.

---

## Demo Login Credentials
All seeded accounts use the password **`Demo@12345`** (also available as one-click autofill buttons on the Login page):

| Role | Email |
| :--- | :--- |
| `SUPER_ADMIN` | `admin@erp.local` |
| `HR_ADMIN` | `hr@erp.local` |
| `FINANCE_ADMIN` | `finance@erp.local` |
| `MANAGER` | `manager@erp.local` |
| `EMPLOYEE` | `arun@erp.local` |
| `SUPPORT_AGENT` | `support@erp.local` |

---

## How to Run Locally

### Option 1: Docker (Easiest — One Command)
```bash
docker compose up --build
```
- **Web Portal:** http://localhost:5173
- **API & Swagger Docs:** http://localhost:3000/api/docs
- **Health Check:** http://localhost:3000/health

### Option 2: Local Node.js + Docker MySQL & Redis
```bash
cp .env.example .env   # set JWT_SECRET and DB_PASSWORD
docker compose up -d mysql redis
npm install
npm run migrate
npm run seed
npm start              # starts API on http://localhost:3000
```
In a second terminal for the frontend dev server:
```bash
cd frontend
npm install
npm run dev            # starts UI on http://localhost:5173
```

---

## Running Tests & Builds
```bash
# Backend Jest test suite (RBAC, Payroll math, GRN transactions, AI Copilot fallbacks)
npm test

# Frontend TypeScript check & production build
cd frontend && npm run typecheck && npm run build
```

---

## Free-Tier Cloud Deployment Checklist
- **MySQL (Aiven or TiDB Cloud):** Set `DATABASE_URL` and `DB_SSL=true` (plus `DB_SSL_CA_BASE64` for Aiven).
- **Redis (Upstash):** Set `REDIS_URL=rediss://...` and `REDIS_TLS=true`.
- **Backend (Render):** Set `NODE_ENV=production`, `RUN_MIGRATIONS_ON_START=true`, `JWT_SECRET`, `LLM_API_KEY`, and health check path `/health`.
- **Frontend (Vercel):** Set root directory to `frontend`, build command `npm run build`, output directory `dist`, and proxy `/api/*` to your Render backend URL.
