"use client";

/**
 * Liveness help desk (backend 2026-12-04).
 *
 * For shareholders who come to the registrar's desk because the selfie step
 * keeps failing: find them, see why it fails, check their photo ID in person
 * and verify them, or reset their attempts so they can try again. Attend stores
 * no ID number or image — only the ID type sighted and a note. Everything here
 * is written to the audit log (category KYC).
 */

import { useState } from "react";
import { toast } from "sonner";
import {
  Search, Loader2, ShieldCheck, ShieldAlert, Lock, RotateCcw, UserCheck, XCircle, CheckCircle2, AlertTriangle, IdCard, Undo2,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { popup } from "@/lib/popup-store";
import {
  useLivenessSearch, useLivenessDetail, useVerifyLiveness, useResetLivenessAttempts, useRevokeLiveness,
  livenessError, ID_TYPES, type IdTypeSighted, type LivenessDetail, type LivenessStatus, type LivenessMethod,
} from "@/api/client-liveness";

const LBL = "text-xs font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]";

function when(iso?: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

const ID_LABEL = Object.fromEntries(ID_TYPES.map((t) => [t.value, t.label])) as Record<string, string>;

export function StatusPill({ status, method }: { status: LivenessStatus; method?: LivenessMethod | null }) {
  const cfg: Record<LivenessStatus, { label: string; cls: string; Icon: React.ElementType }> = {
    VERIFIED:    { label: method === "STAFF" ? "Verified by staff" : "Verified (selfie)", cls: "bg-green-100 text-green-700", Icon: ShieldCheck },
    FAILED:      { label: "Failing",     cls: "bg-amber-100 text-amber-700", Icon: ShieldAlert },
    LOCKED:      { label: "Locked",      cls: "bg-red-100 text-red-700",     Icon: Lock },
    NOT_STARTED: { label: "Not started", cls: "bg-slate-100 text-slate-600", Icon: ShieldAlert },
  };
  const c = cfg[status] ?? cfg.NOT_STARTED;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${c.cls}`}>
      <c.Icon className="h-3 w-3" /> {c.label}
    </span>
  );
}

export function LivenessDesk({ eventId }: { eventId?: string }) {
  const [q, setQ] = useState("");
  const term = useDebouncedValue(q.trim(), 300);
  const { data: found, isFetching, isError } = useLivenessSearch(term);
  const [userId, setUserId] = useState<string | null>(null);

  return (
    <Card className="attend-card overflow-hidden">
      <div className="px-5 py-4 border-b border-[hsl(var(--border))]">
        <h2 className="font-semibold text-[hsl(var(--foreground))]">Liveness help desk</h2>
        <p className="text-xs text-[hsl(var(--muted-foreground))] mt-0.5 flex items-center gap-1">
          <IdCard className="h-3.5 w-3.5" /> For shareholders whose selfie check keeps failing. Check a valid photo ID in person before verifying anyone.
        </p>
      </div>
      <div className="grid md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] divide-y md:divide-y-0 md:divide-x divide-[hsl(var(--border))]">
        {/* Search */}
        <div className="p-5 space-y-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[hsl(var(--muted-foreground))]" />
            <Input
              value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" name="liveness-search"
              placeholder="Name, email, phone or last 4 of BVN" className="pl-9 h-10"
            />
            {isFetching && <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 animate-spin text-[hsl(var(--muted-foreground))]" />}
          </div>
          {term.length < 2 ? (
            <p className="text-sm text-[hsl(var(--muted-foreground))] text-center py-6">Type at least 2 characters, or the last 4 digits of their BVN.</p>
          ) : isError ? (
            <p className="text-sm text-[hsl(var(--destructive))] text-center py-6">Couldn&apos;t search. Please try again.</p>
          ) : (found?.results.length ?? 0) === 0 && !isFetching ? (
            <p className="text-sm text-[hsl(var(--muted-foreground))] text-center py-6">
              Nobody registered for your events or on your registers matches &ldquo;{term}&rdquo;.
            </p>
          ) : (
            <div className="rounded-xl border border-[hsl(var(--border))] divide-y divide-[hsl(var(--border))] max-h-[460px] overflow-y-auto">
              {found?.results.map((r) => (
                <button
                  key={r.userId} type="button" onClick={() => setUserId(r.userId)}
                  className={`w-full text-left px-4 py-2.5 transition-colors ${userId === r.userId ? "bg-[hsl(var(--primary)/0.06)]" : "hover:bg-[hsl(var(--muted)/0.5)]"}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium text-[hsl(var(--foreground))] truncate">{r.fullName}</p>
                    <StatusPill status={r.liveness} method={r.livenessMethod} />
                  </div>
                  <p className="text-xs text-[hsl(var(--muted-foreground))] truncate tabular-nums">
                    {[r.bvn ? `BVN ${r.bvn}` : "No BVN", r.email, r.phone].filter(Boolean).join(" · ")}
                  </p>
                </button>
              ))}
              {found?.truncated && (
                <p className="px-4 py-2 text-xs text-[hsl(var(--muted-foreground))]">Showing the first 20. Type more to narrow it down.</p>
              )}
            </div>
          )}
        </div>

        {/* Detail */}
        <div className="p-5">
          {userId ? <LivenessPerson userId={userId} eventId={eventId} /> : (
            <p className="text-sm text-[hsl(var(--muted-foreground))] text-center py-16">Pick someone to see their selfie attempts and verify them.</p>
          )}
        </div>
      </div>
    </Card>
  );
}

function LivenessPerson({ userId, eventId }: { userId: string; eventId?: string }) {
  const { data: p, isLoading, isError } = useLivenessDetail(userId);
  const reset = useResetLivenessAttempts();
  const [verifying, setVerifying] = useState(false);

  if (isLoading) return <div className="py-16 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-[hsl(var(--muted-foreground))]" /></div>;
  if (isError || !p) return <p className="text-sm text-[hsl(var(--destructive))] text-center py-16">Couldn&apos;t load this person.</p>;

  const ownActive = p.staffVerifications.some((v) => v.active);
  const selfiePassed = p.status === "VERIFIED" && p.method === "SELFIE";
  const failures = p.attempts.filter((a) => a.result === "FAILED").length;
  const canReset = p.status === "LOCKED" || p.status === "FAILED";

  function doReset() {
    reset.mutate({ userId }, {
      onSuccess: () => toast.success(`Attempts reset. ${p!.fullName} can try the selfie again.`),
      onError: (e) => toast.error(livenessError(e).message ?? "Couldn't reset attempts."),
    });
  }

  return (
    <div className="space-y-5">
      {/* Who */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-base font-semibold text-[hsl(var(--foreground))]">{p.fullName}</p>
          <p className="text-xs text-[hsl(var(--muted-foreground))] tabular-nums">
            {[p.bvn ? `BVN ${p.bvn}` : "No BVN", p.email, p.phone].filter(Boolean).join(" · ")}
          </p>
          <p className="text-xs mt-1 flex items-center gap-2">
            {p.bvnVerified
              ? <span className="inline-flex items-center gap-1 text-green-700"><CheckCircle2 className="h-3 w-3" /> BVN verified</span>
              : <span className="inline-flex items-center gap-1 text-amber-700"><AlertTriangle className="h-3 w-3" /> BVN not verified</span>}
            {p.kycStatus && <span className="text-[hsl(var(--muted-foreground))]">· {p.kycStatus.replace(/_/g, " ").toLowerCase()}</span>}
          </p>
        </div>
        <div className="text-right shrink-0">
          <StatusPill status={p.status} method={p.method} />
          {p.maxAttempts != null && p.attemptsRemaining != null && p.status !== "VERIFIED" && (
            <p className="text-[11px] text-[hsl(var(--muted-foreground))] mt-1 tabular-nums">{p.attemptsRemaining} of {p.maxAttempts} attempts left</p>
          )}
        </div>
      </div>

      {/* Actions */}
      {!p.bvnVerified ? (
        <p className="text-xs rounded-lg bg-amber-50 border border-amber-200 text-amber-800 px-3 py-2">
          Their BVN isn&apos;t verified yet. Staff can only replace the selfie step, so they need to complete the BVN step in the app first.
        </p>
      ) : selfiePassed ? (
        <p className="text-xs rounded-lg bg-green-50 border border-green-200 text-green-800 px-3 py-2">They passed the selfie check. Nothing to do.</p>
      ) : ownActive ? (
        <p className="text-xs rounded-lg bg-green-50 border border-green-200 text-green-800 px-3 py-2">Already verified in person by your organisation. They can register for your events.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" className="gap-1.5" onClick={() => setVerifying((v) => !v)}>
            <UserCheck className="h-3.5 w-3.5" /> Verify in person
          </Button>
          {canReset && (
            <Button size="sm" variant="outline" className="gap-1.5" disabled={reset.isPending} onClick={doReset}
              title="Clear their failed attempts so they can try the selfie again themselves">
              {reset.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />} Reset attempts
            </Button>
          )}
        </div>
      )}

      {verifying && !ownActive && !selfiePassed && p.bvnVerified && (
        <VerifyForm person={p} eventId={eventId} onDone={() => setVerifying(false)} />
      )}

      {/* Staff verifications */}
      {p.staffVerifications.length > 0 && <StaffVerifications person={p} />}

      {/* Attempt history */}
      <div>
        <h3 className="text-sm font-semibold text-[hsl(var(--foreground))] mb-2">
          Selfie attempts {failures > 0 && <span className="font-normal text-[hsl(var(--muted-foreground))]">· {failures} failed</span>}
        </h3>
        {p.attempts.length === 0 ? (
          <p className="text-xs text-[hsl(var(--muted-foreground))]">No attempts recorded. (Attempts are recorded from 4 Dec 2026.)</p>
        ) : (
          <div className="rounded-xl border border-[hsl(var(--border))] divide-y divide-[hsl(var(--border))] max-h-[280px] overflow-y-auto">
            {p.attempts.map((a, i) => (
              <div key={i} className="px-3 py-2 flex items-start gap-2.5 text-xs">
                {a.result === "PASSED" ? <CheckCircle2 className="h-3.5 w-3.5 text-green-600 mt-0.5 shrink-0" />
                  : a.result === "RESET" ? <RotateCcw className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))] mt-0.5 shrink-0" />
                  : a.result === "ERROR" ? <AlertTriangle className="h-3.5 w-3.5 text-amber-600 mt-0.5 shrink-0" />
                  : <XCircle className="h-3.5 w-3.5 text-red-500 mt-0.5 shrink-0" />}
                <div className="min-w-0 flex-1">
                  <p className="text-[hsl(var(--foreground))]">
                    {a.result === "RESET" ? `Attempts reset${a.actor ? ` by ${a.actor}` : ""}`
                      : a.result === "PASSED" ? "Passed"
                      : a.reasonLabel ?? a.message ?? a.reason ?? "Failed"}
                    {a.result === "ERROR" && <span className="text-[hsl(var(--muted-foreground))]"> (provider problem, not counted)</span>}
                  </p>
                  {a.appVersion && <p className="text-[hsl(var(--muted-foreground))]">App {a.appVersion}</p>}
                </div>
                <span className="text-[hsl(var(--muted-foreground))] tabular-nums shrink-0">{when(a.at)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function VerifyForm({ person, eventId, onDone }: { person: LivenessDetail; eventId?: string; onDone: () => void }) {
  const verify = useVerifyLiveness();
  const [idType, setIdType] = useState<IdTypeSighted | "">("");
  const [nameOk, setNameOk] = useState(false);
  const [note, setNote]     = useState("");
  const [touched, setTouched] = useState(false);
  const errs = { idType: !idType, nameOk: !nameOk, note: !note.trim() };
  const bad = Object.values(errs).some(Boolean);

  function submit() {
    setTouched(true);
    if (bad) return;
    verify.mutate(
      { userId: person.userId, body: { eventId, idTypeSighted: idType as IdTypeSighted, note: note.trim(), nameMatchesBvn: true } },
      {
        onSuccess: () => { toast.success(`${person.fullName} is verified for your events.`); onDone(); },
        onError: (e) => toast.error(livenessError(e).message ?? "Couldn't verify. Please try again."),
      },
    );
  }

  return (
    <div className="rounded-xl border border-[hsl(var(--border))] p-4 space-y-3 bg-[hsl(var(--muted)/0.25)]">
      <p className="text-xs text-[hsl(var(--muted-foreground))]">
        Look at their photo ID: the face must match the person in front of you, and the name must match <span className="font-semibold text-[hsl(var(--foreground))]">{person.fullName}</span>.
        Don&apos;t write down the ID number. Attend only records the ID type.
      </p>
      <div className="space-y-1">
        <Label className={LBL}>ID sighted <span className="text-red-500">*</span></Label>
        <NativeSelect value={idType} onChange={(e) => setIdType(e.target.value as IdTypeSighted)} className="w-full text-sm" wrapperClassName="w-full">
          <option value="">Select the ID they showed…</option>
          {ID_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </NativeSelect>
        {touched && errs.idType && <p className="text-xs text-red-500">Pick the ID type.</p>}
      </div>
      <label className="flex items-start gap-2 text-sm text-[hsl(var(--foreground))] cursor-pointer">
        <input type="checkbox" checked={nameOk} onChange={(e) => setNameOk(e.target.checked)} className="h-4 w-4 mt-0.5 accent-[hsl(var(--primary))]" />
        <span>The face matches the person and the name on the ID matches their BVN name.</span>
      </label>
      {touched && errs.nameOk && <p className="text-xs text-red-500 -mt-2">Only verify when both match. If they don&apos;t, don&apos;t verify.</p>}
      <div className="space-y-1">
        <Label className={LBL}>Note <span className="text-red-500">*</span></Label>
        <textarea
          value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} rows={2}
          placeholder="e.g. Selfie kept failing in low light; checked national ID at the venue desk"
          className="w-full rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.3)] resize-none"
        />
        {touched && errs.note && <p className="text-xs text-red-500">Add a short note for the audit log.</p>}
      </div>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" onClick={onDone} disabled={verify.isPending}>Cancel</Button>
        <Button size="sm" className="gap-1.5" onClick={submit} disabled={verify.isPending}>
          {verify.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />} Verify
        </Button>
      </div>
    </div>
  );
}

function StaffVerifications({ person }: { person: LivenessDetail }) {
  const revoke = useRevokeLiveness();
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  function doRevoke() {
    if (reason.trim().length < 5) return;
    popup.confirm(
      "Revoke this verification?",
      `${person.fullName} will need to pass the selfie, or be checked at your desk again, before registering for your events. Registrations already made stay as they are.`,
      () => revoke.mutate({ userId: person.userId, reason }, {
        onSuccess: () => { toast.success("Verification revoked."); setRevokingId(null); setReason(""); },
        onError: (e) => toast.error(livenessError(e).message ?? "Couldn't revoke."),
      }),
      undefined, "Revoke", "Cancel",
    );
  }

  return (
    <div>
      <h3 className="text-sm font-semibold text-[hsl(var(--foreground))] mb-2">In-person checks</h3>
      <div className="rounded-xl border border-[hsl(var(--border))] divide-y divide-[hsl(var(--border))]">
        {person.staffVerifications.map((v) => (
          <div key={v.id} className={`px-3 py-2.5 text-xs ${v.active ? "" : "opacity-60"}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[hsl(var(--foreground))] font-medium">
                  {ID_LABEL[v.idTypeSighted] ?? v.idTypeSighted} · by {v.verifiedBy}
                  {!v.active && <span className="ml-1.5 text-red-600 font-semibold">Revoked</span>}
                </p>
                <p className="text-[hsl(var(--muted-foreground))]">{v.organisation}{v.eventTitle ? ` · ${v.eventTitle}` : ""} · {when(v.verifiedAt)}</p>
                <p className="text-[hsl(var(--muted-foreground))] mt-0.5 italic">&ldquo;{v.note}&rdquo;</p>
                {!v.active && v.revokeReason && (
                  <p className="text-[hsl(var(--muted-foreground))] mt-0.5">Revoked by {v.revokedBy} on {when(v.revokedAt)}: {v.revokeReason}</p>
                )}
              </div>
              {v.active && revokingId !== v.id && (
                <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs shrink-0 hover:text-red-600" onClick={() => { setRevokingId(v.id); setReason(""); }}>
                  <Undo2 className="h-3.5 w-3.5" /> Revoke
                </Button>
              )}
            </div>
            {revokingId === v.id && (
              <div className="mt-2 flex gap-2">
                <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why? e.g. Verified the wrong person" className="h-8 text-xs" autoFocus />
                <Button size="sm" variant="destructive" className="h-8 text-xs" disabled={reason.trim().length < 5 || revoke.isPending} onClick={doRevoke}>Revoke</Button>
                <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setRevokingId(null)}>Cancel</Button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
