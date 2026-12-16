export default function Loading() {
  return (
    <main className="mx-auto w-full max-w-xl flex-1 space-y-4 p-4" aria-busy="true">
      <div className="h-24 animate-pulse rounded-xl bg-muted" />
      <div className="h-64 animate-pulse rounded-xl bg-muted" />
    </main>
  );
}
