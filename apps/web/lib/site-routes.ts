const operationsRoots = [
  "/today",
  "/tasks",
  "/projects",
  "/calendar",
  "/more",
  "/opportunities",
];

/** Recognize workspace namespaces at segment boundaries, including their workspace 404s. */
export function isOperationsPath(pathname: string | null): boolean {
  return (
    pathname !== null &&
    operationsRoots.some(
      (root) => pathname === root || pathname.startsWith(`${root}/`),
    )
  );
}
