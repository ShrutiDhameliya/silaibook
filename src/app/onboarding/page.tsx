import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { getMembership, getUser } from "@/lib/auth";
import { OnboardingForm } from "./onboarding-form";
import { signOut } from "@/lib/auth-actions";

export const metadata: Metadata = { title: "Set up your shop" };

export default function OnboardingPage() {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <div className="w-full max-w-md rounded-xl border bg-card p-6 shadow-sm">
        <h1 className="text-3xl text-wine">Set up your shop</h1>
        <p className="mt-2 text-muted-foreground">You can change these later in settings.</p>
        <Suspense fallback={<FormSkeleton />}>
          <Gate />
        </Suspense>
      </div>
    </main>
  );
}

async function Gate() {
  await io(); // session read follows; keep it out of every prerender
  const user = await getUser();
  if (!user) redirect("/login?next=/onboarding");
  if (await getMembership()) redirect("/app");
  return (
    <>
      <OnboardingForm />
      <form action={signOut} className="mt-4 text-center text-sm text-muted-foreground">
        Signed in as {user.email ?? "your Google account"}.{" "}
        <button type="submit" className="underline underline-offset-4">Sign out</button>
      </form>
    </>
  );
}

function FormSkeleton() {
  return (
    <div className="mt-6 space-y-4" aria-busy="true" aria-label="Loading">
      <div className="h-11 animate-pulse rounded-lg bg-muted" />
      <div className="h-11 animate-pulse rounded-lg bg-muted" />
      <div className="h-12 animate-pulse rounded-lg bg-muted" />
    </div>
  );
}