"use client";

/**
 * Record the votes written on paper proxy forms (backend 2026-12-08).
 *
 * One proxy holder at a time (usually The Chairman). Most forms vote one way,
 * so the top bar applies a choice (default FOR) to every form on the chosen
 * resolutions in one save; then staff change single cells for the people who
 * asked for something different. Cells save straight away.
 *
 * Rules (backend): OPEN resolutions only; one counted vote per holding per
 * resolution; a shareholder's own vote locks the cell; forms whose holder
 * registered / walked in aren't voted here; candidate polls aren't listed.
 */

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Search, Loader2, Gavel, UserRound, Lock, X, CheckCircle2, ChevronLeft, ChevronRight } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import {
  useProxyFormVotes, useSaveProxyFormVotes, useSetProxyFormVote, useDeleteProxyFormVote,
  FORM_VOTE_SKIP_LABEL, proxyDisplayName,
  type VoteChoice, type FormVoteCell, type FormVotesFilter, type FormVotesRow, type FormVotesResolution,
} from "@/api/client-proxies";

const CHOICES: { value: VoteChoice; label: string; short: string; on: string }[] = [
  { value: "FOR",     label: "For",     short: "For", on: "bg-green-600 text-white border-green-600" },
  { value: "AGAINST", label: "Against", short: "Ag",  on: "bg-red-600 text-white border-red-600" },
  { value: "ABSTAIN", label: "Abstain", short: "Ab",  on: "bg-slate-500 text-white border-slate-500" },
];
const CHOICE_LABEL: Record<string, string> = { FOR: "For", AGAINST: "Against", ABSTAIN: "Abstain" };

const FILTERS: { key: FormVotesFilter; label: string }[] = [
  { key: "",                    label: "All forms" },
  { key: "HAS_EXCEPTION",       label: "Exceptions" },
  { key: "NOT_RECORDED",        label: "Not recorded" },
  { key: "LOCKED_HOLDER_VOTED", label: "Holder voted" },
];

const PAGE_SIZE = 50;
const fmt = (n?: number | null) => Number(n ?? 0).toLocaleString("en-NG");

function errMsg(e: any, fallback: string) {
  const r = e?.response?.data;
  return r?.message ?? fallback;
}

export function ProxyFormVotesDialog({
  eventId, holderKey, holderName, holderType, open, onOpenChange, canEdit,
}: {
  eventId: string;
  holderKey: string | null;
  holderName: string;
  holderType?: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  canEdit: boolean;
}) {
  const [q, setQ] = useState("");
  const search = useDebouncedValue(q, 300);
  const [filter, setFilter] = useState<FormVotesFilter>("");
  const [page, setPage] = useState(0);
  useEffect(() => { setPage(0); }, [search, filter]);
  useEffect(() => { if (open) { setQ(""); setFilter(""); setPage(0); } }, [open, holderKey]);

  const { data, isLoading, isFetching, isError, error } = useProxyFormVotes(eventId, open ? holderKey : null, { search, status: filter, page, size: PAGE_SIZE });
  const resolutions = data?.resolutions ?? [];
  const openRes = resolutions.filter((r) => r.status?.toUpperCase() === "OPEN");
  const totalPages = data ? Math.max(1, Math.ceil(data.totalElements / PAGE_SIZE)) : 1;
  const name = data?.proxyHolder ? proxyDisplayName({ proxyType: data.proxyHolder.type, proxyName: data.proxyHolder.name }) : holderName;
  const isChair = (data?.proxyHolder?.type ?? holderType) === "CHAIRMAN";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-6xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {isChair ? <Gavel className="h-4 w-4" /> : <UserRound className="h-4 w-4" />} {name}: votes from proxy forms
          </DialogTitle>
          <p className="text-sm text-[hsl(var(--muted-foreground))]">
            Enter what each shareholder wrote on their form. Votes count straight away and can be changed while a resolution is open.
          </p>
        </DialogHeader>

        {isLoading ? (
          <div className="py-16 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-[hsl(var(--muted-foreground))]" /></div>
        ) : isError ? (
          <p className="py-12 text-center text-sm text-[hsl(var(--destructive))]">{errMsg(error, "Couldn't load the votes for this proxy.")}</p>
        ) : resolutions.length === 0 ? (
          <p className="py-12 text-center text-sm text-[hsl(var(--muted-foreground))]">This event has no resolutions to vote on here (candidate polls aren&apos;t supported yet).</p>
        ) : (
          <div className="flex flex-col gap-4 mt-2">
            {canEdit && openRes.length > 0 && holderKey && (
              <ApplyAll eventId={eventId} holderKey={holderKey} openRes={openRes} />
            )}
            {canEdit && openRes.length === 0 && (
              <p className="text-sm rounded-lg bg-[hsl(var(--muted)/0.5)] px-3 py-2 text-[hsl(var(--muted-foreground))]">
                No resolution is open. Votes can be entered once a resolution is opened, and are read-only after it closes.
              </p>
            )}

            {/* Totals per resolution (all forms, not just this page) */}
            <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(resolutions.length, 4)}, minmax(0, 1fr))` }}>
              {resolutions.map((r) => {
                const t = data?.totals?.[r.id];
                return (
                  <div key={r.id} className="rounded-lg border border-[hsl(var(--border))] px-3 py-2">
                    <p className="text-xs font-semibold text-[hsl(var(--foreground))] truncate" title={r.title}>
                      R{r.order} · {r.title}
                    </p>
                    <p className="text-[11px] text-[hsl(var(--muted-foreground))]">{statusWord(r.status)}</p>
                    <div className="mt-1.5 grid grid-cols-3 gap-1 text-xs tabular-nums">
                      <span><span className="text-green-700 font-semibold">For</span><br />{fmt(t?.for)}</span>
                      <span><span className="text-red-600 font-semibold">Against</span><br />{fmt(t?.against)}</span>
                      <span><span className="text-slate-500 font-semibold">Abstain</span><br />{fmt(t?.abstain)}</span>
                    </div>
                    {(!!t?.notRecorded || !!t?.locked) && (
                      <p className="mt-1 text-[11px] text-[hsl(var(--muted-foreground))]">
                        {t?.notRecorded ? `${fmt(t.notRecorded)} not recorded` : ""}{t?.notRecorded && t?.locked ? " · " : ""}{t?.locked ? `${fmt(t.locked)} holder voted` : ""}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="-mt-2 text-[11px] text-[hsl(var(--muted-foreground))]">Totals are in shares, across all of this proxy&apos;s forms.</p>

            {/* Search + filters */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-72 max-w-full">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[hsl(var(--muted-foreground))]" />
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, CHN or form ref" className="pl-9 h-9" />
              </div>
              {FILTERS.map((f) => (
                <button
                  key={f.key || "all"} type="button" onClick={() => setFilter(f.key)}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${filter === f.key ? "bg-[hsl(var(--primary))] text-white" : "bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"}`}
                >
                  {f.label}
                </button>
              ))}
              {isFetching && <Loader2 className="h-4 w-4 animate-spin text-[hsl(var(--muted-foreground))]" />}
              <span className="ml-auto text-xs text-[hsl(var(--muted-foreground))] tabular-nums">{fmt(data?.totalElements)} form{data?.totalElements === 1 ? "" : "s"}</span>
            </div>

            {/* Grid */}
            <div className="rounded-xl border border-[hsl(var(--border))] overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-[hsl(var(--muted)/0.4)] text-left text-xs text-[hsl(var(--muted-foreground))]">
                    <th className="px-4 py-2.5 font-semibold sticky left-0 bg-[hsl(var(--muted)/0.4)] min-w-[220px]">Shareholder</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Shares</th>
                    {resolutions.map((r) => (
                      <th key={r.id} className="px-3 py-2.5 font-semibold min-w-[170px]" title={r.title}>
                        R{r.order} <span className="font-normal">· {statusWord(r.status)}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[hsl(var(--border))]">
                  {(data?.forms ?? []).length === 0 ? (
                    <tr><td colSpan={2 + resolutions.length} className="px-4 py-10 text-center text-sm text-[hsl(var(--muted-foreground))]">No forms match.</td></tr>
                  ) : data!.forms.map((f) => (
                    <tr key={f.proxyId}>
                      <td className="px-4 py-2.5 sticky left-0 bg-[hsl(var(--card))]">
                        <p className="font-medium text-[hsl(var(--foreground))]">{f.holderName}</p>
                        <p className="text-xs text-[hsl(var(--muted-foreground))] font-mono">
                          {[f.chn ? `CHN ${f.chn}` : null, f.formReference].filter(Boolean).join(" · ")}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{fmt(f.units)}</td>
                      {resolutions.map((r) => (
                        <td key={r.id} className="px-3 py-2.5">
                          <VoteCell eventId={eventId} form={f} res={r} cell={f.votes?.[r.id] ?? { status: "NOT_RECORDED" }} canEdit={canEdit} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between text-xs text-[hsl(var(--muted-foreground))]">
                <span>Page {page + 1} of {totalPages}</span>
                <div className="flex gap-1.5">
                  <Button size="sm" variant="outline" className="h-8 gap-1" disabled={page === 0} onClick={() => setPage((p) => p - 1)}><ChevronLeft className="h-3.5 w-3.5" /> Previous</Button>
                  <Button size="sm" variant="outline" className="h-8 gap-1" disabled={page + 1 >= totalPages} onClick={() => setPage((p) => p + 1)}>Next <ChevronRight className="h-3.5 w-3.5" /></Button>
                </div>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function statusWord(status?: string) {
  const s = (status ?? "").toUpperCase();
  return s === "OPEN" ? "open" : s === "CLOSED" ? "closed" : "not open yet";
}

/** Apply one choice to every form on the chosen open resolutions. */
function ApplyAll({ eventId, holderKey, openRes }: { eventId: string; holderKey: string; openRes: FormVotesResolution[] }) {
  const save = useSaveProxyFormVotes();
  const [choice, setChoice] = useState<VoteChoice>("FOR");
  const [picked, setPicked] = useState<Set<string>>(() => new Set(openRes.map((r) => r.id)));
  const [overwrite, setOverwrite] = useState(false);
  useEffect(() => { setPicked(new Set(openRes.map((r) => r.id))); }, [openRes.map((r) => r.id).join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  function apply() {
    const resolutionIds = openRes.filter((r) => picked.has(r.id)).map((r) => r.id);
    if (!resolutionIds.length) return;
    save.mutate(
      { eventId, body: { proxyHolder: holderKey, resolutionIds, defaultChoice: choice, replaceExisting: overwrite } },
      {
        onSuccess: (r) => {
          const groups = r.skipped.reduce<Record<string, number>>((a, x) => ({ ...a, [x.reason]: (a[x.reason] ?? 0) + 1 }), {});
          const skippedText = Object.entries(groups).map(([k, n]) => `${n} skipped: ${FORM_VOTE_SKIP_LABEL[k] ?? k}`).join(". ");
          toast.success(`${r.recorded} recorded, ${r.changed} changed, ${r.unchanged} unchanged.${skippedText ? ` ${skippedText}.` : ""}`, { duration: 8000 });
        },
        onError: (e: any) => toast.error(
          e?.response?.data?.code === "HOLDING_ALREADY_VOTED"
            ? "Another vote for one of these shareholders landed at the same moment, so nothing was saved. Reload and save again."
            : errMsg(e, "Couldn't save the votes."),
        ),
      },
    );
  }

  return (
    <div className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.3)] p-4 flex flex-wrap items-center gap-x-5 gap-y-3">
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold text-[hsl(var(--foreground))]">Set every form to</span>
        <div className="flex rounded-lg border border-[hsl(var(--border))] overflow-hidden">
          {CHOICES.map((c) => (
            <button key={c.value} type="button" onClick={() => setChoice(c.value)}
              className={`px-3 py-1.5 text-sm font-medium border-r last:border-r-0 border-[hsl(var(--border))] ${choice === c.value ? c.on : "bg-[hsl(var(--background))] text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))]"}`}>
              {c.label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-[hsl(var(--muted-foreground))]">on</span>
        {openRes.map((r) => (
          <label key={r.id} className="inline-flex items-center gap-1.5 text-sm cursor-pointer" title={r.title}>
            <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={picked.has(r.id)}
              onChange={(e) => setPicked((p) => { const n = new Set(p); e.target.checked ? n.add(r.id) : n.delete(r.id); return n; })} />
            R{r.order}
          </label>
        ))}
      </div>
      <label className="inline-flex items-center gap-1.5 text-sm cursor-pointer text-[hsl(var(--muted-foreground))]">
        <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
        Overwrite votes already entered
      </label>
      <Button size="sm" className="ml-auto gap-1.5" disabled={save.isPending || picked.size === 0} onClick={apply}>
        {save.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />} Apply
      </Button>
    </div>
  );
}

/** One form × one resolution. Saves on click. */
function VoteCell({ eventId, form, res, cell, canEdit }: {
  eventId: string; form: FormVotesRow; res: FormVotesResolution; cell: FormVoteCell; canEdit: boolean;
}) {
  const setVote = useSetProxyFormVote();
  const delVote = useDeleteProxyFormVote();
  const isOpen = res.status?.toUpperCase() === "OPEN";
  const busy = setVote.isPending || delVote.isPending;

  const muted = "text-xs text-[hsl(var(--muted-foreground))]";
  if (cell.status === "LOCKED_HOLDER_VOTED") {
    return (
      <span className={`${muted} inline-flex items-center gap-1`} title="The shareholder's own vote stands; the proxy can't vote this holding.">
        <Lock className="h-3 w-3" /> {cell.votedBy === "PROXY" ? "App proxy" : "Holder"}: {CHOICE_LABEL[cell.holderChoice ?? ""] ?? "voted"}
      </span>
    );
  }
  if (cell.status === "NOT_COUNTED_VIA_PROXY") return <span className={muted} title="The shareholder registered or walked in, so they vote themselves.">Votes themselves</span>;
  if (cell.status === "HOLDING_NOT_ON_REGISTER") return <span className={muted}>Not on register</span>;
  if (cell.status === "RESOLUTION_CLOSED") return <span className={muted}>Closed · not entered</span>;

  const editable = canEdit && isOpen;
  if (!editable) {
    return cell.choice
      ? <span className={`text-xs font-semibold ${cell.choice === "FOR" ? "text-green-700" : cell.choice === "AGAINST" ? "text-red-600" : "text-slate-500"}`}>{CHOICE_LABEL[cell.choice]}</span>
      : <span className={muted}>{isOpen ? "Not recorded" : "—"}</span>;
  }

  function pick(choice: VoteChoice) {
    if (choice === cell.choice) return;
    setVote.mutate({ eventId, proxyId: form.proxyId, resolutionId: res.id, choice }, {
      onError: (e) => toast.error(errMsg(e, "Couldn't save this vote.")),
    });
  }
  function clear() {
    delVote.mutate({ eventId, proxyId: form.proxyId, resolutionId: res.id }, {
      onError: (e) => toast.error(errMsg(e, "Couldn't remove this vote.")),
    });
  }

  return (
    <div className="inline-flex items-center gap-1">
      <div className={`flex rounded-md border border-[hsl(var(--border))] overflow-hidden ${busy ? "opacity-60" : ""}`}>
        {CHOICES.map((c) => (
          <button key={c.value} type="button" disabled={busy} onClick={() => pick(c.value)} title={c.label}
            className={`px-2 py-1 text-xs font-semibold border-r last:border-r-0 border-[hsl(var(--border))] ${cell.choice === c.value ? c.on : "bg-[hsl(var(--background))] text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]"}`}>
            {c.short}
          </button>
        ))}
      </div>
      {cell.choice && (
        <button type="button" disabled={busy} onClick={clear} title="Remove this vote" className="p-1 text-[hsl(var(--muted-foreground))] hover:text-red-600">
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
