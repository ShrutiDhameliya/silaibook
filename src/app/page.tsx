import Link from "next/link";

// Phase 1 placeholder. The landing page comes in Phase 6.
export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
      <h1 className="text-4xl text-wine">SilaiBook</h1>
      <p>Orders, measurements and bookings for tailors and boutiques.</p>
      <Link href="/login" className="inline-flex min-h-11 items-center rounded-lg bg-primary px-5 font-medium text-primary-foreground">
        Sign in
      </Link>
    </main>
  );
}