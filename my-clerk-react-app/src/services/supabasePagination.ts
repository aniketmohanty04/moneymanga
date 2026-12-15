type PageResult<Row> = {
  data: Row[] | null;
  error: unknown;
};

export async function fetchAllRows<Row>(
  fetchPage: (from: number, to: number) => Promise<PageResult<Row>>,
  pageSize = 1000,
): Promise<Row[]> {
  if (!Number.isSafeInteger(pageSize) || pageSize < 1) {
    throw new Error('Page size must be a positive integer.');
  }

  const rows: Row[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await fetchPage(offset, offset + pageSize - 1);
    if (error) throw error;

    const page = data ?? [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}
