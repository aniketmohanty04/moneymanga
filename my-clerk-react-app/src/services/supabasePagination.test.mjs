import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchAllRows } from './supabasePagination.ts';

test('loads every row in deterministic offset pages', async () => {
  const requestedPages = [];
  const rows = await fetchAllRows(async (from, to) => {
    requestedPages.push([from, to]);
    const all = ['a', 'b', 'c', 'd', 'e'];
    return { data: all.slice(from, to + 1), error: null };
  }, 2);

  assert.deepEqual(rows, ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(requestedPages, [[0, 1], [2, 3], [4, 5]]);
});

test('propagates a page error instead of returning a truncated dataset', async () => {
  await assert.rejects(
    fetchAllRows(async () => ({ data: null, error: new Error('page failed') })),
    /page failed/,
  );
});
