'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const swaggerUi = require('swagger-ui-express');

const repo = require('./repositories/leave.repository');
const { createInMemoryRedis } = require('./db/redis');
const { authenticate } = require('./middleware/auth');
const { notFound, errorHandler } = require('./middleware/errorHandler');
const { openApiSpec } = require('./docs/openapi');

const { createLlmClient } = require('./services/llm.service');
const { createLeaveAssistantService } = require('./services/leaveAssistant.service');
const { createGuardrailService } = require('./services/guardrail.service');
const { createAiLogService } = require('./services/aiLog.service');

const { createAiLeaveController } = require('./controllers/aiLeave.controller');
const { createAiCopilotController } = require('./controllers/aiCopilot.controller');
const { createLeaveController } = require('./controllers/leave.controller');
const { createAuthController } = require('./controllers/auth.controller');

const { createAiRouter } = require('./routes/ai.routes');
const { createLeaveRouter } = require('./routes/leave.routes');
const { createAuthRouter } = require('./routes/auth.routes');
const { createHealthRouter } = require('./routes/health.routes');
const { createOrgRouter } = require('./routes/org.routes');
const { createEmployeesRouter } = require('./routes/employees.routes');
const { createRecruitmentRouter } = require('./routes/recruitment.routes');
const { createAttendanceRouter } = require('./routes/attendance.routes');
const { createPerformanceRouter } = require('./routes/performance.routes');
const { createPayrollRouter } = require('./routes/payroll.routes');
const { createExpensesRouter } = require('./routes/expenses.routes');
const { createProcurementRouter } = require('./routes/procurement.routes');
const { createInventoryRouter } = require('./routes/inventory.routes');
const { createProjectsRouter } = require('./routes/projects.routes');
const { createCrmRouter } = require('./routes/crm.routes');
const { createTicketsRouter } = require('./routes/tickets.routes');
const { createAnalyticsRouter } = require('./routes/analytics.routes');

/**
 * Builds the Express app. Dependencies can be overridden (tests pass a fake
 * pool, redis, or LLM client), so nothing here touches the network at import time.
 */
function createApp({ config, pool, redis = null, llmClient = null, openaiClient = null, now } = {}) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cors({ origin: config.corsOrigin === '*' ? '*' : config.corsOrigin.split(',').map((s) => s.trim()) }));
  app.use(express.json({ limit: '500kb' }));

  const redisClient = redis || createInMemoryRedis();
  const auth = authenticate(config.auth.jwtSecret, { redis: redisClient });
  const llm = llmClient || createLlmClient(config.llm);

  const leaveAssistant = createLeaveAssistantService({
    llm,
    timeZone: config.appTimezone,
    timeoutMs: config.llm.timeoutMs,
  });
  const guardrails = createGuardrailService({ repo, policy: config.leavePolicy });
  const aiLog = createAiLogService({ db: pool });

  const aiLeaveController = createAiLeaveController({
    db: pool,
    leaveAssistant,
    guardrails,
    aiLog,
    timeZone: config.appTimezone,
    now,
  });
  const aiCopilotController = createAiCopilotController({
    pool,
    llmConfig: config.llm,
    aiLog,
    openaiClient,
  });
  const leaveController = createLeaveController({ pool, repo, guardrails, timeZone: config.appTimezone, now });
  const authController = createAuthController({ pool, authConfig: config.auth, redis: redisClient });

  // OpenAPI / Swagger Docs
  app.get('/api/docs.json', (_req, res) => res.json(openApiSpec));
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

  app.get('/api', (_req, res) =>
    res.json({ name: 'Enterprise 14-Module ERP API', version: '2.0.0', health: '/health', docs: '/api/docs' })
  );
  app.use(createHealthRouter({ pool, redis: redisClient }));

  // Module 1: Auth, Org & RBAC
  app.use('/api/auth', createAuthRouter({ controller: authController, authenticate: auth }));
  app.use('/api', createOrgRouter({ pool, authenticate: auth }));

  // Module 2: Employees
  app.use('/api/employees', createEmployeesRouter({ pool, authenticate: auth }));

  // Module 3: Recruitment / ATS
  app.use('/api/recruitment', createRecruitmentRouter({ pool, authenticate: auth }));

  // Module 4: Attendance, Shifts & Holidays
  app.use('/api/attendance', createAttendanceRouter({ pool, authenticate: auth, timeZone: config.appTimezone }));

  // Module 5: Leave Management
  app.use('/api/leaves', createLeaveRouter({ controller: leaveController, authenticate: auth }));

  // Module 6: Performance & OKRs
  app.use('/api/performance', createPerformanceRouter({ pool, authenticate: auth }));

  // Module 7: Payroll & Compensation
  app.use('/api/payroll', createPayrollRouter({ pool, authenticate: auth }));

  // Module 8: Expenses & Reimbursements
  app.use('/api/expenses', createExpensesRouter({ pool, authenticate: auth }));

  // Module 9: Procurement & Vendors
  app.use('/api', createProcurementRouter({ pool, authenticate: auth }));

  // Module 10: Inventory & Assets
  app.use('/api', createInventoryRouter({ pool, authenticate: auth }));

  // Module 11: Projects, Tasks & Timesheets
  app.use('/api', createProjectsRouter({ pool, authenticate: auth }));

  // Module 12: CRM, Clients & Invoicing
  app.use('/api', createCrmRouter({ pool, authenticate: auth }));

  // Module 13: Internal Helpdesk Ticketing
  app.use('/api/tickets', createTicketsRouter({ pool, authenticate: auth }));

  // Module 14: Executive Analytics, Audit Logs & Notifications
  app.use('/api', createAnalyticsRouter({ pool, redis: redisClient, authenticate: auth }));

  // Hybrid AI Layer
  app.use(
    '/api/ai',
    createAiRouter({
      controller: aiLeaveController,
      copilotController: aiCopilotController,
      authenticate: auth,
      rateLimitPerMinute: config.ai.rateLimitPerMinute,
    })
  );

  // Serve built React frontend if present (frontend/dist), else fallback to public/
  const frontendDist = path.join(__dirname, '..', 'frontend', 'dist');
  const staticDir = fs.existsSync(frontendDist) ? frontendDist : path.join(__dirname, '..', 'public');
  app.use(express.static(staticDir));

  app.use('/api', notFound);
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api') && fs.existsSync(path.join(staticDir, 'index.html'))) {
      return res.sendFile(path.join(staticDir, 'index.html'));
    }
    return notFound(req, res, next);
  });

  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
