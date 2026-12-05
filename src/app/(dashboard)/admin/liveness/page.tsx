"use client";

/**
 * Liveness Support — super admin only (2026-12-05).
 *
 * Shareholders stuck on the selfie step (mostly at home, days before an AGM)
 * are escalated to Attend support. Support can see every user, reset their
 * attempts, or verify them after checking a photo ID on a video call. A client
 * desk was dropped: users aren't tied to a client until they've done KYC, so a
 * client's search couldn't be scoped. AGM-day problems go through walk-in check-in.
 */

import { Suspense } from "react";
import { ShieldAlert } from "lucide-react";
import { Loader } from "@/components/ui/Loader";
import { useGetMe } from "@/api/auth/hooks";
import { resolveRole, isSuperAdminRole } from "@/lib/utils";
import { useUrlState } from "@/lib/use-url-state";
import { LivenessDesk } from "@/components/liveness/LivenessDesk";

function LivenessSupportInner() {
  const { data: me, isLoading } = useGetMe();
  const isSuperAdmin = isSuperAdminRole(resolveRole(me?.data));
  // ?user= opens a person straight away (linked from the participant page).
  const [user] = useUrlState("user");

  if (isLoading) return <Loader variant="page" text="Loading…" />;
  if (!isSuperAdmin) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center gap-2">
        <ShieldAlert className="h-8 w-8 text-[hsl(var(--muted-foreground))]" />
        <h1 className="text-xl font-bold text-[hsl(var(--foreground))]">Restricted</h1>
        <p className="text-sm text-[hsl(var(--muted-foreground))]">Liveness support is for Attend super admins.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold text-[hsl(var(--foreground))]">Liveness Support</h1>
        <p className="text-sm text-[hsl(var(--muted-foreground))] mt-1">
          Help users who can&apos;t get past the selfie step. On AGM day, registrars check people in as walk-in shareholders instead.
        </p>
      </div>
      <LivenessDesk key={user || "none"} initialUserId={user || null} />
    </div>
  );
}

export default function LivenessSupportPage() {
  return (
    <Suspense fallback={<Loader variant="page" text="Loading…" />}>
      <LivenessSupportInner />
    </Suspense>
  );
}
