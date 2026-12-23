import assert from 'node:assert/strict';
import test from 'node:test';
import {
  annotateCrossFileBatchOverlaps,
  buildBatchRowsFromExtraction,
} from './scannerBatch.ts';

test('maps single and multi-transaction OCR extractions into tagged batch rows', () => {
  const single = buildBatchRowsFromExtraction(
    {
      merchant: 'Fresh Mart',
      amount: 240,
      date: '2026-12-19',
      category: 'Food',
      expenseNature: 'variable',
      paymentMethod: 'UPI - PhonePe',
      upiRef: 'INV-101',
      items: [{ name: 'Milk', qty: 1, price: 60 }],
      confidence: 95,
      rawText: 'Fresh Mart 240',
      warnings: [],
    },
    { fileId: 'f1', fileName: 'bill-1.png', createId: () => 'id1' }
  );

  assert.equal(single.length, 1);
  assert.equal(single[0].sourceFileId, 'f1');
  assert.equal(single[0].sourceFileName, 'bill-1.png');
  assert.equal(single[0].items?.length, 1);
  assert.equal(single[0].included, true);

  const multi = buildBatchRowsFromExtraction(
    {
      merchant: 'R Jayapriya',
      amount: 10,
      date: '2026-12-01',
      category: 'Miscellaneous',
      expenseNature: 'variable',
      paymentMethod: 'UPI - PhonePe',
      upiRef: '',
      items: [],
      transactions: [
        {
          type: 'expense',
          merchant: 'R Jayapriya',
          amount: 10,
          date: '2026-12-01',
          category: 'Miscellaneous',
          expenseNature: 'variable',
          paymentMethod: 'UPI - PhonePe',
          upiRef: '',
          notes: '',
        },
        {
          type: 'expense',
          merchant: 'R Jayapriya',
          amount: 10,
          date: '2026-12-01',
          category: 'Miscellaneous',
          expenseNature: 'variable',
          paymentMethod: 'UPI - PhonePe',
          upiRef: '',
          notes: '',
        },
      ],
      confidence: 97,
      rawText: 'History',
      warnings: [],
    },
    { fileId: 'f2', fileName: 'history-1.png', createId: () => 'id2' }
  );

  assert.equal(multi.length, 2);
  const annotated = annotateCrossFileBatchOverlaps(multi);
  // Repeated identical rows inside the SAME screenshot must both stay included
  assert.deepEqual(
    annotated.map((r) => ({ inc: r.included, overlap: r.crossFileOverlapReason })),
    [
      { inc: true, overlap: undefined },
      { inc: true, overlap: undefined },
    ]
  );
});

test('flags overlapping rows across different screenshots without suppressing unique entries', () => {
  const rowsFromSlip1 = buildBatchRowsFromExtraction(
    {
      merchant: 'PURPLE FOODS',
      amount: 30,
      date: '2026-12-01',
      category: 'Food',
      expenseNature: 'variable',
      paymentMethod: 'UPI - PhonePe',
      upiRef: '612345678901',
      items: [],
      transactions: [
        {
          type: 'expense',
          merchant: 'PURPLE FOODS',
          amount: 30,
          date: '2026-12-01',
          category: 'Food',
          expenseNature: 'variable',
          paymentMethod: 'UPI - PhonePe',
          upiRef: '612345678901',
          notes: '',
        },
      ],
      confidence: 97,
      rawText: 'PURPLE FOODS',
      warnings: [],
    },
    { fileId: 'f1', fileName: 'scroll-1.png', createId: () => 'a' }
  );

  const rowsFromSlip2 = buildBatchRowsFromExtraction(
    {
      merchant: 'PURPLE FOODS',
      amount: 30,
      date: '2026-12-01',
      category: 'Food',
      expenseNature: 'variable',
      paymentMethod: 'UPI - PhonePe',
      upiRef: '612345678901',
      items: [],
      transactions: [
        {
          type: 'expense',
          merchant: 'PURPLE FOODS',
          amount: 30,
          date: '2026-12-01',
          category: 'Food',
          expenseNature: 'variable',
          paymentMethod: 'UPI - PhonePe',
          upiRef: '612345678901',
          notes: '',
        },
        {
          type: 'expense',
          merchant: 'SWIGGY',
          amount: 145,
          date: '2026-12-02',
          category: 'Food',
          expenseNature: 'variable',
          paymentMethod: 'UPI - PhonePe',
          upiRef: '612345678999',
          notes: '',
        },
      ],
      confidence: 98,
      rawText: 'SWIGGY',
      warnings: [],
    },
    { fileId: 'f2', fileName: 'scroll-2.png', createId: () => 'b' }
  );

  const annotated = annotateCrossFileBatchOverlaps([...rowsFromSlip1, ...rowsFromSlip2]);
  assert.equal(annotated.length, 3);
  assert.equal(annotated[0].included, true);
  assert.equal(annotated[0].crossFileOverlapReason, undefined);

  assert.equal(annotated[1].included, false);
  assert.match(annotated[1].crossFileOverlapReason ?? '', /scroll-1\.png/);

  assert.equal(annotated[2].included, true);
  assert.equal(annotated[2].crossFileOverlapReason, undefined);
});
