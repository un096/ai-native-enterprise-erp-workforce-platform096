'use strict';

const { z } = require('zod');
const { isValidIsoDate } = require('../utils/dates');

const LEAVE_TYPES = ['sick', 'casual', 'earned', 'unpaid'];
const URGENCY_LEVELS = ['low', 'medium', 'high'];

const isoDate = z
  .string()
  .trim()
  .refine(isValidIsoDate, { message: 'must be a real calendar date in YYYY-MM-DD format' });

// LLMs sometimes return "Sick" or "HIGH": normalise case before checking the enum.
const leaveType = z.string().trim().toLowerCase().pipe(z.enum(LEAVE_TYPES));
const urgency = z.string().trim().toLowerCase().pipe(z.enum(URGENCY_LEVELS));

const endNotBeforeStart = (value, ctx) => {
  if (value.start_date && value.end_date && value.end_date < value.start_date) {
    ctx.addIssue({
      code: 'custom',
      path: ['end_date'],
      message: 'end_date must be on or after start_date',
    });
  }
};

/**
 * What the LLM must return. Unknown keys (for example an "approved": true the
 * model made up) are stripped: approval is never taken from model output.
 */
const LeaveDraftSchema = z
  .object({
    start_date: isoDate,
    end_date: isoDate,
    leave_type: leaveType,
    reason: z.string().trim().min(1).max(500),
    urgency,
  })
  .superRefine(endNotBeforeStart);

/** Body of POST /api/ai/leave-assistant. */
const AssistantRequestSchema = z.object({
  message: z.string().trim().min(3, 'message is too short').max(1000, 'message is too long'),
});

/** Body of POST /api/leaves (manual form or "confirm & submit" from the assistant). */
const LeaveSubmissionSchema = z
  .object({
    start_date: isoDate,
    end_date: isoDate,
    leave_type: leaveType,
    reason: z.string().trim().max(500).optional().default(''),
    urgency: urgency.optional().default('medium'),
    ai_request_id: z.uuid().optional(),
  })
  .superRefine(endNotBeforeStart);

const LeaveDecisionSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  note: z.string().trim().max(500).optional(),
});

/** Flattens Zod issues into short, loggable strings: "end_date: must be ...". */
function formatZodIssues(error) {
  return error.issues.map((issue) => {
    const where = issue.path.length ? issue.path.join('.') : '(root)';
    return `${where}: ${issue.message}`;
  });
}

module.exports = {
  LEAVE_TYPES,
  URGENCY_LEVELS,
  LeaveDraftSchema,
  AssistantRequestSchema,
  LeaveSubmissionSchema,
  LeaveDecisionSchema,
  formatZodIssues,
};
