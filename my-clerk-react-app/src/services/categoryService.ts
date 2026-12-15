import type { SupabaseClient } from '@supabase/supabase-js';
import type { Category, TransactionType } from '../domain/types';

type CategoryRow = {
  category_id: string;
};

export async function getOrCreateCategoryId(
  supabase: SupabaseClient,
  userId: string,
  name: Category,
  transactionType: TransactionType
): Promise<string> {
  const categoryType = transactionType === 'income' ? 'INCOME' : 'EXPENSE';
  const { data, error } = await supabase
    .from('categories')
    .upsert(
      { user_id: userId, name, category_type: categoryType },
      { onConflict: 'user_id,name,category_type' }
    )
    .select('category_id')
    .single<CategoryRow>();

  if (error) throw error;
  return data.category_id;
}
