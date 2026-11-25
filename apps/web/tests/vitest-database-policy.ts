// Shared by the Vitest global setup and setup file. APEX_SKIP_DB_TESTS is the
// only opt-out for database integration tests; any value other than unset or
// exactly "1" is rejected so a typo cannot silently skip them.
export function databaseTestsOptedOut(): boolean {
  const value = process.env.APEX_SKIP_DB_TESTS;
  if (value === undefined || value === "") return false;
  if (value === "1") return true;
  throw new Error(
    `APEX_SKIP_DB_TESTS must be unset or exactly 1 (it is '${value}')`,
  );
}
