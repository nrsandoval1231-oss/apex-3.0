// Route fallback shared by public and staff pages. It shows no visible text,
// so public visitors never see workspace wording; screen readers still hear
// that content is loading. (A separate loading.tsx under app/(marketing)
// keeps the previous page mounted during same-page hash navigation and
// duplicates element ids, so the shared fallback is neutral instead.)
export default function Loading() {
  return (
    <div className="state-page" role="status" aria-busy="true">
      <span className="sr-only">Loading</span>
    </div>
  );
}
