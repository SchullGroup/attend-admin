"use client";

/**
 * Per-proxy-holder rundown of paper proxy forms — the Chairman usually votes
 * every form he holds the same way, so in-room staff record his shares as one
 * block. Only forms that count are added up; forms whose holder registered or
 * walked in ("not counted") are shown separately so nobody adds them twice.
 *
 * Uses the backend's event-wide `proxyHolders` (2026-12-02: paper forms AND app
 * proxies, grouped per proxy holder). On a backend without it, falls back to
 * adding up paper forms itself, only while they fit in one request (≤ 100).
 * The fallback can go once every environment has the 12-02 build.
 */

import { useState } from "react";
import { Gavel, UserRound, Calculator, Loader2, Vote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ProxyFormVotesDialog } from "./ProxyFormVotesDialog";
import { useEventProxies, proxyDisplayName, ALL_FORMS_KEY, type EventProxy, type ProxyHolderTotal } from "@/api/client-proxies";

const CLIENT_LIMIT = 100;

const fmt = (v: number) => v.toLocaleString("en-NG");

function isCounted(p: EventProxy) {
  return p.status !== "SUPERSEDED" && p.countedVia !== "REGISTERED" && p.countedVia !== "WALK_IN";
}

/** Same matching the backend uses for "one proxy holder": Chairman is one; others by email, then phone, then name. */
function holderKey(p: EventProxy) {
  if (p.proxyType === "CHAIRMAN") return "chairman";
  return (p.proxyEmail?.trim().toLowerCase() || p.proxyPhone?.replace(/\D/g, "") || p.proxyName.trim().toLowerCase());
}

function totalsFrom(rows: EventProxy[]): ProxyHolderTotal[] {
  const map = new Map<string, ProxyHolderTotal>();
  for (const p of rows) {
    if (p.status === "SUPERSEDED") continue;
    const k = holderKey(p);
    const t = map.get(k) ?? { proxyName: p.proxyName, proxyType: p.proxyType, forms: 0, shares: 0, formsOnFile: 0, sharesOnFile: 0 };
    const units = p.sharesRepresented ?? p.units ?? 0;
    if (isCounted(p)) { t.forms += 1; t.shares += units; }
    else { t.formsOnFile = (t.formsOnFile ?? 0) + 1; t.sharesOnFile = (t.sharesOnFile ?? 0) + units; }
    map.set(k, t);
  }
  return [...map.values()].sort((a, b) => b.shares - a.shares);
}

/** Key the form-votes endpoint takes. Server sends it (12-08); Chairman is always "CHAIRMAN". */
function voteKey(t: ProxyHolderTotal) {
  return t.key ?? (t.proxyType === "CHAIRMAN" ? "CHAIRMAN" : null);
}

/** serverTotals: array = use it; null = backend sends it on page 0 only and we don't have it yet; undefined = old backend, add up client-side. */
export function ProxyHolderTotals({ eventId, serverTotals, canRecord = false }: { eventId: string; serverTotals?: ProxyHolderTotal[] | null; canRecord?: boolean }) {
  const [votesFor, setVotesFor] = useState<ProxyHolderTotal | null>(null);
  // Every paper form at once (12-18): when hundreds of shareholders each name a different proxy,
  // recording votes proxy-by-proxy is hundreds of dialogs.
  const [allOpen, setAllOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [holderSearch, setHolderSearch] = useState("");
  const needClient = serverTotals === undefined;
  const { data, isLoading } = useEventProxies(eventId, { source: "FORM", size: CLIENT_LIMIT, page: 0, enabled: needClient });

  const tooMany = needClient && (data?.totalCount ?? 0) > CLIENT_LIMIT;
  const totals = serverTotals ?? (data && !tooMany ? totalsFrom(data.proxies.filter((p) => p.source === "FORM")) : []);

  if (needClient && isLoading) {
    return <div className="px-5 pt-3 text-xs text-[hsl(var(--muted-foreground))] flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Adding up proxy forms…</div>;
  }
  if (tooMany) {
    return (
      <p className="mx-5 mt-3 text-xs rounded-lg border border-[hsl(var(--border))] px-3 py-2 text-[hsl(var(--muted-foreground))]">
        More than {CLIENT_LIMIT} proxy forms: per-proxy share totals will show here once the server sends them.
      </p>
    );
  }
  if (totals.length === 0) return null;

  // With hundreds of named proxies (each shareholder naming their own), listing every holder made
  // the page enormous. Show the biggest few; "Show all" or a search reveals the rest.
  const LIMIT = 5;
  const sortedTotals = [...totals].sort((a, b) =>
    (a.proxyType === "CHAIRMAN" ? -1 : 0) - (b.proxyType === "CHAIRMAN" ? -1 : 0) || b.shares - a.shares);
  const term = holderSearch.trim().toLowerCase();
  const matched = term ? sortedTotals.filter((t) => proxyDisplayName(t).toLowerCase().includes(term)) : sortedTotals;
  const visible = showAll || term ? matched : matched.slice(0, LIMIT);
  const hiddenCount = matched.length - visible.length;

  const all = totals.reduce((a, t) => ({ forms: a.forms + t.forms, shares: a.shares + t.shares, onFile: a.onFile + (t.formsOnFile ?? 0) }), { forms: 0, shares: 0, onFile: 0 });

  return (
    <div className="mx-5 mt-3 rounded-xl border border-[hsl(var(--border))] overflow-hidden">
      <div className="px-4 py-2.5 bg-[hsl(var(--muted)/0.5)] flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold text-[hsl(var(--foreground))] inline-flex items-center gap-2">
          <Calculator className="h-4 w-4 text-[hsl(var(--muted-foreground))]" /> Proxy totals
        </span>
        <div className="flex items-center gap-3">
          {totals.length > LIMIT && (
            <input
              value={holderSearch}
              onChange={(e) => setHolderSearch(e.target.value)}
              placeholder={`Search ${totals.length} proxy holders`}
              className="h-8 w-56 rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-2.5 text-xs"
            />
          )}
          <span className="text-xs text-[hsl(var(--muted-foreground))] hidden xl:inline">For in-room voting: record each proxy&apos;s shares as one block.</span>
          <Button size="sm" className="h-8 gap-1.5" onClick={() => setAllOpen(true)}
            title="Enter the votes on every paper proxy form in one list, whoever the proxy is">
            <Vote className="h-3.5 w-3.5" /> {canRecord ? "Record votes for all forms" : "View all form votes"}
          </Button>
        </div>
      </div>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs uppercase tracking-wide text-[hsl(var(--muted-foreground))] border-b border-[hsl(var(--border))]">
            <th className="px-4 py-2.5 font-semibold">Proxy holder</th>
            <th className="px-4 py-2.5 font-semibold text-right w-40">Proxies counted</th>
            <th className="px-4 py-2.5 font-semibold text-right w-40">Shares to vote</th>
            <th className="px-4 py-2.5 font-semibold text-right w-48">Not counted</th>
            <th className="px-4 py-2.5 w-44" />
          </tr>
        </thead>
        <tbody className="divide-y divide-[hsl(var(--border))]">
          {visible.map((t) => (
            <tr key={`${t.proxyType}-${t.key ?? t.proxyName}`}>
              <td className="px-4 py-2.5 font-medium text-[hsl(var(--foreground))]">
                <span className="inline-flex items-center gap-1.5">
                  {t.proxyType === "CHAIRMAN"
                    ? <Gavel className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />
                    : <UserRound className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />}
                  {proxyDisplayName(t)}
                </span>
              </td>
              <td className="px-3 py-2.5 text-right tabular-nums">{fmt(t.forms)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums font-bold text-[hsl(var(--foreground))]">{fmt(t.shares)}</td>
              <td className="px-4 py-2.5 text-right tabular-nums text-xs text-[hsl(var(--muted-foreground))]"
                title="Forms whose shareholder registered or walked in. They're counted (and vote) as themselves.">
                {t.formsOnFile ? <>{fmt(t.formsOnFile)} form{t.formsOnFile === 1 ? "" : "s"} · {fmt(t.sharesOnFile ?? 0)} shares</> : "0"}
              </td>
              <td className="px-4 py-2 text-right">
                {voteKey(t) && (
                  <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => setVotesFor(t)}
                    title="Enter the votes written on this proxy's paper forms">
                    <Vote className="h-3.5 w-3.5" /> {canRecord ? "Record votes" : "View votes"}
                  </Button>
                )}
              </td>
            </tr>
          ))}
          {(hiddenCount > 0 || (showAll && !term && totals.length > LIMIT)) && (
            <tr>
              <td colSpan={5} className="px-4 py-2 text-center">
                <button type="button" className="text-xs font-medium text-[hsl(var(--primary))] hover:underline" onClick={() => setShowAll((v) => !v)}>
                  {showAll ? "Show fewer" : `Show all ${matched.length} proxy holders`}
                </button>
              </td>
            </tr>
          )}
          {term && matched.length === 0 && (
            <tr><td colSpan={5} className="px-4 py-4 text-center text-xs text-[hsl(var(--muted-foreground))]">No proxy holder matches.</td></tr>
          )}
        </tbody>
        {totals.length > 1 && (
          <tfoot>
            <tr className="border-t border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.3)]">
              <td className="px-4 py-2 text-xs font-semibold text-[hsl(var(--muted-foreground))]">Total</td>
              <td className="px-3 py-2 text-right tabular-nums text-xs font-semibold">{fmt(all.forms)}</td>
              <td className="px-3 py-2 text-right tabular-nums font-bold">{fmt(all.shares)}</td>
              <td className="px-4 py-2 text-right tabular-nums text-xs text-[hsl(var(--muted-foreground))]">{all.onFile ? `${fmt(all.onFile)} form${all.onFile === 1 ? "" : "s"}` : "0"}</td>
              <td />
            </tr>
          </tfoot>
        )}
      </table>
      <ProxyFormVotesDialog
        eventId={eventId}
        holderKey={votesFor ? voteKey(votesFor) : null}
        holderName={votesFor ? proxyDisplayName(votesFor) : ""}
        holderType={votesFor?.proxyType}
        open={!!votesFor}
        onOpenChange={(o) => { if (!o) setVotesFor(null); }}
        canEdit={canRecord}
      />
      <ProxyFormVotesDialog
        eventId={eventId}
        holderKey={allOpen ? ALL_FORMS_KEY : null}
        holderName="all paper forms"
        open={allOpen}
        onOpenChange={setAllOpen}
        canEdit={canRecord}
      />
    </div>
  );
}
