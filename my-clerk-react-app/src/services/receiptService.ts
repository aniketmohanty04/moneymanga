import type { SupabaseClient } from '@supabase/supabase-js';
import type { SupportingDoc } from '../domain/types';
import { fetchAllRows } from './supabasePagination.ts';

export const FINANCIAL_DOCUMENT_BUCKET = 'financial-documents';
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

export async function uploadTransactionDocument(
  supabase: SupabaseClient,
  userId: string,
  transactionId: string,
  document: Omit<SupportingDoc, 'id'>,
  file: File,
): Promise<SupportingDoc> {
  if (!ALLOWED_MIME_TYPES.has(file.type)) throw new Error('Choose a JPG, PNG, WebP, or PDF document.');
  if (file.size <= 0 || file.size > MAX_DOCUMENT_BYTES) throw new Error('Documents must be between 1 byte and 10 MB.');
  const safeName = file.name.normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(-100) || 'document';
  const path = `${userId}/${transactionId}/${crypto.randomUUID()}-${safeName}`;
  const storage = supabase.storage.from(FINANCIAL_DOCUMENT_BUCKET);
  const upload = await storage.upload(path, file, { contentType: file.type, upsert: false });
  if (upload.error) throw upload.error;

  let receiptId: string | undefined;
  try {
    const { data, error } = await supabase.from('receipts').insert({
      user_id: userId,
      transaction_id: transactionId,
      storage_path: path,
      receipt_type: document.documentType === 'bill_receipt' || document.sourceType === 'receipt' ? 'BILL_RECEIPT' : 'UPI_SCREENSHOT',
      processing_status: 'COMPLETED',
    }).select('receipt_id').single();
    if (error) throw error;
    receiptId = data.receipt_id;
    if (document.items?.length) {
      const { error: itemsError } = await supabase.from('receipt_items').insert(document.items.map((item) => ({
        user_id: userId,
        receipt_id: receiptId,
        item_name: item.name,
        quantity: item.qty,
        item_amount: item.price,
      })));
      if (itemsError) throw itemsError;
    }
  } catch (error) {
    if (receiptId) {
      const queued = await supabase.rpc('queue_receipt_document_cleanup', { p_receipt_id: receiptId });
      if (queued.error) {
        throw new Error(`Receipt attachment failed, but its metadata and file were kept because cleanup could not be safely queued: ${queued.error.message}`);
      }
      try {
        await processPendingFinancialDocumentCleanup(supabase, userId);
      } catch (cleanupError) {
        const detail = cleanupError instanceof Error ? cleanupError.message : String(cleanupError);
        throw new Error(`Receipt metadata was removed, but its uploaded file remains queued for cleanup. ${detail}`);
      }
    } else {
      const cleanup = await storage.remove([path]);
      if (cleanup.error) throw new Error(`Receipt metadata could not be saved and uploaded-file cleanup failed: ${cleanup.error.message}`);
    }
    throw error;
  }

  return { ...document, id: receiptId ?? crypto.randomUUID(), filePath: path };
}

export async function createTransactionDocumentUrl(supabase: SupabaseClient, userId: string, path: string): Promise<string> {
  if (!path.startsWith(`${userId}/`)) throw new Error('Document path does not belong to the current user.');
  const { data, error } = await supabase.storage.from(FINANCIAL_DOCUMENT_BUCKET).createSignedUrl(path, 60);
  if (error) throw error;
  return data.signedUrl;
}

export async function processPendingFinancialDocumentCleanup(supabase: SupabaseClient, userId: string): Promise<void> {
  const pending = await fetchAllRows<{ cleanup_id: string; storage_path: string }>(async (from, to) => await supabase
    .from('financial_document_cleanup_queue')
    .select('cleanup_id,storage_path')
    .eq('user_id', userId)
    .order('created_at')
    .order('cleanup_id')
    .range(from, to));

  for (let index = 0; index < pending.length; index += 100) {
    const batch = pending.slice(index, index + 100);
    if (batch.some((entry) => !entry.storage_path.startsWith(`${userId}/`))) {
      throw new Error('Pending document cleanup points outside the current user folder.');
    }

    const removal = await supabase.storage.from(FINANCIAL_DOCUMENT_BUCKET).remove(batch.map((entry) => entry.storage_path));
    if (removal.error) throw new Error(`Could not remove queued uploaded documents: ${removal.error.message}`);

    const completed = await supabase.rpc('complete_financial_document_cleanup', {
      p_cleanup_ids: batch.map((entry) => entry.cleanup_id),
    });
    if (completed.error) throw new Error(`Files were removed but cleanup could not be finalized: ${completed.error.message}`);
  }
}

async function listFolderFiles(supabase: SupabaseClient, folder: string, ownerId: string, depth = 0): Promise<string[]> {
  if (depth > 8) throw new Error('Storage folder nesting exceeded the supported limit.');
  const paths: string[] = [];
  const storage = supabase.storage.from(FINANCIAL_DOCUMENT_BUCKET);
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await storage.list(folder, { limit: pageSize, offset });
    if (error) throw error;
    const entries = data ?? [];
    for (const entry of entries) {
      const path = `${folder}/${entry.name}`;
      if (!path.startsWith(`${ownerId}/`)) throw new Error('Storage returned a file outside the current user folder.');
      if (entry.id || entry.metadata) paths.push(path);
      else paths.push(...await listFolderFiles(supabase, path, ownerId, depth + 1));
    }
    if (entries.length < pageSize) break;
  }
  return paths;
}

export async function deleteUserStorageDocuments(supabase: SupabaseClient, userId: string): Promise<void> {
  const paths = await listFolderFiles(supabase, userId, userId);
  if (paths.length === 0) return;
  for (let index = 0; index < paths.length; index += 100) {
    const result = await supabase.storage.from(FINANCIAL_DOCUMENT_BUCKET).remove(paths.slice(index, index + 100));
    if (result.error) throw new Error(`Could not remove every uploaded receipt file: ${result.error.message}`);
  }
}
