export type RecordFilter = {
  query: string;
  status: string;
  stage?: string;
  owner?: string;
};

export function matchesRecordFilter(
  values: readonly string[],
  filter: RecordFilter,
): boolean {
  const query = filter.query.trim().toLocaleLowerCase();
  return (
    (!query ||
      values.some((value) => value.toLocaleLowerCase().includes(query))) &&
    (!filter.status || values.includes(filter.status)) &&
    (!filter.stage || values.includes(filter.stage)) &&
    (!filter.owner || values.includes(filter.owner))
  );
}

export function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}
