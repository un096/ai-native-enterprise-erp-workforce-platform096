'use strict';

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { authorize, ROLES } = require('../middleware/auth');

/** Routes under /api/ai. Every AI route is authenticated and rate-limited per user. */
function createAiRouter({ controller, copilotController = null, authenticate, rateLimitPerMinute = 20 }) {
  const router = express.Router();

  const perUserLimit = rateLimit({
    windowMs: 60 * 1000,
    limit: rateLimitPerMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => `user:${req.user.id}`,
    handler: (_req, res) =>
      res.status(429).json({ success: false, error: 'Too many AI requests. Please wait a minute and try again.' }),
  });

  router.post('/leave-assistant', authenticate, perUserLimit, controller.leaveAssistant);

  if (copilotController) {
    router.post('/copilot', authenticate, perUserLimit, copilotController.copilot);
    router.get('/insights', authenticate, copilotController.insights);
    router.post('/expense-check', authenticate, perUserLimit, copilotController.expenseCheck);
    router.post(
      '/resume-screen',
      authenticate,
      authorize(ROLES.SUPER_ADMIN, ROLES.HR_ADMIN, ROLES.MANAGER),
      perUserLimit,
      copilotController.resumeScreen
    );
    router.get(
      '/metrics',
      authenticate,
      authorize(ROLES.SUPER_ADMIN, ROLES.HR_ADMIN),
      copilotController.metrics
    );
  }

  return router;
}

module.exports = { createAiRouter };
