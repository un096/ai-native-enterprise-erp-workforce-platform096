'use strict';

const express = require('express');
const { authorize, ROLES } = require('../middleware/auth');

function createLeaveRouter({ controller, authenticate }) {
  const router = express.Router();

  router.use(authenticate);
  router.post('/', controller.submit);
  router.get('/me', controller.listMine);
  router.get('/balances', controller.listBalances);
  router.get('/pending', authorize(ROLES.MANAGER, ROLES.HR_ADMIN, ROLES.SUPER_ADMIN), controller.listPending);
  router.patch('/:id/decision', authorize(ROLES.MANAGER, ROLES.HR_ADMIN, ROLES.SUPER_ADMIN), controller.decide);

  return router;
}

module.exports = { createLeaveRouter };
