// Loading skeletons. Deterministic (no time or random reads) so they can be
// part of the prerendered shell.
export function ListSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <div className="h-11 animate-pulse rounded-lg bg-muted" />
      <div className="divide-y rounded-xl border bg-card">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="space-y-2 px-4 py-3">
            <div className="h-4 w-40 animate-pulse rounded bg-muted" />
            <div className="h-3 w-56 animate-pulse rounded bg-muted" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function DetailSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <div className="space-y-3 rounded-xl border bg-card p-4">
        <div className="h-7 w-48 animate-pulse rounded bg-muted" />
        <div className="h-4 w-64 animate-pulse rounded bg-muted" />
        <div className="h-11 w-32 animate-pulse rounded-lg bg-muted" />
      </div>
      <div className="h-40 animate-pulse rounded-xl bg-muted" />
    </div>
  );
}

export function FormSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-11 animate-pulse rounded-lg bg-muted" />
      ))}
      <div className="h-12 w-40 animate-pulse rounded-lg bg-muted" />
    </div>
  );
}
