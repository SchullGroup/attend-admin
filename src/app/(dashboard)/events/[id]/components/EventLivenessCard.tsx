"use client";

/**
 * Event → Settings: per-event liveness (selfie) switch (backend 2026-12-04).
 *
 * AGM/EGM only — the backend sends `livenessRequired: null` on other types and
 * this card renders nothing. CLIENT_ADMIN / ADMIN can switch it; others see the
 * state read-only. Turning it OFF needs a reason (10–500 chars) for the audit
 * log. Registrations made while off are marked WAIVED and stay valid after it
 * is turned back on. Can't be changed once the event has ended or is cancelled.
 */

import { useState } from "react";
import { toast } from "sonner";
import { ScanFace, Loader2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { popup } from "@/lib/popup-store";
import { useClientEventDetail } from "@/api/client-events";
import { useGetMe } from "@/api/auth/hooks";
import { resolveRole } from "@/lib/utils";
import { useSetEventLiveness, livenessError } from "@/api/client-liveness";

function when(iso?: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("en-NG", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function EventLivenessCard({ eventId, currentStatus }: { eventId: string; currentStatus?: string }) {
  const { data: event } = useClientEventDetail(eventId);
  const { data: me } = useGetMe();
  const role = resolveRole(me?.data);
  const canEdit = role === "client_admin" || role === "admin";
  const closed = ["ENDED", "CANCELLED"].includes((currentStatus ?? (event as any)?.status ?? "").toUpperCase());
  const setLiveness = useSetEventLiveness();

  const [askReason, setAskReason] = useState(false);
  const [reason, setReason] = useState("");

  const required: boolean | null | undefined = (event as any)?.livenessRequired;
  if (required == null) return null; // not an AGM/EGM, or a backend without the switch yet

  const changedAt = (event as any)?.livenessChangedAt as string | null | undefined;
  const changedBy = (event as any)?.livenessChangedBy as string | null | undefined;
  const reasonOk = reason.trim().length >= 10 && reason.trim().length <= 500;

  function save(next: boolean, why?: string) {
    setLiveness.mutate({ eventId, livenessRequired: next, reason: why }, {
      onSuccess: (d) => {
        setAskReason(false); setReason("");
        if (next) {
          const n = d?.registrationsWhileOff ?? 0;
          toast.success(`Selfie check is back on.${n ? ` ${n} shareholder${n === 1 ? "" : "s"} registered while it was off; they stay registered.` : ""}`);
        } else {
          toast.success("Selfie check is off for this event. Shareholders can register with a verified BVN alone.");
        }
      },
      onError: (e) => toast.error(livenessError(e).message ?? "Couldn't change the setting."),
    });
  }

  function turnOn() {
    popup.confirm(
      "Turn the selfie check back on?",
      "New registrations for this event will need the selfie (or a check at your desk). Shareholders who registered while it was off stay registered.",
      () => save(true), undefined, "Turn on", "Cancel",
    );
  }

  return (
    <Card className="attend-card p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="font-semibold text-[hsl(var(--foreground))] flex items-center gap-2">
            <ScanFace className="h-4 w-4" /> Liveness check (selfie)
            <span className={`text-[11px] font-semibold rounded-full px-2 py-0.5 ${required ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"}`}>
              {required ? "On" : "Off"}
            </span>
          </h2>
          <p className="text-xs text-[hsl(var(--muted-foreground))] mt-1 max-w-xl">
            {required
              ? "Shareholders take a selfie after their BVN before they can register. Turn it off if many people are stuck on that step; they'll register with a verified BVN alone."
              : "Off: shareholders register with a verified BVN alone. Their registrations are marked “Waived” in the attendee list and exports. Their KYC level doesn't change."}
          </p>
          {changedAt && (
            <p className="text-[11px] text-[hsl(var(--muted-foreground))] mt-1.5">Last changed {when(changedAt)}{changedBy ? ` by ${changedBy}` : ""}.</p>
          )}
        </div>
        {canEdit && !askReason && (
          <Button
            size="sm" variant={required ? "outline" : "default"} className="shrink-0 min-w-[96px]"
            disabled={closed || setLiveness.isPending}
            title={closed ? "Can't change it after the event has ended or been cancelled" : undefined}
            onClick={() => (required ? setAskReason(true) : turnOn())}
          >
            {setLiveness.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : required ? "Turn off" : "Turn on"}
          </Button>
        )}
      </div>

      {askReason && (
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/60 p-4 space-y-2">
          <label className="text-xs font-semibold text-amber-900">Why are you turning it off? (kept in the audit log)</label>
          <textarea
            value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} autoFocus
            placeholder="e.g. Selfie provider failing for many shareholders on 4 Dec"
            className="w-full rounded-md border border-[hsl(var(--border))] bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.3)] resize-none"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-amber-900/80">{reason.trim().length < 10 ? `At least 10 characters (${reason.trim().length}/10)` : `${reason.trim().length}/500`}</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => { setAskReason(false); setReason(""); }} disabled={setLiveness.isPending}>Cancel</Button>
              <Button size="sm" disabled={!reasonOk || setLiveness.isPending} onClick={() => save(false, reason)}>
                {setLiveness.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Turn off"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
