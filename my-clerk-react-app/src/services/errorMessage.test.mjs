import assert from 'node:assert/strict';
import test from 'node:test';
import { getErrorMessage } from './errorMessage.ts';

test('uses normal Error messages', () => {
  assert.equal(getErrorMessage(new Error('Invalid amount'), 'Fallback'), 'Invalid amount');
});

test('uses PostgREST-style object messages instead of hiding them behind a fallback', () => {
  assert.equal(getErrorMessage({ code: '23514', message: 'recurring status check failed' }, 'Fallback'), 'recurring status check failed');
});

test('uses the fallback for unknown error shapes', () => {
  assert.equal(getErrorMessage({ code: 'XX' }, 'Could not save recurring expense.'), 'Could not save recurring expense.');
});
