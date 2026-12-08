"use client";

/**
 * Liveness support — SUPER ADMIN (decision 2026-12-05; NIN added 2026-12-07).
 *
 * Two selfie checks, handled the same way:
 *   BVN liveness — the selfie after the BVN (AGMs)
 *   NIN selfie   — the selfie matched to the NIMC photo (Innovation / Launch events)
 * For users stuck on either, usually at home days before an event (AGM-day
 * problems are handled as walk-in shareholders). Support sees who needs help, why
 * their selfie fails, and can reset their attempts or verify them after checking a
 * photo ID on a video call. Attend stores no ID number or image. Audited (KYC).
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
  useLivenessSearch, useLivenessPerson, useVerifyLiveness, useResetLivenessAttempts, useRevokeLiveness, useLivenessQueue,
  livenessError, ID_TYPES, CHECK_METHODS, CHECKS,
  type IdTypeSighted, type CheckMethod, type LivenessDetail, type LivenessStatus, type LivenessMethod, type LivenessCheck,
} from "@/api/client-liveness";

const LBL = "text-xs font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]";

export function when(iso?: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

const ID_LABEL = Object.fromEntries(ID_TYPES.map((t) => [t.value, t.label])) as Record<string, string>;

export function StatusPill({ status, method }: { status: LivenessStatus; method?: LivenessMethod | null }) {
  const cfg: Record<LivenessStatus, { label: string; cls: string; Icon: React.ElementType }> = {
    VERIFIED:    { label: method === "STAFF" || method === "SUPPORT" ? "Verified by support" : "Verified (selfie)", cls: "bg-green-100 text-green-700", Icon: ShieldCheck },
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

export function CheckBadge({ check }: { check: LivenessCheck }) {
  return (
    <span className={`text-[10px] font-bold uppercase tracking-wide rounded px-1.5 py-0.5 ${check === "NIN_SELFIE" ? "bg-violet-100 text-violet-700" : "bg-sky-100 text-sky-700"}`}>
      {CHECKS[check].short}
    </span>
  );
}

const QUEUE_REASON: Record<string, { label: string; cls: string }> = {
  HELP_REQUESTED: { label: "Asked for help", cls: "bg-blue-100 text-blue-700" },
  LOCKED:         { label: "Locked",         cls: "bg-red-100 text-red-700" },
  FAILING:        { label: "Failing",        cls: "bg-amber-100 text-amber-700" },
};

const QUEUE_FILTERS: { key: "" | LivenessCheck; label: string }[] = [
  { key: "",             label: "All" },
  { key: "BVN_LIVENESS", label: "BVN liveness" },
  { key: "NIN_SELFIE",   label: "NIN selfie" },
];

export function LivenessDesk({ initialUserId = null }: { initialUserId?: string | null }) {
  const [q, setQ] = useState("");
  const term = useDebouncedValue(q.trim(), 300);
  const { data: found, isFetching, isError } = useLivenessSearch(term);
  const { data: queue, isLoading: queueLoading, isError: queueError } = useLivenessQueue();
  const [filter, setFilter] = useState<"" | LivenessCheck>("");
  const [sel, setSel] = useState<{ userId: string; check: LivenessCheck } | null>(initialUserId ? { userId: initialUserId, check: "BVN_LIVENESS" } : null);

  const items = (queue?.items ?? []).filter((i) => !filter || i.check === filter);
  const counts = {
    "":           queue?.items.length ?? 0,
    BVN_LIVENESS: (queue?.items ?? []).filter((i) => i.check === "BVN_LIVENESS").length,
    NIN_SELFIE:   (queue?.items ?? []).filter((i) => i.check === "NIN_SELFIE").length,
  };

  return (
    <Card className="attend-card overflow-hidden">
      <div className="px-5 py-4 border-b border-[hsl(var(--border))]">
        <h2 className="font-semibold text-[hsl(var(--foreground))]">Liveness support</h2>
        <p className="text-xs text-[hsl(var(--muted-foreground))] mt-0.5 flex items-center gap-1">
          <IdCard className="h-3.5 w-3.5" /> For users stuck on the BVN liveness or NIN selfie step. Reset their attempts, or verify them after checking a photo ID on a video call.
        </p>
      </div>
      <div className="grid md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] divide-y md:divide-y-0 md:divide-x divide-[hsl(var(--border))]">
        {/* Queue + search */}
        <div className="p-5 space-y-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[hsl(var(--muted-foreground))]" />
            <Input
              value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" name="liveness-search"
              placeholder="Search any user: name, email, phone or last 4 of BVN" className="pl-9 h-10"
            />
            {isFetching && <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 animate-spin text-[hsl(var(--muted-foreground))]" />}
          </div>
          {term.length < 2 ? (
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <h3 className="text-sm font-semibold text-[hsl(var(--foreground))]">Needs help</h3>
                <div className="flex items-center gap-1">
                  {QUEUE_FILTERS.map((f) => (
                    <button
                      key={f.key || "all"} type="button" onClick={() => setFilter(f.key)}
                      className={`px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors ${filter === f.key ? "bg-[hsl(var(--primary))] text-white" : "bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"}`}
                    >
                      {f.label} <span className="opacity-70">{counts[f.key]}</span>
                    </button>
                  ))}
                </div>
              </div>
              {queueLoading ? (
                <div className="py-6 flex justify-center"><Loader2 className="h-4 w-4 animate-spin text-[hsl(var(--muted-foreground))]" /></div>
              ) : queueError ? (
                <p className="text-xs text-[hsl(var(--muted-foreground))] py-4">The queue isn&apos;t available yet. Search for the person instead.</p>
              ) : items.length === 0 ? (
                <p className="text-xs text-[hsl(var(--muted-foreground))] py-4">Nobody is locked out or asking for help right now.</p>
              ) : (
                <div className="rounded-xl border border-[hsl(var(--border))] divide-y divide-[hsl(var(--border))] max-h-[460px] overflow-y-auto">
                  {items.map((r) => {
                    const why = QUEUE_REASON[r.reason] ?? QUEUE_REASON.FAILING;
                    const check = r.check ?? "BVN_LIVENESS";
                    const active = sel?.userId === r.userId && sel?.check === check;
                    return (
                      <button
                        key={`${r.userId}-${check}`} type="button" onClick={() => setSel({ userId: r.userId, check })}
                        className={`w-full text-left px-4 py-2.5 transition-colors ${active ? "bg-[hsl(var(--primary)/0.06)]" : "hover:bg-[hsl(var(--muted)/0.5)]"}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-medium text-[hsl(var(--foreground))] truncate inline-flex items-center gap-1.5">
                            <CheckBadge check={check} /> {r.fullName}
                          </p>
                          <span className={`text-[11px] font-semibold rounded-full px-2 py-0.5 shrink-0 ${why.cls}`}>{why.label}</span>
                        </div>
                        <p className="text-xs text-[hsl(var(--muted-foreground))] truncate">
                          {[r.eventTitle, r.lastFailureLabel, when(r.requestedAt ?? r.lastAttemptAt)].filter((x) => x && x !== "—").join(" · ")}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : isError ? (
            <p className="text-sm text-[hsl(var(--destructive))] text-center py-6">Couldn&apos;t search. Please try again.</p>
          ) : (found?.results.length ?? 0) === 0 && !isFetching ? (
            <p className="text-sm text-[hsl(var(--muted-foreground))] text-center py-6">No user matches &ldquo;{term}&rdquo;.</p>
          ) : (
            <div className="rounded-xl border border-[hsl(var(--border))] divide-y divide-[hsl(var(--border))] max-h-[460px] overflow-y-auto">
              {found?.results.map((r) => (
                <button
                  key={r.userId} type="button" onClick={() => setSel({ userId: r.userId, check: "BVN_LIVENESS" })}
                  className={`w-full text-left px-4 py-2.5 transition-colors ${sel?.userId === r.userId ? "bg-[hsl(var(--primary)/0.06)]" : "hover:bg-[hsl(var(--muted)/0.5)]"}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium text-[hsl(var(--foreground))] truncate">{r.fullName}</p>
                    <StatusPill status={r.liveness} method={r.livenessMethod} />
                  </div>
                  <p className="text-xs text-[hsl(var(--muted-foreground))] truncate tabular-nums">
                    {[r.bvn ? `BVN ${r.bvn}` : "No BVN", r.nin ? `NIN ${r.nin}` : null, r.email, r.phone].filter(Boolean).join(" · ")}
                  </p>
                </button>
              ))}
              {found?.truncated && (
                <p className="px-4 py-2 text-xs text-[hsl(var(--muted-foreground))]">Showing the first 20. Type more to narrow it down.</p>
              )}
            </div>
          )}
        </div>

        {/* Person */}
        <div className="p-5">
          {sel ? (
            <LivenessPersonView key={sel.userId} userId={sel.userId} check={sel.check} onCheck={(check) => setSel({ userId: sel.userId, check })} />
          ) : (
            <p className="text-sm text-[hsl(var(--muted-foreground))] text-center py-16">Pick someone to see their selfie attempts and help them.</p>
          )}
        </div>
      </div>
    </Card>
  );
}

function LivenessPersonView({ userId, check, onCheck }: { userId: string; check: LivenessCheck; onCheck: (c: LivenessCheck) => void }) {
  const { data: person, isLoading, isError } = useLivenessPerson(userId);
  if (isLoading) return <div className="py-16 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-[hsl(var(--muted-foreground))]" /></div>;
  if (isError || !person) return <p className="text-sm text-[hsl(var(--destructive))] text-center py-16">Couldn&apos;t load this person.</p>;

  const current = check === "NIN_SELFIE" && person.nin ? person.nin : person.bvn;
  const tabs: { key: LivenessCheck; d: LivenessDetail }[] = [
    { key: "BVN_LIVENESS", d: person.bvn },
    ...(person.nin ? [{ key: "NIN_SELFIE" as LivenessCheck, d: person.nin }] : []),
  ];

  return (
    <div className="space-y-5">
      {/* Who */}
      <div>
        <p className="text-base font-semibold text-[hsl(var(--foreground))]">{person.fullName}</p>
        <p className="text-xs text-[hsl(var(--muted-foreground))] tabular-nums">
          {[person.bvn.idValue ? `BVN ${person.bvn.idValue}` : "No BVN", person.nin?.idValue ? `NIN ${person.nin.idValue}` : null,
            current.email, current.phone].filter(Boolean).join(" · ")}
          {current.kycStatus && <> · {current.kycStatus.replace(/_/g, " ").toLowerCase()}{current.kycMethod === "SUPPORT" ? " (via support)" : ""}</>}
        </p>
      </div>

      {/* Which check */}
      {tabs.length > 1 && (
        <div className="flex items-center gap-1 bg-[hsl(var(--muted))] rounded-full p-1 w-fit" role="tablist">
          {tabs.map((t) => (
            <button
              key={t.key} role="tab" aria-selected={current.check === t.key} onClick={() => onCheck(t.key)}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-colors ${current.check === t.key ? "bg-white shadow-sm text-[hsl(var(--foreground))]" : "text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"}`}
            >
              {CHECKS[t.key].label}
              {(t.d.status === "LOCKED" || t.d.status === "FAILED" || t.d.openHelpRequest) && <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />}
            </button>
          ))}
        </div>
      )}

      <CheckPanel key={current.check} p={current} />
    </div>
  );
}

function CheckPanel({ p }: { p: LivenessDetail }) {
  const reset = useResetLivenessAttempts();
  const [verifying, setVerifying] = useState(false);
  const c = CHECKS[p.check];

  const supportActive = p.status === "VERIFIED" && (p.method === "STAFF" || p.method === "SUPPORT");
  const selfiePassed = p.status === "VERIFIED" && p.method === "SELFIE";
  const failures = p.attempts.filter((a) => a.result === "FAILED").length;
  const canReset = p.status === "LOCKED" || p.status === "FAILED";

  function doReset() {
    reset.mutate({ userId: p.userId, check: p.check }, {
      onSuccess: () => toast.success(`Attempts reset. ${p.fullName} can try the ${c.selfie} again.`),
      onError: (e) => toast.error(livenessError(e).message ?? "Couldn't reset attempts."),
    });
  }

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs flex items-center gap-2">
          {p.idVerified
            ? <span className="inline-flex items-center gap-1 text-green-700"><CheckCircle2 className="h-3 w-3" /> {c.id} verified</span>
            : <span className="inline-flex items-center gap-1 text-amber-700"><AlertTriangle className="h-3 w-3" /> {c.id} not verified</span>}
          {p.idValue && <span className="text-[hsl(var(--muted-foreground))] tabular-nums">{c.id} {p.idValue}</span>}
        </p>
        <div className="text-right shrink-0">
          <StatusPill status={p.status} method={p.method} />
          {p.maxAttempts != null && p.attemptsRemaining != null && p.status !== "VERIFIED" && (
            <p className="text-[11px] text-[hsl(var(--muted-foreground))] mt-1 tabular-nums">{p.attemptsRemaining} of {p.maxAttempts} attempts left</p>
          )}
        </div>
      </div>

      {p.openHelpRequest && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
          <p className="font-semibold">
            Asked for help {when(p.openHelpRequest.requestedAt)}
            {p.openHelpRequest.eventTitle ? <> · {p.openHelpRequest.eventTitle}</> : null}
          </p>
          {p.openHelpRequest.message && <p className="mt-0.5 italic">&ldquo;{p.openHelpRequest.message}&rdquo;</p>}
          <p className="mt-1 text-blue-900/80">Contact them on {[p.phone, p.email].filter(Boolean).join(" or ") || "their details above"}.</p>
        </div>
      )}

      {!p.idVerified ? (
        <p className="text-xs rounded-lg bg-amber-50 border border-amber-200 text-amber-800 px-3 py-2">
          Their {c.id} isn&apos;t verified yet. Support can only replace the selfie step, so they need to complete the {c.id} step in the app first.
        </p>
      ) : selfiePassed ? (
        <p className="text-xs rounded-lg bg-green-50 border border-green-200 text-green-800 px-3 py-2">They passed the {c.selfie}. Nothing to do.</p>
      ) : supportActive ? (
        <p className="text-xs rounded-lg bg-green-50 border border-green-200 text-green-800 px-3 py-2">
          Already verified by support. They won&apos;t be asked for the {c.selfie} again.
        </p>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" className="gap-1.5" onClick={() => setVerifying((v) => !v)}>
            <UserCheck className="h-3.5 w-3.5" /> Verify identity
          </Button>
          {canReset && (
            <Button size="sm" variant="outline" className="gap-1.5" disabled={reset.isPending} onClick={doReset}
              title={`Clear their failed attempts so they can try the ${c.selfie} again themselves`}>
              {reset.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />} Reset attempts
            </Button>
          )}
        </div>
      )}

      {verifying && !supportActive && !selfiePassed && p.idVerified && (
        <VerifyForm person={p} onDone={() => setVerifying(false)} />
      )}

      {p.staffVerifications.length > 0 && <StaffVerifications person={p} />}

      <div>
        <h3 className="text-sm font-semibold text-[hsl(var(--foreground))] mb-2">
          {c.label} attempts {failures > 0 && <span className="font-normal text-[hsl(var(--muted-foreground))]">· {failures} failed</span>}
        </h3>
        {p.attempts.length === 0 ? (
          <p className="text-xs text-[hsl(var(--muted-foreground))]">No attempts recorded.</p>
        ) : (
          <div className="rounded-xl border border-[hsl(var(--border))] divide-y divide-[hsl(var(--border))] max-h-[280px] overflow-y-auto">
            {p.attempts.map((a, i) => (
              <div key={i} className="px-3 py-2 flex items-start gap-2.5 text-xs">
                {a.result === "PASSED" ? <CheckCircle2 className="h-3.5 w-3.5 text-green-600 mt-0.5 shrink-0" />
                  : a.result === "RESET" || a.result === "CANCELLED" ? <RotateCcw className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))] mt-0.5 shrink-0" />
                  : a.result === "ERROR" ? <AlertTriangle className="h-3.5 w-3.5 text-amber-600 mt-0.5 shrink-0" />
                  : <XCircle className="h-3.5 w-3.5 text-red-500 mt-0.5 shrink-0" />}
                <div className="min-w-0 flex-1">
                  <p className="text-[hsl(var(--foreground))]">
                    {a.result === "RESET" ? `Attempts reset${a.actor ? ` by ${a.actor}` : ""}`
                      : a.result === "PASSED" ? "Passed"
                      : a.result === "CANCELLED" ? "Cancelled on the phone"
                      : a.reasonLabel ?? a.message ?? a.reason ?? "Failed"}
                    {a.result === "ERROR" && <span className="text-[hsl(var(--muted-foreground))]"> (provider problem, not counted)</span>}
                    {a.result === "CANCELLED" && <span className="text-[hsl(var(--muted-foreground))]"> (not counted)</span>}
                  </p>
                  {(a.appVersion || a.provider === "DEVICE") && (
                    <p className="text-[hsl(var(--muted-foreground))]">
                      {[a.provider === "DEVICE" ? "Failed on the phone" : null, a.appVersion ? `App ${a.appVersion}` : null].filter(Boolean).join(" · ")}
                    </p>
                  )}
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

function VerifyForm({ person, onDone }: { person: LivenessDetail; onDone: () => void }) {
  const verify = useVerifyLiveness();
  const c = CHECKS[person.check];
  const [method, setMethod] = useState<CheckMethod>("VIDEO_CALL");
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
      { userId: person.userId, check: person.check, body: { checkMethod: method, idTypeSighted: idType as IdTypeSighted, note: note.trim(), nameMatches: true } },
      {
        onSuccess: () => { toast.success(`${person.fullName} is verified for the ${c.selfie}.`); onDone(); },
        onError: (e) => toast.error(livenessError(e).message ?? "Couldn't verify. Please try again."),
      },
    );
  }

  return (
    <div className="rounded-xl border border-[hsl(var(--border))] p-4 space-y-3 bg-[hsl(var(--muted)/0.25)]">
      <p className="text-xs text-[hsl(var(--muted-foreground))]">
        On a video call, ask them to hold their photo ID next to their face: the face must match, and the name must match the name on their {c.id} record, <span className="font-semibold text-[hsl(var(--foreground))]">{person.fullName}</span>.
        Don&apos;t record or screenshot the ID, and don&apos;t write down its number. Attend only keeps the ID type and how you checked.
      </p>
      <div className="space-y-1">
        <Label className={LBL}>How did you check? <span className="text-red-500">*</span></Label>
        <NativeSelect value={method} onChange={(e) => setMethod(e.target.value as CheckMethod)} className="w-full text-sm" wrapperClassName="w-full">
          {CHECK_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
        </NativeSelect>
      </div>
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
        <span>The face matches the person and the name on the ID matches their {c.id} name.</span>
      </label>
      {touched && errs.nameOk && <p className="text-xs text-red-500 -mt-2">Only verify when both match. If they don&apos;t, don&apos;t verify.</p>}
      <div className="space-y-1">
        <Label className={LBL}>Note <span className="text-red-500">*</span></Label>
        <textarea
          value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} rows={2}
          placeholder={`e.g. ${c.label} failed 5 times in low light; checked national ID on a WhatsApp video call`}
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
  const c = CHECKS[person.check];
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  function doRevoke() {
    if (reason.trim().length < 5) return;
    popup.confirm(
      "Revoke this verification?",
      `${person.fullName} will need to pass the ${c.selfie}, or be verified by support again. Registrations already made stay as they are.`,
      () => revoke.mutate({ userId: person.userId, check: person.check, reason }, {
        onSuccess: () => { toast.success("Verification revoked."); setRevokingId(null); setReason(""); },
        onError: (e) => toast.error(livenessError(e).message ?? "Couldn't revoke."),
      }),
      undefined, "Revoke", "Cancel",
    );
  }

  return (
    <div>
      <h3 className="text-sm font-semibold text-[hsl(var(--foreground))] mb-2">Identity checks by support</h3>
      <div className="rounded-xl border border-[hsl(var(--border))] divide-y divide-[hsl(var(--border))]">
        {person.staffVerifications.map((v) => (
          <div key={v.id} className={`px-3 py-2.5 text-xs ${v.active ? "" : "opacity-60"}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[hsl(var(--foreground))] font-medium">
                  {ID_LABEL[v.idTypeSighted] ?? v.idTypeSighted}{v.checkMethod ? ` · ${v.checkMethod === "VIDEO_CALL" ? "video call" : "in person"}` : ""} · by {v.verifiedBy}
                  {!v.active && <span className="ml-1.5 text-red-600 font-semibold">Revoked</span>}
                </p>
                <p className="text-[hsl(var(--muted-foreground))]">{v.organisation}{v.eventTitle ? ` · ${v.eventTitle}` : ""} · {when(v.verifiedAt)}</p>
                <p className="text-[hsl(var(--muted-foreground))] mt-0.5 italic">&ldquo;{v.note}&rdquo;</p>
                {!v.active && v.revokeReason && (
                  <p className="text-[hsl(var(--muted-foreground))] mt-0.5">Revoked by {v.revokedBy} on {when(v.revokedAt)}: {v.revokeReason}</p>
                )}
                {v.active && v.organisation !== "Attend support" && (
                  <p className="text-[hsl(var(--muted-foreground))] mt-0.5">Older registrar desk check: counts for {v.organisation}&apos;s AGMs only.</p>
                )}
              </div>
              {v.active && revokingId !== v.id && v.organisation === "Attend support" && (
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
