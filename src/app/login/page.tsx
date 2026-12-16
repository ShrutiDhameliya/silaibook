import type { Metadata } from "next";
import { Suspense } from "react";
import { LoginCard } from "./login-card";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-xl border bg-card p-6 shadow-sm">
        <h1 className="text-3xl text-wine">SilaiBook</h1>
        <p className="mt-2 text-muted-foreground">Sign in to manage orders, measurements and bookings.</p>
        <Suspense fallback={<div className="mt-6 h-12 animate-pulse rounded-lg bg-muted" aria-hidden />}>
          <LoginCard />
        </Suspense>
      </div>
    </main>
  );
}