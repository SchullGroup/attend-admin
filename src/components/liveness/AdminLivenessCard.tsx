"use client";

/**
 * Super admin participant detail: both selfie checks (BVN liveness, NIN selfie) —
 * state, support checks by every organisation, and attempts. Read-only; "Help this
 * user" opens them in Liveness Support.
 */

import Link from "next/link";
import { ScanFace, CheckCircle2, XCircle, RotateCcw, AlertTriangle, ArrowUpRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import { StatusPill, CheckBadge } from "./LivenessDesk";
import { ID_TYPES, CHECKS, normalizePerson, type LivenessDetail } from "@/api/client-liveness";

const ID_LABEL = Object.fromEntries(ID_TYPES.map((t) => [t.value, t.label])) as Record<string, string>;
const when = (iso?: string | null) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("en-NG", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

export function AdminLivenessCard({ liveness, userId }: { liveness: any; userId?: string }) {
  const person = normalizePerson(liveness);
  const id = person.userId || userId || "";
  const checks: LivenessDetail[] = [person.bvn, ...(person.nin ? [person.nin] : [])];

  return (
    <Card className="attend-card p-5">
      <div className="flex items-center justify-between gap-2 mb-4">
        <div className="flex items-center gap-2">
          <ScanFace className="h-4 w-4 text-[hsl(var(--primary))]" />
          <h2 className="font-semibold text-[hsl(var(--foreground))]">Selfie checks</h2>
        </div>
        {id && (
          <Link href={`/admin/liveness?user=${id}`} className="inline-flex items-center gap-0.5 text-xs font-medium text-[hsl(var(--primary))] hover:underline">
            Help this user <ArrowUpRight className="h-3 w-3" />
          </Link>
        )}
      </div>

      <div className="space-y-6">
        {checks.map((l) => (
          <section key={l.check}>
            <div className="flex items-center justify-between gap-2 mb-2">
              <h3 className="text-sm font-semibold text-[hsl(var(--foreground))] inline-flex items-center gap-1.5">
                <CheckBadge check={l.check} /> {CHECKS[l.check].label}
              </h3>
              <div className="text-right">
                <StatusPill status={l.status} method={l.method} />
                {l.maxAttempts != null && l.attemptsRemaining != null && l.status !== "VERIFIED" && (
                  <p className="text-[11px] text-[hsl(var(--muted-foreground))] mt-1 tabular-nums">{l.attemptsRemaining} of {l.maxAttempts} attempts left</p>
                )}
              </div>
            </div>

            <p className="text-xs font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))] mb-1.5">Identity checks by support</p>
            {l.staffVerifications.length === 0 ? (
              <p className="text-sm text-[hsl(var(--muted-foreground))] italic mb-3">None.</p>
            ) : (
              <div className="rounded-xl border border-[hsl(var(--border))] divide-y divide-[hsl(var(--border))] mb-3 text-xs">
                {l.staffVerifications.map((v) => (
                  <div key={v.id} className={`px-3 py-2.5 ${v.active ? "" : "opacity-60"}`}>
                    <p className="font-medium text-[hsl(var(--foreground))]">
                      {v.organisation} · {ID_LABEL[v.idTypeSighted] ?? v.idTypeSighted}
                      {v.checkMethod ? ` · ${v.checkMethod === "VIDEO_CALL" ? "video call" : "in person"}` : ""} · by {v.verifiedBy}
                      {!v.active && <span className="ml-1.5 text-red-600 font-semibold">Revoked</span>}
                    </p>
                    <p className="text-[hsl(var(--muted-foreground))]">{v.eventTitle ? `${v.eventTitle} · ` : ""}{when(v.verifiedAt)}</p>
                    <p className="text-[hsl(var(--muted-foreground))] italic">&ldquo;{v.note}&rdquo;</p>
                    {!v.active && v.revokeReason && <p className="text-[hsl(var(--muted-foreground))]">Revoked by {v.revokedBy} on {when(v.revokedAt)}: {v.revokeReason}</p>}
                  </div>
                ))}
              </div>
            )}

            <p className="text-xs font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))] mb-1.5">Attempts</p>
            {l.attempts.length === 0 ? (
              <p className="text-sm text-[hsl(var(--muted-foreground))] italic">None recorded.</p>
            ) : (
              <div className="rounded-xl border border-[hsl(var(--border))] divide-y divide-[hsl(var(--border))] max-h-64 overflow-y-auto text-xs">
                {l.attempts.map((a, i) => (
                  <div key={i} className="px-3 py-2 flex items-start gap-2.5">
                    {a.result === "PASSED" ? <CheckCircle2 className="h-3.5 w-3.5 text-green-600 mt-0.5 shrink-0" />
                      : a.result === "RESET" || a.result === "CANCELLED" ? <RotateCcw className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))] mt-0.5 shrink-0" />
                      : a.result === "ERROR" ? <AlertTriangle className="h-3.5 w-3.5 text-amber-600 mt-0.5 shrink-0" />
                      : <XCircle className="h-3.5 w-3.5 text-red-500 mt-0.5 shrink-0" />}
                    <span className="flex-1 text-[hsl(var(--foreground))]">
                      {a.result === "RESET" ? `Attempts reset${a.actor ? ` by ${a.actor}` : ""}` : a.result === "PASSED" ? "Passed"
                        : a.result === "CANCELLED" ? "Cancelled on the phone (not counted)" : a.reasonLabel ?? a.reason ?? "Failed"}
                      {a.provider === "DEVICE" && a.result === "FAILED" && <span className="text-[hsl(var(--muted-foreground))]"> · on the phone</span>}
                      {a.appVersion && <span className="text-[hsl(var(--muted-foreground))]"> · app {a.appVersion}</span>}
                    </span>
                    <span className="text-[hsl(var(--muted-foreground))] tabular-nums">{when(a.at)}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        ))}
      </div>
    </Card>
  );
}
