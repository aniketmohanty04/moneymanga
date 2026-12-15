import assert from 'node:assert/strict';
import test from 'node:test';
import { detectPossibleDuplicate } from './duplicateDetector.ts';

function transaction(overrides = {}) {
  return {
    id: 'existing-1', type: 'expense', merchant: 'Zolo Mayfield', amount: 10_000,
    date: '2026-12-09', category: 'Rent', paymentMethod: 'UPI - GPay',
    source: 'manual', upiRef: 'UPI-REF-12345', ...overrides,
  };
}

test('exact UPI reference is a duplicate even when merchant and amount differ', () => {
  const result = detectPossibleDuplicate({
    type: 'expense', merchant: 'Other merchant', amount: 200, date: '2026-12-11', upiRef: ' upi-ref-12345 ',
  }, [transaction()]);
  assert.equal(result?.confidence, 'high');
  assert.equal(result?.transaction.id, 'existing-1');
});

test('merchant matching normalizes capitalization, punctuation, spacing and accents', () => {
  const result = detectPossibleDuplicate({
    type: 'expense', merchant: 'ZÓLO, Mayfield!', amount: 10_000, date: '2026-12-09',
  }, [transaction({ merchant: 'zolo-mayfield' })]);
  assert.equal(result?.transaction.id, 'existing-1');
});

test('same merchant, amount and date warns but leaves both-payment decision to the user', () => {
  const result = detectPossibleDuplicate({
    type: 'expense', merchant: 'Zolo Mayfield', amount: 10_000, date: '2026-12-09',
  }, [transaction()]);
  assert.ok(result);
  assert.equal(result?.confidence, 'high');
});

test('income does not match an expense UPI reference', () => {
  assert.equal(detectPossibleDuplicate({
    type: 'income', merchant: 'Zolo Mayfield', amount: 10_000, date: '2026-12-09', upiRef: 'UPI-REF-12345',
  }, [transaction()]), null);
});

test('legitimate same merchant, amount and date can still be surfaced for explicit keep-both confirmation', () => {
  const result = detectPossibleDuplicate({
    type: 'expense', merchant: 'Zolo Mayfield', amount: 10_000, date: '2026-12-09',
  }, [transaction()]);
  assert.ok(result, 'the detector should warn, never delete or suppress the candidate');
});
