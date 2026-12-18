"use client";

/**
 * Walk-in check-in at the gate — for shareholders without a phone and for
 * regulators / guests. Gate staff verify people themselves (a valid photo ID);
 * Attend only records the check-in.
 */

import { useState } from "react";
import { toast } from "sonner";
import { Search, UserCheck, Undo2, Loader2, IdCard, Building2, CheckCircle2, MapPin, Mail, Phone } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { popup } from "@/lib/popup-store";
import {
  useRegisterSearch, useCheckInWalkInShareholder, useUndoWalkInShareholder, useCreateWalkInGuest,
  useWalkInGuests, useDeleteWalkInGuest, useWalkInShareholders, GUEST_CATEGORIES,
  apiErrorOf, type RegisterSearchResult, type CheckInMethod, type WalkInGuest,
} from "@/api/client-walk-ins";
import { WalkInGuestForm } from "@/components/walk-ins/WalkInGuestForm";
import { playCheckInSuccess, playCheckInError } from "@/lib/checkin-sound";

/** "Acct 10421 · CHN 73019482" — account number first, it's what the registrar's lists use. */
function idsOf(r: { accountNo?: string | null; chn?: string | null }) {
  const parts = [r.accountNo ? `Acct ${r.accountNo}` : null, r.chn ? `CHN ${r.chn}` : null].filter(Boolean);
  return parts.length ? parts.join(" · ") : "No account no. or CHN";
}

const METHOD_LABEL: Record<string, string> = {
  QR_SCAN: "QR scan", SELF: "online", WALK_IN: "walk-in", UNRECORDED: "earlier",
};

function timeOf(iso?: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit" });
}

export function WalkInPanel({
  eventId, color, onCheckedIn,
}: {
  eventId: string;
  color: string;
  /** Adds the person to this session's check-in log. */
  onCheckedIn: (name: string, kind: "shareholder" | "guest") => void;
}) {
  const [tab, setTab] = useState<"shareholder" | "guest">("shareholder");

  return (
    <Card className="attend-card overflow-hidden">

      <div className="px-5 py-4 border-b border-[hsl(var(--border))] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold text-[hsl(var(--foreground))]">Walk-in check-in</h2>
          <p className="text-xs text-[hsl(var(--muted-foreground))] mt-0.5 flex items-center gap-1">
            <IdCard className="h-3.5 w-3.5" /> Ask for a valid photo ID before checking anyone in.
          </p>
        </div>
        <div className="flex items-center gap-1 bg-[hsl(var(--muted))] rounded-full p-1" role="tablist">
          {([["shareholder", "Shareholder"], ["guest", "Regulator / guest"]] as const).map(([k, label]) => (
            <button
              key={k}
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={`px-4 py-1.5 rounded-full text-sm font-medium transition-colors ${tab === k ? "bg-white shadow-sm text-[hsl(var(--foreground))]" : "text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="p-5">
        {tab === "shareholder"
          ? <ShareholderWalkIn eventId={eventId} color={color} onCheckedIn={(n) => onCheckedIn(n, "shareholder")} />
          : <GuestWalkIn eventId={eventId} onCheckedIn={(n) => onCheckedIn(n, "guest")} />}
      </div>
    </Card>
  );
}

// ── Shareholder ────────────────────────────────────────────────────────────

function ShareholderWalkIn({ eventId, color, onCheckedIn }: { eventId: string; color: string; onCheckedIn: (name: string) => void }) {
  const [q, setQ] = useState("");
  const term = useDebouncedValue(q.trim(), 300);
  const { data, isFetching, isError, refetch } = useRegisterSearch(eventId, term, 0, 20);
  const checkIn = useCheckInWalkInShareholder();
  const undo    = useUndoWalkInShareholder();
  // Several check-ins can be in flight at once (a queue at the desk); track each row.
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  const setBusy = (id: string, on: boolean) => setBusyIds((p) => { const n = new Set(p); on ? n.add(id) : n.delete(id); return n; });
  const results = term.length >= 2 ? (data?.content ?? []) : [];
  // Recent walk-in shareholders, shown while the search box is empty.
  const { data: recentPage } = useWalkInShareholders(eventId, 0, 20);
  const recent = recentPage?.content ?? [];

  function doCheckIn(r: RegisterSearchResult) {
    setBusy(r.shareholderId, true);
    checkIn.mutate(
      { eventId, shareholderId: r.shareholderId },
      {
        onSuccess: ({ message }) => {
          playCheckInSuccess();
          toast.success(message ?? `Checked in. Welcome, ${r.fullName}!`);
          onCheckedIn(r.fullName);
        },
        onError: (err) => {
          playCheckInError();
          const e = apiErrorOf(err);
          if (e.status === 409) {
            toast.error(e.message ?? `${r.fullName} is already checked in.`);
            refetch();
          } else {
            toast.error(e.message ?? "Couldn't check them in. Please try again.");
          }
        },
        onSettled: () => setBusy(r.shareholderId, false),
      },
    );
  }

  function doUndo(r: RegisterSearchResult) {
    if (!r.walkInId) return;
    popup.confirm(
      "Undo this check-in?",
      `${r.fullName} will be removed from attendance. You can check them in again.`,
      () => {
        setBusy(r.shareholderId, true);
        undo.mutate(
          { eventId, walkInId: r.walkInId! },
          {
            onSuccess: () => toast.success(`Check-in undone for ${r.fullName}`),
            onError: (err) => toast.error(apiErrorOf(err).message ?? "Couldn't undo the check-in."),
            onSettled: () => setBusy(r.shareholderId, false),
          },
        );
      },
      undefined, "Undo check-in", "Cancel",
    );
  }

  return (
    <div className="space-y-4">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[hsl(var(--muted-foreground))]" />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search the register by name…"
          autoComplete="off"
          name="walk-in-search"
          className="pl-9 h-10"
          autoFocus
        />
        {isFetching && <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 animate-spin text-[hsl(var(--muted-foreground))]" />}
      </div>

      {term.length < 2 ? (
        <div className="space-y-3">
          <p className="text-sm text-[hsl(var(--muted-foreground))] text-center py-3">
            Type at least 2 letters of the shareholder&apos;s name.
          </p>
          {recent.length > 0 && (
            <div>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-semibold text-[hsl(var(--foreground))]">Checked in at the gate</h3>
                <span className="text-xs text-[hsl(var(--muted-foreground))] tabular-nums">
                  {(recentPage?.totalElements ?? recent.length) > recent.length
                    ? `Latest ${recent.length} of ${recentPage?.totalElements}`
                    : `${recent.length} total`}
                </span>
              </div>
              <div className="rounded-xl border border-[hsl(var(--border))] divide-y divide-[hsl(var(--border))] max-h-[320px] overflow-y-auto">
                {recent.map((w) => (
                  <div key={w.id} className="flex items-center gap-3 px-4 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-[hsl(var(--foreground))] truncate">{w.fullName}</p>
                      <p className="text-xs text-[hsl(var(--muted-foreground))] tabular-nums truncate">
                        {idsOf(w)}
                        {typeof w.units === "number" && <> · {w.units.toLocaleString()} units</>}
                      </p>
                    </div>
                    <span className="text-xs text-[hsl(var(--muted-foreground))] tabular-nums shrink-0">{timeOf(w.checkedInAt)}</span>
                    <Button
                      size="sm" variant="ghost" className="h-8 gap-1 text-xs shrink-0" disabled={undo.isPending}
                      onClick={() => doUndo({ shareholderId: w.shareholderId, fullName: w.fullName, checkedIn: true, method: "WALK_IN", walkInId: w.id })}
                    >
                      <Undo2 className="h-3.5 w-3.5" /> Undo
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : isError ? (
        <p className="text-sm text-[hsl(var(--destructive))] text-center py-6">Couldn&apos;t search the register. Please try again.</p>
      ) : results.length === 0 && !isFetching ? (
        <p className="text-sm text-[hsl(var(--muted-foreground))] text-center py-6">
          No active shareholder on this register matches &ldquo;{term}&rdquo;.
        </p>
      ) : (
        <>
        <div className="rounded-xl border border-[hsl(var(--border))] divide-y divide-[hsl(var(--border))] max-h-[420px] overflow-y-auto">
          {results.map((r) => {
            const busy = busyIds.has(r.shareholderId);
            const how = METHOD_LABEL[(r.method ?? "") as string] ?? "";
            return (
              <div key={r.shareholderId} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-[hsl(var(--foreground))] truncate">{r.fullName}</p>
                  <p className="text-xs text-[hsl(var(--muted-foreground))] tabular-nums truncate">
                    {idsOf(r)}
                    {typeof r.units === "number" && <> · {r.units.toLocaleString()} units</>}
                  </p>
                  {r.address && (
                    <p className="text-xs text-[hsl(var(--muted-foreground))] truncate flex items-center gap-1 mt-0.5" title={r.address}>
                      <MapPin className="h-3 w-3 shrink-0" /> {r.address}
                    </p>
                  )}
                  {(r.email || r.phone) && (
                    <p className="text-xs text-[hsl(var(--muted-foreground))] flex items-center gap-x-3 gap-y-0.5 flex-wrap mt-0.5 min-w-0">
                      {r.email && (
                        <span className="inline-flex items-center gap-1 min-w-0 max-w-full" title={r.email}>
                          <Mail className="h-3 w-3 shrink-0" /> <span className="truncate">{r.email}</span>
                        </span>
                      )}
                      {r.phone && (
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Phone className="h-3 w-3 shrink-0" /> {r.phone}
                        </span>
                      )}
                    </p>
                  )}
                </div>
                {r.checkedIn ? (
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-green-700 bg-green-50 rounded-full px-2.5 py-1">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      In{r.checkedInAt ? ` at ${timeOf(r.checkedInAt)}` : ""}{how ? ` (${how})` : ""}
                    </span>
                    {r.method === ("WALK_IN" as CheckInMethod) && r.walkInId && (
                      <Button size="sm" variant="ghost" className="h-8 gap-1 text-xs" disabled={busy} onClick={() => doUndo(r)}>
                        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Undo2 className="h-3.5 w-3.5" />} Undo
                      </Button>
                    )}
                  </div>
                ) : (
                  <Button size="sm" className="h-8 gap-1.5 shrink-0 text-white" style={{ backgroundColor: color }} disabled={busy} onClick={() => doCheckIn(r)}>
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserCheck className="h-3.5 w-3.5" />} Check in
                  </Button>
                )}
              </div>
            );
          })}
        </div>
        {(data?.last === false || (data?.totalElements ?? 0) > results.length) && (
          <p className="mt-2 text-xs text-[hsl(var(--muted-foreground))] text-center">
            Showing the first {results.length} of {data?.totalCapped ? "1,000+" : (data?.totalElements ?? 0).toLocaleString()} matches. Type more of the name, or search by CHN.
          </p>
        )}
        </>
      )}
    </div>
  );
}

// ── Regulator / guest ──────────────────────────────────────────────────────

const CATEGORY_LABEL = Object.fromEntries(GUEST_CATEGORIES.map((c) => [c.value, c.label])) as Record<string, string>;

function GuestWalkIn({ eventId, onCheckedIn }: { eventId: string; onCheckedIn: (name: string) => void }) {
  const create = useCreateWalkInGuest();
  const [formKey, setFormKey] = useState(0);
  // Guests already checked in for this event (newest first) — loaded from the server, so it survives a refresh.
  const { data: guestPage, isLoading: guestsLoading } = useWalkInGuests(eventId, 0, 20);
  const guests = guestPage?.content ?? [];
  const totalGuests = guestPage?.totalElements ?? guests.length;
  const del = useDeleteWalkInGuest();

  function undoGuest(g: WalkInGuest) {
    popup.confirm(
      "Undo this check-in?",
      `${g.fullName} will be removed from the guest list.`,
      () => del.mutate({ eventId, guestId: g.id }, {
        onSuccess: () => toast.success(`Check-in undone for ${g.fullName}`),
        onError: (err) => toast.error(apiErrorOf(err).message ?? "Couldn't undo the check-in."),
      }),
      undefined, "Undo check-in", "Cancel",
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-[hsl(var(--muted-foreground))] flex items-center gap-1.5">
        <Building2 className="h-3.5 w-3.5" />
        Regulators, auditors, directors and press. They don&apos;t vote and don&apos;t count toward quorum.
      </p>
      <WalkInGuestForm
        key={formKey}
        submitLabel="Save & check in"
        busy={create.isPending}
        onSubmit={(body) =>
          create.mutate(
            { eventId, body },
            {
              onSuccess: (g) => {
                playCheckInSuccess();
                toast.success(`${g?.fullName ?? body.fullName} checked in`);
                onCheckedIn(g?.fullName ?? body.fullName);
                setFormKey((k) => k + 1); // clear the form for the next person
              },
              onError: (err) => toast.error(apiErrorOf(err).message ?? "Couldn't save the guest. Please try again."),
            },
          )
        }
      />

      {/* Already checked in */}
      <div className="pt-4 mt-2 border-t border-[hsl(var(--border))]">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-sm font-semibold text-[hsl(var(--foreground))]">Checked-in guests</h3>
          <span className="text-xs text-[hsl(var(--muted-foreground))] tabular-nums">
            {totalGuests > guests.length ? `Latest ${guests.length} of ${totalGuests}` : `${totalGuests} total`}
          </span>
        </div>
        {guestsLoading ? (
          <div className="py-6 flex justify-center"><Loader2 className="h-4 w-4 animate-spin text-[hsl(var(--muted-foreground))]" /></div>
        ) : guests.length === 0 ? (
          <p className="text-sm text-[hsl(var(--muted-foreground))] py-4 text-center">No regulators or guests checked in yet.</p>
        ) : (
          <div className="rounded-xl border border-[hsl(var(--border))] divide-y divide-[hsl(var(--border))] max-h-[320px] overflow-y-auto">
            {guests.map((g) => (
              <div key={g.id} className="flex items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-[hsl(var(--foreground))] truncate">{g.fullName}</p>
                  <p className="text-xs text-[hsl(var(--muted-foreground))] truncate">
                    <span className="font-semibold">{CATEGORY_LABEL[g.category] ?? g.category}</span> · {g.organisation}
                    {g.designation ? ` · ${g.designation}` : ""}
                  </p>
                </div>
                <span className="text-xs text-[hsl(var(--muted-foreground))] tabular-nums shrink-0">{timeOf(g.checkedInAt)}</span>
                <Button size="sm" variant="ghost" className="h-8 gap-1 text-xs shrink-0" disabled={del.isPending} onClick={() => undoGuest(g)}>
                  <Undo2 className="h-3.5 w-3.5" /> Undo
                </Button>
              </div>
            ))}
          </div>
        )}
        <p className="text-xs text-[hsl(var(--muted-foreground))] mt-2">To correct a guest&apos;s details or export the list, open the event → Attendees → Walk-in guests.</p>
      </div>
    </div>
  );
}
