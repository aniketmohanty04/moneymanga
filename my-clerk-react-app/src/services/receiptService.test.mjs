import assert from 'node:assert/strict';
import test from 'node:test';
import { createTransactionDocumentUrl, uploadTransactionDocument } from './receiptService.ts';

test('uploadTransactionDocument attaches receipt metadata and line items for same transaction', async () => {
  const insertedReceipts = [];
  const insertedItems = [];
  const supabase = {
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
      }),
    },
    from(table) {
      return {
        insert(payload) {
          if (table === 'receipts') {
            insertedReceipts.push(payload);
            return {
              select: () => ({
                single: async () => ({ data: { receipt_id: 'rcpt-1' }, error: null }),
              }),
            };
          }
          if (table === 'receipt_items') {
            insertedItems.push(...payload);
            return Promise.resolve({ error: null });
          }
          return this;
        },
      };
    },
  };

  const file = new File(['hello'], 'bill.png', { type: 'image/png' });
  const doc = await uploadTransactionDocument(
    supabase,
    'clerk-user-1',
    'txn-1',
    {
      label: 'bill.png',
      sourceType: 'receipt',
      documentType: 'bill_receipt',
      attachedAt: '2026-12-10',
      items: [{ name: 'Rice Bowl', qty: 2, price: 120 }],
    },
    file,
  );

  assert.equal(doc.id, 'rcpt-1');
  assert.ok(doc.filePath?.startsWith('clerk-user-1/txn-1/'));
  assert.equal(insertedReceipts[0].receipt_type, 'BILL_RECEIPT');
  assert.equal(insertedItems.length, 1);
  assert.equal(insertedItems[0].item_amount, 120);
});

test('uploadTransactionDocument queues cleanup when receipt items fail after receipt metadata insert', async () => {
  const calls = [];
  const supabase = {
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        remove: async (paths) => { calls.push(`storage-remove:${paths.length}`); return { error: null }; },
      }),
    },
    from(table) {
      if (table === 'financial_document_cleanup_queue') {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                order: () => ({
                  range: async () => ({ data: [{ cleanup_id: 'c-1', storage_path: 'clerk-user-1/txn-1/doc.png' }], error: null }),
                }),
              }),
            }),
          }),
        };
      }
      return {
        insert() {
          if (table === 'receipts') {
            return {
              select: () => ({
                single: async () => ({ data: { receipt_id: 'rcpt-fail' }, error: null }),
              }),
            };
          }
          return Promise.resolve({ error: { message: 'items write failed' } });
        },
      };
    },
    rpc: async (name) => {
      calls.push(name);
      return { error: null };
    },
  };

  const file = new File(['hello'], 'doc.png', { type: 'image/png' });
  await assert.rejects(
    uploadTransactionDocument(
      supabase,
      'clerk-user-1',
      'txn-1',
      {
        label: 'doc.png',
        sourceType: 'receipt',
        documentType: 'bill_receipt',
        attachedAt: '2026-12-10',
        items: [{ name: 'Tea', qty: 1, price: 20 }],
      },
      file,
    ),
    { message: /items write failed/ },
  );

  assert.deepEqual(calls, [
    'queue_receipt_document_cleanup',
    'storage-remove:1',
    'complete_financial_document_cleanup',
  ]);
});

test('createTransactionDocumentUrl blocks paths belonging to another user', async () => {
  const supabase = {
    storage: {
      from: () => ({
        createSignedUrl: async () => ({ data: { signedUrl: 'https://example.com' }, error: null }),
      }),
    },
  };

  await assert.rejects(
    createTransactionDocumentUrl(supabase, 'clerk-user-1', 'other-user/txn-1/secret.pdf'),
    /does not belong to the current user/,
  );
});
