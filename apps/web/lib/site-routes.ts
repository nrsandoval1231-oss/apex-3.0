const operationsRoots = [
  "/today",
  "/tasks",
  "/projects",
  "/calendar",
  "/more",
  "/marketing-studio",
  "/design-studio",
  "/proposal-studio",
  "/estimates",
  "/opportunities",
  "/contracts",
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
