'use strict';

const express = require('express');
const { rateLimit } = require('express-rate-limit');

function createAuthRouter({ controller, authenticate }) {
  const router = express.Router();

  const loginLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 60,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  });

  router.post('/login', loginLimit, controller.login);
  router.post('/refresh', controller.refresh);
  if (authenticate) {
    router.post('/logout', authenticate, controller.logout);
    router.get('/me', authenticate, controller.me);
  }
  return router;
}

module.exports = { createAuthRouter };
