"use client";
/**
 * ProxiesSection — proxy register & reporting on the Vote Records page (AGM #5).
 *
 * All client roles can view (VIEWER read-only); only CLIENT_ADMIN/ADMIN can
 * mark a proxy attended (`canMark`). Marking attended is independent of
 * offline vote totals — the toast reminds the admin of that.
 * ACCEPTED status exists in the API model but nothing sets it yet; the tab
 * renders only if the backend sends it with a non-zero count.
 */
import { useEffect, useRef, useState } from "react";
import { useUrlPageState, useUrlParamWriter, useUrlSearchState, useUrlState } from "@/lib/use-url-state";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Users, Search, Loader2, CheckCircle2, Copy, Check,
  Upload, X, FileText, AlertCircle, FilePlus2, Download, Pencil, Trash2, Gavel, FileSpreadsheet, MoreHorizontal, Vote,
} from "lucide-react";
import { popup } from "@/lib/popup-store";
import { ProxyFormDialog } from "./ProxyFormDialog";
import { ProxyHolderTotals } from "./ProxyHolderTotals";
import { ImportProxyFormsDialog } from "./ImportProxyFormsDialog";
import { ProxyFormVotesDialog } from "./ProxyFormVotesDialog";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  useEventProxies, useMarkProxyAttended, useUnmarkProxyAttended, useUploadProxyVotes,
  useDeleteProxyForm, exportProxyRegister, proxyDisplayName, ALL_FORMS_KEY, type ProxyRowVote,
  type EventProxy, type ProxyStatus, type ProxyVoteInput,
} from "@/api/client-proxies";
import type { ResolutionResult } from "@/api/client-votes";
import Papa from "papaparse";

import { NativeSelect } from "@/components/ui/native-select";
// ── Bulk proxy-vote CSV row ─────────────────────────────────────────────────

interface ProxyVoteCsvRow {
  email:   string;
  choice:  "FOR" | "AGAINST" | "ABSTAIN" | "";
  _error?: string;
}

function nk(k: string) { return k.toLowerCase().replace(/[\s_\-.]/g, ""); }

function mapProxyVoteCsvRow(raw: Record<string, string>): ProxyVoteCsvRow {
  const norm: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) norm[nk(k)] = (v ?? "").trim();

  const email = norm["email"] ?? norm["referreremail"] ?? norm["shareholderemail"] ?? "";
  const choiceRaw = (norm["choice"] ?? norm["vote"] ?? "").toUpperCase();
  const choice: ProxyVoteCsvRow["choice"] =
    choiceRaw === "FOR" || choiceRaw === "AGAINST" || choiceRaw === "ABSTAIN" ? choiceRaw : "";

  const missingEmail = !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  return {
    email, choice,
    _error: missingEmail ? "Invalid email" : !choice ? "Choice must be For/Against/Abstain" : undefined,
  };
}

// ── Copyable code chip (proxyCode, F10) ─────────────────────────────────────

function CopyableCode({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard?.writeText(code);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="inline-flex items-center gap-1 font-mono text-xs bg-[hsl(var(--muted))] hover:bg-[hsl(var(--muted)/0.7)] px-2 py-0.5 rounded-md transition-colors"
      title="Copy proxy code"
    >
      {code}
      {copied ? <Check className="h-3 w-3 text-green-600" /> : <Copy className="h-3 w-3 text-[hsl(var(--muted-foreground))]" />}
    </button>
  );
}

const STATUS_STYLE: Record<string, string> = {
  PENDING:    "bg-amber-100 text-amber-700",
  ACCEPTED:   "bg-blue-100 text-blue-700",
  ATTENDED:   "bg-green-100 text-green-700",
  SUPERSEDED: "bg-slate-100 text-slate-500",
  LODGED:     "bg-blue-100 text-blue-700",
};

const VOTED_FILTERS = [
  { key: "",    label: "All votes" },
  { key: "NO",  label: "Not voted" },
  { key: "YES", label: "Voted" },
] as const;

const SHORT_CHOICE: Record<string, { label: string; cls: string }> = {
  FOR:     { label: "For",     cls: "bg-green-100 text-green-800" },
  AGAINST: { label: "Against", cls: "bg-red-100 text-red-700" },
  ABSTAIN: { label: "Abstain", cls: "bg-slate-200 text-slate-600" },
};

/**
 * "Who has voted", compactly: a status line and one small numbered square per
 * resolution, coloured by the vote (green For, red Against, grey Abstain, outline = no vote).
 * Hover a square for the resolution and who cast it.
 */
function VotesCell({ votes }: { votes?: ProxyRowVote[] }) {
  if (!votes) return <span className="text-xs text-[hsl(var(--muted-foreground))]">—</span>;
  if (votes.length === 0) return <span className="text-xs text-[hsl(var(--muted-foreground))]">No resolutions</span>;
  const sorted = [...votes].sort((a, b) => a.order - b.order);
  // A candidate poll (12-18) counts as voted when every nominee has a vote.
  const isPoll = (v: ProxyRowVote) => !!v.candidates?.length;
  const voted = (v: ProxyRowVote) => isPoll(v) ? v.candidates!.every((c) => c.choice) : !!v.choice;
  const done = sorted.filter(voted).length;
  const head = done === sorted.length
    ? { t: "Voted", c: "text-green-700" }
    : done > 0 ? { t: `${done} of ${sorted.length} voted`, c: "text-amber-700" }
    : { t: "Not voted", c: "text-[hsl(var(--muted-foreground))]" };
  return (
    <div>
      <p className={`text-xs font-semibold ${head.c}`}>{head.t}</p>
      <div className="mt-1 flex flex-wrap gap-0.5 max-w-[220px]">
        {sorted.map((v) => {
          if (isPoll(v)) {
            // One square for the poll: coloured if every nominee got the same vote, neutral if mixed.
            const choices = v.candidates!.map((x) => x.choice).filter(Boolean) as string[];
            const all = v.candidates!.length;
            const same = choices.length === all && choices.every((x) => x === choices[0]) ? SHORT_CHOICE[choices[0]] : null;
            const detail = v.candidates!.map((x) => `${x.name}: ${x.choice ? SHORT_CHOICE[x.choice]?.label ?? x.choice : "no vote yet"}`).join(", ");
            return (
              <span
                key={v.resolutionId}
                title={`Resolution ${v.order} (candidate poll): ${detail}`}
                className={`h-5 min-w-[1.25rem] px-1 rounded text-[10px] font-semibold leading-5 text-center tabular-nums ${
                  same ? same.cls
                  : choices.length === all ? "bg-[hsl(var(--muted))] text-[hsl(var(--foreground))]"
                  : choices.length > 0 ? "bg-[hsl(var(--muted)/0.5)] text-[hsl(var(--muted-foreground))] border border-dashed border-[hsl(var(--border))]"
                  : "border border-dashed border-[hsl(var(--border))] text-[hsl(var(--muted-foreground))]"}`}
              >
                {v.order}
              </span>
            );
          }
          const c = v.choice ? SHORT_CHOICE[v.choice] : null;
          const by = v.votedBy === "HOLDER" ? ", by the shareholder" : v.votedBy === "PROXY" ? ", by the proxy" : "";
          return (
            <span
              key={v.resolutionId}
              title={`Resolution ${v.order}: ${c ? c.label + by : "no vote yet"}`}
              className={`h-5 min-w-[1.25rem] px-1 rounded text-[10px] font-semibold leading-5 text-center tabular-nums ${c ? c.cls : "border border-dashed border-[hsl(var(--border))] text-[hsl(var(--muted-foreground))]"} ${v.votedBy === "HOLDER" ? "ring-1 ring-offset-1 ring-[hsl(var(--foreground)/0.4)]" : ""}`}
            >
              {v.order}
            </span>
          );
        })}
      </div>
    </div>
  );
}

const SOURCE_FILTERS = [
  { key: "",     label: "All sources" },
  { key: "APP",  label: "App" },
  { key: "FORM", label: "Paper form" },
] as const;

function fmtWhen(iso?: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function ProxiesSection({
  eventId, canMark, canEnterForms = false, resolutions = [],
}: {
  eventId: string;
  canMark: boolean;
  /** CLIENT_ADMIN / ADMIN / EVENT_MANAGER — enter, correct and remove paper proxy forms. */
  canEnterForms?: boolean;
  /** Event's resolutions (from useVoteResults) — powers the bulk proxy-vote upload's resolution/candidate picker. */
  resolutions?: ResolutionResult[];
}) {
  // Namespaced keys (?ptab=, ?pq=, ?ppage=) so the proxies list does not fight
  // the rest of the vote detail page for the plain ones.
  const writeParams = useUrlParamWriter();
  const [tab]  = useUrlState("ptab", "ALL");
  const [page, setPage] = useUrlPageState("ppage");
  const [searchInput, setSearchInput, search] = useUrlSearchState("pq", 400, { ppage: null });
  const [source] = useUrlState("psrc", "");
  const [voted]  = useUrlState("pvoted", "");
  const size = 20;

  const { data, isLoading, isFetching } = useEventProxies(eventId, {
    search,
    status: tab === "ALL" ? "" : tab,
    page,
    size,
    source,
    voted,
  });
  // Proxy totals come with page 0 only (12-18). On later pages fetch page 0 (1 row) just for them.
  const { data: firstPage } = useEventProxies(eventId, { page: 0, size: 1, enabled: page > 0 });
  // null while loading, so the old client-side fallback (for backends without proxyHolders) doesn't fire early.
  const totalsSource = page === 0 ? data : firstPage;
  const holderTotals = totalsSource ? totalsSource.proxyHolders : null;
  const deleteForm = useDeleteProxyForm();
  const [formOpen, setFormOpen]     = useState(false);
  const [formEditing, setFormEditing] = useState<EventProxy | null>(null);
  const [exporting, setExporting]   = useState(false);

  function openNewForm()            { setFormEditing(null); setFormOpen(true); }
  const [importOpen, setImportOpen] = useState(false);
  const [allVotesOpen, setAllVotesOpen] = useState(false);
  const candidatePolls = resolutions
    .filter((r) => String(r.resolutionType ?? "").toUpperCase() === "CANDIDATE")
    .map((r) => ({ order: r.order, title: r.title }));
  function openEditForm(p: EventProxy) { setFormEditing(p); setFormOpen(true); }
  function confirmRemoveForm(p: EventProxy) {
    popup.confirm(
      "Remove this proxy form?",
      `${p.grantorName}'s form (proxy: ${proxyDisplayName(p)}) will be removed. Their shares stop counting toward quorum through it.`,
      () => deleteForm.mutate({ eventId, proxyId: p.id }, {
        onError: (e: any) => {
          if (e?.response?.data?.code !== "PROXY_FORM_HAS_VOTES") return;
          // Votes were already entered from this form (e.g. before the AGM). Offer to remove them with it.
          popup.confirm(
            "This form has votes entered",
            `Votes have already been entered from ${p.grantorName}'s form. Remove the form and its votes together? If one of its votes was counted on a closed resolution, the form has to stay.`,
            () => deleteForm.mutate({ eventId, proxyId: p.id, withVotes: true }),
            undefined, "Remove form and votes", "Cancel",
          );
        },
      }),
      undefined, "Remove form", "Cancel",
    );
  }
  const markMutation = useMarkProxyAttended();
  const unmarkMutation = useUnmarkProxyAttended();
  const uploadVotes   = useUploadProxyVotes();

  // ── Bulk in-person proxy vote upload (F10) ─────────────────────────────────
  const [showUpload,      setShowUpload]      = useState(false);
  const [resolutionId,    setResolutionId]    = useState("");
  const [candidateId,     setCandidateId]     = useState("");
  const [csvRows,         setCsvRows]         = useState<ProxyVoteCsvRow[]>([]);
  const [csvFileName,     setCsvFileName]     = useState("");
  const [showCsvPreview,  setShowCsvPreview]  = useState(false);
  const csvRef = useRef<HTMLInputElement>(null);

  const selectedResolution = resolutions.find((r) => r.id === resolutionId);
  const isCandidateRes     = selectedResolution?.resolutionType === "CANDIDATE";
  const candidates          = selectedResolution?.candidates ?? [];

  function handleCsvFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvFileName(file.name);
    Papa.parse<Record<string, string>>(file, {
      header: true, skipEmptyLines: true,
      transformHeader: (h) => h.trim(),
      complete: (result) => {
        setCsvRows(result.data.map(mapProxyVoteCsvRow));
        setShowCsvPreview(true);
      },
    });
    e.target.value = "";
  }

  function resetUpload() {
    setCsvRows([]);
    setCsvFileName("");
    setShowCsvPreview(false);
    setResolutionId("");
    setCandidateId("");
  }

  function handleCsvImport() {
    if (!resolutionId || (isCandidateRes && !candidateId)) return;
    const valid = csvRows.filter((r) => !r._error);
    if (!valid.length) return;
    const proxyVotes: ProxyVoteInput[] = valid.map((r) => ({
      referrerEmail: r.email.toLowerCase(),
      resolutionId,
      candidateId: isCandidateRes ? candidateId : undefined,
      choice: r.choice as "FOR" | "AGAINST" | "ABSTAIN",
    }));
    uploadVotes.mutate(
      { eventId, proxyVotes },
      { onSuccess: () => { resetUpload(); setShowUpload(false); } }
    );
  }

  const tabs = (data?.tabs?.length
    ? data.tabs
    : [{ key: "ALL", label: "All", count: data?.totalCount ?? 0 }]
  ).filter((t) => t.key !== "ACCEPTED" || t.count > 0); // hide unreachable status until backend uses it

  const totalPages = data ? Math.max(1, Math.ceil(data.totalCount / size)) : 1;

  return (
    <Card className="attend-card mt-6">
      {/* Header: title + summary, one primary action, the rest under "More" */}
      <div className="px-5 py-4 border-b border-[hsl(var(--border))] flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-semibold text-[hsl(var(--foreground))] inline-flex items-center gap-2">
            <Users className="h-4 w-4 text-[hsl(var(--muted-foreground))]" /> Proxy Register
          </h2>
          {data && (
            <p className="text-xs text-[hsl(var(--muted-foreground))] mt-0.5">
              {data.summary.total.toLocaleString()} {data.summary.total === 1 ? "proxy" : "proxies"}
              {!!data.summary.forms && <> · {data.summary.forms.toLocaleString()} paper form{data.summary.forms === 1 ? "" : "s"}</>}
              {" · "}{data.summary.attended.toLocaleString()} attended
              {!!data.summary.superseded && <> · {data.summary.superseded.toLocaleString()} superseded</>}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {!!data?.summary.total && (
            <Button size="sm" className="h-8 gap-1.5" onClick={() => setAllVotesOpen(true)}
              title="Enter the votes for every paper proxy form and every app proxy to the Chairman, in one list">
              <Vote className="h-3.5 w-3.5" /> {canEnterForms ? "Record votes" : "View form votes"}
            </Button>
          )}
          {canEnterForms && (
            <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={openNewForm}>
              <FilePlus2 className="h-3.5 w-3.5" /> Add proxy form
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" className="h-8 gap-1" aria-label="More actions">
                {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MoreHorizontal className="h-4 w-4" />} More
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              {canEnterForms && (
                <DropdownMenuItem onClick={() => setImportOpen(true)} className="gap-2">
                  <FileSpreadsheet className="h-4 w-4" /> Import forms from CSV
                </DropdownMenuItem>
              )}
              {canMark && resolutions.length > 0 && (
                <DropdownMenuItem onClick={() => setShowUpload(true)} className="gap-2">
                  <Upload className="h-4 w-4" /> Upload in-room proxy votes
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                disabled={exporting}
                onClick={async () => { setExporting(true); await exportProxyRegister(eventId); setExporting(false); }}
                className="gap-2"
              >
                <Download className="h-4 w-4" /> Export register
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* ── Bulk proxy-vote upload panel ── */}
      {canMark && showUpload && (
        <div className="px-5 py-4 border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.2)] flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-[hsl(var(--foreground))]">Upload in-room proxy votes</p>
            <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={() => { resetUpload(); setShowUpload(false); }}>
              <X className="h-3.5 w-3.5" /> Close
            </Button>
          </div>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">
            Record in-person (paper ballot) votes cast by proxy holders for one resolution at a time.
            Each row is attributed to the <span className="font-semibold">grantor's</span> email — the
            shareholder who assigned the proxy, not the proxy holder.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[hsl(var(--muted-foreground))] mb-1">Resolution</label>
              <NativeSelect value={resolutionId} onChange={(e) => { setResolutionId(e.target.value); setCandidateId(""); }} className="w-full text-sm" wrapperClassName="w-full">
                <option value="">Select a resolution…</option>
                {resolutions.map((r) => (
                  <option key={r.id} value={r.id}>{r.order ? `${r.order}. ` : ""}{r.title}</option>
                ))}
              </NativeSelect>
            </div>
            {isCandidateRes && (
              <div>
                <label className="block text-xs text-[hsl(var(--muted-foreground))] mb-1">Candidate</label>
                <NativeSelect value={candidateId} onChange={(e) => setCandidateId(e.target.value)} className="w-full text-sm" wrapperClassName="w-full">
                  <option value="">Select a candidate…</option>
                  {candidates.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </NativeSelect>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm" variant="outline" className="gap-1.5"
              disabled={!resolutionId || (isCandidateRes && !candidateId)}
              onClick={() => csvRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" /> Upload CSV
            </Button>
            <input ref={csvRef} type="file" accept=".csv" className="hidden" onChange={handleCsvFile} />
            <span className="text-xs text-[hsl(var(--muted-foreground))]">
              Columns: Email, Choice (For/Against/Abstain)
            </span>
          </div>

          {showCsvPreview && csvRows.length > 0 && (
            <div className="rounded-lg border border-[hsl(var(--border))] overflow-hidden bg-[hsl(var(--background))]">
              <div className="px-4 py-3 border-b border-[hsl(var(--border))] flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-[hsl(var(--primary))]" />
                  <div>
                    <p className="text-sm font-semibold text-[hsl(var(--foreground))]">{csvFileName}</p>
                    <p className="text-xs text-[hsl(var(--muted-foreground))]">
                      {csvRows.filter((r) => !r._error).length} valid · {csvRows.filter((r) => r._error).length} with errors
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="ghost" className="h-7 text-xs text-[hsl(var(--muted-foreground))]" onClick={resetUpload}>
                    <X className="h-3.5 w-3.5 mr-1" /> Discard
                  </Button>
                  <Button
                    size="sm" className="h-7 gap-1.5 text-xs"
                    disabled={uploadVotes.isPending || csvRows.filter((r) => !r._error).length === 0}
                    onClick={handleCsvImport}
                  >
                    {uploadVotes.isPending
                      ? <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Recording…</>
                      : <><Check className="h-3.5 w-3.5" /> Record {csvRows.filter((r) => !r._error).length} votes</>
                    }
                  </Button>
                </div>
              </div>
              <div className="overflow-x-auto max-h-56 overflow-y-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="attend-table-header">
                      <th className="px-4 py-2 text-left">#</th>
                      <th className="px-4 py-2 text-left">Email</th>
                      <th className="px-4 py-2 text-left">Choice</th>
                      <th className="px-4 py-2 text-left">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {csvRows.map((row, i) => (
                      <tr key={i} className={row._error ? "bg-red-50" : undefined}>
                        <td className="px-4 py-2 text-[hsl(var(--muted-foreground))] tabular-nums">{i + 1}</td>
                        <td className="px-4 py-2 text-[hsl(var(--foreground))]">{row.email || "—"}</td>
                        <td className="px-4 py-2 text-[hsl(var(--foreground))]">{row.choice || "—"}</td>
                        <td className="px-4 py-2">
                          {row._error
                            ? <span className="flex items-center gap-1 text-xs text-red-600 font-semibold"><AlertCircle className="h-3.5 w-3.5" />{row._error}</span>
                            : <span className="flex items-center gap-1 text-xs text-green-600 font-semibold"><Check className="h-3.5 w-3.5" />Ready</span>
                          }
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Toolbar: search, status, filters */}
      <div className="px-5 pt-4 flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search proxy, shareholder, CHN, form ref"
            className="h-8 pl-8 pr-3 text-xs rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--background))] text-[hsl(var(--foreground))] w-72 max-w-full focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.3)]"
          />
        </div>
        <div className="inline-flex rounded-lg bg-[hsl(var(--muted))] p-0.5">
          {tabs.map((t) => (
            <button
              key={t.key}
              onClick={() => writeParams({ ptab: t.key === "ALL" ? null : t.key, ppage: null })}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                tab === t.key
                  ? "bg-[hsl(var(--background))] text-[hsl(var(--foreground))] shadow-sm"
                  : "text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
              }`}
            >
              {t.label} <span className="tabular-nums opacity-60">{t.count}</span>
            </button>
          ))}
        </div>
        {isFetching && !isLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-[hsl(var(--muted-foreground))]" />}
        <div className="ml-auto flex items-center gap-2">
          <NativeSelect
            value={voted}
            onChange={(e) => writeParams({ pvoted: e.target.value || null, ppage: null })}
            className="h-8 text-xs"
            aria-label="Filter by vote"
          >
            {VOTED_FILTERS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
          </NativeSelect>
          <NativeSelect
            value={source}
            onChange={(e) => writeParams({ psrc: e.target.value || null, ppage: null })}
            className="h-8 text-xs"
            aria-label="Filter by source"
          >
            {SOURCE_FILTERS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
          </NativeSelect>
        </div>
      </div>

      {/* Per-proxy totals for in-room voting */}
      {/* Event-wide totals only when browsing; while searching / filtering, results come first. */}
      {!search && !voted && !source && tab === "ALL" && (
        <ProxyHolderTotals eventId={eventId} serverTotals={holderTotals} canRecord={canEnterForms} excludedPolls={candidatePolls} />
      )}

      {/* Table */}
      {isLoading ? (
        <div className="flex items-center gap-2 p-5 text-sm text-[hsl(var(--muted-foreground))]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading proxies…
        </div>
      ) : (data?.proxies ?? []).length === 0 ? (
        <p className="px-5 py-8 text-sm text-[hsl(var(--muted-foreground))] text-center italic">
          No proxies{search ? " match your search" : " assigned for this event yet"}.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-[hsl(var(--muted-foreground))] border-b border-[hsl(var(--border))]">
                <th className="px-5 py-3 font-semibold">Proxy</th>
                <th className="px-4 py-3 font-semibold">On behalf of</th>
                <th className="px-4 py-3 font-semibold text-right whitespace-nowrap">Shares</th>
                <th className="px-4 py-3 font-semibold whitespace-nowrap w-[200px]">
                  <span className="inline-flex items-center gap-2">
                    Votes
                    <span className="inline-flex items-center gap-1 normal-case tracking-normal font-normal text-[10px]" title="One square per resolution. Green For, red Against, grey Abstain, dashed no vote yet. A ring means the shareholder voted themselves.">
                      <span className="h-2.5 w-2.5 rounded-sm bg-green-100 border border-green-300" /><span className="h-2.5 w-2.5 rounded-sm bg-red-100 border border-red-300" /><span className="h-2.5 w-2.5 rounded-sm bg-slate-200 border border-slate-300" /><span className="h-2.5 w-2.5 rounded-sm border border-dashed border-[hsl(var(--muted-foreground))]" />
                    </span>
                  </span>
                </th>
                <th className="px-4 py-3 font-semibold">Status</th>
                {(canMark || canEnterForms) && <th className="px-5 py-3 w-px" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-[hsl(var(--border))]">
              {(data?.proxies ?? []).map((p) => {
                const isForm = p.source === "FORM";
                const superseded = p.status === "SUPERSEDED";
                // A form's attendance comes from the event being LIVE, not its status.
                // The holder covers the holding themselves (registered / walk-in): the form is on file but adds nothing.
                const coveredByHolder = !superseded && (p.countedVia === "REGISTERED" || p.countedVia === "WALK_IN");
                const statusKey = superseded ? "SUPERSEDED" : coveredByHolder ? "SUPERSEDED" : isForm ? "LODGED" : p.status;
                const statusLabel = superseded ? "Superseded" : coveredByHolder ? "Not counted" : isForm ? "Lodged" : p.status.charAt(0) + p.status.slice(1).toLowerCase();
                return (
                <tr
                  key={p.id}
                  className={superseded || coveredByHolder ? "bg-[hsl(var(--muted)/0.45)] text-[hsl(var(--muted-foreground))] [&_*]:!text-[hsl(var(--muted-foreground))]" : undefined}
                >
                  <td className="px-5 py-3.5 align-top min-w-[220px]">
                    <p className="font-medium text-[hsl(var(--foreground))] flex items-center gap-1.5 whitespace-nowrap">
                      {p.proxyType === "CHAIRMAN" && <Gavel className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />}
                      {proxyDisplayName(p)}
                      <span className={`ml-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${isForm ? "bg-violet-100 text-violet-700" : "bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]"}`}>
                        {isForm ? "Paper form" : "App"}
                      </span>
                    </p>
                    {p.proxyEmail && <p className="text-xs text-[hsl(var(--muted-foreground))] truncate max-w-[260px]" title={p.proxyEmail}>{p.proxyEmail}</p>}
                    {p.proxyPhone && <p className="text-xs text-[hsl(var(--muted-foreground))]">{p.proxyPhone}</p>}
                    {isForm && p.formReference && <p className="text-xs text-[hsl(var(--muted-foreground))] font-mono">Form {p.formReference}</p>}
                    <p className="text-xs text-[hsl(var(--muted-foreground))] mt-0.5">
                      Lodged {fmtWhen(isForm ? (p.enteredAt ?? p.assignedAt) : p.assignedAt)}{isForm && p.enteredBy ? ` by ${p.enteredBy}` : ""}
                    </p>
                    {p.proxyCode && <div className="mt-1"><CopyableCode code={p.proxyCode} /></div>}
                  </td>
                  <td className="px-4 py-3.5 align-top">
                    <p className="text-[hsl(var(--foreground))]">{p.grantorName}</p>
                    {p.grantorEmail && (
                      <p className="text-xs text-[hsl(var(--muted-foreground))]">{p.grantorEmail}</p>
                    )}
                    {p.chn && <p className="text-xs text-[hsl(var(--muted-foreground))] font-mono truncate max-w-[220px]" title={p.chn}>CHN {p.chn}</p>}
                  </td>
                  <td
                    className={`px-4 py-3.5 align-top text-right tabular-nums whitespace-nowrap ${coveredByHolder ? "text-[hsl(var(--muted-foreground))]" : "text-[hsl(var(--foreground))]"}`}
                    title={coveredByHolder ? "Counted once, as the shareholder. Not added again through this proxy." : undefined}
                  >
                    <span className={coveredByHolder || superseded ? "line-through decoration-1" : undefined}>
                      {p.sharesRepresented != null ? p.sharesRepresented.toLocaleString() : "—"}
                    </span>
                    {(coveredByHolder || superseded) && <p className="text-xs mt-0.5">not counted</p>}
                  </td>
                  <td className="px-4 py-3.5 align-top w-[200px]">
                    <VotesCell votes={p.votes} />
                  </td>
                  <td className="px-4 py-3.5 align-top min-w-[200px]">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${STATUS_STYLE[statusKey] ?? "bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]"}`}
                      title={superseded ? "Replaced by a paper proxy form. No longer counts." : isForm ? "Counts toward quorum now, and as checked in once the event is live." : undefined}
                    >
                      {p.status === "ATTENDED" && !isForm && <CheckCircle2 className="h-3 w-3" />}
                      {statusLabel}
                    </span>
                    {superseded && p.supersededAt && (
                      <p className="text-xs text-[hsl(var(--muted-foreground))] mt-1">by paper form · {fmtWhen(p.supersededAt)}</p>
                    )}
                    {coveredByHolder && (
                      <p
                        className="text-xs text-[hsl(var(--muted-foreground))] mt-1 max-w-[240px]"
                        title="The shareholder is registered or checked in, so they count as themselves. This proxy adds nothing to quorum and can't vote resolutions the holder voted."
                      >
                        Shareholder {p.countedVia === "WALK_IN" ? "walked in" : "registered"}, so counts as themselves
                        {!!p.holderVotedResolutions && <>. Voted on {p.holderVotedResolutions} resolution{p.holderVotedResolutions === 1 ? "" : "s"}.</>}
                      </p>
                    )}
                    {p.status === "ATTENDED" && p.attendedAt && (
                      <p className="text-xs text-[hsl(var(--muted-foreground))] mt-1">{fmtWhen(p.attendedAt)}</p>
                    )}
                  </td>
                  {(canMark || canEnterForms) && (
                    <td className="px-5 py-3.5 align-top text-right whitespace-nowrap">
                      {isForm && (
                        <div className="inline-flex items-center gap-1">
                          {canEnterForms && (
                            <>
                              <Button variant="ghost" size="sm" className="h-8 w-8 p-0" onClick={() => openEditForm(p)} title="Correct this form">
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                              <Button variant="ghost" size="sm" className="h-8 w-8 p-0 hover:text-red-600 hover:bg-red-50" disabled={deleteForm.isPending} onClick={() => confirmRemoveForm(p)} title="Remove this form">
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </>
                          )}
                        </div>
                      )}
                      {canMark && !isForm && !superseded && !coveredByHolder && p.status !== "ATTENDED" && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 text-xs"
                          disabled={markMutation.isPending}
                          onClick={() => markMutation.mutate({ eventId, proxyId: p.id })}
                        >
                          Mark Attended
                        </Button>
                      )}
                      {canMark && !isForm && !superseded && p.status === "ATTENDED" && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 text-xs"
                          disabled={unmarkMutation.isPending}
                          title="Marked attended by mistake? Their shares leave quorum. Votes already cast stay."
                          onClick={() => unmarkMutation.mutate({ eventId, proxyId: p.id })}
                        >
                          Undo
                        </Button>
                      )}
                    </td>
                  )}
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination */}
      {data && data.totalCount > size && (
        <div className="px-5 py-3 border-t border-[hsl(var(--border))] flex items-center justify-between">
          <span className="text-xs text-[hsl(var(--muted-foreground))]">
            Page {page + 1} of {totalPages} · {data.totalCount} proxies
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" className="h-7 text-xs" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
              Previous
            </Button>
            <Button variant="outline" size="sm" className="h-7 text-xs" disabled={page + 1 >= totalPages} onClick={() => setPage((p) => p + 1)}>
              Next
            </Button>
          </div>
        </div>
      )}
      <ImportProxyFormsDialog eventId={eventId} open={importOpen} onOpenChange={setImportOpen} />
      <ProxyFormVotesDialog
        eventId={eventId}
        holderKey={allVotesOpen ? ALL_FORMS_KEY : null}
        holderName="all paper forms"
        open={allVotesOpen}
        onOpenChange={setAllVotesOpen}
        canEdit={canEnterForms}
        excludedPolls={candidatePolls}
      />
      <ProxyFormDialog
        eventId={eventId}
        open={formOpen}
        onOpenChange={setFormOpen}
        editing={formEditing}
        onEditExisting={(existing) => { setFormEditing(existing); }}
      />
    </Card>
  );
}
