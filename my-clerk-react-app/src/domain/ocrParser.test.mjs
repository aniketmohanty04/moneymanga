import assert from 'node:assert/strict';
import test from 'node:test';
import { parseOcrText } from './ocrParser.ts';

test('parses PhonePe UPI screenshot with merchant, ₹ amount, UTR, and date', () => {
  const sample = `
    Transaction Successful
    08:42 pm on 10 Dec 2026
    Paid to
    Annapurna Mess
    annapurnamess@ybl
    ₹ 1,450.00
    Transaction ID
    T2612102042189934120
    UTR: 634382910412
    Debited from State Bank of India XXXX1234
  `;

  const result = parseOcrText({ text: sample, confidence: 88, slipHint: 'upi', todayIso: '2026-12-15' });
  assert.equal(result.merchant, 'Annapurna Mess');
  assert.equal(result.amount, 1450);
  assert.equal(result.date, '2026-12-10');
  assert.equal(result.paymentMethod, 'UPI - PhonePe');
  assert.equal(result.upiRef, '634382910412');
  assert.equal(result.category, 'Food');
  assert.equal(result.expenseNature, 'variable');
});

test('parses Google Pay screenshot and detects hostel Rent + fixed classification', () => {
  const sample = `
    Google Pay
    Completed
    Paid to Zolo Mayfield PG
    zolo@okaxis
    ₹10,000
    Dec 02, 2026 11:15 AM
    UPI transaction ID: 435910283746
  `;

  const result = parseOcrText({ text: sample, confidence: 82, slipHint: 'upi', todayIso: '2026-12-15' });
  assert.equal(result.merchant, 'Zolo Mayfield PG');
  assert.equal(result.amount, 10000);
  assert.equal(result.date, '2026-12-02');
  assert.equal(result.paymentMethod, 'UPI - GPay');
  assert.equal(result.upiRef, '435910283746');
  assert.equal(result.category, 'Rent');
  assert.equal(result.expenseNature, 'fixed');
});

test('parses itemized grocery bill receipt without mistaking phone numbers or GST for total', () => {
  const sample = `
    FRESH MART SUPERMARKET
    Phone: 9876543210
    Bill No: INV-2026-441
    Date: 09/12/2026
    Special Veg Thali    2    150.00
    Buttermilk           1     30.00
    2 x Masala Chai      40.00
    Subtotal                  220.00
    CGST 2.5%                   5.50
    SGST 2.5%                   5.50
    Grand Total               Rs. 231.00
    Paid via Paytm
  `;

  const result = parseOcrText({ text: sample, confidence: 79, slipHint: 'receipt', todayIso: '2026-12-15' });
  assert.equal(result.merchant, 'FRESH MART SUPERMARKET');
  assert.equal(result.amount, 231);
  assert.equal(result.date, '2026-12-09');
  assert.equal(result.paymentMethod, 'UPI - Paytm');
  assert.equal(result.upiRef, 'INV-2026-441');
  assert.equal(result.items.length, 3);
  assert.deepEqual(result.items[0], { name: 'Special Veg Thali', qty: 2, price: 150 });
  assert.deepEqual(result.items[2], { name: 'Masala Chai', qty: 2, price: 40 });
});

test('reports warnings and falls back safely when OCR text is unreadable', () => {
  const result = parseOcrText({ text: '  ', confidence: 0, slipHint: 'receipt', todayIso: '2026-12-15' });
  assert.equal(result.merchant, '');
  assert.equal(result.amount, null);
  assert.equal(result.date, '2026-12-15');
  assert.ok(result.warnings.length >= 1);
});
