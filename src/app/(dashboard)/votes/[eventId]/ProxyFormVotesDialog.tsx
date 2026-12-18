"use client";

/**
 * Record the votes written on paper proxy forms (backend 2026-12-08).
 *
 * One proxy holder (usually The Chairman), one resolution at a time:
 *   1. pick the resolution (open ones first),
 *   2. "Fill in the rest" records every form with no vote yet as For (or Against / Abstain),
 *   3. change the few people who asked for something different. Each click saves.
 * Forms the proxy can't vote (holder registered / walked in / voted themselves)
 * sit in their own group at the bottom, read-only, with the reason.
 */

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Search, Loader2, Gavel, UserRound, Lock, ChevronLeft, ChevronRight } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { popup } from "@/lib/popup-store";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import {
  useProxyFormVotes, useSaveProxyFormVotes, useSetProxyFormVote, useDeleteProxyFormVote,
  FORM_VOTE_SKIP_LABEL, proxyDisplayName, acceptsFormVotes, ALL_FORMS_KEY,
  type VoteChoice, type FormVoteCell, type FormVotesRow, type FormVotesResolution, type FormVotesTotals,
} from "@/api/client-proxies";

const CHOICES: { value: VoteChoice; label: string; on: string; text: string; bar: string }[] = [
  { value: "FOR",     label: "For",     on: "bg-green-600 text-white border-green-600", text: "text-green-700", bar: "bg-green-500" },
  { value: "AGAINST", label: "Against", on: "bg-red-600 text-white border-red-600",     text: "text-red-600",   bar: "bg-red-500" },
  { value: "ABSTAIN", label: "Abstain", on: "bg-slate-600 text-white border-slate-600", text: "text-slate-600", bar: "bg-slate-400" },
];
const CHOICE = Object.fromEntries(CHOICES.map((c) => [c.value, c])) as Record<VoteChoice, (typeof CHOICES)[number]>;

const PAGE_SIZE = 50;
const fmt = (n?: number | null) => Number(n ?? 0).toLocaleString("en-NG");
/** "Resolution 1" / "Resolutions 1 and 3" / "Resolutions 1, 2 and 3" */
function resList(rs: FormVotesResolution[]) {
  const n = rs.map((r) => String(r.order));
  if (n.length <= 1) return `Resolution ${n[0] ?? ""}`;
  return `Resolutions ${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}
const isOpenRes = (r?: FormVotesResolution) => r?.status?.toUpperCase() === "OPEN";
const errMsg = (e: any, fallback: string) => e?.response?.data?.message ?? fallback;

/** Cells the proxy can vote: has a vote or is waiting for one. */
const isVotable = (c: FormVoteCell) => c.status === "COUNTED" || c.status === "NOT_RECORDED";

function statusBadge(r: FormVotesResolution) {
  const s = r.status?.toUpperCase();
  if (s === "OPEN") return { label: "Open", cls: "bg-green-100 text-green-800", dot: "bg-green-400" };
  if (s === "CLOSED") return { label: "Closed", cls: "bg-slate-100 text-slate-600", dot: "bg-slate-300" };
  return { label: "Not open yet", cls: "bg-amber-50 text-amber-700", dot: "bg-amber-300" };
}

export function ProxyFormVotesDialog({
  eventId, holderKey, holderName, holderType, open, onOpenChange, canEdit, excludedPolls = [],
}: {
  /** Candidate polls on this event: the backend doesn't list them here, so say so. */
  excludedPolls?: { order: number; title: string }[];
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
  const [missingOnly, setMissingOnly] = useState(false);
  const [page, setPage] = useState(0);
  const [resId, setResId] = useState<string | null>(null);
  useEffect(() => { setPage(0); }, [search, missingOnly]);
  useEffect(() => { if (open) { setQ(""); setMissingOnly(false); setPage(0); setResId(null); } }, [open, holderKey]);

  const { data, isLoading, isFetching, isError, error } = useProxyFormVotes(
    eventId, open ? holderKey : null,
    { search, status: missingOnly ? "NOT_RECORDED" : "", page, size: PAGE_SIZE },
  );

  // Open resolutions first, then the rest, each in meeting order.
  const resolutions = useMemo(() => {
    const all = data?.resolutions ?? [];
    // Resolutions taking votes first, closed ones last, each in meeting order.
    return [...all.filter(acceptsFormVotes), ...all.filter((r) => !acceptsFormVotes(r))];
  }, [data?.resolutions]);
  const openRes = resolutions.filter(acceptsFormVotes);

  useEffect(() => {
    if (resolutions.length && !resolutions.some((r) => r.id === resId)) setResId(resolutions[0].id);
  }, [resolutions, resId]);

  const res = resolutions.find((r) => r.id === resId);
  const allForms = holderKey === ALL_FORMS_KEY;
  const name = allForms ? "the proxies" : data?.proxyHolder ? proxyDisplayName({ proxyType: data.proxyHolder.type, proxyName: data.proxyHolder.name }) : holderName;
  const isChair = (data?.proxyHolder?.type ?? holderType) === "CHAIRMAN";
  const totalPages = data ? Math.max(1, Math.ceil(data.totalElements / PAGE_SIZE)) : 1;

  const forms = data?.forms ?? [];
  const cellOf = (f: FormVotesRow): FormVoteCell => (res && f.votes?.[res.id]) || { status: "NOT_RECORDED" };
  const votable = res ? forms.filter((f) => isVotable(cellOf(f))) : [];
  const others = res ? forms.filter((f) => !isVotable(cellOf(f))) : [];
  const editable = canEdit && acceptsFormVotes(res);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl">
            {isChair ? <Gavel className="h-5 w-5" /> : <UserRound className="h-5 w-5" />} {allForms ? "Votes from all paper proxy forms" : `Votes for ${name}`}
          </DialogTitle>
          <p className="text-sm text-[hsl(var(--muted-foreground))]">
            Enter what each shareholder ticked on their proxy form. Pick a resolution, fill in the usual vote for everyone, then change anyone who voted differently.
          </p>
        </DialogHeader>

        {isLoading ? (
          <div className="py-16 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-[hsl(var(--muted-foreground))]" /></div>
        ) : isError ? (
          <p className="py-12 text-center text-sm text-[hsl(var(--destructive))]">{errMsg(error, "Couldn't load the votes for this proxy.")}</p>
        ) : resolutions.length === 0 ? (
          <p className="py-12 text-center text-sm text-[hsl(var(--muted-foreground))]">There are no resolutions to vote on here. Candidate polls aren&apos;t supported yet.</p>
        ) : (
          <div className="flex flex-col gap-5 mt-1">
            {/* 1. Resolution picker: compact numbered chips in meeting order; the title shows below */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">Resolution</span>
              <div className="flex flex-wrap gap-1.5">
                {[...resolutions].sort((a, b) => a.order - b.order).map((r) => {
                  const b = statusBadge(r);
                  const on = r.id === resId;
                  return (
                    <button key={r.id} type="button" onClick={() => setResId(r.id)}
                      title={`Resolution ${r.order}: ${r.title} (${b.label.toLowerCase()})`}
                      className={`relative h-9 min-w-[2.25rem] px-2.5 rounded-lg border text-sm font-semibold tabular-nums transition-colors ${on
                        ? "border-[hsl(var(--primary))] bg-[hsl(var(--primary))] text-white"
                        : "border-[hsl(var(--border))] bg-[hsl(var(--background))] text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))]"}`}>
                      {r.order}
                      <span className={`absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full ring-2 ring-[hsl(var(--background))] ${b.dot}`} />
                    </button>
                  );
                })}
              </div>
              <span className="ml-auto inline-flex items-center gap-3 text-[11px] text-[hsl(var(--muted-foreground))]">
                <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-green-400" /> Open</span>
                <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-300" /> Not open yet</span>
                <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-slate-300" /> Closed</span>
              </span>
            </div>
            {excludedPolls.length > 0 && (
              <p className="-mt-2 text-xs text-[hsl(var(--muted-foreground))]">
                Not listed: {excludedPolls.map((p) => `Resolution ${p.order}`).join(", ")} ({excludedPolls.length === 1 ? "a candidate poll" : "candidate polls"}).
                Proxy-form votes on candidate polls can&apos;t be entered here yet.
              </p>
            )}

            {res && (
              <>
                {/* 2. Where this resolution stands */}
                <Summary title={`Resolution ${res.order} · ${res.title}`} badge={statusBadge(res)} t={data?.totals?.[res.id]} name={name} />

                {canEdit && !acceptsFormVotes(res) && (
                  <p className="text-sm rounded-lg bg-[hsl(var(--muted)/0.5)] px-3 py-2 text-[hsl(var(--muted-foreground))]">
                    {res.status?.toUpperCase() === "CLOSED"
                      ? "Voting on this resolution has closed, so these votes can't be changed."
                      : "Votes can't be entered on this resolution yet."}
                  </p>
                )}

                {editable && !isOpenRes(res) && (
                  <p className="text-sm rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-amber-800">
                    Voting on this resolution hasn&apos;t opened yet. Votes entered now are saved and count when it opens.
                  </p>
                )}

                {editable && holderKey && (
                  <FillRest eventId={eventId} holderKey={holderKey} res={res} openRes={openRes} />
                )}

                {/* 3. The forms */}
                <div className="flex flex-wrap items-center gap-3">
                  <div className="relative w-72 max-w-full">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[hsl(var(--muted-foreground))]" />
                    <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={allForms ? "Search shareholder, proxy, CHN or form ref" : "Search name, CHN or form ref"} className="pl-9 h-10" />
                  </div>
                  <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
                    <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={missingOnly} onChange={(e) => setMissingOnly(e.target.checked)} />
                    Only forms still missing a vote
                  </label>
                  {isFetching && <Loader2 className="h-4 w-4 animate-spin text-[hsl(var(--muted-foreground))]" />}
                  <span className="ml-auto text-sm text-[hsl(var(--muted-foreground))] tabular-nums">{fmt(data?.totalElements)} form{data?.totalElements === 1 ? "" : "s"}</span>
                </div>

                <div className="rounded-xl border border-[hsl(var(--border))] overflow-hidden">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-[hsl(var(--muted)/0.4)] text-left text-xs uppercase tracking-wide text-[hsl(var(--muted-foreground))]">
                        <th className="px-4 py-3 font-semibold">Shareholder</th>
                        <th className="px-4 py-3 font-semibold text-right">Shares</th>
                        <th className="px-4 py-3 font-semibold">Vote on resolution {res.order}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[hsl(var(--border))]">
                      {forms.length === 0 && (
                        <tr><td colSpan={3} className="px-4 py-10 text-center text-[hsl(var(--muted-foreground))]">{missingOnly ? "Every form has a vote." : "No forms match."}</td></tr>
                      )}
                      {votable.map((f) => (
                        <tr key={f.proxyId}>
                          <HolderCells f={f} showProxy={allForms} />
                          <td className="px-4 py-3">
                            <VoteControl eventId={eventId} form={f} res={res} cell={cellOf(f)} editable={editable} />
                          </td>
                        </tr>
                      ))}
                      {others.length > 0 && (
                        <tr className="bg-[hsl(var(--muted)/0.3)]">
                          <td colSpan={3} className="px-4 py-2 text-xs text-[hsl(var(--muted-foreground))]">
                            <span className="font-semibold uppercase tracking-wide">Not voted by {name} ({others.length})</span>
                            <span className="ml-2">These shareholders&apos; own votes count instead.</span>
                          </td>
                        </tr>
                      )}
                      {others.map((f) => (
                        <tr key={f.proxyId} className="text-[hsl(var(--muted-foreground))]">
                          <HolderCells f={f} muted showProxy={allForms} />
                          <td className="px-4 py-3 text-sm"><ReadOnlyReason cell={cellOf(f)} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {totalPages > 1 && (
                  <div className="flex items-center justify-between text-sm text-[hsl(var(--muted-foreground))]">
                    <span>Page {page + 1} of {totalPages}</span>
                    <div className="flex gap-1.5">
                      <Button size="sm" variant="outline" className="gap-1" disabled={page === 0} onClick={() => setPage((p) => p - 1)}><ChevronLeft className="h-4 w-4" /> Previous</Button>
                      <Button size="sm" variant="outline" className="gap-1" disabled={page + 1 >= totalPages} onClick={() => setPage((p) => p + 1)}>Next <ChevronRight className="h-4 w-4" /></Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function HolderCells({ f, muted, showProxy }: { f: FormVotesRow; muted?: boolean; showProxy?: boolean }) {
  return (
    <>
      <td className="px-4 py-3">
        <p className={`font-medium ${muted ? "" : "text-[hsl(var(--foreground))]"}`}>{f.holderName}</p>
        {(f.chn || f.formReference) && (
          <p className="text-xs text-[hsl(var(--muted-foreground))]">
            {[f.chn ? `CHN ${f.chn}` : null, f.formReference ? `Form ${f.formReference}` : null].filter(Boolean).join(" · ")}
          </p>
        )}
        {showProxy && f.proxyName && (
          <p className="text-xs text-[hsl(var(--muted-foreground))]">
            Proxy: <span className="font-medium text-[hsl(var(--foreground))]">{proxyDisplayName({ proxyType: f.proxyType ?? undefined, proxyName: f.proxyName })}</span>
          </p>
        )}
      </td>
      <td className="px-4 py-3 text-right tabular-nums">{fmt(f.units)}</td>
    </>
  );
}

function ReadOnlyReason({ cell }: { cell: FormVoteCell }) {
  if (cell.status === "LOCKED_HOLDER_VOTED") {
    const c = cell.holderChoice ? CHOICE[cell.holderChoice as VoteChoice] : null;
    return (
      <span className="inline-flex items-center gap-1.5">
        <Lock className="h-3.5 w-3.5" />
        {cell.votedBy === "PROXY" ? "Voted through the app proxy" : "Voted themselves"}
        {c && <>: <span className={`font-semibold ${c.text}`}>{c.label}</span></>}
      </span>
    );
  }
  if (cell.status === "NOT_COUNTED_VIA_PROXY") {
    const c = cell.choice ? CHOICE[cell.choice as VoteChoice] : null;
    return (
      <>
        Shareholder is attending, so votes themselves
        {c && <span className="block text-xs">Form said <span className={`font-semibold ${c.text}`}>{c.label}</span>, set aside (not counted)</span>}
      </>
    );
  }
  if (cell.status === "HOLDING_NOT_ON_REGISTER") return <>No longer on the register</>;
  if (cell.status === "RESOLUTION_CLOSED") return <>No vote entered before voting closed</>;
  return <>—</>;
}

/** Shares split for one resolution, as a bar plus big figures. */
function Summary({ title, t, name, badge }: { title: string; t?: FormVotesTotals; name: string; badge?: { label: string; cls: string } }) {
  const parts = [
    { key: "FOR", label: "For", v: t?.for ?? 0, text: CHOICE.FOR.text, bar: CHOICE.FOR.bar },
    { key: "AGAINST", label: "Against", v: t?.against ?? 0, text: CHOICE.AGAINST.text, bar: CHOICE.AGAINST.bar },
    { key: "ABSTAIN", label: "Abstain", v: t?.abstain ?? 0, text: CHOICE.ABSTAIN.text, bar: CHOICE.ABSTAIN.bar },
    { key: "NONE", label: "No vote yet", v: t?.notRecorded ?? 0, text: "text-amber-700", bar: "bg-amber-300" },
  ];
  const total = parts.reduce((a, p) => a + p.v, 0);
  return (
    <div className="rounded-xl border border-[hsl(var(--border))] p-4">
      <p className="text-base font-semibold text-[hsl(var(--foreground))] flex flex-wrap items-center gap-2">
        {title}
        {badge && <span className={`text-[11px] font-medium rounded-full px-2 py-0.5 ${badge.cls}`}>{badge.label}</span>}
      </p>
      <p className="text-xs text-[hsl(var(--muted-foreground))]">{name === "the proxies" ? "Shares on all paper proxy forms for this resolution" : `Shares ${name} is voting on this resolution, across all their forms`}</p>
      <div className="mt-3 h-3 w-full rounded-full bg-[hsl(var(--muted))] overflow-hidden flex">
        {total > 0 && parts.map((p) => p.v > 0 && <div key={p.key} className={p.bar} style={{ width: `${(p.v / total) * 100}%` }} />)}
      </div>
      <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-3">
        {parts.map((p) => (
          <div key={p.key}>
            <p className={`text-sm font-semibold ${p.text}`}>{p.label}</p>
            <p className="text-lg font-bold tabular-nums text-[hsl(var(--foreground))]">{fmt(p.v)}</p>
          </div>
        ))}
      </div>
      {!!t?.locked && (
        <p className="mt-2 text-xs text-[hsl(var(--muted-foreground))]">
          Plus {fmt(t.locked)} shares on forms whose shareholder voted themselves (counted under their own vote).
        </p>
      )}
    </div>
  );
}

/** Record every form that has no vote yet (optionally overwrite the rest) with one choice. */
function FillRest({ eventId, holderKey, res, openRes }: {
  eventId: string; holderKey: string; res: FormVotesResolution; openRes: FormVotesResolution[];
}) {
  const save = useSaveProxyFormVotes();
  const [choice, setChoice] = useState<VoteChoice>("FOR");
  const [allOpen, setAllOpen] = useState(false);
  const [overwrite, setOverwrite] = useState(false);
  const others = openRes.filter((r) => r.id !== res.id);
  const targets = allOpen ? openRes : [res];
  const targetText = resList(targets);
  const c = CHOICE[choice];

  function run() {
    save.mutate(
      { eventId, body: { proxyHolder: holderKey, resolutionIds: targets.map((r) => r.id), defaultChoice: choice, replaceExisting: overwrite } },
      {
        onSuccess: (r) => {
          const groups = r.skipped.reduce<Record<string, number>>((a, x) => ({ ...a, [x.reason]: (a[x.reason] ?? 0) + 1 }), {});
          const skipped = Object.entries(groups).map(([k, n]) => `${n} skipped (${FORM_VOTE_SKIP_LABEL[k] ?? k})`).join(", ");
          const done = r.recorded + r.changed;
          toast.success(
            done ? `${done} vote${done === 1 ? "" : "s"} recorded as ${c.label} on ${targetText}.` : `Nothing to fill in on ${targetText}.`,
            { description: skipped || undefined, duration: 8000 },
          );
        },
        onError: (e: any) => toast.error(
          e?.response?.data?.code === "HOLDING_ALREADY_VOTED"
            ? "A shareholder voted at the same moment, so nothing was saved. Try again."
            : errMsg(e, "Couldn't save the votes."),
        ),
      },
    );
  }

  function apply() {
    if (!overwrite) return run();
    popup.confirm(
      `Set every form to ${c.label}?`,
      `This replaces votes already entered on ${targetText}, including people you changed by hand. Shareholders who voted themselves aren't affected.`,
      run, undefined, `Set all to ${c.label}`, "Cancel",
    );
  }

  return (
    <div className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.3)] p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-semibold text-[hsl(var(--foreground))]">Fill in forms with no vote yet as</span>
        <ChoiceSwitch value={choice} onChange={setChoice} />
        <Button className="ml-auto" disabled={save.isPending} onClick={apply}>
          {save.isPending && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
          {overwrite ? `Set all to ${c.label}` : `Fill in as ${c.label}`}
        </Button>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-[hsl(var(--muted-foreground))]">
        {others.length > 0 && (
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={allOpen} onChange={(e) => setAllOpen(e.target.checked)} />
            Also do {resList(others)}
          </label>
        )}
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
          Also replace votes already entered
        </label>
      </div>
    </div>
  );
}

function ChoiceSwitch({ value, onChange, disabled, size = "md" }: {
  value?: VoteChoice; onChange: (c: VoteChoice) => void; disabled?: boolean; size?: "sm" | "md";
}) {
  const pad = size === "sm" ? "px-3 py-1 text-sm" : "px-4 py-1.5 text-sm";
  return (
    <div className={`inline-flex rounded-lg border border-[hsl(var(--border))] overflow-hidden ${disabled ? "opacity-60" : ""}`}>
      {CHOICES.map((c) => (
        <button key={c.value} type="button" disabled={disabled} onClick={() => onChange(c.value)}
          className={`${pad} font-medium border-r last:border-r-0 border-[hsl(var(--border))] transition-colors ${value === c.value ? c.on : "bg-[hsl(var(--background))] text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))]"}`}>
          {c.label}
        </button>
      ))}
    </div>
  );
}

/** One form's vote on the chosen resolution. Saves on click. */
function VoteControl({ eventId, form, res, cell, editable }: {
  eventId: string; form: FormVotesRow; res: FormVotesResolution; cell: FormVoteCell; editable: boolean;
}) {
  const setVote = useSetProxyFormVote();
  const delVote = useDeleteProxyFormVote();
  const busy = setVote.isPending || delVote.isPending;
  const current = cell.choice as VoteChoice | undefined;

  if (!editable) {
    return current
      ? <span className={`font-semibold ${CHOICE[current].text}`}>{CHOICE[current].label}</span>
      : <span className="text-[hsl(var(--muted-foreground))]">No vote entered</span>;
  }

  return (
    <div className="flex items-center gap-3">
      <ChoiceSwitch size="sm" value={current} disabled={busy} onChange={(choice) => {
        if (choice === current) return;
        setVote.mutate({ eventId, proxyId: form.proxyId, resolutionId: res.id, choice }, {
          onSuccess: (r) => toast.success(
            r?.result === "CHANGED" ? `${form.holderName}: changed to ${CHOICE[choice].label} on resolution ${res.order}.`
              : `${form.holderName}: ${CHOICE[choice].label} recorded on resolution ${res.order}.`,
          ),
          onError: (e) => toast.error(errMsg(e, "Couldn't save this vote.")),
        });
      }} />
      {current ? (
        <button type="button" disabled={busy} className="text-xs text-[hsl(var(--muted-foreground))] hover:text-red-600 underline-offset-2 hover:underline"
          onClick={() => delVote.mutate({ eventId, proxyId: form.proxyId, resolutionId: res.id }, {
            onSuccess: () => toast.success(`${form.holderName}: vote on resolution ${res.order} cleared.`),
            onError: (e) => toast.error(errMsg(e, "Couldn't clear this vote.")),
          })}>
          Clear
        </button>
      ) : (
        <span className="text-xs font-medium text-amber-700">No vote yet</span>
      )}
      {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-[hsl(var(--muted-foreground))]" />}
    </div>
  );
}
