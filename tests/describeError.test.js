'use strict';

const { describeError } = require('../src/utils/describeError');

describe('describeError', () => {
  test('explains a Windows-style AggregateError with an empty message', () => {
    const v6 = Object.assign(new Error('connect ECONNREFUSED ::1:3306'), { code: 'ECONNREFUSED' });
    const v4 = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:3306'), { code: 'ECONNREFUSED' });
    const err = Object.assign(new AggregateError([v6, v4], ''), { code: 'ECONNREFUSED' });

    const text = describeError(err);
    expect(text).toContain('[ECONNREFUSED]');
    expect(text).toContain('connect ECONNREFUSED ::1:3306; connect ECONNREFUSED 127.0.0.1:3306');
    expect(text).toContain('docker compose up -d');
  });

  test('adds a hint for wrong credentials', () => {
    const err = Object.assign(new Error("Access denied for user 'erp'"), { code: 'ER_ACCESS_DENIED_ERROR' });
    expect(describeError(err)).toMatch(/Wrong DB_USER or DB_PASSWORD/);
  });

  test('passes plain errors through', () => {
    expect(describeError(new Error('boom'))).toBe('boom');
  });
});
